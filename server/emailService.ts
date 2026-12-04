import nodemailer from 'nodemailer';
import {
  OrderRecord,
  NotificationLogRecord,
  hasNotificationBeenSent,
  recordNotificationLog,
  updateOrderRecord,
} from './store.js';

/**
 * Server-Side Customer Notification Service
 *
 * Supports Resend HTTPS API (RESEND_API_KEY) and SMTP via Nodemailer (SMTP_HOST, SMTP_USER, SMTP_PASS).
 * Prevents duplicate emails using the order_notifications ledger.
 */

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

export function getEmailProviderStatus(): {
  configured: boolean;
  provider: 'resend' | 'smtp' | 'none';
  fromAddress: string;
  testingMode: boolean;
  domainWarning: string | null;
} {
  const fromAddress = (process.env.EMAIL_FROM || '').trim().replace(/^["']|["']$/g, '');
  const senderEmail = extractSenderEmail(fromAddress);
  const validSender = Boolean(senderEmail && isValidEmailAddress(senderEmail));
  const freeEmailDomain = /@(gmail\.com|yahoo\.com|hotmail\.com|outlook\.com|icloud\.com)\b/i.test(
    senderEmail
  );
  const vercelAppDomain = /\.vercel\.app$/i.test(senderEmail);
  const testingMode = Boolean(senderEmail && isTestingSenderAddress(senderEmail));

  if (process.env.RESEND_API_KEY?.trim()) {
    if (!fromAddress || !validSender) {
      return {
        configured: false,
        provider: 'resend',
        fromAddress,
        testingMode: false,
        domainWarning: !fromAddress
          ? 'EMAIL_FROM is not configured. Set EMAIL_FROM in your server environment variables.'
          : 'EMAIL_FROM is malformed. Use "onboarding@resend.dev" for testing or "Auggie Tech <orders@yourdomain.com>" once verified.',
      };
    }
    return {
      configured: true,
      provider: 'resend',
      fromAddress,
      testingMode,
      domainWarning: testingMode
        ? 'Resend testing sender (onboarding@resend.dev) active. Customer order/shipping emails are paused; test & admin alerts deliver only to your verified Resend account email.'
        : vercelAppDomain
          ? 'EMAIL_FROM uses a vercel.app hostname, which cannot be verified as a Resend sending domain. Use onboarding@resend.dev for testing or a custom domain you own.'
          : freeEmailDomain
            ? 'EMAIL_FROM uses a free webmail domain. Resend requires a verified custom domain (or onboarding@resend.dev for test delivery to your account email).'
            : null,
    };
  }
  if (process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim()) {
    if (!fromAddress || !validSender) {
      return {
        configured: false,
        provider: 'smtp',
        fromAddress,
        testingMode: false,
        domainWarning: !fromAddress
          ? 'EMAIL_FROM is not configured. Set EMAIL_FROM in your server environment variables.'
          : 'EMAIL_FROM is malformed. Use a valid sender address or "Auggie Tech <orders@yourdomain.com>".',
      };
    }
    const isResendSmtp = /resend\.com/i.test(process.env.SMTP_HOST);
    return {
      configured: true,
      provider: 'smtp',
      fromAddress,
      testingMode: isResendSmtp && testingMode,
      domainWarning:
        isResendSmtp && testingMode
          ? 'Resend testing sender (onboarding@resend.dev) active. Customer order/shipping emails are paused.'
          : isResendSmtp && vercelAppDomain
            ? 'EMAIL_FROM uses a vercel.app hostname, which cannot be verified in Resend. Use onboarding@resend.dev or a verified custom domain.'
            : isResendSmtp && freeEmailDomain
              ? 'EMAIL_FROM uses a free webmail domain with Resend SMTP. Verify a custom domain in Resend to deliver emails to customers.'
              : null,
    };
  }
  return { configured: false, provider: 'none', fromAddress, testingMode: false, domainWarning: null };
}

function escapeHtml(value: string): string {
  return value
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
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function buildTrackingUrl(trackingNumber?: string | null, existingUrl?: string | null): string {
  if (existingUrl && existingUrl.startsWith('https://')) return existingUrl;
  if (!trackingNumber) return '';
  return `https://t.17track.net/en#nums=${encodeURIComponent(trackingNumber.trim())}`;
}

async function sendEmailRaw(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<{ ok: boolean; provider: string; skippedNotConfigured?: boolean; error?: string }> {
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
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
        },
        body: JSON.stringify({
          from: status.fromAddress,
          to: [params.to],
          subject: params.subject,
          html: params.html,
          text: params.text,
        }),
        signal: AbortSignal.timeout(10000),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        return { ok: false, provider: 'resend', error: `Resend HTTP ${res.status}: ${errBody}` };
      }
      return { ok: true, provider: 'resend' };
    } catch (err: any) {
      return {
        ok: false,
        provider: 'resend',
        error: err?.message || 'Network error communicating with Resend API.',
      };
    }
  }

  // SMTP transport via Nodemailer
  try {
    const port = Number(process.env.SMTP_PORT) || 587;
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST!.trim(),
      port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER!.trim(),
        pass: process.env.SMTP_PASS!.trim(),
      },
    });

    await transporter.sendMail({
      from: status.fromAddress,
      to: params.to,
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

function buildAppBaseUrl(): string {
  const configured = (process.env.APP_URL || '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
  return configured || 'https://auggietech.vercel.app';
}

export async function sendOrderLifecycleEmail(
  order: OrderRecord,
  eventType: NotificationLogRecord['event_type'],
  options?: { dryRun?: boolean; problemReason?: string }
): Promise<{
  sent: boolean;
  deduplicated: boolean;
  skippedNotConfigured?: boolean;
  dryRun?: boolean;
  provider: string;
  error?: string;
}> {
  if (!order.email || !order.order_ref) {
    return { sent: false, deduplicated: false, provider: 'none', error: 'Missing order email or reference.' };
  }

  // Enforce strict truth checks before sending lifecycle notifications
  if ((eventType === 'order_confirmed' || eventType === 'order_processing') && order.payment_status !== 'paid') {
    return {
      sent: false,
      deduplicated: false,
      provider: 'none',
      error: 'Order lifecycle email is only sent after successful payment confirmation.',
    };
  }

  if (eventType === 'order_shipped' && !order.tracking_number) {
    return {
      sent: false,
      deduplicated: false,
      provider: 'none',
      error: 'Cannot send shipping confirmation before CJ confirms a real tracking number.',
    };
  }

  if (eventType === 'order_delivered' && order.status !== 'delivered') {
    return {
      sent: false,
      deduplicated: false,
      provider: 'none',
      error: 'Cannot send delivery confirmation before CJ confirms delivery.',
    };
  }

  const alreadySent = await hasNotificationBeenSent(order.order_ref, eventType);
  if (alreadySent) {
    return { sent: false, deduplicated: true, provider: 'ledger' };
  }

  const safeName = escapeHtml(order.customer_name);
  const safeRef = escapeHtml(order.order_ref);
  const safeProduct = escapeHtml(order.product_name);
  const safeVariant = escapeHtml(order.variant_name || 'Standard Edition');
  const displayAmount =
    typeof order.usd_display_price === 'number' && order.usd_display_price > 0
      ? `${formatMoney(order.usd_display_price * order.quantity, 'USD')} (${formatMoney(order.total_amount, order.currency || 'NGN')})`
      : formatMoney(order.total_amount, order.currency || 'NGN');
  const safeTotal = escapeHtml(displayAmount);
  const trackingNum = order.tracking_number ? escapeHtml(order.tracking_number) : '';
  const trackingLink = buildTrackingUrl(order.tracking_number, order.tracking_url);
  const cleanCarrier = (order.logistic_name || 'Express Courier')
    .replace(/cjp\w*\s*postal/i, 'International Tracked Postal')
    .replace(/cjp\w*\s*liquid/i, 'Standard Tracked Express')
    .replace(/cj\s*packet|cjpacket/gi, 'Express Tracked')
    .replace(/\bcj(?:dropshipping)?\b/gi, 'Express')
    .trim();
  const carrierName = escapeHtml(cleanCarrier);
  const appBase = buildAppBaseUrl();
  const trackOrderPortalLink = appBase ? `${appBase}/?track=${encodeURIComponent(order.order_ref)}` : '';

  let subject = '';
  let heading = '';
  let bodyLine = '';
  let ctaBlock = '';

  if (eventType === 'order_confirmed') {
    subject = `Order Confirmed (${order.order_ref}) — Auggie Tech`;
    heading = 'Payment Confirmed — Order Received';
    bodyLine = `Hi ${safeName}, thank you for your order with Auggie Tech. Your payment of <strong>${safeTotal}</strong> has been confirmed and your order is queued for fulfillment.`;
    ctaBlock = trackOrderPortalLink
      ? `<p style="margin:24px 0;"><a href="${escapeHtml(trackOrderPortalLink)}" style="background:#06b6d4;color:#020617;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:700;">Track Your Order</a></p>`
      : '';
  } else if (eventType === 'order_processing') {
    subject = `Order Processing (${order.order_ref}) — Auggie Tech`;
    heading = 'Your Order Is Being Prepared';
    bodyLine = `Hi ${safeName}, your Auggie Tech order <strong>${safeRef}</strong> is now in fulfillment processing and being prepared for dispatch via <strong>${carrierName}</strong>.`;
    ctaBlock = trackOrderPortalLink
      ? `<p style="margin:24px 0;"><a href="${escapeHtml(trackOrderPortalLink)}" style="background:#06b6d4;color:#020617;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:700;">View Live Status</a></p>`
      : '';
  } else if (eventType === 'order_shipped') {
    subject = `Your Auggie Tech Order Has Shipped (${order.order_ref})`;
    heading = 'Your Package Is On The Way';
    bodyLine = `Hi ${safeName}, great news! Your Auggie Tech order has been dispatched via <strong>${carrierName}</strong>.<br/><br/>Tracking Number: <strong style="font-family:monospace;color:#22d3ee;">${trackingNum}</strong>`;
    ctaBlock = trackingLink
      ? `<p style="margin:24px 0;"><a href="${escapeHtml(trackingLink)}" style="background:#06b6d4;color:#020617;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:700;">Track Shipment</a></p>`
      : '';
  } else if (eventType === 'order_problem') {
    const safeReason = escapeHtml(
      options?.problemReason ||
        'Our fulfillment team noticed a delay or adjustment needed on your order and is reviewing it right away.'
    );
    subject = `Update Regarding Your Order (${order.order_ref}) — Auggie Tech`;
    heading = 'Important Order Status Update';
    bodyLine = `Hi ${safeName}, we wanted to keep you updated regarding order <strong>${safeRef}</strong>: ${safeReason}`;
    ctaBlock = trackOrderPortalLink
      ? `<p style="margin:24px 0;"><a href="${escapeHtml(trackOrderPortalLink)}" style="background:#06b6d4;color:#020617;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:700;">Check Order Status</a></p>`
      : '';
  } else {
    subject = `Delivered: Auggie Tech Order (${order.order_ref})`;
    heading = 'Your Order Has Been Delivered';
    bodyLine = `Hi ${safeName}, our logistics partner confirmed that your Auggie Tech order <strong>${safeRef}</strong> has been delivered. Thank you for choosing Auggie Tech!`;
  }

  const html = `
  <div style="font-family:system-ui,-apple-system,sans-serif;background:#020617;color:#e2e8f0;padding:32px 20px;">
    <div style="max-width:560px;margin:0 auto;background:#0f172a;border:1px solid rgba(34,211,238,0.3);border-radius:16px;padding:28px;">
      <p style="margin:0 0 8px;font-size:11px;letter-spacing:0.25em;color:#22d3ee;font-weight:700;">AUGGIE TECH</p>
      <h1 style="margin:0 0 16px;font-size:22px;color:#ffffff;">${heading}</h1>
      <p style="margin:0 0 18px;line-height:1.6;font-size:14px;color:#cbd5e1;">${bodyLine}</p>
      <div style="background:#020617;border:1px solid #1e293b;border-radius:12px;padding:16px;font-size:13px;line-height:1.7;">
        <div><strong>Order Reference:</strong> <span style="font-family:monospace;color:#22d3ee;">${safeRef}</span></div>
        <div><strong>Product:</strong> ${safeProduct} (${safeVariant})</div>
        <div><strong>Quantity:</strong> ${Number(order.quantity)}</div>
        <div><strong>Total:</strong> ${safeTotal}</div>
      </div>
      ${ctaBlock}
      <p style="margin:20px 0 0;font-size:12px;color:#64748b;">Keep your Order Reference (${safeRef}) and email to check live progress anytime on Auggie Tech Track My Order.</p>
    </div>
  </div>`;

  const text = `${heading}\n\nOrder Reference: ${order.order_ref}\nProduct: ${order.product_name} (${order.variant_name || 'Standard'}) x${order.quantity}\nTotal: ${displayAmount}${
    order.tracking_number ? `\nTracking Number: ${order.tracking_number}\nTrack Link: ${trackingLink}` : ''
  }`;

  if (options?.dryRun) {
    return { sent: true, deduplicated: false, dryRun: true, provider: getEmailProviderStatus().provider };
  }

  const emailStatus = getEmailProviderStatus();
  if (
    !emailStatus.configured ||
    emailStatus.testingMode ||
    isTestingSenderAddress(emailStatus.fromAddress) ||
    Boolean(emailStatus.domainWarning)
  ) {
    const skipMsg =
      emailStatus.domainWarning ||
      'Customer lifecycle email paused while EMAIL_FROM is set to Resend testing sender (onboarding@resend.dev) or an unverified domain.';
    const now = new Date().toISOString();
    await recordNotificationLog({
      order_ref: order.order_ref,
      event_type: eventType,
      recipient_email: order.email,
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
      error: skipMsg,
    };
  }

  try {
    const result = await sendEmailRaw({
      to: order.email,
      subject,
      html,
      text,
    });

    const now = new Date().toISOString();
    const logStatus: NotificationLogRecord['status'] = result.ok
      ? 'sent'
      : result.skippedNotConfigured
      ? 'skipped_not_configured'
      : 'failed';

    await recordNotificationLog({
      order_ref: order.order_ref,
      event_type: eventType,
      recipient_email: order.email,
      provider: result.provider,
      status: logStatus,
      error_message: result.error || null,
      sent_at: now,
    });

    if (result.ok) {
      if (eventType === 'order_confirmed') {
        await updateOrderRecord(order.order_ref, { notified_order_confirmed_at: now });
      } else if (eventType === 'order_processing') {
        await updateOrderRecord(order.order_ref, { notified_processing_at: now });
      } else if (eventType === 'order_shipped') {
        await updateOrderRecord(order.order_ref, { notified_shipped_at: now });
      } else if (eventType === 'order_delivered') {
        await updateOrderRecord(order.order_ref, { notified_delivered_at: now });
      } else if (eventType === 'order_problem') {
        await updateOrderRecord(order.order_ref, { notified_problem_at: now });
      }
    }

    return {
      sent: result.ok,
      deduplicated: false,
      skippedNotConfigured: result.skippedNotConfigured,
      provider: result.provider,
      error: result.error,
    };
  } catch (err: any) {
    const now = new Date().toISOString();
    await recordNotificationLog({
      order_ref: order.order_ref,
      event_type: eventType,
      recipient_email: order.email,
      provider: getEmailProviderStatus().provider,
      status: 'failed',
      error_message: err?.message || 'Email dispatch error',
      sent_at: now,
    });
    return {
      sent: false,
      deduplicated: false,
      provider: getEmailProviderStatus().provider,
      error: err?.message || 'Email dispatch failed',
    };
  }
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

  const verifiedOwnerEmail = (process.env.RESEND_TEST_EMAIL || '')
    .trim()
    .replace(/^["']|["']$/g, '');
  if (!verifiedOwnerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifiedOwnerEmail)) {
    return {
      sent: false,
      provider: status.provider,
      error: 'RESEND_TEST_EMAIL is not configured.',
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

  const verifiedOwnerEmail = (process.env.RESEND_TEST_EMAIL || '')
    .trim()
    .replace(/^["']|["']$/g, '');
  if (!verifiedOwnerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifiedOwnerEmail)) {
    return {
      sent: false,
      provider: status.provider,
      error:
        'RESEND_TEST_EMAIL is not configured. Set RESEND_TEST_EMAIL to your verified Resend account email address.',
    };
  }

  const appUrl = buildAppBaseUrl() || 'https://auggietech.vercel.app';
  const result = await sendEmailRaw({
    to: verifiedOwnerEmail,
    subject: 'Auggie Tech — Resend Email Configuration Test',
    html: `<div style="font-family:system-ui,-apple-system,sans-serif;background:#020617;color:#e2e8f0;padding:24px;">
      <div style="max-width:520px;margin:0 auto;background:#0f172a;border:1px solid rgba(34,211,238,0.3);border-radius:14px;padding:24px;">
        <p style="margin:0 0 8px;font-size:11px;letter-spacing:0.25em;color:#22d3ee;font-weight:700;">AUGGIE TECH</p>
        <h2 style="margin:0 0 12px;color:#ffffff;">Resend Test Email Successful</h2>
        <p style="margin:0 0 12px;font-size:14px;color:#cbd5e1;">Your Auggie Tech backend email integration is working cleanly using <code>${escapeHtml(status.fromAddress)}</code>.</p>
        <p style="margin:0;font-size:12px;color:#94a3b8;">Storefront URL: ${escapeHtml(appUrl)}</p>
      </div>
    </div>`,
    text: `Auggie Tech Resend Test Email\n\nSender: ${status.fromAddress}\nStorefront: ${appUrl}`,
  });

  return {
    sent: result.ok,
    to: verifiedOwnerEmail,
    from: status.fromAddress,
    provider: result.provider,
    error: result.error,
  };
}
