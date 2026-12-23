import nodemailer from 'nodemailer';
import { getSupabaseAdmin, OrderRecord, recordNotificationLog, hasNotificationBeenSent } from './store.js';

export type EmailTemplateId =
  | 'order_confirmation'
  | 'payment_confirmation'
  | 'customer_welcome'
  | 'order_dispatch'
  | 'order_delivery'
  | 'password_recovery';

export type EmailTaskStatus =
  | 'pending'
  | 'processing'
  | 'sent'
  | 'simulated'
  | 'failed'
  | 'retry_scheduled';

export interface EmailTaskRecord {
  id: string;
  recipient: string;
  subject: string;
  template_id: EmailTemplateId;
  order_ref: string | null;
  status: EmailTaskStatus;
  attempt_count: number;
  max_attempts: number;
  last_error: string | null;
  payload: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  sent_at: string | null;
}

export interface AutomationLogRecord {
  id: string;
  event_type: string;
  description: string;
  order_ref: string | null;
  status: 'success' | 'warning' | 'error';
  created_at: string;
}

export interface DevMailboxRecord {
  id: string;
  recipient: string;
  subject: string;
  template_id: string;
  order_ref: string | null;
  html_content: string;
  text_content: string;
  status: 'simulated_not_delivered' | 'smtp_sent';
  created_at: string;
}

// In-memory fallback state for zero-budget development mode when Supabase is not configured
const inMemoryEmailTasks: EmailTaskRecord[] = [];
const inMemoryAutomationLogs: AutomationLogRecord[] = [];
const inMemoryDevMailbox: DevMailboxRecord[] = [];

function cleanEnv(name: string): string {
  return (process.env[name] || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[\r\n]+/g, '')
    .trim();
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function extractSenderEmail(fromAddress: string): string {
  const match = fromAddress.match(/<([^<>]+)>/);
  return (match ? match[1] : fromAddress).trim();
}

function isValidSenderEmail(fromAddress: string): boolean {
  const email = extractSenderEmail(fromAddress);
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email)) return false;
  const domain = (email.split('@')[1] || '').toLowerCase();
  return !['yourdomain.com', 'your-domain.com', 'placeholder.com'].includes(domain);
}

export function getSmtpFromAddress(): string {
  return cleanEnv('SMTP_FROM') || cleanEnv('EMAIL_FROM');
}

export function isSmpConfigured(): boolean {
  const host = cleanEnv('SMTP_HOST');
  const user = cleanEnv('SMTP_USER');
  const pass = cleanEnv('SMTP_PASS');
  const from = getSmtpFromAddress();
  return Boolean(host && user && pass && from && isValidSenderEmail(from));
}

export function getSmtpConfigSummary() {
  const host = cleanEnv('SMTP_HOST');
  const port = Number(cleanEnv('SMTP_PORT') || '587');
  const user = cleanEnv('SMTP_USER');
  const from = getSmtpFromAddress();
  const configured = isSmpConfigured();
  return {
    configured,
    host: host || 'Not Configured',
    port: Number.isFinite(port) && port > 0 ? port : 587,
    secure: cleanEnv('SMTP_SECURE') === 'true' || port === 465,
    user: user ? `${user.slice(0, 3)}****` : 'Not Configured',
    fromAddress: from || 'Not Configured',
    deliveryMode: configured ? 'smtp' : 'simulated',
    mode: configured ? 'production_smtp' : 'zero_budget_dev_mailbox_simulation',
  };
}

export async function logAutomationEvent(
  eventType: string,
  description: string,
  orderRef: string | null = null,
  status: 'success' | 'warning' | 'error' = 'success'
): Promise<AutomationLogRecord> {
  const record: AutomationLogRecord = {
    id: `autlog-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    event_type: eventType,
    description,
    order_ref: orderRef,
    status,
    created_at: new Date().toISOString(),
  };

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      await sb.from('automation_logs').insert([record]);
    } catch (err) {
      console.warn('Failed to insert automation log into Supabase:', err);
    }
  }
  inMemoryAutomationLogs.unshift(record);
  if (inMemoryAutomationLogs.length > 500) {
    inMemoryAutomationLogs.pop();
  }
  return record;
}

export async function getAutomationStats() {
  const sb = getSupabaseAdmin();
  let tasks: EmailTaskRecord[] = inMemoryEmailTasks;
  let logs: AutomationLogRecord[] = inMemoryAutomationLogs;
  let mailbox: DevMailboxRecord[] = inMemoryDevMailbox;
  let storageSource: 'supabase' | 'local_fallback' = 'local_fallback';

  if (sb) {
    try {
      const [tRes, lRes, mRes] = await Promise.all([
        sb.from('email_tasks').select('*').order('created_at', { ascending: false }).limit(200),
        sb.from('automation_logs').select('*').order('created_at', { ascending: false }).limit(200),
        sb.from('dev_mailbox').select('*').order('created_at', { ascending: false }).limit(200),
      ]);
      if (!tRes.error && tRes.data) tasks = tRes.data;
      if (!lRes.error && lRes.data) logs = lRes.data;
      if (!mRes.error && mRes.data) mailbox = mRes.data;
      if (!tRes.error || !lRes.error || !mRes.error) {
        storageSource = 'supabase';
      }
    } catch (err) {
      console.warn('Failed fetching automation stats from Supabase, using memory cache:', err);
    }
  }

  const totalEvents = logs.length;
  const retryScheduled = tasks.filter((t) => t.status === 'retry_scheduled').length;
  const totalQueued = tasks.filter((t) => t.status === 'pending' || t.status === 'retry_scheduled').length;
  const successfullyDelivered = tasks.filter((t) => t.status === 'sent').length;
  const simulatedTasks = tasks.filter((t) => t.status === 'simulated').length;
  const pending = tasks.filter((t) => t.status === 'pending').length;
  const failed = tasks.filter((t) => t.status === 'failed').length;
  const simulatedCount = mailbox.filter((m) => m.status === 'simulated_not_delivered').length;
  const smtpConfigured = isSmpConfigured();

  return {
    totalEvents,
    totalQueued,
    retryScheduled,
    successfullyDelivered,
    simulatedTasks,
    pending,
    failed,
    simulatedCount,
    storageSource,
    deliveryMode: smtpConfigured ? 'smtp' : 'simulated',
    smtpConfigured,
    smtpSummary: getSmtpConfigSummary(),
    recentLogs: logs.slice(0, 50),
    recentTasks: tasks.slice(0, 50),
    recentMailbox: mailbox.slice(0, 30),
  };
}

export interface EmailOrderItem {
  productName: string;
  variantName?: string | null;
  productImage?: string | null;
  quantity: number;
  unitPrice: number | string;
  lineTotal: number | string;
}

export interface EmailRenderData {
  customerName?: string;
  orderNumber?: string;
  orderRef?: string;
  productName?: string;
  variantName?: string | null;
  productImage?: string | null;
  quantity?: number;
  unitPrice?: number | string;
  subtotal?: number | string;
  shippingFee?: number | string;
  discount?: number | string;
  amountPaid?: string | number;
  currency?: string;
  paymentStatus?: string;
  orderStatus?: string;
  estimatedDelivery?: string;
  supportEmail?: string | null;
  paymentReference?: string;
  items?: EmailOrderItem[];
  carrierName?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  address?: string;
  city?: string;
  country?: string;
  resetLink?: string;
}

function isValidHttpsUrl(url: unknown): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeSafeHref(url: unknown): string {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function mapTemplateToNotificationEvent(
  templateId: EmailTemplateId
): 'order_confirmed' | 'order_shipped' | 'order_delivered' | null {
  if (templateId === 'order_confirmation' || templateId === 'payment_confirmation') {
    return 'order_confirmed';
  }
  if (templateId === 'order_dispatch') return 'order_shipped';
  if (templateId === 'order_delivery') return 'order_delivered';
  return null;
}

function formatMoneyString(value: number | string | undefined | null, defaultCurrency: string): string {
  if (value === undefined || value === null || value === '') {
    return defaultCurrency === 'NGN' ? `0 ${defaultCurrency}` : `0.00 ${defaultCurrency}`;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^[a-zA-Z\s]+$/.test(trimmed)) return trimmed;
    if (
      trimmed.includes(defaultCurrency) ||
      trimmed.includes('$') ||
      trimmed.includes('₦') ||
      trimmed.includes('NGN') ||
      trimmed.includes('USD')
    ) {
      return trimmed;
    }
    const parsed = parseFloat(trimmed.replace(/[^0-9.-]/g, ''));
    if (!isNaN(parsed)) {
      const isWhole = parsed % 1 === 0;
      const decimals = defaultCurrency === 'NGN' ? (isWhole ? 0 : 2) : 2;
      const formatted = parsed.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: 2,
      });
      return `${formatted} ${defaultCurrency}`;
    }
    return `${trimmed} ${defaultCurrency}`;
  }
  const isWhole = value % 1 === 0;
  const decimals = defaultCurrency === 'NGN' ? (isWhole ? 0 : 2) : 2;
  const formatted = value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: 2,
  });
  return `${formatted} ${defaultCurrency}`;
}

export function renderEmailTemplate(
  templateId: EmailTemplateId,
  data: EmailRenderData
): { subject: string; html: string; text: string } {
  const name = escapeHtml(data.customerName || 'Valued Customer');
  const rawCustomerName = data.customerName || 'Valued Customer';
  const orderNumber = escapeHtml(data.orderNumber || data.orderRef || 'AUG-PENDING');
  const rawOrderNumber = data.orderNumber || data.orderRef || 'AUG-PENDING';
  const ref = escapeHtml(data.orderRef || data.orderNumber || 'AUG-PENDING');
  const currency = escapeHtml(data.currency || 'USD');
  const status = escapeHtml(data.paymentStatus || 'Paid');
  const rawStatus = data.paymentStatus || 'Paid';
  const orderStatusText = data.orderStatus || 'Confirmed';
  const orderStatusEscaped = escapeHtml(orderStatusText);
  const estimatedDeliveryText =
    data.estimatedDelivery ||
    '7–14 days, subject to delivery location and logistics.';
  const supportEmailRaw =
    typeof data.supportEmail === 'string' &&
    /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(data.supportEmail.trim())
      ? data.supportEmail.trim()
      : null;
  const payRef = escapeHtml(data.paymentReference || 'N/A');
  const rawPayRef = data.paymentReference || 'N/A';
  const carrier = escapeHtml(data.carrierName || 'Express Courier');
  const trackingNum = escapeHtml(data.trackingNumber || 'Pending dispatch');
  const safeTrackingUrl = sanitizeSafeHref(data.trackingUrl);
  const trackingUrl = safeTrackingUrl ? escapeHtml(safeTrackingUrl) : '';
  const safeResetLink = sanitizeSafeHref(data.resetLink);
  const address = escapeHtml(data.address || 'Delivery Address');
  const rawAddress = data.address || 'Delivery Address';
  const city = escapeHtml(data.city || 'City');
  const rawCity = data.city || 'City';
  const country = escapeHtml(data.country || 'Nigeria');
  const rawCountry = data.country || 'Nigeria';

  // Normalize order items
  const rawItems: EmailOrderItem[] =
    Array.isArray(data.items) && data.items.length > 0
      ? data.items
      : [
          {
            productName: data.productName || 'Auggie Tech Product',
            variantName: data.variantName || null,
            productImage: data.productImage || null,
            quantity: Number(data.quantity || 1),
            unitPrice: data.unitPrice !== undefined ? data.unitPrice : data.amountPaid || '0.00',
            lineTotal: data.amountPaid || '0.00',
          },
        ];

  const processedItems = rawItems.map((item) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const hasValidImage = isValidHttpsUrl(item.productImage);
    const unitPriceFormatted = formatMoneyString(item.unitPrice, data.currency || 'USD');
    const lineTotalFormatted = formatMoneyString(
      item.lineTotal !== undefined
        ? item.lineTotal
        : typeof item.unitPrice === 'number'
        ? item.unitPrice * qty
        : item.unitPrice,
      data.currency || 'USD'
    );
    return {
      productName: item.productName || 'Auggie Tech Product',
      variantName: item.variantName || null,
      productImage: hasValidImage ? String(item.productImage).trim() : null,
      hasValidImage,
      quantity: qty,
      unitPriceFormatted,
      lineTotalFormatted,
    };
  });

  const totalQuantity =
    data.quantity !== undefined
      ? Number(data.quantity)
      : processedItems.reduce((sum, it) => sum + it.quantity, 0);

  let summaryProductName = '';
  if (data.productName && (!data.items || data.items.length <= 1)) {
    summaryProductName = data.productName;
  } else if (processedItems.length === 1) {
    summaryProductName = processedItems[0].productName;
  } else {
    summaryProductName = `${processedItems.length} Products: ${processedItems.map((i) => i.productName).join(', ')}`;
  }

  const formattedAmountPaid = formatMoneyString(data.amountPaid || '0.00', data.currency || 'USD');
  const formattedSubtotal =
    data.subtotal !== undefined
      ? formatMoneyString(data.subtotal, data.currency || 'USD')
      : formattedAmountPaid;
  const formattedShipping =
    data.shippingFee !== undefined
      ? data.shippingFee === 0 || data.shippingFee === '0' || String(data.shippingFee).toLowerCase() === 'free'
        ? 'Free'
        : formatMoneyString(data.shippingFee, data.currency || 'USD')
      : 'Free';

  const hasDiscount = Boolean(
    data.discount !== undefined &&
      data.discount !== null &&
      data.discount !== 0 &&
      data.discount !== '0' &&
      data.discount !== '0.00'
  );
  const formattedDiscount = hasDiscount
    ? formatMoneyString(data.discount, data.currency || 'USD')
    : null;

  let subject = '';
  let heading = '';

  switch (templateId) {
    case 'order_confirmation':
    case 'payment_confirmation':
      subject = 'Thank You for Your Order! — Auggie Tech';
      heading = 'Thank You for Your Order!';
      break;
    case 'customer_welcome':
      subject = `Welcome to Auggie Tech — Smarter, Simpler, Better`;
      heading = 'Welcome to the Auggie Tech Family';
      break;
    case 'order_dispatch':
      subject = `Your Order Has Shipped (${ref}) — Auggie Tech`;
      heading = 'Your Order Is On Its Way';
      break;
    case 'order_delivery':
      subject = `Order Delivered (${ref}) — Auggie Tech`;
      heading = 'Package Successfully Delivered';
      break;
    case 'password_recovery':
      subject = `Password Recovery Request — Auggie Tech`;
      heading = 'Secure Password Recovery';
      break;
    default:
      subject = `Notification Regarding Order (${ref}) — Auggie Tech`;
      heading = 'Auggie Tech Notification';
  }

  const isConfirmation =
    templateId === 'order_confirmation' || templateId === 'payment_confirmation';

  // Build HTML for purchased items
  const itemsHtmlRows = processedItems
    .map((item) => {
      const imageCell = item.hasValidImage
        ? `<img src="${escapeHtml(item.productImage!)}" alt="${escapeHtml(item.productName)}" width="68" height="68" style="display:block; width:68px; height:68px; max-width:68px; max-height:68px; object-fit:cover; border-radius:8px; border:1px solid rgba(255,255,255,0.12); background-color:#1e293b;" />`
        : `<table cellpadding="0" cellspacing="0" border="0" width="68" height="68" style="width:68px; height:68px; min-width:68px; background-color:rgba(255,255,255,0.04); border:1px dashed rgba(255,255,255,0.18); border-radius:8px; text-align:center;">
             <tr>
               <td align="center" valign="middle" style="color:#94a3b8; font-size:10px; font-weight:600; text-transform:uppercase; letter-spacing:0.04em; padding:4px;">
                 No Image
               </td>
             </tr>
           </table>`;

      return `
        <tr>
          <td width="76" style="padding:12px 12px 12px 0; vertical-align:top;">
            ${imageCell}
          </td>
          <td style="padding:12px 8px; vertical-align:top;">
            <div style="font-size:14px; font-weight:700; color:#ffffff; line-height:1.4;">${escapeHtml(item.productName)}</div>
            ${
              item.variantName
                ? `<div style="font-size:12px; color:#94a3b8; margin-top:3px;">Variant: <span style="color:#cbd5e1;">${escapeHtml(item.variantName)}</span></div>`
                : ''
            }
            <div style="font-size:12px; color:#94a3b8; margin-top:4px;">
              Quantity: <strong style="color:#ffffff;">${item.quantity}</strong> &times; ${escapeHtml(item.unitPriceFormatted)}
            </div>
          </td>
          <td style="padding:12px 0 12px 8px; vertical-align:top; text-align:right;">
            <div style="font-size:14px; font-weight:700; color:#34d399;">${escapeHtml(item.lineTotalFormatted)}</div>
          </td>
        </tr>`;
    })
    .join('');

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0; padding:0; background-color:#0b1424; font-family:'Plus Jakarta Sans', Arial, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color:#f1f5f9; -webkit-font-smoothing:antialiased;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#0b1424; padding:28px 12px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:620px; background-color:#0e192d; border:1px solid rgba(255,255,255,0.12); border-radius:16px; overflow:hidden; box-shadow:0 20px 40px rgba(0,0,0,0.45);">
          <!-- Header -->
          <tr>
            <td style="padding:28px 32px; background:linear-gradient(135deg, #0e192d 0%, #152542 100%); border-bottom:1px solid rgba(255,255,255,0.08);">
              <table width="100%" border="0" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <span style="font-size:13px; font-weight:800; color:#38bdf8; letter-spacing:0.12em; text-transform:uppercase;">Auggie Tech</span>
                    <h1 style="margin:6px 0 0 0; font-size:22px; font-weight:bold; color:#ffffff; line-height:1.25;">${heading}</h1>
                  </td>
                  <td align="right" style="vertical-align:top;">
                    <span style="display:inline-block; font-size:12px; font-family:monospace; color:#38bdf8; background:rgba(56,189,248,0.12); border:1px solid rgba(56,189,248,0.3); padding:5px 10px; border-radius:6px; font-weight:600;">#${orderNumber}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Content -->
          <tr>
            <td style="padding:32px;">
              ${
                isConfirmation
                  ? `
              <p style="margin:0 0 16px 0; font-size:15px; line-height:1.6; color:#f8fafc;">Hello <strong>${name}</strong>,</p>

              <p style="margin:0 0 12px 0; font-size:15px; line-height:1.6; color:#e2e8f0;">Thank you so much for choosing Auggie Tech!</p>
              <p style="margin:0 0 12px 0; font-size:15px; line-height:1.6; color:#e2e8f0;">We truly appreciate your patronage and are grateful for your trust in us.</p>
              <p style="margin:0 0 12px 0; font-size:15px; line-height:1.6; color:#e2e8f0;">Your order has been successfully received, and we're getting everything ready for you.</p>
              <p style="margin:0 0 24px 0; font-size:15px; line-height:1.6; color:#e2e8f0;">Your order details and purchased products are displayed below.</p>

              <!-- WHAT HAPPENS NEXT -->
              <div style="margin:0 0 24px 0; padding:18px 20px; background:linear-gradient(135deg, rgba(56,189,248,0.1) 0%, rgba(56,189,248,0.03) 100%); border:1px solid rgba(56,189,248,0.25); border-radius:12px;">
                <div style="font-size:12px; font-weight:800; color:#38bdf8; letter-spacing:0.08em; text-transform:uppercase; margin-bottom:6px;">WHAT HAPPENS NEXT?</div>
                <p style="margin:0; font-size:14px; line-height:1.6; color:#e2e8f0;">
                  Your order is expected to arrive within 7–14 days, subject to delivery location and logistics. We'll keep you informed as your order progresses.
                </p>
              </div>

              <!-- ORDER DETAILS BOX -->
              <div style="margin:0 0 24px 0; padding:18px 20px; background-color:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08); border-radius:12px;">
                <div style="font-size:12px; font-weight:800; color:#94a3b8; letter-spacing:0.08em; text-transform:uppercase; margin-bottom:12px;">ORDER DETAILS:</div>
                <ul style="margin:0; padding:0 0 0 18px; color:#cbd5e1; font-size:14px; line-height:1.8;">
                  <li style="margin-bottom:6px;"><strong style="color:#ffffff;">Order Number:</strong> ${orderNumber}</li>
                  <li style="margin-bottom:6px;"><strong style="color:#ffffff;">Product:</strong> ${escapeHtml(summaryProductName)}</li>
                  <li style="margin-bottom:6px;"><strong style="color:#ffffff;">Quantity:</strong> ${totalQuantity}</li>
                  <li style="margin-bottom:6px;"><strong style="color:#ffffff;">Amount Paid:</strong> <span style="color:#34d399; font-weight:bold;">${escapeHtml(formattedAmountPaid)}</span></li>
                  <li style="margin-bottom:6px;"><strong style="color:#ffffff;">Order Status:</strong> <span style="color:#38bdf8; font-weight:700; text-transform:uppercase; font-size:11px;">${orderStatusEscaped}</span></li>
                  <li><strong style="color:#ffffff;">Payment Status:</strong> <span style="display:inline-block; font-size:11px; font-weight:700; color:#34d399; background:rgba(52,211,153,0.12); border:1px solid rgba(52,211,153,0.3); padding:2px 8px; border-radius:4px; text-transform:uppercase;">${status}</span></li>
                </ul>
              </div>

              <!-- PURCHASED PRODUCTS TABLE -->
              <div style="margin:0 0 24px 0;">
                <div style="font-size:12px; font-weight:800; color:#94a3b8; letter-spacing:0.08em; text-transform:uppercase; margin-bottom:12px;">PURCHASED PRODUCTS</div>
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.08); border-radius:12px; padding:8px 16px;">
                  ${itemsHtmlRows}
                </table>
              </div>

              <!-- ORDER TOTALS BREAKDOWN -->
              <div style="margin:0 0 24px 0; background-color:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08); border-radius:12px; padding:16px 20px;">
                <div style="font-size:12px; font-weight:800; color:#94a3b8; letter-spacing:0.08em; text-transform:uppercase; margin-bottom:12px;">ORDER TOTALS &amp; PAYMENT SUMMARY</div>
                <table width="100%" border="0" cellspacing="0" cellpadding="6">
                  <tr>
                    <td style="font-size:13px; color:#94a3b8;">Subtotal:</td>
                    <td style="font-size:13px; font-weight:600; color:#ffffff; text-align:right;">${escapeHtml(formattedSubtotal)}</td>
                  </tr>
                  <tr>
                    <td style="font-size:13px; color:#94a3b8;">Shipping Fee:</td>
                    <td style="font-size:13px; font-weight:600; color:#ffffff; text-align:right;">${escapeHtml(formattedShipping)}</td>
                  </tr>
                  ${
                    hasDiscount
                      ? `
                  <tr>
                    <td style="font-size:13px; color:#94a3b8;">Discount:</td>
                    <td style="font-size:13px; font-weight:600; color:#f87171; text-align:right;">-${escapeHtml(formattedDiscount!)}</td>
                  </tr>`
                      : ''
                  }
                  <tr>
                    <td style="font-size:14px; font-weight:bold; color:#ffffff; border-top:1px solid rgba(255,255,255,0.1); padding-top:10px;">Total Amount Paid:</td>
                    <td style="font-size:16px; font-weight:bold; color:#34d399; text-align:right; border-top:1px solid rgba(255,255,255,0.1); padding-top:10px;">${escapeHtml(formattedAmountPaid)}</td>
                  </tr>
                  <tr>
                    <td style="font-size:12px; color:#64748b; border-top:1px solid rgba(255,255,255,0.05); padding-top:8px;">Payment Reference:</td>
                    <td style="font-size:12px; font-family:monospace; color:#cbd5e1; text-align:right; border-top:1px solid rgba(255,255,255,0.05); padding-top:8px;">${payRef}</td>
                  </tr>
                  <tr>
                    <td style="font-size:12px; color:#64748b;">Shipping Destination:</td>
                    <td style="font-size:12px; color:#cbd5e1; text-align:right;">${address}, ${city}, ${country}</td>
                  </tr>
                </table>
              </div>

              <!-- SUPPORT & CLOSING -->
              <p style="margin:24px 0 12px 0; font-size:14px; line-height:1.6; color:#cbd5e1;">${
                supportEmailRaw
                  ? `If you have any questions or need assistance with your order, please contact our support team at <a href="mailto:${escapeHtml(supportEmailRaw)}" style="color:#38bdf8; text-decoration:none; font-weight:600;">${escapeHtml(supportEmailRaw)}</a>.`
                  : 'If you have any questions or need assistance with your order, please contact our support team.'
              }</p>
              <p style="margin:0 0 20px 0; font-size:14px; line-height:1.6; color:#cbd5e1;">Thank you once again for shopping with Auggie Tech. We look forward to serving you again!</p>
              <p style="margin:0; font-size:14px; line-height:1.6; color:#f8fafc;">
                Warm regards,<br>
                <strong style="color:#38bdf8;">The Auggie Tech Team.</strong>
              </p>
              `
                  : ''
              }

              ${
                templateId === 'order_dispatch'
                  ? `<p style="margin:0 0 16px 0; font-size:15px; line-height:1.6; color:#f8fafc;">Hi <strong>${name}</strong>,</p>
                     <p style="margin:0 0 20px 0; font-size:14px; line-height:1.6; color:#cbd5e1;">Great news! Your package has been dispatched via <strong>${carrier}</strong>.</p>
                     <div style="background-color:rgba(56,189,248,0.08); border:1px solid rgba(56,189,248,0.25); border-radius:10px; padding:16px; margin-bottom:20px;">
                       <p style="margin:0 0 6px 0; font-size:12px; color:#94a3b8; text-transform:uppercase;">Tracking Number</p>
                       <p style="margin:0 0 12px 0; font-size:16px; font-family:monospace; font-weight:bold; color:#38bdf8;">${trackingNum}</p>
                       ${trackingUrl ? `<a href="${trackingUrl}" style="display:inline-block; background-color:#38bdf8; color:#0b1424; font-size:12px; font-weight:bold; text-decoration:none; padding:8px 16px; border-radius:6px;">Track Package Live</a>` : ''}
                     </div>
                     <p style="margin:24px 0 0 0; font-size:13px; color:#94a3b8; line-height:1.5;">Need help? Reply to this message or track your order anytime using your order reference in our portal.</p>`
                  : ''
              }

              ${
                templateId === 'customer_welcome'
                  ? `<p style="margin:0 0 16px 0; font-size:15px; line-height:1.6; color:#f8fafc;">Hi <strong>${name}</strong>,</p>
                     <p style="margin:0 0 20px 0; font-size:14px; line-height:1.6; color:#cbd5e1;">Welcome to Auggie Tech. Explore our advanced toys, check live order statuses, and enjoy direct support anytime.</p>
                     <p style="margin:24px 0 0 0; font-size:13px; color:#94a3b8; line-height:1.5;">Need help? Reply to this message or visit our store anytime.</p>`
                  : ''
              }

              ${
                templateId === 'order_delivery'
                  ? `<p style="margin:0 0 16px 0; font-size:15px; line-height:1.6; color:#f8fafc;">Hi <strong>${name}</strong>,</p>
                     <p style="margin:0 0 20px 0; font-size:14px; line-height:1.6; color:#cbd5e1;">Your order #${orderNumber} has been delivered! We hope you love your new gear.</p>
                     <p style="margin:24px 0 0 0; font-size:13px; color:#94a3b8; line-height:1.5;">Need assistance? Reply directly to this email or visit our support center.</p>`
                  : ''
              }

              ${
                templateId === 'password_recovery'
                  ? `<p style="margin:0 0 16px 0; font-size:15px; line-height:1.6; color:#f8fafc;">Hi <strong>${name}</strong>,</p>
                     <p style="margin:0 0 20px 0; font-size:14px; line-height:1.6; color:#cbd5e1;">We received a password reset request for your account. Click below to proceed securely:</p>
                     ${safeResetLink ? `<p style="margin:0 0 20px 0;"><a href="${escapeHtml(safeResetLink)}" style="display:inline-block; background-color:#38bdf8; color:#0b1424; font-size:13px; font-weight:bold; text-decoration:none; padding:10px 20px; border-radius:8px;">Reset Password</a></p>` : ''}`
                  : ''
              }
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px; background-color:#070d18; border-top:1px solid rgba(255,255,255,0.08); text-align:center;">
              <p style="margin:0; font-size:11px; color:#64748b;">© ${new Date().getFullYear()} Auggie Tech. All rights reserved. Powered by Paystack &amp; CJdropshipping.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  // Build Plain-Text
  let text = '';
  if (isConfirmation) {
    const itemLinesText = processedItems
      .map((it, idx) => {
        const imgText = it.hasValidImage ? it.productImage! : '[Image not available]';
        const variantText = it.variantName ? `\n    Variant: ${it.variantName}` : '';
        return `[${idx + 1}] ${it.productName}${variantText}
    Quantity: ${it.quantity}
    Unit Price: ${it.unitPriceFormatted}
    Line Total: ${it.lineTotalFormatted}
    Image: ${imgText}`;
      })
      .join('\n\n');

    const discountText = hasDiscount ? `\n- Discount: -${formattedDiscount}` : '';

    text = `Subject: Thank You for Your Order! — Auggie Tech

Hello ${rawCustomerName},

Thank you so much for choosing Auggie Tech!

We truly appreciate your patronage and are grateful for your trust in us.

Your order has been successfully received, and we're getting everything ready for you.

Your order details and purchased products are displayed below.

WHAT HAPPENS NEXT?

Your order is expected to arrive within 7–14 days, subject to delivery location and logistics. We'll keep you informed as your order progresses.

ORDER DETAILS:

- Order Number: ${rawOrderNumber}
- Product: ${summaryProductName}
- Quantity: ${totalQuantity}
- Order Status: ${orderStatusText}
- Amount Paid: ${formattedAmountPaid}
- Payment Status: ${rawStatus}
- Estimated Delivery: ${estimatedDeliveryText}

PURCHASED PRODUCTS:
${itemLinesText}

ORDER TOTALS & PAYMENT SUMMARY:
- Subtotal: ${formattedSubtotal}
- Shipping Fee: ${formattedShipping}${discountText}
- Amount Paid: ${formattedAmountPaid}
- Payment Reference: ${rawPayRef}
- Delivery Address: ${rawAddress}, ${rawCity}, ${rawCountry}

${supportEmailRaw ? `If you have any questions or need assistance with your order, please contact our support team at ${supportEmailRaw}.` : 'If you have any questions or need assistance with your order, please contact our support team.'}

Thank you once again for shopping with Auggie Tech. We look forward to serving you again!

Warm regards,
The Auggie Tech Team.`;
  } else {
    text = `Auggie Tech Notification (${ref})\n\nHi ${rawCustomerName},\n\nOrder Ref: ${ref}\nOrder Status: ${orderStatusText}\nPayment Status: ${rawStatus}\n${supportEmailRaw ? `Customer Support: ${supportEmailRaw}\n` : ''}\nThank you for choosing Auggie Tech!`;
  }

  return { subject, html, text };
}

export async function queueEmailTask(
  templateId: EmailTemplateId,
  recipient: string,
  orderRef: string | null,
  payload: Record<string, unknown>
): Promise<EmailTaskRecord | null> {
  if (!recipient || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(recipient.trim())) {
    await logAutomationEvent('email_queue_rejected', `Invalid recipient email: "${recipient}"`, orderRef, 'warning');
    return null;
  }

  // Duplicate prevention check: prevent re-queuing confirmation emails that were already queued, simulated, or sent
  if (orderRef && (templateId === 'order_confirmation' || templateId === 'payment_confirmation')) {
    const cleanRef = orderRef.trim().toUpperCase();
    const alreadySent = await hasNotificationBeenSent(cleanRef, 'order_confirmed');
    const alreadyQueuedLocally = inMemoryEmailTasks.some(
      (t) =>
        (t.order_ref || '').trim().toUpperCase() === cleanRef &&
        (t.template_id === 'order_confirmation' || t.template_id === 'payment_confirmation') &&
        t.status !== 'failed'
    );
    let alreadyQueuedInDb = false;
    if (!alreadySent && !alreadyQueuedLocally) {
      const sb = getSupabaseAdmin();
      if (sb) {
        try {
          const { data } = await sb
            .from('email_tasks')
            .select('id, status')
            .eq('order_ref', cleanRef)
            .in('template_id', ['order_confirmation', 'payment_confirmation'])
            .neq('status', 'failed')
            .limit(1);
          alreadyQueuedInDb = Boolean(Array.isArray(data) && data.length > 0);
        } catch {}
      }
    }
    if (alreadySent || alreadyQueuedLocally || alreadyQueuedInDb) {
      await logAutomationEvent('email_duplicate_prevented', `Duplicate email task prevented for order ${orderRef} (${templateId})`, orderRef, 'success');
      return null;
    }
  }

  const { subject, html, text } = renderEmailTemplate(templateId, payload as any);

  const task: EmailTaskRecord = {
    id: `etask-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    recipient: recipient.trim(),
    subject,
    template_id: templateId,
    order_ref: orderRef,
    status: 'pending',
    attempt_count: 0,
    max_attempts: 5,
    last_error: null,
    payload: { ...payload, htmlContent: html, textContent: text },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    sent_at: null,
  };

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      const { error } = await sb.from('email_tasks').insert([task]);
      if (error) {
        console.warn('Failed inserting email task into Supabase:', error.message);
      }
    } catch (err) {
      console.warn('Supabase email task insertion exception:', err);
    }
  }

  inMemoryEmailTasks.unshift(task);
  await logAutomationEvent('email_task_queued', `Queued email task ${task.id} (${templateId}) for ${recipient}`, orderRef, 'success');

  // Process immediately & await so serverless runtimes (e.g. Vercel) never cut off delivery or DB updates mid-flight
  await processEmailTaskRecord(task).catch((err) => {
    console.error('Task processing error:', err);
  });

  return task;
}

export async function processEmailTaskRecord(task: EmailTaskRecord): Promise<boolean> {
  const sb = getSupabaseAdmin();
  const smtpConfigured = isSmpConfigured();
  const html = String(task.payload.htmlContent || '');
  const text = String(task.payload.textContent || '');

  task.attempt_count += 1;
  task.updated_at = new Date().toISOString();
  task.status = 'processing';

  try {
    if (smtpConfigured) {
      const host = cleanEnv('SMTP_HOST');
      const port = Number(cleanEnv('SMTP_PORT') || '587');
      const user = cleanEnv('SMTP_USER');
      const pass = cleanEnv('SMTP_PASS');
      const from = getSmtpFromAddress();
      const secure = cleanEnv('SMTP_SECURE') === 'true' || port === 465;

      const transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        auth: { user, pass },
      });

      const replyToRaw =
        typeof task.payload?.supportEmail === 'string' &&
        /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(task.payload.supportEmail.trim())
          ? task.payload.supportEmail.trim()
          : undefined;

      await transporter.sendMail({
        from,
        to: task.recipient,
        replyTo: replyToRaw,
        subject: task.subject,
        text,
        html,
      });

      task.status = 'sent';
      task.sent_at = new Date().toISOString();
      task.last_error = null;

      if (sb) {
        try {
          await sb
            .from('email_tasks')
            .update({
              status: 'sent',
              attempt_count: task.attempt_count,
              sent_at: task.sent_at,
              updated_at: task.updated_at,
            })
            .eq('id', task.id);
        } catch {}
      }

      const mailboxItem: DevMailboxRecord = {
        id: `mbox-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        recipient: task.recipient,
        subject: task.subject,
        template_id: task.template_id,
        order_ref: task.order_ref,
        html_content: html,
        text_content: text,
        status: 'smtp_sent',
        created_at: new Date().toISOString(),
      };
      if (sb) {
        try {
          await sb.from('dev_mailbox').insert([mailboxItem]);
        } catch {}
      }
      inMemoryDevMailbox.unshift(mailboxItem);

      const mappedEvent = mapTemplateToNotificationEvent(task.template_id);
      if (task.order_ref && mappedEvent) {
        await recordNotificationLog({
          order_ref: task.order_ref,
          event_type: mappedEvent,
          recipient_email: task.recipient,
          provider: 'smtp',
          status: 'sent',
          sent_at: task.sent_at,
        });
      }

      await logAutomationEvent('email_sent_smtp', `Successfully delivered email task ${task.id} via SMTP to ${task.recipient}`, task.order_ref, 'success');
      return true;
    } else {
      // Zero-budget development mode simulation: store in dev mailbox clearly labeled simulated (NOT real delivery)
      const nowIso = new Date().toISOString();
      task.status = 'simulated';
      task.sent_at = null;
      task.last_error = null;
      task.updated_at = nowIso;
      task.payload = { ...task.payload, deliveryMode: 'simulated' };

      if (sb) {
        try {
          await sb
            .from('email_tasks')
            .update({
              status: 'simulated',
              attempt_count: task.attempt_count,
              sent_at: null,
              updated_at: task.updated_at,
            })
            .eq('id', task.id);
        } catch {}
      }

      const mailboxItem: DevMailboxRecord = {
        id: `mbox-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        recipient: task.recipient,
        subject: task.subject,
        template_id: task.template_id,
        order_ref: task.order_ref,
        html_content: html,
        text_content: text,
        status: 'simulated_not_delivered',
        created_at: nowIso,
      };
      if (sb) {
        try {
          await sb.from('dev_mailbox').insert([mailboxItem]);
        } catch {}
      }
      inMemoryDevMailbox.unshift(mailboxItem);

      const mappedEvent = mapTemplateToNotificationEvent(task.template_id);
      if (task.order_ref && mappedEvent) {
        await recordNotificationLog({
          order_ref: task.order_ref,
          event_type: mappedEvent,
          recipient_email: task.recipient,
          provider: 'dev_mailbox_simulation',
          status: 'skipped_not_configured',
          error_message: 'Simulated in dev mailbox (SMTP not configured — no real email delivered)',
          sent_at: nowIso,
        });
      }

      await logAutomationEvent('email_simulated_dev_mailbox', `[SIMULATED DEV MAILBOX] Task ${task.id} stored for ${task.recipient} (No real outbound email sent)`, task.order_ref, 'warning');
      return true;
    }
  } catch (err: any) {
    const errMsg = err?.message || 'Unknown delivery failure';
    task.last_error = errMsg;
    task.updated_at = new Date().toISOString();

    if (task.attempt_count >= task.max_attempts) {
      task.status = 'failed';
    } else {
      task.status = 'retry_scheduled';
    }

    if (sb) {
      try {
        await sb
          .from('email_tasks')
          .update({
            status: task.status,
            attempt_count: task.attempt_count,
            last_error: task.last_error,
            updated_at: task.updated_at,
          })
          .eq('id', task.id);
      } catch {}
    }

    await logAutomationEvent('email_task_failed', `Failed delivering email task ${task.id}: ${errMsg} (Attempt ${task.attempt_count}/${task.max_attempts})`, task.order_ref, 'error');
    return false;
  }
}

export async function retryEmailTaskByIdWithResult(taskId: string): Promise<{
  found: boolean;
  alreadySent: boolean;
  success: boolean;
  status?: EmailTaskStatus;
  error?: string | null;
}> {
  const sb = getSupabaseAdmin();
  let targetTask: EmailTaskRecord | undefined = inMemoryEmailTasks.find((t) => t.id === taskId);

  if (!targetTask && sb) {
    try {
      const { data } = await sb.from('email_tasks').select('*').eq('id', taskId).single();
      if (data) targetTask = data as EmailTaskRecord;
    } catch {}
  }

  if (!targetTask) {
    return { found: false, alreadySent: false, success: false, error: 'Email task not found.' };
  }

  if (targetTask.status === 'sent') {
    await logAutomationEvent(
      'email_retry_blocked_already_sent',
      `Skipped retry for task ${taskId}: email was already delivered.`,
      targetTask.order_ref,
      'warning'
    );
    return {
      found: true,
      alreadySent: true,
      success: false,
      status: 'sent',
      error: 'This email task was already delivered and will not be resent.',
    };
  }

  targetTask.status = 'pending';
  targetTask.last_error = null;
  targetTask.updated_at = new Date().toISOString();

  if (sb) {
    try {
      await sb
        .from('email_tasks')
        .update({ status: 'pending', last_error: null, updated_at: targetTask.updated_at })
        .eq('id', taskId);
    } catch {}
  }

  await logAutomationEvent('email_task_retried', `Manually retried email task ${taskId}`, targetTask.order_ref, 'success');
  const ok = await processEmailTaskRecord(targetTask);
  return {
    found: true,
    alreadySent: false,
    success: ok,
    status: targetTask.status,
    error: targetTask.last_error,
  };
}

export async function retryEmailTaskById(taskId: string): Promise<boolean> {
  const res = await retryEmailTaskByIdWithResult(taskId);
  return res.found && !res.alreadySent && res.success;
}
