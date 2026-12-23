import nodemailer from 'nodemailer';
import {
  OrderRecord,
  NotificationLogRecord,
  getOrderByRef,
  hasNotificationBeenSent,
  recordNotificationLog,
  updateOrderRecord,
} from './store.js';

/**
 * Server-Side Customer & Admin Notification Service
 *
 * Supports Resend HTTPS API (RESEND_API_KEY) and SMTP fallback via Nodemailer.
 * Prevents duplicate customer emails using per-(order_ref, event_type) in-flight locks,
 * the Supabase `order_notifications` ledger, and order milestone timestamps.
 */

export type OrderLifecycleEvent = NotificationLogRecord['event_type'];

const inFlightOrderEmails = new Map<
  string,
  Promise<{
    sent: boolean;
    deduplicated: boolean;
    skippedNotConfigured?: boolean;
    dryRun?: boolean;
    provider: string;
    status?: NotificationLogRecord['status'];
    error?: string;
  }>
>();

function cleanEmailEnv(name: string): string {
  return (process.env[name] || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[\r\n]+/g, '')
    .trim();
}

function isPlaceholderDomain(email: string): boolean {
  const domain = (email.split('@')[1] || '').toLowerCase();
  return (
    domain === 'yourdomain.com' ||
    domain === 'your-domain.com' ||
    domain === 'placeholder.com'
  );
}

export function isTestingSenderAddress(fromAddress: string): boolean {
  return /@resend\.dev\b/i.test(fromAddress);
}

function extractSenderEmail(fromAddress: string): string {
  const angleMatch = fromAddress.match(/<([^<>]+)>/);
  return (angleMatch ? angleMatch[1] : fromAddress).trim();
}

function isValidEmailAddress(email: string): boolean {
  return /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email.trim());
}

export function isSupportEmailExplicitlyConfigured(): boolean {
  const explicitRaw = cleanEmailEnv('SUPPORT_EMAIL');
  const explicitEmail = extractSenderEmail(explicitRaw);
  return Boolean(
    explicitEmail && isValidEmailAddress(explicitEmail) && !isPlaceholderDomain(explicitEmail)
  );
}

export function getSupportEmail(): string | null {
  const explicitRaw = cleanEmailEnv('SUPPORT_EMAIL');
  const explicitEmail = extractSenderEmail(explicitRaw);
  if (explicitEmail && isValidEmailAddress(explicitEmail) && !isPlaceholderDomain(explicitEmail)) {
    return explicitEmail;
  }
  const status = getEmailProviderStatus();
  if (status.configured && !status.testingMode && !status.domainWarning) {
    const sender = extractSenderEmail(status.fromAddress);
    if (sender && isValidEmailAddress(sender)) {
      return sender;
    }
  }
  return null;
}

export function getAdminAlertEmail(): string | null {
  const testEmail = extractSenderEmail(cleanEmailEnv('RESEND_TEST_EMAIL'));
  const adminAlertEmail = extractSenderEmail(cleanEmailEnv('ADMIN_ALERT_EMAIL'));
  const validTest =
    testEmail && isValidEmailAddress(testEmail) && !isPlaceholderDomain(testEmail)
      ? testEmail
      : null;
  const validAdmin =
    adminAlertEmail && isValidEmailAddress(adminAlertEmail) && !isPlaceholderDomain(adminAlertEmail)
      ? adminAlertEmail
      : null;

  const fromAddress = cleanEmailEnv('EMAIL_FROM');
  const testingMode = Boolean(fromAddress && isTestingSenderAddress(extractSenderEmail(fromAddress)));
  if (testingMode) {
    return validTest || validAdmin;
  }
  return validAdmin || validTest;
}

export function getEmailProviderStatus(): {
  configured: boolean;
  provider: 'resend' | 'smtp' | 'none';
  fromAddress: string;
  senderDomain: string | null;
  testingMode: boolean;
  readyForCustomers: boolean;
  domainWarning: string | null;
} {
  const fromAddress = cleanEmailEnv('EMAIL_FROM');
  const senderEmail = extractSenderEmail(fromAddress);
  const validSender = Boolean(senderEmail && isValidEmailAddress(senderEmail));
  const senderDomain = validSender ? senderEmail.split('@')[1].toLowerCase() : null;
  const freeEmailDomain = /@(gmail\.com|yahoo\.com|hotmail\.com|outlook\.com|icloud\.com)\b/i.test(
    senderEmail
  );
  const vercelAppDomain = /\.vercel\.app$/i.test(senderEmail);
  const placeholderDomain = validSender && isPlaceholderDomain(senderEmail);
  const testingMode = Boolean(senderEmail && isTestingSenderAddress(senderEmail));

  if (cleanEmailEnv('RESEND_API_KEY')) {
    if (!fromAddress || !validSender || placeholderDomain) {
      return {
        configured: false,
        provider: 'resend',
        fromAddress,
        senderDomain,
        testingMode: false,
        readyForCustomers: false,
        domainWarning: !fromAddress
          ? 'EMAIL_FROM is not configured. Set EMAIL_FROM in your server environment variables.'
          : 'EMAIL_FROM is invalid or placeholder. Use "onboarding@resend.dev" for testing or "Auggie Tech <orders@yourdomain.com>" once verified.',
      };
    }
    const domainWarning = testingMode
      ? 'Resend testing sender (onboarding@resend.dev) active. Customer order/shipping emails are paused until EMAIL_FROM uses a verified custom domain; admin alerts deliver only to RESEND_TEST_EMAIL.'
      : vercelAppDomain
        ? 'EMAIL_FROM uses a vercel.app hostname, which cannot be verified as a Resend sending domain. Use onboarding@resend.dev for testing or a custom domain you own.'
        : freeEmailDomain
          ? 'EMAIL_FROM uses a free webmail domain. Resend requires a verified custom domain (or onboarding@resend.dev for test delivery to your account email).'
          : null;

    return {
      configured: true,
      provider: 'resend',
      fromAddress,
      senderDomain,
      testingMode,
      readyForCustomers: !testingMode && !domainWarning,
      domainWarning,
    };
  }

  const smtpHost = cleanEmailEnv('SMTP_HOST');
  const smtpUser = cleanEmailEnv('SMTP_USER');
  const smtpPass = cleanEmailEnv('SMTP_PASS');
  const smtpFromAddress = cleanEmailEnv('SMTP_FROM') || fromAddress;
  const smtpSenderEmail = extractSenderEmail(smtpFromAddress);
  const validSmtpSender = Boolean(smtpSenderEmail && isValidEmailAddress(smtpSenderEmail));
  const smtpSenderDomain = validSmtpSender ? smtpSenderEmail.split('@')[1].toLowerCase() : null;
  const smtpPlaceholderDomain = validSmtpSender && isPlaceholderDomain(smtpSenderEmail);
  const smtpTestingMode = Boolean(smtpSenderEmail && isTestingSenderAddress(smtpSenderEmail));
  const smtpFreeEmailDomain = /@(gmail\.com|yahoo\.com|hotmail\.com|outlook\.com|icloud\.com)\b/i.test(
    smtpSenderEmail
  );
  const smtpVercelAppDomain = /\.vercel\.app$/i.test(smtpSenderEmail);

  if (smtpHost && smtpUser && smtpPass) {
    if (!smtpFromAddress || !validSmtpSender || smtpPlaceholderDomain) {
      return {
        configured: false,
        provider: 'smtp',
        fromAddress: smtpFromAddress,
        senderDomain: smtpSenderDomain,
        testingMode: false,
        readyForCustomers: false,
        domainWarning: !smtpFromAddress
          ? 'EMAIL_FROM (or SMTP_FROM) is not configured. Set it in your server environment variables.'
          : 'EMAIL_FROM / SMTP_FROM is invalid or placeholder. Use a valid sender address or "Auggie Tech <orders@yourdomain.com>".',
      };
    }
    const isResendSmtp = /resend\.com/i.test(smtpHost);
    const smtpTesting = isResendSmtp && smtpTestingMode;
    const domainWarning = smtpTesting
      ? 'Resend testing sender (onboarding@resend.dev) active. Customer order/shipping emails are paused.'
      : isResendSmtp && smtpVercelAppDomain
        ? 'EMAIL_FROM uses a vercel.app hostname, which cannot be verified in Resend. Use onboarding@resend.dev or a verified custom domain.'
        : isResendSmtp && smtpFreeEmailDomain
          ? 'EMAIL_FROM uses a free webmail domain with Resend SMTP. Verify a custom domain in Resend to deliver emails to customers.'
          : null;

    return {
      configured: true,
      provider: 'smtp',
      fromAddress: smtpFromAddress,
      senderDomain: smtpSenderDomain,
      testingMode: smtpTesting,
      readyForCustomers: !smtpTesting && !domainWarning,
      domainWarning,
    };
  }

  return {
    configured: false,
    provider: 'none',
    fromAddress,
    senderDomain: null,
    testingMode: false,
    readyForCustomers: false,
    domainWarning: null,
  };
}

export type ResendDomainVerificationState =
  | 'unconfigured'
  | 'testing_sender'
  | 'verified'
  | 'pending'
  | 'not_added'
  | 'restricted_key'
  | 'auth_failed'
  | 'network_error';

export interface ResendHealthReport {
  resendKeyConfigured: boolean;
  resendConnected: boolean;
  resendError: string | null;
  domainVerified: boolean;
  domainState: ResendDomainVerificationState;
  domainStatusRaw: string | null;
  senderDomain: string | null;
}

let cachedResendHealth: {
  cacheKey: string;
  expiresAt: number;
  report: ResendHealthReport;
} | null = null;

export async function verifyResendConnectionAndDomain(
  forceRefresh = false
): Promise<ResendHealthReport> {
  const apiKey = cleanEmailEnv('RESEND_API_KEY');
  const status = getEmailProviderStatus();

  if (!apiKey) {
    return {
      resendKeyConfigured: false,
      resendConnected: false,
      resendError: 'RESEND_API_KEY is not configured on the server.',
      domainVerified: false,
      domainState: 'unconfigured',
      domainStatusRaw: null,
      senderDomain: status.senderDomain,
    };
  }

  const cacheKey = `${apiKey.slice(0, 8)}:${apiKey.length}:${status.fromAddress}:${status.testingMode}`;
  if (!forceRefresh && cachedResendHealth && cachedResendHealth.cacheKey === cacheKey && Date.now() < cachedResendHealth.expiresAt) {
    return cachedResendHealth.report;
  }

  let report: ResendHealthReport;
  try {
    const res = await fetch('https://api.resend.com/domains', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(4500),
    });

    const rawText = await res.text().catch(() => '');
    let json: any = null;
    try {
      json = rawText ? JSON.parse(rawText) : null;
    } catch {
      json = null;
    }

    if (res.status === 401 || res.status === 403) {
      const msg = String(json?.message || rawText || '');
      const isRestrictedSendingKey = /restricted|only send|permission/i.test(msg);
      if (isRestrictedSendingKey) {
        report = {
          resendKeyConfigured: true,
          resendConnected: true,
          resendError: null,
          domainVerified: false,
          domainState: status.testingMode ? 'testing_sender' : 'restricted_key',
          domainStatusRaw: 'restricted_api_key',
          senderDomain: status.senderDomain,
        };
      } else {
        report = {
          resendKeyConfigured: true,
          resendConnected: false,
          resendError: `Resend rejected RESEND_API_KEY (HTTP ${res.status}${msg ? `: ${msg}` : ''}).`,
          domainVerified: false,
          domainState: 'auth_failed',
          domainStatusRaw: null,
          senderDomain: status.senderDomain,
        };
      }
    } else if (!res.ok) {
      report = {
        resendKeyConfigured: true,
        resendConnected: false,
        resendError: `Resend API returned HTTP ${res.status}.`,
        domainVerified: false,
        domainState: 'network_error',
        domainStatusRaw: null,
        senderDomain: status.senderDomain,
      };
    } else {
      const domains: Array<{ name?: string; status?: string }> = Array.isArray(json?.data)
        ? json.data
        : [];
      if (status.testingMode) {
        report = {
          resendKeyConfigured: true,
          resendConnected: true,
          resendError: null,
          domainVerified: false,
          domainState: 'testing_sender',
          domainStatusRaw: 'onboarding@resend.dev',
          senderDomain: status.senderDomain,
        };
      } else if (!status.senderDomain || status.domainWarning) {
        report = {
          resendKeyConfigured: true,
          resendConnected: true,
          resendError: status.domainWarning || 'EMAIL_FROM is not configured with a custom domain.',
          domainVerified: false,
          domainState: 'not_added',
          domainStatusRaw: null,
          senderDomain: status.senderDomain,
        };
      } else {
        const matched = domains.find(
          (d) => String(d.name || '').trim().toLowerCase() === status.senderDomain
        );
        if (!matched) {
          report = {
            resendKeyConfigured: true,
            resendConnected: true,
            resendError: `Domain "${status.senderDomain}" was not found in your Resend account.`,
            domainVerified: false,
            domainState: 'not_added',
            domainStatusRaw: null,
            senderDomain: status.senderDomain,
          };
        } else {
          const domStatus = String(matched.status || '').toLowerCase();
          const verified = domStatus === 'verified';
          report = {
            resendKeyConfigured: true,
            resendConnected: true,
            resendError: verified
              ? null
              : `Domain "${status.senderDomain}" has status "${domStatus}" in Resend. Complete DNS verification in Resend.`,
            domainVerified: verified,
            domainState: verified ? 'verified' : 'pending',
            domainStatusRaw: domStatus,
            senderDomain: status.senderDomain,
          };
        }
      }
    }
  } catch (err: any) {
    report = {
      resendKeyConfigured: true,
      resendConnected: false,
      resendError: err?.message || 'Unable to reach Resend API.',
      domainVerified: false,
      domainState: 'network_error',
      domainStatusRaw: null,
      senderDomain: status.senderDomain,
    };
  }

  cachedResendHealth = {
    cacheKey,
    expiresAt: Date.now() + 45000,
    report,
  };
  return report;
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(amount: number, currency: string): string {
  const symbols: Record<string, string> = {
    USD: '$',
    NGN: '₦',
    GBP: '£',
    EUR: '€',
    CAD: 'CA$',
  };
  const sym = symbols[currency] || `${currency} `;
  return `${sym}${Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: currency === 'NGN' ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatOrderDate(iso?: string | null): string {
  if (!iso) return new Date().toUTCString();
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  });
}

export function buildTrackingUrl(trackingNumber?: string | null, existingUrl?: string | null): string {
  if (existingUrl && existingUrl.startsWith('https://')) return existingUrl;
  if (!trackingNumber) return '';
  return `https://t.17track.net/en#nums=${encodeURIComponent(trackingNumber.trim())}`;
}

function sanitizeCarrierName(raw?: string | null): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  return val
    .replace(/cjp\w*\s*postal/i, 'International Tracked Postal')
    .replace(/cjp\w*\s*liquid/i, 'Standard Tracked Express')
    .replace(/cj\s*packet|cjpacket/gi, 'Express Tracked')
    .replace(/\bcj(?:dropshipping)?\b/gi, 'Express')
    .trim();
}

function buildAppBaseUrl(): string {
  const configured = cleanEmailEnv('APP_URL').replace(/\/+$/, '');
  if (/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(configured)) {
    return configured;
  }
  return 'https://auggietech.vercel.app';
}

function hasMilestoneTimestamp(order: OrderRecord, eventType: OrderLifecycleEvent): boolean {
  if (eventType === 'order_confirmed') return Boolean(order.notified_order_confirmed_at);
  if (eventType === 'order_processing') return Boolean(order.notified_processing_at);
  if (eventType === 'order_shipped') return Boolean(order.notified_shipped_at);
  if (eventType === 'order_delivered') return Boolean(order.notified_delivered_at);
  if (eventType === 'order_problem') return Boolean(order.notified_problem_at);
  return false;
}

async function sendEmailRaw(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string | null;
}): Promise<{ ok: boolean; provider: string; messageId?: string; skippedNotConfigured?: boolean; error?: string }> {
  const status = getEmailProviderStatus();

  if (!status.configured) {
    return {
      ok: false,
      provider: 'none',
      skippedNotConfigured: true,
      error:
        status.domainWarning ||
        'Email service credentials (RESEND_API_KEY or SMTP_HOST/SMTP_USER/SMTP_PASS) and EMAIL_FROM are not configured.',
    };
  }

  if (status.provider === 'resend') {
    try {
      const payload: Record<string, unknown> = {
        from: status.fromAddress,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
      };
      if (params.replyTo && isValidEmailAddress(params.replyTo)) {
        payload.reply_to = params.replyTo;
      }

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cleanEmailEnv('RESEND_API_KEY')}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });

      const rawText = await res.text().catch(() => '');
      let parsed: { id?: string; message?: string; error?: string } | null = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      if (!res.ok) {
        return {
          ok: false,
          provider: 'resend',
          error: `Resend HTTP ${res.status}: ${parsed?.message || rawText || 'Delivery rejected'}`,
        };
      }
      if (!parsed?.id) {
        return {
          ok: false,
          provider: 'resend',
          error: 'Resend did not return a delivery message ID.',
        };
      }
      return { ok: true, provider: 'resend', messageId: String(parsed.id) };
    } catch (err: any) {
      return {
        ok: false,
        provider: 'resend',
        error: err?.message || 'Network error communicating with Resend API.',
      };
    }
  }

  try {
    const port = Number(cleanEmailEnv('SMTP_PORT') || '587');
    const safePort = Number.isFinite(port) && port > 0 ? port : 587;
    const transporter = nodemailer.createTransport({
      host: cleanEmailEnv('SMTP_HOST'),
      port: safePort,
      secure: cleanEmailEnv('SMTP_SECURE').toLowerCase() === 'true' || safePort === 465,
      auth: {
        user: cleanEmailEnv('SMTP_USER'),
        pass: cleanEmailEnv('SMTP_PASS'),
      },
    });

    await transporter.sendMail({
      from: status.fromAddress,
      to: params.to,
      replyTo: params.replyTo || undefined,
      subject: params.subject,
      html: params.html,
      text: params.text,
    });

    return { ok: true, provider: 'smtp' };
  } catch (err: any) {
    return {
      ok: false,
      provider: 'smtp',
      error: err?.message || 'SMTP email delivery failed.',
    };
  }
}

function renderProgressSteps(activeIndex: number, isProblem: boolean): string {
  if (isProblem) {
    return `
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0 22px 0;background:#1e1b2e;border:1px solid #f59e0b;border-radius:10px;">
        <tr>
          <td style="padding:12px 16px;font-size:12px;font-weight:700;color:#fcd34d;text-align:center;">
            Fulfillment Team Reviewing Order Status
          </td>
        </tr>
      </table>`;
  }

  const steps = ['Confirmed', 'Processing', 'Shipped', 'Delivered'];
  const cells = steps
    .map((label, idx) => {
      const done = idx <= activeIndex;
      const bg = done ? '#06b6d4' : '#1e293b';
      const textColor = done ? '#22d3ee' : '#64748b';
      return `
        <td width="25%" align="center" valign="top" style="padding:0 4px;">
          <div style="height:4px;border-radius:999px;background:${bg};margin-bottom:7px;"></div>
          <span style="font-size:11px;font-weight:${done ? '700' : '500'};color:${textColor};letter-spacing:0.02em;">${label}</span>
        </td>`;
    })
    .join('');

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0 22px 0;">
      <tr>${cells}</tr>
    </table>`;
}

export function buildCustomerOrderEmailContent(
  order: OrderRecord,
  eventType: OrderLifecycleEvent,
  options?: { problemReason?: string }
): { subject: string; html: string; text: string } {
  const safeName = escapeHtml(order.customer_name);
  const safeRef = escapeHtml(order.order_ref);
  const safeProduct = escapeHtml(order.product_name);
  const safeVariant = escapeHtml(order.variant_name || 'Standard Edition');
  const qty = Math.max(1, Number(order.quantity) || 1);
  const hasProductImg = Boolean(
    order.product_image && /^https:\/\//i.test(String(order.product_image).trim())
  );
  const safeProductImage = hasProductImg ? escapeHtml(String(order.product_image).trim()) : '';

  const currency = order.currency || 'NGN';
  const unitUsdStr =
    typeof order.usd_display_price === 'number' && order.usd_display_price > 0
      ? `${formatMoney(order.usd_display_price, 'USD')} USD`
      : null;
  const unitPaidStr = formatMoney(order.unit_price, currency);
  const productPriceDisplay = unitUsdStr
    ? `${unitUsdStr} (${unitPaidStr} ${currency})`
    : `${unitPaidStr} ${currency}`;

  const shippingAmount = Number(order.shipping_cost || 0);
  const shippingDisplay =
    shippingAmount > 0 ? `${formatMoney(shippingAmount, currency)} ${currency}` : 'Free';

  const lineTotalAmount = Number(order.unit_price || 0) * qty;
  const lineTotalDisplay = `${formatMoney(lineTotalAmount, currency)} ${currency}`;
  const subtotalDisplay = lineTotalDisplay;

  const hasUsdDiscount =
    typeof order.original_usd_price === 'number' &&
    typeof order.usd_display_price === 'number' &&
    order.original_usd_price > order.usd_display_price &&
    order.usd_display_price > 0;
  const usdDiscountDisplay = hasUsdDiscount
    ? `-${formatMoney((order.original_usd_price! - order.usd_display_price!) * qty, 'USD')} USD`
    : null;

  const totalPaidDisplay = `${formatMoney(order.total_amount, currency)} ${currency}`;
  const orderDateDisplay = formatOrderDate(order.paid_at || order.created_at);
  const orderStatusDisplay = String(order.status || 'confirmed').toUpperCase();
  const estimatedDeliveryText = '7–14 days, subject to delivery location and logistics';
  const paymentStatusDisplay =
    order.payment_status === 'paid'
      ? `Paid (${order.payment_provider === 'paystack' ? 'Verified via Paystack' : 'Verified'})`
      : 'Pending Verification';

  const addressParts = [
    order.address,
    [order.city, order.state, order.postal_code].filter(Boolean).join(', '),
    order.country,
  ].filter(Boolean);
  const formattedAddressHtml = addressParts.map((line) => escapeHtml(line)).join('<br/>');
  const formattedAddressText = addressParts.join(', ');

  const rawTracking = order.tracking_number ? String(order.tracking_number).trim() : '';
  const trackingNum = rawTracking ? escapeHtml(rawTracking) : '';
  const trackingLink = rawTracking ? buildTrackingUrl(rawTracking, order.tracking_url) : '';
  const carrierRaw = sanitizeCarrierName(order.logistic_name || order.shipping_method);
  const carrierName = carrierRaw ? escapeHtml(carrierRaw) : '';

  const appBase = buildAppBaseUrl();
  const trackOrderPortalLink = `${appBase}/?track=${encodeURIComponent(order.order_ref)}`;
  const supportEmail = getSupportEmail();

  let badgeText = 'ORDER CONFIRMED';
  let badgeBg = '#064e3b';
  let badgeColor = '#6ee7b7';
  let badgeBorder = '#10b981';
  let subject = `Order Confirmed (${order.order_ref}) — Auggie Tech`;
  let preheader = `Payment verified for order ${order.order_ref}.`;
  let heading = 'Payment Confirmed — Order Received';
  let bodyLine = `Hi ${safeName}, thank you for shopping with Auggie Tech. Your payment of <strong>${escapeHtml(
    totalPaidDisplay
  )}</strong> has been verified and your order is now queued for fulfillment.`;
  let ctaLabel = 'Track Your Order';
  let ctaHref = trackOrderPortalLink;
  let stepIndex = 0;

  if (eventType === 'order_processing') {
    badgeText = 'ORDER PROCESSING';
    badgeBg = '#0c4a6e';
    badgeColor = '#7dd3fc';
    badgeBorder = '#0ea5e9';
    subject = `Order Processing (${order.order_ref}) — Auggie Tech`;
    preheader = `Your Auggie Tech order ${order.order_ref} is being prepared for dispatch.`;
    heading = 'Your Order Is Being Prepared';
    bodyLine = `Hi ${safeName}, your order <strong>${safeRef}</strong> is now in fulfillment processing. Our team is inspecting and packaging your items for shipment.`;
    ctaLabel = 'View Order Status';
    ctaHref = trackOrderPortalLink;
    stepIndex = 1;
  } else if (eventType === 'order_shipped') {
    badgeText = 'ORDER SHIPPED';
    badgeBg = '#083344';
    badgeColor = '#67e8f9';
    badgeBorder = '#06b6d4';
    subject = `Your Auggie Tech Order Has Shipped (${order.order_ref})`;
    preheader = rawTracking
      ? `Dispatched! Tracking number: ${rawTracking}.`
      : `Your Auggie Tech order ${order.order_ref} has been dispatched.`;
    heading = 'Your Package Is On The Way';
    bodyLine = rawTracking
      ? `Hi ${safeName}, great news! Your Auggie Tech order <strong>${safeRef}</strong> has shipped${
          carrierName ? ` via <strong>${carrierName}</strong>` : ''
        }. Use the tracking details below to follow your delivery.`
      : `Hi ${safeName}, great news! Your Auggie Tech order <strong>${safeRef}</strong> has been dispatched${
          carrierName ? ` via <strong>${carrierName}</strong>` : ''
        }. Live courier tracking details will appear on your tracking page as soon as the carrier posts the first scan.`;
    ctaLabel = trackingLink ? 'Track Shipment Live' : 'Check Tracking Status';
    ctaHref = trackingLink || trackOrderPortalLink;
    stepIndex = 2;
  } else if (eventType === 'order_delivered') {
    badgeText = 'ORDER DELIVERED';
    badgeBg = '#064e3b';
    badgeColor = '#6ee7b7';
    badgeBorder = '#10b981';
    subject = `Delivered: Auggie Tech Order (${order.order_ref})`;
    preheader = `Your Auggie Tech order ${order.order_ref} has been delivered.`;
    heading = 'Your Order Has Been Delivered';
    bodyLine = `Hi ${safeName}, delivery has been confirmed for your Auggie Tech order <strong>${safeRef}</strong>. Thank you for choosing Auggie Tech!`;
    ctaLabel = 'View Order Receipt';
    ctaHref = trackOrderPortalLink;
    stepIndex = 3;
  } else if (eventType === 'order_problem') {
    badgeText = 'ORDER STATUS UPDATE';
    badgeBg = '#451a03';
    badgeColor = '#fcd34d';
    badgeBorder = '#f59e0b';
    const safeReason = escapeHtml(
      options?.problemReason ||
        'Our fulfillment team noticed an adjustment or cancellation affecting your order and is reviewing it right away.'
    );
    subject = `Important Update Regarding Order ${order.order_ref} — Auggie Tech`;
    preheader = `Status update for Auggie Tech order ${order.order_ref}.`;
    heading = 'Important Order Update';
    bodyLine = `Hi ${safeName}, we wanted to update you on order <strong>${safeRef}</strong>: ${safeReason}`;
    ctaLabel = 'Check Order Status';
    ctaHref = trackOrderPortalLink;
  }

  const shippingLogisticsBlock =
    (eventType === 'order_shipped' || eventType === 'order_delivered') && (carrierName || trackingNum)
      ? `
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;background:#082f49;border:1px solid #0284c7;border-radius:12px;">
          <tr>
            <td style="padding:14px 16px;">
              <div style="font-size:10px;font-weight:700;letter-spacing:0.16em;color:#38bdf8;text-transform:uppercase;margin-bottom:8px;">
                Courier &amp; Tracking Details
              </div>
              ${
                carrierName
                  ? `<div style="font-size:13px;color:#e2e8f0;margin-bottom:4px;"><strong style="color:#94a3b8;">Courier:</strong> ${carrierName}</div>`
                  : ''
              }
              ${
                trackingNum
                  ? `<div style="font-size:13px;color:#e2e8f0;"><strong style="color:#94a3b8;">Tracking Number:</strong> <span style="font-family:'Courier New',monospace;color:#22d3ee;font-weight:700;">${trackingNum}</span></div>`
                  : ''
              }
            </td>
          </tr>
        </table>`
      : '';

  const productRowHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;background:#020617;border:1px solid #1e293b;border-radius:12px;">
      <tr>
        <td style="padding:16px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            <tr>
              ${
                safeProductImage
                  ? `<td width="72" valign="top" style="padding-right:14px;">
                       <img src="${safeProductImage}" alt="${safeProduct}" width="64" height="64" style="display:block;width:64px;height:64px;border-radius:10px;object-fit:cover;border:1px solid #1e293b;background:#0f172a;" />
                     </td>`
                  : ''
              }
              <td valign="top">
                <div style="font-size:14px;font-weight:700;color:#ffffff;line-height:1.35;">${safeProduct}</div>
                <div style="font-size:12px;color:#94a3b8;margin-top:3px;">Variant: ${safeVariant} &bull; Qty: <strong style="color:#e2e8f0;">${qty}</strong></div>
                <div style="font-size:12px;color:#38bdf8;font-family:'Courier New',monospace;margin-top:4px;">Unit Price: ${escapeHtml(
                  productPriceDisplay
                )}</div>
              </td>
              <td align="right" valign="top" style="padding-left:10px;white-space:nowrap;">
                <div style="font-size:10px;color:#64748b;text-transform:uppercase;">Item Total</div>
                <div style="font-size:13px;font-weight:700;color:#34d399;font-family:'Courier New',monospace;margin-top:2px;">${escapeHtml(
                  lineTotalDisplay
                )}</div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>`;

  const supportHtml = supportEmail
    ? `Need assistance with your order? Email our team at <a href="mailto:${escapeHtml(
        supportEmail
      )}" style="color:#22d3ee;text-decoration:none;font-weight:600;">${escapeHtml(
        supportEmail
      )}</a> or use your Order Reference on our <a href="${escapeHtml(
        trackOrderPortalLink
      )}" style="color:#22d3ee;text-decoration:none;font-weight:600;">Track Order</a> page.`
    : `Need assistance with your order? Visit our <a href="${escapeHtml(
        trackOrderPortalLink
      )}" style="color:#22d3ee;text-decoration:none;font-weight:600;">Track My Order</a> portal with your Order Reference (<strong>${safeRef}</strong>) and email address.`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#020617;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#020617;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#0f172a;border:1px solid #1e293b;border-radius:16px;overflow:hidden;">
          <!-- Top Accent Bar -->
          <tr>
            <td style="height:4px;background:linear-gradient(90deg,#06b6d4 0%,#2563eb 100%);font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <!-- Header -->
          <tr>
            <td style="padding:26px 24px 10px 24px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td align="left" valign="middle">
                    <span style="font-size:13px;font-weight:800;letter-spacing:0.24em;color:#22d3ee;text-transform:uppercase;">AUGGIE TECH</span>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:5px 10px;border-radius:999px;background:${badgeBg};border:1px solid ${badgeBorder};color:${badgeColor};font-size:10px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;">
                      ${badgeText}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Main Body -->
          <tr>
            <td style="padding:10px 24px 26px 24px;">
              <h1 style="margin:8px 0 12px 0;font-size:22px;line-height:1.3;font-weight:800;color:#ffffff;">${heading}</h1>
              <p style="margin:0;font-size:14px;line-height:1.65;color:#cbd5e1;">${bodyLine}</p>

              ${renderProgressSteps(stepIndex, eventType === 'order_problem')}

              <!-- Product Block -->
              ${productRowHtml}

              <!-- Order Summary Table -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;background:#020617;border:1px solid #1e293b;border-radius:12px;">
                <tr>
                  <td style="padding:16px;">
                    <div style="font-size:10px;font-weight:700;letter-spacing:0.16em;color:#22d3ee;text-transform:uppercase;margin-bottom:10px;">
                      Order &amp; Payment Summary
                    </div>
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:13px;line-height:1.7;">
                      <tr>
                        <td style="color:#94a3b8;padding:3px 0;">Order Number</td>
                        <td align="right" style="color:#22d3ee;font-family:'Courier New',monospace;font-weight:700;padding:3px 0;">${safeRef}</td>
                      </tr>
                      <tr>
                        <td style="color:#94a3b8;padding:3px 0;">Order Date</td>
                        <td align="right" style="color:#e2e8f0;padding:3px 0;">${escapeHtml(orderDateDisplay)}</td>
                      </tr>
                      <tr>
                        <td style="color:#94a3b8;padding:3px 0;">Order Status</td>
                        <td align="right" style="color:#38bdf8;font-weight:700;padding:3px 0;">${escapeHtml(orderStatusDisplay)}</td>
                      </tr>
                      <tr>
                        <td style="color:#94a3b8;padding:3px 0;">Payment Status</td>
                        <td align="right" style="color:${
                          order.payment_status === 'paid' ? '#34d399' : '#fbbf24'
                        };font-weight:700;padding:3px 0;">${escapeHtml(paymentStatusDisplay)}</td>
                      </tr>
                      <tr>
                        <td style="color:#94a3b8;padding:3px 0;">Subtotal</td>
                        <td align="right" style="color:#e2e8f0;padding:3px 0;">${escapeHtml(subtotalDisplay)}</td>
                      </tr>
                      <tr>
                        <td style="color:#94a3b8;padding:3px 0;">Shipping</td>
                        <td align="right" style="color:#e2e8f0;padding:3px 0;">${escapeHtml(shippingDisplay)}</td>
                      </tr>
                      ${
                        usdDiscountDisplay
                          ? `<tr>
                               <td style="color:#94a3b8;padding:3px 0;">Discount (vs List Price)</td>
                               <td align="right" style="color:#f87171;font-weight:600;padding:3px 0;">${escapeHtml(usdDiscountDisplay)}</td>
                             </tr>`
                          : ''
                      }
                      <tr>
                        <td style="color:#94a3b8;padding:3px 0;">Estimated Delivery</td>
                        <td align="right" style="color:#cbd5e1;padding:3px 0;">${escapeHtml(estimatedDeliveryText)}</td>
                      </tr>
                      <tr>
                        <td style="color:#ffffff;font-weight:700;padding-top:10px;border-top:1px solid #1e293b;">Total Amount Paid</td>
                        <td align="right" style="color:#ffffff;font-family:'Courier New',monospace;font-size:15px;font-weight:800;padding-top:10px;border-top:1px solid #1e293b;">${escapeHtml(
                          totalPaidDisplay
                        )}</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- Courier / Tracking (only when genuinely available) -->
              ${shippingLogisticsBlock}

              <!-- Delivery Address -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;background:#020617;border:1px solid #1e293b;border-radius:12px;">
                <tr>
                  <td style="padding:16px;">
                    <div style="font-size:10px;font-weight:700;letter-spacing:0.16em;color:#22d3ee;text-transform:uppercase;margin-bottom:6px;">
                      Delivery Address
                    </div>
                    <div style="font-size:13px;line-height:1.6;color:#e2e8f0;">
                      <strong style="color:#ffffff;">${safeName}</strong><br/>
                      ${formattedAddressHtml}<br/>
                      <span style="color:#94a3b8;font-family:'Courier New',monospace;">${escapeHtml(order.phone)}</span>
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Primary CTA -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:22px;">
                <tr>
                  <td align="center">
                    <a href="${escapeHtml(
                      ctaHref
                    )}" style="display:inline-block;background:linear-gradient(90deg,#06b6d4 0%,#2563eb 100%);color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;padding:13px 26px;border-radius:10px;letter-spacing:0.03em;">
                      ${escapeHtml(ctaLabel)}
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Customer Support Footer -->
          <tr>
            <td style="background:#020617;border-top:1px solid #1e293b;padding:18px 24px;text-align:center;">
              <p style="margin:0 0 6px 0;font-size:12px;line-height:1.6;color:#94a3b8;">${supportHtml}</p>
              <p style="margin:0;font-size:11px;color:#475569;">&copy; ${new Date().getUTCFullYear()} Auggie Tech. Smarter, Simpler, Better.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines = [
    `AUGGIE TECH — ${badgeText}`,
    '',
    heading,
    '',
    `Customer: ${order.customer_name}`,
    `Order Number: ${order.order_ref}`,
    `Order Date: ${orderDateDisplay}`,
    `Order Status: ${orderStatusDisplay}`,
    `Payment Status: ${paymentStatusDisplay}`,
    `Product: ${order.product_name} (${order.variant_name || 'Standard Edition'})`,
    `Quantity: ${qty}`,
    `Unit Price: ${productPriceDisplay}`,
    `Item Total: ${lineTotalDisplay}`,
    `Subtotal: ${subtotalDisplay}`,
    `Shipping: ${shippingDisplay}`,
    ...(usdDiscountDisplay ? [`Discount (vs List Price): ${usdDiscountDisplay}`] : []),
    `Total Amount Paid: ${totalPaidDisplay}`,
    `Estimated Delivery: ${estimatedDeliveryText}`,
    `Delivery Address: ${formattedAddressText} (${order.phone})`,
  ];
  if ((eventType === 'order_shipped' || eventType === 'order_delivered') && (carrierRaw || rawTracking)) {
    if (carrierRaw) textLines.push(`Courier: ${carrierRaw}`);
    if (rawTracking) textLines.push(`Tracking Number: ${rawTracking}`);
    if (trackingLink) textLines.push(`Track Shipment: ${trackingLink}`);
  }
  textLines.push(`Track Order Portal: ${trackOrderPortalLink}`);
  if (supportEmail) {
    textLines.push(`Customer Support: ${supportEmail}`);
  }

  return { subject, html, text: textLines.join('\n') };
}

export async function sendOrderLifecycleEmail(
  order: OrderRecord,
  eventType: OrderLifecycleEvent,
  options?: { dryRun?: boolean; problemReason?: string }
): Promise<{
  sent: boolean;
  deduplicated: boolean;
  skippedNotConfigured?: boolean;
  dryRun?: boolean;
  provider: string;
  status?: NotificationLogRecord['status'];
  error?: string;
  messageId?: string;
}> {
  if (!order.email || !order.order_ref) {
    return { sent: false, deduplicated: false, provider: 'none', error: 'Missing order email or reference.' };
  }

  const cleanRef = order.order_ref.trim().toUpperCase();
  const lockKey = `${cleanRef}:${eventType}`;
  if (!options?.dryRun) {
    const existingFlight = inFlightOrderEmails.get(lockKey);
    if (existingFlight) {
      return existingFlight;
    }
  }

  const run = (async () => {
    // Re-load authoritative saved order record from Supabase as source of truth
    const savedOrder = options?.dryRun ? order : (await getOrderByRef(cleanRef)) || order;

    if (!savedOrder.email || !isValidEmailAddress(savedOrder.email)) {
      return {
        sent: false,
        deduplicated: false,
        provider: 'none',
        error: 'Order record does not contain a valid customer email address.',
      };
    }

    // Strict stage eligibility checks — never send confirmation without verified payment,
    // and never send shipping/delivery merely because payment succeeded.
    if (eventType === 'order_confirmed' && savedOrder.payment_status !== 'paid') {
      return {
        sent: false,
        deduplicated: false,
        provider: 'none',
        error: 'Order confirmation email can only be sent after successful payment verification.',
      };
    }

    if (
      eventType === 'order_processing' &&
      (savedOrder.payment_status !== 'paid' ||
        !['processing', 'shipped', 'delivered'].includes(String(savedOrder.status).toLowerCase()))
    ) {
      return {
        sent: false,
        deduplicated: false,
        provider: 'none',
        error: 'Processing email requires a paid order whose status is Processing (or later).',
      };
    }

    if (
      eventType === 'order_shipped' &&
      (savedOrder.payment_status !== 'paid' ||
        !['shipped', 'delivered'].includes(String(savedOrder.status).toLowerCase()))
    ) {
      return {
        sent: false,
        deduplicated: false,
        provider: 'none',
        error: 'Shipping email requires a paid order whose status is Shipped (or Delivered).',
      };
    }

    if (
      eventType === 'order_delivered' &&
      (savedOrder.payment_status !== 'paid' || String(savedOrder.status).toLowerCase() !== 'delivered')
    ) {
      return {
        sent: false,
        deduplicated: false,
        provider: 'none',
        error: 'Delivery email requires a paid order genuinely marked as Delivered.',
      };
    }

    const alreadySentInLedger = await hasNotificationBeenSent(savedOrder.order_ref, eventType);
    if (alreadySentInLedger || hasMilestoneTimestamp(savedOrder, eventType)) {
      return { sent: false, deduplicated: true, provider: 'ledger', status: 'sent' as const };
    }

    const { subject, html, text } = buildCustomerOrderEmailContent(savedOrder, eventType, {
      problemReason: options?.problemReason,
    });

    if (options?.dryRun) {
      return {
        sent: true,
        deduplicated: false,
        dryRun: true,
        provider: getEmailProviderStatus().provider,
      };
    }

    const emailStatus = getEmailProviderStatus();
    let domainBlockedReason: string | null = null;
    if (
      emailStatus.configured &&
      emailStatus.provider === 'resend' &&
      !emailStatus.testingMode &&
      !emailStatus.domainWarning
    ) {
      const resendHealth = await verifyResendConnectionAndDomain(false).catch(() => null);
      if (
        resendHealth &&
        (resendHealth.domainState === 'pending' ||
          resendHealth.domainState === 'not_added' ||
          resendHealth.domainState === 'auth_failed')
      ) {
        domainBlockedReason =
          resendHealth.resendError ||
          `Resend custom domain "${emailStatus.senderDomain}" is not verified yet (${resendHealth.domainState}).`;
      }
    }

    if (
      !emailStatus.configured ||
      emailStatus.testingMode ||
      isTestingSenderAddress(emailStatus.fromAddress) ||
      Boolean(emailStatus.domainWarning) ||
      Boolean(domainBlockedReason)
    ) {
      const skipMsg =
        domainBlockedReason ||
        emailStatus.domainWarning ||
        'Customer lifecycle email paused while EMAIL_FROM is set to Resend testing sender (onboarding@resend.dev) or an unverified domain.';
      const now = new Date().toISOString();
      await recordNotificationLog({
        order_ref: savedOrder.order_ref,
        event_type: eventType,
        recipient_email: savedOrder.email,
        provider: emailStatus.provider,
        status: 'skipped_not_configured',
        error_message: skipMsg,
        sent_at: now,
      });
      return {
        sent: false,
        deduplicated: false,
        skippedNotConfigured: true,
        provider: emailStatus.provider,
        status: 'skipped_not_configured' as const,
        error: skipMsg,
      };
    }

    try {
      const result = await sendEmailRaw({
        to: savedOrder.email,
        subject,
        html,
        text,
        replyTo: getSupportEmail(),
      });

      const now = new Date().toISOString();
      const logStatus: NotificationLogRecord['status'] = result.ok
        ? 'sent'
        : result.skippedNotConfigured
          ? 'skipped_not_configured'
          : 'failed';

      await recordNotificationLog({
        order_ref: savedOrder.order_ref,
        event_type: eventType,
        recipient_email: savedOrder.email,
        provider: result.provider,
        status: logStatus,
        error_message: result.ok ? null : result.error || null,
        sent_at: now,
      });

      if (result.ok) {
        if (eventType === 'order_confirmed') {
          await updateOrderRecord(savedOrder.order_ref, { notified_order_confirmed_at: now });
        } else if (eventType === 'order_processing') {
          await updateOrderRecord(savedOrder.order_ref, { notified_processing_at: now });
        } else if (eventType === 'order_shipped') {
          await updateOrderRecord(savedOrder.order_ref, { notified_shipped_at: now });
        } else if (eventType === 'order_delivered') {
          await updateOrderRecord(savedOrder.order_ref, { notified_delivered_at: now });
        } else if (eventType === 'order_problem') {
          await updateOrderRecord(savedOrder.order_ref, { notified_problem_at: now });
        }
      }

      return {
        sent: result.ok,
        deduplicated: false,
        skippedNotConfigured: result.skippedNotConfigured,
        provider: result.provider,
        messageId: result.messageId,
        status: logStatus,
        error: result.error,
      };
    } catch (err: any) {
      const now = new Date().toISOString();
      const errMsg = err?.message || 'Email dispatch failed';
      await recordNotificationLog({
        order_ref: savedOrder.order_ref,
        event_type: eventType,
        recipient_email: savedOrder.email,
        provider: getEmailProviderStatus().provider,
        status: 'failed',
        error_message: errMsg,
        sent_at: now,
      });
      return {
        sent: false,
        deduplicated: false,
        provider: getEmailProviderStatus().provider,
        status: 'failed' as const,
        error: errMsg,
      };
    }
  })();

  if (!options?.dryRun) {
    inFlightOrderEmails.set(lockKey, run);
    run.finally(() => {
      inFlightOrderEmails.delete(lockKey);
    });
  }

  return run;
}

/**
 * Safely sends an administrator alert email ONLY to the verified Resend account owner email
 * configured via RESEND_TEST_EMAIL. Works in Resend testing mode (`onboarding@resend.dev`)
 * as well as production custom-domain mode, without ever emailing arbitrary recipients.
 */
export async function sendAdminAlertEmail(params: {
  subject: string;
  heading: string;
  summary: string;
  details?: Array<{ label: string; value: string }>;
}): Promise<{
  sent: boolean;
  to?: string;
  provider: string;
  error?: string;
}> {
  const status = getEmailProviderStatus();
  if (!status.configured) {
    return {
      sent: false,
      provider: status.provider,
      error: 'Email service is not configured.',
    };
  }

  const verifiedOwnerEmail = getAdminAlertEmail();
  if (!verifiedOwnerEmail) {
    return {
      sent: false,
      provider: status.provider,
      error: 'RESEND_TEST_EMAIL is not configured with a valid email address.',
    };
  }

  const detailRows = (params.details || [])
    .map(
      (d) =>
        `<div><strong>${escapeHtml(d.label)}:</strong> ${escapeHtml(d.value)}</div>`
    )
    .join('');

  const detailText = (params.details || [])
    .map((d) => `${d.label}: ${d.value}`)
    .join('\n');

  try {
    const res = await sendEmailRaw({
      to: verifiedOwnerEmail,
      subject: params.subject,
      html: `<div style="font-family:system-ui,-apple-system,sans-serif;background:#020617;color:#e2e8f0;padding:24px;">
        <div style="max-width:560px;margin:0 auto;background:#0f172a;border:1px solid rgba(34,211,238,0.3);border-radius:14px;padding:24px;">
          <p style="margin:0 0 8px;font-size:11px;letter-spacing:0.25em;color:#22d3ee;font-weight:700;">AUGGIE TECH ADMIN ALERT</p>
          <h2 style="margin:0 0 12px;color:#ffffff;">${escapeHtml(params.heading)}</h2>
          <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#cbd5e1;">${escapeHtml(params.summary)}</p>
          ${
            detailRows
              ? `<div style="background:#020617;border:1px solid #1e293b;border-radius:10px;padding:14px;font-size:13px;line-height:1.7;">${detailRows}</div>`
              : ''
          }
        </div>
      </div>`,
      text: `${params.heading}\n\n${params.summary}${detailText ? `\n\n${detailText}` : ''}`,
    });

    return {
      sent: res.ok,
      to: verifiedOwnerEmail,
      provider: res.provider,
      error: res.error,
    };
  } catch (err: any) {
    return {
      sent: false,
      provider: status.provider,
      error: err?.message || 'Admin alert email failed.',
    };
  }
}

/**
 * Safely sends a test email ONLY to the verified Resend account owner email
 * configured via RESEND_TEST_EMAIL. Never accepts arbitrary customer recipients.
 */
export async function sendResendTestEmail(): Promise<{
  sent: boolean;
  to?: string;
  from?: string;
  provider: string;
  messageId?: string;
  error?: string;
}> {
  const status = getEmailProviderStatus();
  if (!status.configured) {
    return {
      sent: false,
      provider: status.provider,
      error:
        status.domainWarning ||
        'Email service (RESEND_API_KEY and EMAIL_FROM) is not configured.',
    };
  }

  const verifiedOwnerEmail = getAdminAlertEmail();
  if (!verifiedOwnerEmail) {
    return {
      sent: false,
      provider: status.provider,
      error:
        'Neither ADMIN_ALERT_EMAIL nor RESEND_TEST_EMAIL is configured with a valid email address.',
    };
  }

  const appUrl = buildAppBaseUrl() || 'https://auggietech.vercel.app';
  const supportEmail = getSupportEmail();
  const result = await sendEmailRaw({
    to: verifiedOwnerEmail,
    replyTo: supportEmail,
    subject: 'Auggie Tech — Resend Email Configuration Test',
    html: `<div style="font-family:system-ui,-apple-system,sans-serif;background:#020617;color:#e2e8f0;padding:24px;">
      <div style="max-width:520px;margin:0 auto;background:#0f172a;border:1px solid rgba(34,211,238,0.3);border-radius:14px;padding:24px;">
        <p style="margin:0 0 8px;font-size:11px;letter-spacing:0.25em;color:#22d3ee;font-weight:700;">AUGGIE TECH</p>
        <h2 style="margin:0 0 12px;color:#ffffff;">Resend Test Email Successful</h2>
        <p style="margin:0 0 12px;font-size:14px;color:#cbd5e1;">Your Auggie Tech backend email integration is working cleanly using <code>${escapeHtml(status.fromAddress)}</code>.</p>
        <p style="margin:0 0 6px;font-size:12px;color:#94a3b8;">Support Contact: ${escapeHtml(supportEmail || 'Not configured')}</p>
        <p style="margin:0;font-size:12px;color:#94a3b8;">Storefront URL: ${escapeHtml(appUrl)}</p>
      </div>
    </div>`,
    text: `Auggie Tech Resend Test Email\n\nSender: ${status.fromAddress}\nSupport Contact: ${supportEmail || 'Not configured'}\nStorefront: ${appUrl}`,
  });

  return {
    sent: result.ok,
    to: verifiedOwnerEmail,
    from: status.fromAddress,
    provider: result.provider,
    messageId: result.messageId,
    error: result.error,
  };
}
