import express, { Express, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { cjClient, getTargetCjProductSku, TARGET_CJ_PRODUCT_SKU } from './cjClient.js';
import { paystackClient } from './paystackClient.js';
import { getLiveGoogleExchangeRates, LiveFxSnapshot, roundNgnCustomerPrice } from './fxService.js';
import {
  getPricingConfig,
  toPublicPricing,
  updatePricingConfig,
  createOrGetIdempotentOrder,
  getOrderByRef,
  getOrderByCjOrderId,
  getOrderByPaymentRef,
  getOrderByIdempotencyKey,
  savePendingPaymentSession,
  getPendingPaymentSession,
  updatePendingPaymentSession,
  recordPaymentTransaction,
  listPaymentTransactionsAdmin,
  listOrdersAdmin,
  updateOrderRecord,
  listNotificationsAdmin,
  createAdminNotification,
  listAdminNotifications,
  markAdminNotificationRead,
  isSupabaseAdminConfigured,
  checkSupabaseHealth,
  verifySupabaseConnectionOrThrow,
  SupportedCurrency,
  SupplierPaymentStatus,
  OrderRecord,
  PricingConfig,
  PaymentTransactionRecord,
} from './store.js';
import {
  getAdminAuthStatus,
  claimInitialAdminPassword,
  verifyAdminPassword,
  issueAdminToken,
  requireAdmin,
} from './auth.js';
import {
  sendOrderLifecycleEmail,
  sendAdminAlertEmail,
  sendResendTestEmail,
  getEmailProviderStatus,
  getSupportEmail,
  isSupportEmailExplicitlyConfigured,
  getAdminAlertEmail,
  verifyResendConnectionAndDomain,
  buildTrackingUrl,
  OrderLifecycleEvent,
} from './emailService.js';
import {
  queueEmailTask,
  getAutomationStats,
  retryEmailTaskByIdWithResult,
  logAutomationEvent,
  isSmpConfigured,
} from './automationEngine.js';

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

const inFlightFinalizations = new Map<string, Promise<any>>();
const inFlightCjDispatches = new Map<string, Promise<any>>();
const inFlightCjPayments = new Map<string, Promise<any>>();

const rateLimitBuckets = new Map<string, number[]>();

function checkRateLimit(
  req: Request,
  bucket: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || req.ip || req.socket?.remoteAddress || 'unknown';
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const cutoff = now - windowMs;
  const recent = (rateLimitBuckets.get(key) || []).filter((ts) => ts > cutoff);

  if (recent.length >= maxRequests) {
    const oldest = recent[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateLimitBuckets.set(key, recent);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  rateLimitBuckets.set(key, recent);
  if (rateLimitBuckets.size > 5000) {
    const firstKey = rateLimitBuckets.keys().next().value;
    if (firstKey) rateLimitBuckets.delete(firstKey);
  }
  return { allowed: true, retryAfterSec: 0 };
}

function calculateSupplierTotalUsd(order: OrderRecord): number {
  const unitUsd = Number(order.supplier_cost_usd || 22.92);
  const qty = Math.max(1, Number(order.quantity) || 1);
  const shipUsd = Number(order.supplier_shipping_cost_usd || 0);
  return Number((unitUsd * qty + shipUsd).toFixed(2));
}

function deriveSupplierPaymentStatusFromCjStatus(
  cjStatus: string,
  currentStatus?: SupplierPaymentStatus | null
): SupplierPaymentStatus {
  const upper = (cjStatus || '').toUpperCase();
  if (upper === 'PAID') {
    return 'supplier_payment_confirmed';
  }
  if (upper === 'DELIVERED' || upper === 'COMPLETE' || upper === 'COMPLETED' || upper === 'SIGNED' || upper === 'SHIPPED' || upper === 'IN_TRANSIT' || upper === 'DISPATCHED') {
    return currentStatus === 'supplier_payment_confirmed' ? 'supplier_payment_confirmed' : 'supplier_order_processing';
  }
  if (upper === 'UNSHIPPED' || upper === 'PROCESSING' || upper === 'IN_WAREHOUSE') {
    return currentStatus === 'supplier_payment_confirmed' ? 'supplier_payment_confirmed' : 'supplier_order_processing';
  }
  if (upper === 'CANCELLED' || upper === 'CANCELED') {
    return 'supplier_payment_failed';
  }
  return currentStatus || 'awaiting_supplier_payment';
}

function isCjPaidOrProcessingStatus(cjStatus: string): boolean {
  const upper = (cjStatus || '').toUpperCase();
  return [
    'PAID',
    'UNSHIPPED',
    'PROCESSING',
    'IN_WAREHOUSE',
    'SHIPPED',
    'IN_TRANSIT',
    'DISPATCHED',
    'DELIVERED',
    'COMPLETE',
    'COMPLETED',
    'SIGNED',
  ].includes(upper);
}

function computeOrderKpiStats(
  orders: OrderRecord[],
  paymentTransactions: PaymentTransactionRecord[]
) {
  return {
    totalOrders: orders.length,
    newOrders: orders.filter(
      (o) => o.payment_status === 'paid' && !o.cj_order_id && o.status === 'confirmed'
    ).length,
    paidOrders: orders.filter((o) => o.payment_status === 'paid').length,
    failedPayments: paymentTransactions.filter(
      (p) => p.payment_status === 'failed' || p.payment_status === 'cancelled'
    ).length,
    awaitingSupplierPayment: orders.filter(
      (o) =>
        o.payment_status === 'paid' &&
        (o.cj_payment_status === 'awaiting_supplier_payment' ||
          (Boolean(o.cj_order_id) &&
            o.cj_order_status !== 'PAID' &&
            o.cj_payment_status !== 'supplier_payment_confirmed' &&
            o.cj_payment_status !== 'supplier_payment_processing' &&
            o.cj_payment_status !== 'supplier_order_processing' &&
            o.cj_payment_status !== 'supplier_payment_failed'))
    ).length,
    supplierProcessing: orders.filter(
      (o) =>
        o.cj_payment_status === 'supplier_payment_processing' ||
        o.cj_payment_status === 'supplier_order_processing' ||
        (o.status === 'processing' && o.cj_payment_status === 'supplier_payment_confirmed')
    ).length,
    shipped: orders.filter((o) => o.status === 'shipped').length,
    delivered: orders.filter((o) => o.status === 'delivered').length,
    failedFulfilment: orders.filter(
      (o) =>
        (Boolean(o.cj_dispatch_error) && !o.cj_order_id) ||
        o.cj_payment_status === 'supplier_payment_failed' ||
        o.status === 'cancelled'
    ).length,
  };
}

async function getLiveSyncedPricingConfig(options?: {
  forceFxRefresh?: boolean;
  syncNgnPrice?: boolean;
}): Promise<{ pricing: PricingConfig; fxSnapshot: LiveFxSnapshot | null }> {
  const base = await getPricingConfig();
  const fxSnapshot = await withTimeout(
    getLiveGoogleExchangeRates(Boolean(options?.forceFxRefresh)).catch(() => null),
    3000,
    null
  );

  if (!fxSnapshot) {
    return { pricing: base, fxSnapshot: null };
  }

  const updatedCurrencies = base.currencies.map((c) => {
    const liveRate = fxSnapshot.rates[c.code];
    if (liveRate && liveRate > 0 && (fxSnapshot.source !== 'fallback' || c.exchangeRateFromUsd === 1600)) {
      return { ...c, exchangeRateFromUsd: liveRate };
    }
    return c;
  });

  const ngnRate = updatedCurrencies.find((c) => c.code === 'NGN')?.exchangeRateFromUsd || fxSnapshot.rates.NGN;
  const shouldSyncNgn =
    Boolean(options?.syncNgnPrice) ||
    Boolean(base.ngnChargeConfirmed && base.autoSyncNgnFromFx && fxSnapshot.source !== 'fallback');
  const nextNgnAmount = shouldSyncNgn
    ? roundNgnCustomerPrice((base.displayPriceUsd || 89) * ngnRate)
    : base.ngnPaymentAmount;

  const syncedCurrencies = updatedCurrencies.map((c) =>
    c.code === 'NGN'
      ? { ...c, customSellingPrice: base.ngnChargeConfirmed && nextNgnAmount > 0 ? nextNgnAmount : null }
      : c
  );

  const synced: PricingConfig = {
    ...base,
    ngnPaymentAmount: nextNgnAmount,
    fxSource: fxSnapshot.source,
    fxLastSyncedAt: fxSnapshot.fetchedAt,
    currencies: syncedCurrencies,
  };

  return { pricing: synced, fxSnapshot };
}

function computeCurrencySellingPrice(
  baseUsd: number | null,
  currencyCode: SupportedCurrency,
  pricing: PricingConfig
): number {
  if (currencyCode === 'NGN') {
    if (!pricing.ngnChargeConfirmed) {
      return 0;
    }
    if (
      typeof pricing.ngnPaymentAmount === 'number' &&
      Number.isFinite(pricing.ngnPaymentAmount) &&
      pricing.ngnPaymentAmount > 0
    ) {
      return Math.round(pricing.ngnPaymentAmount);
    }
    const ngnEntry = pricing.currencies.find((c) => c.code === 'NGN');
    if (
      ngnEntry &&
      ngnEntry.customSellingPrice !== null &&
      Number.isFinite(ngnEntry.customSellingPrice) &&
      ngnEntry.customSellingPrice > 0
    ) {
      return Math.round(ngnEntry.customSellingPrice);
    }
    return 0;
  }

  if (currencyCode === 'USD') {
    if (
      typeof pricing.displayPriceUsd === 'number' &&
      Number.isFinite(pricing.displayPriceUsd) &&
      pricing.displayPriceUsd > 0
    ) {
      return Number(pricing.displayPriceUsd.toFixed(2));
    }
  }

  const entry = pricing.currencies.find((c) => c.code === currencyCode);
  if (
    entry &&
    entry.customSellingPrice !== null &&
    Number.isFinite(entry.customSellingPrice) &&
    entry.customSellingPrice > 0
  ) {
    return Number(entry.customSellingPrice.toFixed(2));
  }
  if (baseUsd === null || !Number.isFinite(baseUsd) || baseUsd <= 0) {
    return 0;
  }
  const rate = entry?.exchangeRateFromUsd || 1;
  const converted = baseUsd * rate;
  return Number(converted.toFixed(2));
}

function convertUsdAmount(
  usdAmount: number,
  currencyCode: SupportedCurrency,
  pricing: PricingConfig
): number {
  const entry = pricing.currencies.find((c) => c.code === currencyCode);
  const rate = entry?.exchangeRateFromUsd || 1;
  const converted = usdAmount * rate;
  return currencyCode === 'NGN' ? Math.round(converted) : Number(converted.toFixed(2));
}

function mapCjStatusToLocal(cjStatus: string, hasTracking: boolean): string {
  const upper = (cjStatus || '').toUpperCase();
  if (upper === 'DELIVERED' || upper === 'COMPLETE' || upper === 'COMPLETED' || upper === 'SIGNED') {
    return 'delivered';
  }
  if (upper === 'SHIPPED' || upper === 'IN_TRANSIT' || upper === 'DISPATCHED') {
    return hasTracking ? 'shipped' : 'processing';
  }
  if (upper === 'CANCELLED' || upper === 'CANCELED') {
    return 'cancelled';
  }
  if (upper === 'PAID' || upper === 'UNSHIPPED' || upper === 'PROCESSING' || upper === 'IN_WAREHOUSE') {
    return 'processing';
  }
  if (upper === 'CREATED' || upper === 'UNPAID' || upper === 'IN_CART' || upper === 'PENDING') {
    return 'confirmed';
  }
  return hasTracking ? 'shipped' : 'confirmed';
}

async function buildAuthoritativeOrderDraft(
  body: Record<string, any>,
  forcedCurrency?: SupportedCurrency
): Promise<{
  error?: string;
  record?: OrderRecord;
  amountKobo?: number;
  shippingMethod?: string;
  unitPrice?: number;
  shippingCost?: number;
  totalAmount?: number;
  currency?: SupportedCurrency;
}> {
  const customerName = String(body.customerName || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  const address = String(body.address || '').trim();
  const city = String(body.city || '').trim();
  const state = String(body.state || '').trim();
  const country = String(body.country || '').trim();
  const countryCode = String(body.countryCode || 'NG').trim().toUpperCase();
  const postalCode = String(body.postalCode || '').trim();
  const optionId = body.optionId ? String(body.optionId).trim() : null;
  const shippingOptionId = body.shippingOptionId ? String(body.shippingOptionId).trim() : null;

  if (!customerName || !email || !phone || !address || !city || !state || !country || !postalCode) {
    return { error: 'All required shipping fields must be provided.' };
  }
  if (
    customerName.length > 120 ||
    email.length > 160 ||
    phone.length > 32 ||
    address.length > 250 ||
    city.length > 100 ||
    state.length > 100 ||
    country.length > 100 ||
    postalCode.length > 32
  ) {
    return { error: 'One or more shipping fields exceed maximum allowed length.' };
  }
  if (!/^[A-Z]{2}$/.test(countryCode)) {
    return { error: 'Please select a valid 2-letter destination country code.' };
  }
  if (phone.replace(/\D/g, '').length < 7) {
    return { error: 'Please enter a valid international phone number.' };
  }
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    return { error: 'Please enter a valid email address.' };
  }

  const rawCurrency = String(forcedCurrency || body.currency || 'NGN').toUpperCase();
  const currency: SupportedCurrency = (['USD', 'NGN', 'GBP', 'EUR', 'CAD'] as const).includes(
    rawCurrency as SupportedCurrency
  )
    ? (rawCurrency as SupportedCurrency)
    : 'NGN';
  const idempotencyKey = body.idempotencyKey ? String(body.idempotencyKey).trim() : null;

  const { pricing } = await getLiveSyncedPricingConfig();
  const unitPrice = computeCurrencySellingPrice(pricing.baseSellingPriceUsd, currency, pricing);
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    return {
      error:
        currency === 'NGN' && !pricing.ngnChargeConfirmed
          ? 'Final NGN charge amount has not been confirmed in the Admin Dashboard yet.'
          : `Selling price in ${currency} has not been set in the Admin Dashboard yet.`,
    };
  }

  const resolvedWithProduct = cjClient.hasApiKey()
    ? await withTimeout(
        cjClient.resolveVariantWithProduct(optionId).catch(() => null),
        4000,
        null
      )
    : null;
  const cjProductId = resolvedWithProduct?.product?.pid || null;
  const productName =
    resolvedWithProduct?.product?.name?.trim() ||
    "Children's Laser Battle Gun & Projection Toy Set";
  const resolvedVariant = resolvedWithProduct?.variant || null;
  const quantity = Math.max(1, Math.min(99, Math.floor(Number(body.quantity)) || 1));

  if (resolvedVariant) {
    if (!resolvedVariant.inStock || resolvedVariant.stock <= 0) {
      return { error: `Selected option (${resolvedVariant.variantKey}) is currently out of stock.` };
    }
    if (quantity > resolvedVariant.stock) {
      return {
        error: `Only ${resolvedVariant.stock} unit(s) available for ${resolvedVariant.variantKey}.`,
      };
    }
  }

  const rawCatalogImg =
    resolvedVariant?.image || resolvedWithProduct?.product?.images?.[0] || null;
  const productImage =
    rawCatalogImg && /^https:\/\//i.test(String(rawCatalogImg).trim())
      ? String(rawCatalogImg).trim()
      : 'https://oss-cf.cjdropshipping.com/product/2026/12/08/10/f742a4bf-ce1d-4b76-afb6-2a685e846a6e.jpg';
  const variantId = resolvedVariant?.vid || null;
  const variantSku = resolvedVariant?.sku || TARGET_CJ_PRODUCT_SKU;
  const variantName =
    resolvedVariant?.variantKey ||
    (body.variantName ? String(body.variantName).trim() : 'Random Red And Blue Set-Color Box');
  const supplierCostUsd =
    resolvedVariant?.supplierPriceUsd && resolvedVariant.supplierPriceUsd > 0
      ? Number(resolvedVariant.supplierPriceUsd.toFixed(2))
      : 22.92;

  let internalLogisticName = 'CJ Packet Ordinary';
  let supplierShippingCostUsd = 0;
  let shippingUsd =
    countryCode === 'NG' ? pricing.nigeriaShippingFeeUsd : pricing.internationalShippingFeeUsd;

  if (cjClient.hasApiKey() && variantId) {
    try {
      const freight = await withTimeout(
        cjClient.calculateFreight({
          endCountryCode: countryCode,
          vid: variantId,
          quantity,
        }),
        3000,
        []
      );
      let chosen = freight[0];
      if (shippingOptionId && /^ship-\d+$/.test(shippingOptionId)) {
        const idx = Number(shippingOptionId.slice(5));
        if (freight[idx]) chosen = freight[idx];
      }
      if (chosen) {
        internalLogisticName = chosen.logisticName;
        supplierShippingCostUsd = Number((chosen.logisticPriceUsd || 0).toFixed(2));
        if (pricing.shippingPricingMode === 'cj_plus_markup') {
          shippingUsd = Number((chosen.logisticPriceUsd + pricing.shippingMarkupUsd).toFixed(2));
        }
      }
    } catch {
      // Keep configured fallback if freight lookup temporarily unavailable
    }
  }

  const shippingMethod = cjClient.formatCustomerCarrierName(internalLogisticName);
  const shippingCost = convertUsdAmount(shippingUsd, currency, pricing);
  const rawTotal = unitPrice * quantity + shippingCost;
  const totalAmount = currency === 'NGN' ? Math.round(rawTotal) : Number(rawTotal.toFixed(2));
  const amountKobo = Math.round(totalAmount * 100);

  if (!Number.isFinite(amountKobo) || amountKobo < 100) {
    return { error: 'Calculated order total is invalid for payment processing.' };
  }

  const orderRef =
    typeof body.orderRef === 'string' && /^AUG-[A-Z0-9-]+$/i.test(body.orderRef.trim())
      ? body.orderRef.trim().toUpperCase()
      : `AUG-${crypto.randomInt(100000, 999999)}`;

  const now = new Date().toISOString();
  const preparedCjPayload = cjClient.buildCreateOrderV3Payload({
    orderNumber: orderRef,
    shippingCustomerName: customerName,
    receiverName: customerName,
    fromCountryCode: 'CN',
    logisticName: internalLogisticName,
    shippingCountryCode: countryCode,
    shippingCountry: country,
    shippingProvince: state,
    shippingCity: city,
    shippingAddress: address,
    shippingZip: postalCode,
    shippingPhone: phone,
    email,
    productName,
    quantity,
    unitPrice: supplierCostUsd,
    vid: variantId || '',
    sku: variantSku || getTargetCjProductSku(),
  });

  const record: OrderRecord = {
    order_ref: orderRef,
    customer_name: customerName,
    email,
    phone,
    address,
    city,
    state,
    country,
    country_code: countryCode,
    postal_code: postalCode,
    product_name: productName,
    product_image: productImage,
    cj_product_id: cjProductId,
    variant_id: variantId,
    variant_sku: variantSku,
    variant_name: variantName,
    quantity,
    currency,
    unit_price: unitPrice,
    usd_display_price: pricing.displayPriceUsd,
    original_usd_price: pricing.originalDisplayPriceUsd,
    ngn_payment_amount: currency === 'NGN' ? totalAmount : pricing.ngnPaymentAmount,
    supplier_cost_usd: supplierCostUsd,
    supplier_shipping_cost_usd: supplierShippingCostUsd,
    shipping_method: shippingMethod,
    shipping_cost: shippingCost,
    total_amount: totalAmount,
    status: 'awaiting_payment',
    payment_status: 'pending',
    payment_provider: 'paystack',
    payment_mode: paystackClient.getMode() === 'live' ? 'live' : 'test',
    cj_payment_status: 'not_dispatched',
    cj_payment_error: null,
    cj_paid_at: null,
    logistic_name: internalLogisticName,
    idempotency_key: idempotencyKey,
    prepared_cj_payload: preparedCjPayload,
    created_at: now,
    updated_at: now,
  };

  return {
    record,
    amountKobo,
    shippingMethod,
    unitPrice,
    shippingCost,
    totalAmount,
    currency,
  };
}

async function dispatchOrderRecordToCj(
  order: OrderRecord,
  options?: { allowTestMode?: boolean }
): Promise<{
  success: boolean;
  cjOrderId?: string;
  order?: OrderRecord;
  error?: string;
  raw?: any;
}> {
  const lockKey = order.order_ref.trim().toUpperCase();
  const existingFlight = inFlightCjDispatches.get(lockKey);
  if (existingFlight) {
    return existingFlight;
  }

  const runDispatch = async (): Promise<{
    success: boolean;
    cjOrderId?: string;
    order?: OrderRecord;
    error?: string;
    raw?: any;
  }> => {
    const latestOrder = (await getOrderByRef(lockKey)) || order;
    if (latestOrder.payment_status !== 'paid') {
      return { success: false, error: 'Cannot dispatch order: payment is not marked as paid.' };
    }

    if (latestOrder.cj_order_id) {
      return {
        success: true,
        cjOrderId: latestOrder.cj_order_id,
        order: latestOrder,
      };
    }

    return executeDispatchOrderRecordToCj(latestOrder, options);
  };

  const promise = runDispatch().finally(() => {
    inFlightCjDispatches.delete(lockKey);
  });
  inFlightCjDispatches.set(lockKey, promise);
  return promise;
}

async function executeDispatchOrderRecordToCj(
  order: OrderRecord,
  options?: { allowTestMode?: boolean }
): Promise<{
  success: boolean;
  cjOrderId?: string;
  order?: OrderRecord;
  error?: string;
  raw?: any;
}> {
  if (order.payment_status !== 'paid') {
    return { success: false, error: 'Cannot dispatch order: payment is not marked as paid.' };
  }

  if (order.cj_order_id) {
    return {
      success: true,
      cjOrderId: order.cj_order_id,
      order,
    };
  }

  if (order.payment_mode === 'test' && !options?.allowTestMode) {
    return {
      success: false,
      error: 'Order was placed in Paystack Test Mode. Live CJ fulfilment is blocked to prevent real supplier charges.',
    };
  }

  if (!cjClient.hasApiKey()) {
    return {
      success: false,
      error: 'CJ_API_KEY environment variable is not configured on the server.',
    };
  }

  // Resolve valid CJ variant ID (vid)
  const targetSku = getTargetCjProductSku();
  let vid = order.variant_id ? String(order.variant_id).trim() : '';
  let sku = order.variant_sku ? String(order.variant_sku).trim() : targetSku;
  let supplierPriceUsd = order.supplier_cost_usd || 22.92;

  if (!vid) {
    try {
      const prod = await cjClient.getProductDetails(targetSku);
      if (prod.variants.length > 0) {
        vid = prod.variants[0].vid;
        sku = prod.variants[0].sku || sku;
        if (!order.supplier_cost_usd && prod.variants[0].supplierPriceUsd > 0) {
          supplierPriceUsd = prod.variants[0].supplierPriceUsd;
        }
      }
    } catch (err) {
      console.warn('[Dispatch to CJ] Variant auto-resolution notice:', err);
    }
  }

  if (!vid) {
    const errorMsg = 'A valid CJ variant ID (vid) is required for CJ fulfilment. Check that CJ_PRODUCT_SKU is configured.';
    await updateOrderRecord(order.order_ref, { cj_dispatch_error: errorMsg });
    return { success: false, error: errorMsg };
  }

  const countryCode = (order.country_code || 'NG').trim().toUpperCase();
  const countryName = (order.country || 'Nigeria').trim();
  const logisticName = order.logistic_name || 'CJ Packet Ordinary';

  try {
    const cjRes = await cjClient.createOrder({
      orderNumber: order.order_ref,
      shippingCustomerName: order.customer_name,
      receiverName: order.customer_name,
      shippingPhone: order.phone,
      shippingAddress: order.address,
      shippingCity: order.city,
      shippingProvince: order.state,
      shippingCountryCode: countryCode,
      shippingCountry: countryName,
      fromCountryCode: 'CN',
      logisticName,
      shippingZip: order.postal_code,
      email: order.email,
      productName: order.product_name,
      quantity: order.quantity,
      unitPrice: supplierPriceUsd, // USD supplier price
      vid,
      sku,
    });

    if (!cjRes.success || !cjRes.cjOrderId) {
      const errorMsg = cjRes.message || 'CJdropshipping rejected order creation.';
      await updateOrderRecord(order.order_ref, {
        cj_dispatch_error: errorMsg,
        cj_payment_status: 'supplier_payment_failed',
        cj_payment_error: errorMsg,
      });
      await createAdminNotification({
        notificationKey: `cj_order_failed:${order.order_ref}:${Date.now()}`,
        eventType: 'cj_order_failed',
        severity: 'error',
        orderRef: order.order_ref,
        title: `CJ Fulfilment Error (${order.order_ref})`,
        message: errorMsg,
        metadata: { orderRef: order.order_ref, sku, vid },
      });
      sendAdminAlertEmail({
        subject: `Auggie Tech Action Required: CJ Order Failed (${order.order_ref})`,
        heading: 'Supplier Order Creation Failed',
        summary: errorMsg,
        details: [
          { label: 'Order Reference', value: order.order_ref },
          { label: 'Customer', value: order.customer_name },
          { label: 'SKU / VID', value: `${sku} / ${vid}` },
        ],
      }).catch(() => undefined);
      return { success: false, error: errorMsg, raw: cjRes.raw };
    }

    const updated = await updateOrderRecord(order.order_ref, {
      cj_order_id: cjRes.cjOrderId,
      cj_order_status: 'CREATED',
      cj_payment_status: 'awaiting_supplier_payment',
      status: 'confirmed',
      cj_dispatched_at: new Date().toISOString(),
      cj_dispatch_error: null,
      cj_payment_error: null,
      variant_id: vid,
      variant_sku: sku,
      supplier_cost_usd: supplierPriceUsd,
    });

    const supplierDueUsd = calculateSupplierTotalUsd(updated || order);
    await createAdminNotification({
      notificationKey: `cj_order_created:${order.order_ref}:${cjRes.cjOrderId}`,
      eventType: 'cj_order_created',
      severity: 'info',
      orderRef: order.order_ref,
      title: `CJ Order Created (${order.order_ref})`,
      message: `Created unpaid CJ order ${cjRes.cjOrderId} (USD $${supplierDueUsd.toFixed(2)} supplier total). Awaiting manual supplier payment in CJdropshipping.`,
      metadata: { orderRef: order.order_ref, cjOrderId: cjRes.cjOrderId, supplierDueUsd },
    });

    const cjPayType = cjClient.getConfiguredPayType();
    if (cjPayType !== 2) {
      await createAdminNotification({
        notificationKey: `awaiting_supplier_payment:${order.order_ref}:${cjRes.cjOrderId}`,
        eventType: 'awaiting_supplier_payment',
        severity: 'warning',
        orderRef: order.order_ref,
        title: `Awaiting Supplier Payment (${order.order_ref})`,
        message: `CJ Order ${cjRes.cjOrderId} created in Option B manual payment mode. Pay $${supplierDueUsd.toFixed(2)} USD in CJdropshipping > Dropshipping Orders.`,
        metadata: { orderRef: order.order_ref, cjOrderId: cjRes.cjOrderId, supplierDueUsd },
      });
      sendAdminAlertEmail({
        subject: `Awaiting Supplier Payment: ${order.order_ref} ($${supplierDueUsd.toFixed(2)} USD)`,
        heading: 'Manual CJ Supplier Payment Required',
        summary: `Customer payment was verified and CJ order ${cjRes.cjOrderId} was created with payType=3 (unpaid). Open CJdropshipping to complete supplier payment.`,
        details: [
          { label: 'Order Reference', value: order.order_ref },
          { label: 'CJ Order ID', value: cjRes.cjOrderId },
          { label: 'Supplier Due (USD)', value: `$${supplierDueUsd.toFixed(2)}` },
        ],
      }).catch(() => undefined);
    }

    return {
      success: true,
      cjOrderId: cjRes.cjOrderId,
      order: updated || order,
      raw: cjRes.raw,
    };
  } catch (err: any) {
    const errorMsg = err?.message || 'Unexpected error communicating with CJdropshipping.';
    await updateOrderRecord(order.order_ref, { cj_dispatch_error: errorMsg });
    await createAdminNotification({
      notificationKey: `cj_order_failed:${order.order_ref}:${Date.now()}`,
      eventType: 'cj_order_failed',
      severity: 'error',
      orderRef: order.order_ref,
      title: `CJ Fulfilment Error (${order.order_ref})`,
      message: errorMsg,
      metadata: { orderRef: order.order_ref },
    });
    return { success: false, error: errorMsg };
  }
}

export async function settleCjSupplierPayment(
  orderRef: string,
  options?: { trigger?: 'auto' | 'admin'; allowTestMode?: boolean }
): Promise<{
  success: boolean;
  alreadyPaid?: boolean;
  manualRequired?: boolean;
  supplierDueUsd?: number;
  availableBalanceUsd?: number;
  supplierPaymentStatus?: SupplierPaymentStatus;
  order?: OrderRecord | null;
  error?: string;
  raw?: any;
}> {
  const lockKey = orderRef.trim().toUpperCase();
  const inFlight = inFlightCjPayments.get(lockKey);
  if (inFlight) {
    return inFlight;
  }

  const run = (async () => {
    const order = await getOrderByRef(lockKey);
    if (!order) {
      return { success: false, error: 'Order not found.' };
    }
    if (order.payment_status !== 'paid') {
      return {
        success: false,
        error: 'Customer payment must be verified before paying supplier.',
        order,
      };
    }
    if (!order.cj_order_id) {
      return {
        success: false,
        error: 'Order must be created in CJdropshipping before supplier payment.',
        order,
      };
    }
    if (order.payment_mode === 'test' && !options?.allowTestMode) {
      return {
        success: false,
        manualRequired: true,
        error: 'Paystack Test Mode orders cannot trigger real CJ Wallet balance deductions.',
        order,
      };
    }

    if (
      order.cj_payment_status === 'supplier_payment_confirmed' ||
      order.cj_order_status === 'PAID' ||
      order.cj_order_status === 'SHIPPED' ||
      order.cj_order_status === 'DELIVERED'
    ) {
      return {
        success: true,
        alreadyPaid: true,
        supplierPaymentStatus: 'supplier_payment_confirmed' as SupplierPaymentStatus,
        order,
      };
    }

    if (order.cj_payment_status === 'supplier_payment_processing') {
      return {
        success: false,
        supplierPaymentStatus: 'supplier_payment_processing' as SupplierPaymentStatus,
        error: 'Supplier balance payment is already processing for this order.',
        order,
      };
    }

    if (!cjClient.hasApiKey()) {
      return {
        success: false,
        manualRequired: true,
        error: 'CJ_API_KEY is not configured on server.',
        order,
      };
    }

    const supplierDueUsd = calculateSupplierTotalUsd(order);
    let balanceRes: { success: boolean; amount?: number; error?: string } = {
      success: false,
      amount: 0,
    };
    try {
      balanceRes = await cjClient.getBalance();
    } catch (err: any) {
      balanceRes = { success: false, amount: 0, error: err?.message || 'Unable to query CJ Wallet balance.' };
    }

    const availableBalanceUsd = Number(balanceRes.amount || 0);
    if (!balanceRes.success || availableBalanceUsd < supplierDueUsd) {
      const reason = !balanceRes.success
        ? `Unable to verify CJ Wallet balance (${balanceRes.error || 'API error'}). Supplier payment due: $${supplierDueUsd.toFixed(2)} USD.`
        : `CJ Wallet balance is $${availableBalanceUsd.toFixed(2)} USD ($${supplierDueUsd.toFixed(2)} USD required for supplier product + shipping). Top up your CJ Wallet or settle manually in CJdropshipping Orders > Dropshipping Orders.`;

      const updated = await updateOrderRecord(lockKey, {
        cj_payment_status: 'awaiting_supplier_payment',
        cj_payment_error: reason,
      });

      await createAdminNotification({
        notificationKey: `awaiting_supplier_payment:${lockKey}:${order.cj_order_id}`,
        eventType: 'awaiting_supplier_payment',
        severity: 'warning',
        orderRef: lockKey,
        title: `Awaiting Supplier Payment (${lockKey})`,
        message: reason,
        metadata: {
          orderRef: lockKey,
          cjOrderId: order.cj_order_id,
          supplierDueUsd,
          availableBalanceUsd,
        },
      });

      sendAdminAlertEmail({
        subject: `Awaiting Supplier Payment: ${lockKey} ($${supplierDueUsd.toFixed(2)} USD)`,
        heading: 'Manual CJ Supplier Payment Needed',
        summary: reason,
        details: [
          { label: 'Order Reference', value: lockKey },
          { label: 'CJ Order ID', value: order.cj_order_id },
          { label: 'Supplier Due (USD)', value: `$${supplierDueUsd.toFixed(2)}` },
          { label: 'Available CJ Wallet', value: `$${availableBalanceUsd.toFixed(2)}` },
        ],
      }).catch(() => undefined);

      return {
        success: false,
        manualRequired: true,
        supplierDueUsd,
        availableBalanceUsd,
        supplierPaymentStatus: 'awaiting_supplier_payment' as SupplierPaymentStatus,
        order: updated || order,
        error: reason,
      };
    }

    await updateOrderRecord(lockKey, {
      cj_payment_status: 'supplier_payment_processing',
      cj_payment_error: null,
    });

    try {
      const payRes = await cjClient.payBalance(order.cj_order_id);
      if (!payRes.success) {
        const failReason =
          payRes.error ||
          'CJ Wallet balance payment was declined. Please approve and pay manually in CJdropshipping.';
        const updated = await updateOrderRecord(lockKey, {
          cj_payment_status: 'supplier_payment_failed',
          cj_payment_error: failReason,
        });
        await createAdminNotification({
          notificationKey: `supplier_payment_failed:${lockKey}:${Date.now()}`,
          eventType: 'supplier_payment_failed',
          severity: 'error',
          orderRef: lockKey,
          title: `Supplier Payment Failed (${lockKey})`,
          message: failReason,
          metadata: { orderRef: lockKey, cjOrderId: order.cj_order_id, supplierDueUsd },
        });
        sendAdminAlertEmail({
          subject: `Supplier Payment Failed: ${lockKey}`,
          heading: 'CJ Balance Payment Declined',
          summary: failReason,
          details: [
            { label: 'Order Reference', value: lockKey },
            { label: 'CJ Order ID', value: order.cj_order_id },
            { label: 'Supplier Due (USD)', value: `$${supplierDueUsd.toFixed(2)}` },
          ],
        }).catch(() => undefined);

        return {
          success: false,
          supplierDueUsd,
          availableBalanceUsd,
          supplierPaymentStatus: 'supplier_payment_failed' as SupplierPaymentStatus,
          order: updated || order,
          error: failReason,
          raw: payRes.data,
        };
      }

      const paidNow = new Date().toISOString();
      const updated = await updateOrderRecord(lockKey, {
        cj_order_status: 'PAID',
        cj_payment_status: 'supplier_payment_confirmed',
        cj_paid_at: paidNow,
        cj_payment_error: null,
        status: 'processing',
      });

      if (updated) {
        await sendOrderLifecycleEmail(updated, 'order_processing').catch((err) => {
          console.warn('[Supplier Payment] Processing email notice:', err);
        });
      }

      await createAdminNotification({
        notificationKey: `supplier_payment_confirmed:${lockKey}:${order.cj_order_id}`,
        eventType: 'supplier_payment_confirmed',
        severity: 'success',
        orderRef: lockKey,
        title: `Supplier Paid & Processing (${lockKey})`,
        message: `CJ Order ${order.cj_order_id} paid ($${supplierDueUsd.toFixed(2)} USD via CJ Wallet). Supplier order is processing.`,
        metadata: {
          orderRef: lockKey,
          cjOrderId: order.cj_order_id,
          supplierDueUsd,
        },
      });

      return {
        success: true,
        supplierDueUsd,
        availableBalanceUsd,
        supplierPaymentStatus: 'supplier_payment_confirmed' as SupplierPaymentStatus,
        order: updated || order,
        raw: payRes.data,
      };
    } catch (err: any) {
      const failReason = err?.message || 'Unexpected error calling CJ payBalance.';
      const updated = await updateOrderRecord(lockKey, {
        cj_payment_status: 'supplier_payment_failed',
        cj_payment_error: failReason,
      });
      return {
        success: false,
        supplierDueUsd,
        availableBalanceUsd,
        supplierPaymentStatus: 'supplier_payment_failed' as SupplierPaymentStatus,
        order: updated || order,
        error: failReason,
      };
    }
  })().finally(() => {
    inFlightCjPayments.delete(lockKey);
  });

  inFlightCjPayments.set(lockKey, run);
  return run;
}

async function finalizeVerifiedPaystackOrder(
  reference: string,
  options?: { cancelledByCustomer?: boolean }
): Promise<{
  verified: boolean;
  deduplicated?: boolean;
  supabaseSynced?: boolean;
  emailConfirmationSent?: boolean;
  paymentStatus: 'paid' | 'failed' | 'abandoned' | 'cancelled';
  rawStatus?: string;
  gatewayResponse?: string | null;
  channel?: string | null;
  message?: string;
  order?: OrderRecord;
}> {
  const cleanRef = reference.trim();
  const existingFlight = inFlightFinalizations.get(cleanRef);
  if (existingFlight) {
    return existingFlight;
  }

  const run = executeFinalizeVerifiedPaystackOrder(cleanRef, options).finally(() => {
    inFlightFinalizations.delete(cleanRef);
  });
  inFlightFinalizations.set(cleanRef, run);
  return run;
}

async function executeFinalizeVerifiedPaystackOrder(
  cleanRef: string,
  options?: { cancelledByCustomer?: boolean }
): Promise<{
  verified: boolean;
  deduplicated?: boolean;
  supabaseSynced?: boolean;
  emailConfirmationSent?: boolean;
  paymentStatus: 'paid' | 'failed' | 'abandoned' | 'cancelled';
  rawStatus?: string;
  gatewayResponse?: string | null;
  channel?: string | null;
  message?: string;
  order?: OrderRecord;
}> {

  // Check already verified & created order first (prevents duplicate charges/orders)
  const existingPaidOrder = await getOrderByPaymentRef(cleanRef);
  if (existingPaidOrder) {
    return {
      verified: true,
      deduplicated: true,
      supabaseSynced: isSupabaseAdminConfigured(),
      emailConfirmationSent: Boolean(existingPaidOrder.notified_order_confirmed_at),
      paymentStatus: 'paid',
      order: existingPaidOrder,
    };
  }

  const verifyRes = await paystackClient.verifyTransaction(cleanRef);
  const tx = verifyRes?.data;
  const pendingSession = await getPendingPaymentSession(cleanRef);

  // Reconstruct authoritative draft either from server session or HMAC-signed transaction metadata
  let draftRecord: OrderRecord | null = pendingSession?.recordDraft || null;
  let expectedAmountKobo = pendingSession?.amountKobo || 0;
  let expectedCurrency = pendingSession?.currency || 'NGN';
  let expectedMode: 'test' | 'live' =
    pendingSession?.mode || (tx?.domain === 'live' ? 'live' : 'test');

  if (!draftRecord && tx?.metadata && typeof tx.metadata === 'object') {
    const meta = tx.metadata as Record<string, any>;
    if (
      meta.snapshotPayload &&
      typeof meta.snapshotSig === 'string' &&
      paystackClient.verifyMetadataSnapshot(meta.snapshotPayload, meta.snapshotSig)
    ) {
      const snap = meta.snapshotPayload.snapshot as OrderRecord;
      if (snap && snap.order_ref) {
        draftRecord = snap;
        expectedAmountKobo = Number(meta.snapshotPayload.amountKobo) || 0;
        expectedCurrency = (meta.snapshotPayload.currency || 'NGN') as SupportedCurrency;
        expectedMode = tx.domain === 'live' ? 'live' : 'test';
      }
    }
  }

  if (draftRecord?.idempotency_key) {
    const existingByIdem = await getOrderByIdempotencyKey(draftRecord.idempotency_key);
    if (existingByIdem) {
      return {
        verified: true,
        deduplicated: true,
        supabaseSynced: isSupabaseAdminConfigured(),
        emailConfirmationSent: Boolean(existingByIdem.notified_order_confirmed_at),
        paymentStatus: 'paid',
        order: existingByIdem,
      };
    }
  }

  const rawStatus = String(tx?.status || '').toLowerCase();

  if (rawStatus === 'success') {
    const activeGatewayMode = paystackClient.getMode();
    if (
      (activeGatewayMode === 'live' && tx?.domain && tx.domain !== 'live') ||
      (activeGatewayMode === 'test' && tx?.domain && tx.domain !== 'test')
    ) {
      return {
        verified: false,
        paymentStatus: 'failed',
        rawStatus,
        message: 'Paystack transaction environment does not match active server gateway mode.',
      };
    }

    if (!draftRecord || expectedAmountKobo < 100) {
      return {
        verified: false,
        paymentStatus: 'failed',
        rawStatus,
        message: 'Could not match verified transaction to a valid checkout session.',
      };
    }

    const paidCurrency = String(tx?.currency || '').toUpperCase();
    const paidAmountKobo = Number(tx?.amount || 0);
    if (paidCurrency !== expectedCurrency || paidAmountKobo < expectedAmountKobo) {
      await updatePendingPaymentSession(cleanRef, {
        status: 'failed',
        gatewayResponse: 'Amount or currency mismatch',
      });
      await recordPaymentTransaction({
        payment_reference: cleanRef,
        order_ref: draftRecord.order_ref,
        email: draftRecord.email,
        amount_kobo: paidAmountKobo || expectedAmountKobo,
        currency: expectedCurrency,
        payment_mode: expectedMode,
        payment_status: 'failed',
        channel: tx?.channel || null,
        gateway_response: 'Amount or currency mismatch',
        paid_at: null,
      });
      await logAutomationEvent(
        'payment_mismatch',
        `Rejected Paystack payment ${cleanRef}: expected ${expectedAmountKobo} ${expectedCurrency}, got ${paidAmountKobo} ${paidCurrency || 'UNKNOWN'}.`,
        draftRecord.order_ref,
        'error'
      );
      return {
        verified: false,
        paymentStatus: 'failed',
        rawStatus,
        message: 'Verified payment amount or currency did not match your order total.',
      };
    }

    const paidAt = tx?.paid_at || new Date().toISOString();
    const finalRecord: OrderRecord = {
      ...draftRecord,
      status: 'confirmed',
      payment_status: 'paid',
      payment_provider: 'paystack',
      payment_reference: cleanRef,
      payment_mode: expectedMode,
      paid_at: paidAt,
      updated_at: new Date().toISOString(),
    };

    // Create customer order ONLY AFTER verified Paystack payment confirmation
    // Never trigger real CJdropshipping purchases during Paystack transactions here
    const { order, deduplicated, supabaseSynced } = await createOrGetIdempotentOrder(finalRecord);

    await updatePendingPaymentSession(cleanRef, {
      status: 'paid',
      gatewayResponse: tx?.gateway_response || 'Approved',
    });

    await recordPaymentTransaction({
      payment_reference: cleanRef,
      order_ref: order.order_ref,
      email: order.email,
      amount_kobo: paidAmountKobo,
      currency: order.currency,
      payment_mode: expectedMode,
      payment_status: 'paid',
      channel: tx?.channel || null,
      gateway_response: tx?.gateway_response || 'Approved',
      paid_at: paidAt,
    });

    let orderToReturn = order;
    let emailConfirmationSent = false;
    if (!deduplicated) {
      const txCurrencyCode = orderToReturn.currency || 'NGN';
      const displayTotal =
        typeof orderToReturn.usd_display_price === 'number' && orderToReturn.usd_display_price > 0
          ? `$${(orderToReturn.usd_display_price * orderToReturn.quantity).toFixed(2)}`
          : '$89.00';
      const paidFormatted =
        txCurrencyCode === 'NGN'
          ? `₦${Number(orderToReturn.total_amount || 0).toLocaleString('en-US')}`
          : `${Number(orderToReturn.total_amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${txCurrencyCode}`;

      await logAutomationEvent(
        'payment_verified',
        `Verified Paystack ${expectedMode.toUpperCase()} payment ${cleanRef} (${paidFormatted} ${txCurrencyCode}) for order ${orderToReturn.order_ref}.`,
        orderToReturn.order_ref,
        'success'
      );
      await logAutomationEvent(
        'order_created',
        `Order ${orderToReturn.order_ref} created for ${orderToReturn.customer_name} (${orderToReturn.quantity}x ${orderToReturn.variant_name || 'Standard'}).`,
        orderToReturn.order_ref,
        'success'
      );

      await createAdminNotification({
        notificationKey: `new_paid_order:${orderToReturn.order_ref}`,
        eventType: 'new_paid_order',
        severity: 'success',
        orderRef: orderToReturn.order_ref,
        title: `New Paid Order: ${orderToReturn.order_ref}${expectedMode === 'test' ? ' (Test Mode)' : ''}`,
        message: `${orderToReturn.customer_name} purchased ${orderToReturn.quantity}x ${orderToReturn.variant_name || 'Standard'} — ${paidFormatted} ${txCurrencyCode} (displayed ${displayTotal} USD).`,
        metadata: {
          orderRef: orderToReturn.order_ref,
          paymentReference: cleanRef,
          paymentMode: expectedMode,
          totalNgn: txCurrencyCode === 'NGN' ? orderToReturn.total_amount : undefined,
          totalAmount: orderToReturn.total_amount,
          currency: txCurrencyCode,
          displayUsd: orderToReturn.usd_display_price,
        },
      });

      sendAdminAlertEmail({
        subject: `New Auggie Tech Paid Order: ${orderToReturn.order_ref}${expectedMode === 'test' ? ' [TEST MODE]' : ''}`,
        heading: 'New Paid Order Received',
        summary: `Verified Paystack payment received from ${orderToReturn.customer_name} (${orderToReturn.email}).`,
        details: [
          { label: 'Order Reference', value: orderToReturn.order_ref },
          { label: 'Customer', value: `${orderToReturn.customer_name} (${orderToReturn.city}, ${orderToReturn.country})` },
          { label: 'Amount Paid (Paystack)', value: `${paidFormatted} ${txCurrencyCode}` },
          { label: 'Displayed Storefront Price', value: `${displayTotal} USD` },
          { label: 'Paystack Ref', value: cleanRef },
          { label: 'Mode', value: expectedMode.toUpperCase() },
        ],
      }).catch(() => undefined);

      const emailRes = await sendOrderLifecycleEmail(orderToReturn, 'order_confirmed').catch((err) => {
        console.warn('[Paystack Verify] Confirmation email warning:', err);
        return { sent: false };
      });
      emailConfirmationSent = Boolean(emailRes?.sent);

      if (!emailConfirmationSent) {
        const lineSubtotalAmount = Number(orderToReturn.unit_price || 0) * Math.max(1, Number(orderToReturn.quantity) || 1);
        const formattedTotalPaid = `${Number(orderToReturn.total_amount || 0).toLocaleString('en-US', { minimumFractionDigits: txCurrencyCode === 'NGN' ? 0 : 2, maximumFractionDigits: 2 })} ${txCurrencyCode}`;
        const formattedUnitPrice = `${Number(orderToReturn.unit_price || 0).toLocaleString('en-US', { minimumFractionDigits: txCurrencyCode === 'NGN' ? 0 : 2, maximumFractionDigits: 2 })} ${txCurrencyCode}`;
        const formattedSubtotal = `${lineSubtotalAmount.toLocaleString('en-US', { minimumFractionDigits: txCurrencyCode === 'NGN' ? 0 : 2, maximumFractionDigits: 2 })} ${txCurrencyCode}`;
        const formattedShipping =
          orderToReturn.shipping_cost > 0
            ? `${Number(orderToReturn.shipping_cost).toLocaleString('en-US', { minimumFractionDigits: txCurrencyCode === 'NGN' ? 0 : 2, maximumFractionDigits: 2 })} ${txCurrencyCode}`
            : 'Free';
        const hasUsdDiscount =
          typeof orderToReturn.original_usd_price === 'number' &&
          typeof orderToReturn.usd_display_price === 'number' &&
          orderToReturn.original_usd_price > orderToReturn.usd_display_price &&
          orderToReturn.usd_display_price > 0;
        const formattedDiscount = hasUsdDiscount
          ? `${((orderToReturn.original_usd_price! - orderToReturn.usd_display_price!) * Math.max(1, Number(orderToReturn.quantity) || 1)).toFixed(2)} USD`
          : undefined;

        const queuedTask = await queueEmailTask('payment_confirmation', orderToReturn.email, orderToReturn.order_ref, {
          customerName: orderToReturn.customer_name,
          orderNumber: orderToReturn.order_ref,
          orderRef: orderToReturn.order_ref,
          productName: orderToReturn.product_name,
          productImage: orderToReturn.product_image || null,
          variantName: orderToReturn.variant_name || null,
          quantity: orderToReturn.quantity,
          unitPrice: formattedUnitPrice,
          subtotal: formattedSubtotal,
          shippingFee: formattedShipping,
          discount: formattedDiscount,
          amountPaid: formattedTotalPaid,
          currency: txCurrencyCode,
          orderStatus: String(orderToReturn.status || 'confirmed').toUpperCase(),
          paymentStatus: 'Paid',
          paymentReference: cleanRef,
          estimatedDelivery: '7–14 days, subject to delivery location and logistics.',
          supportEmail: getSupportEmail(),
          address: orderToReturn.address,
          city: orderToReturn.city,
          country: orderToReturn.country,
          items: [
            {
              productName: orderToReturn.product_name,
              variantName: orderToReturn.variant_name || null,
              productImage: orderToReturn.product_image || null,
              quantity: orderToReturn.quantity,
              unitPrice: formattedUnitPrice,
              lineTotal: formattedSubtotal,
            },
          ],
        }).catch((err) => {
          console.warn('[Automation Engine] Queue task warning:', err);
          return null;
        });

        if (queuedTask?.status === 'sent') {
          emailConfirmationSent = true;
        }
      }
    }

    // Auto-dispatch verified Live Mode orders to CJdropshipping (keep Test Mode strictly blocked)
    // Option B (default CJ_PAY_TYPE=3): creates the unpaid CJ order and leaves supplier payment manual.
    if (expectedMode === 'live' && cjClient.hasApiKey() && !orderToReturn.cj_order_id) {
      try {
        console.log(
          `[Auto-Fulfillment] Auto-dispatching live verified order ${orderToReturn.order_ref} to CJdropshipping...`
        );
        const dispatchRes = await dispatchOrderRecordToCj(orderToReturn);
        if (dispatchRes.success && dispatchRes.order) {
          orderToReturn = dispatchRes.order;
          const cjPayType = cjClient.getConfiguredPayType();
          if (cjPayType === 2) {
            const autoPay = await settleCjSupplierPayment(orderToReturn.order_ref, { trigger: 'auto' });
            if (autoPay.order) {
              orderToReturn = autoPay.order;
            }
          }
        }
      } catch (err: any) {
        console.error(
          `[Auto-Fulfillment] Error auto-dispatching order ${orderToReturn.order_ref} to CJ:`,
          err
        );
      }
    } else if (expectedMode === 'test') {
      console.log(
        `[Auto-Fulfillment] Order ${orderToReturn.order_ref} is in Test Mode. Real CJ fulfilment dispatch blocked.`
      );
    }

    return {
      verified: true,
      deduplicated,
      supabaseSynced,
      emailConfirmationSent,
      paymentStatus: 'paid',
      rawStatus,
      gatewayResponse: tx?.gateway_response || 'Successful',
      channel: tx?.channel || null,
      order: orderToReturn,
    };
  }

  // Handle failed, abandoned, or cancelled states cleanly without creating any order
  const mappedStatus: 'failed' | 'abandoned' | 'cancelled' = options?.cancelledByCustomer
    ? 'cancelled'
    : rawStatus === 'failed' || rawStatus === 'reversed'
      ? 'failed'
      : 'abandoned';

  await updatePendingPaymentSession(cleanRef, {
    status: mappedStatus,
    gatewayResponse: tx?.gateway_response || null,
  });

  await recordPaymentTransaction({
    payment_reference: cleanRef,
    order_ref: draftRecord?.order_ref || null,
    email: draftRecord?.email || tx?.customer?.email || 'unknown',
    amount_kobo: Number(tx?.amount || expectedAmountKobo || 0),
    currency: expectedCurrency,
    payment_mode: expectedMode,
    payment_status: mappedStatus,
    channel: tx?.channel || null,
    gateway_response: tx?.gateway_response || null,
    paid_at: null,
  });

  await logAutomationEvent(
    `payment_${mappedStatus}`,
    `Paystack payment ${cleanRef} ended with status "${mappedStatus}" (${tx?.gateway_response || rawStatus || mappedStatus}). No order created.`,
    draftRecord?.order_ref || null,
    mappedStatus === 'failed' ? 'error' : 'warning'
  );

  if (mappedStatus === 'failed') {
    await createAdminNotification({
      notificationKey: `payment_failed:${cleanRef}`,
      eventType: 'webhook_error',
      severity: 'error',
      orderRef: draftRecord?.order_ref || null,
      title: `Paystack Payment Failed (${cleanRef})`,
      message: `Customer payment attempt failed (${tx?.gateway_response || 'declined'}). No order was created.`,
      metadata: { reference: cleanRef, gatewayResponse: tx?.gateway_response || null },
    });
  }

  const friendlyMessage =
    mappedStatus === 'cancelled'
      ? 'Payment was cancelled. No order was created — you can try again when ready.'
      : mappedStatus === 'failed'
        ? `Payment was declined (${tx?.gateway_response || 'failed'}). No order was created.`
        : 'Payment was not completed and remains abandoned. No order was created.';

  return {
    verified: false,
    paymentStatus: mappedStatus,
    rawStatus: rawStatus || mappedStatus,
    gatewayResponse: tx?.gateway_response || null,
    message: friendlyMessage,
  };
}

export function createApiApp(): Express {
  const app = express();

  // Baseline API security & cache-control headers (preserving iframe embedding compatibility)
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    if (
      req.path.startsWith('/api/admin') ||
      req.path.startsWith('/api/payments') ||
      req.path.startsWith('/api/orders') ||
      req.path.startsWith('/api/webhooks')
    ) {
      res.setHeader('Cache-Control', 'no-store');
    }
    if (req.body !== undefined && req.readableEnded) {
      (req as any)._body = true;
    }
    next();
  });

  // Paystack Webhook route captures raw Buffer before express.json() for HMAC-SHA512 verification
  app.post(
    '/api/webhooks/paystack',
    express.raw({ type: 'application/json', limit: '256kb' }),
    async (req: Request, res: Response) => {
      try {
        const rawBody = Buffer.isBuffer((req as any).rawBody)
          ? ((req as any).rawBody as Buffer)
          : Buffer.isBuffer(req.body)
            ? req.body
            : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));

        const signature = req.headers['x-paystack-signature'] as string | undefined;
        if (!paystackClient.verifyWebhookSignature(rawBody, signature)) {
          return res.status(401).json({ error: 'Invalid Paystack webhook signature.' });
        }

        const eventPayload = JSON.parse(rawBody.toString('utf8') || '{}');
        const eventName = String(eventPayload?.event || '');
        const ref = String(eventPayload?.data?.reference || '').trim();

        if (eventName === 'charge.success' && ref) {
          await finalizeVerifiedPaystackOrder(ref);
        } else if ((eventName === 'charge.failed' || eventName === 'charge.abandoned') && ref) {
          const nextStatus = eventName === 'charge.failed' ? 'failed' : 'abandoned';
          const session = await getPendingPaymentSession(ref);
          await updatePendingPaymentSession(ref, {
            status: nextStatus,
            gatewayResponse: eventPayload?.data?.gateway_response || eventName,
          });
          await recordPaymentTransaction({
            payment_reference: ref,
            order_ref: session?.orderRefCandidate || null,
            email: eventPayload?.data?.customer?.email || session?.email || 'unknown',
            amount_kobo: Number(eventPayload?.data?.amount || session?.amountKobo || 0),
            currency: (String(eventPayload?.data?.currency || session?.currency || 'NGN').toUpperCase() as SupportedCurrency),
            payment_mode: eventPayload?.data?.domain === 'live' ? 'live' : 'test',
            payment_status: nextStatus,
            channel: eventPayload?.data?.channel || null,
            gateway_response: eventPayload?.data?.gateway_response || eventName,
            paid_at: null,
          });
          await logAutomationEvent(
            `webhook_${eventName.replace(/\./g, '_')}`,
            `Paystack webhook reported ${eventName} for ${ref} (${eventPayload?.data?.gateway_response || 'no detail'}). No order created.`,
            session?.orderRefCandidate || null,
            nextStatus === 'failed' ? 'error' : 'warning'
          );
          if (nextStatus === 'failed') {
            await createAdminNotification({
              notificationKey: `payment_failed:${ref}`,
              eventType: 'webhook_error',
              severity: 'error',
              orderRef: session?.orderRefCandidate || null,
              title: `Paystack Payment Failed (${ref})`,
              message: `Webhook reported failed payment (${eventPayload?.data?.gateway_response || 'declined'}). No order was created.`,
              metadata: { reference: ref, event: eventName, gatewayResponse: eventPayload?.data?.gateway_response || null },
            });
          }
        }

        return res.status(200).json({ received: true });
      } catch (err: any) {
        console.error('[Paystack Webhook Error]:', err);
        if (err instanceof SyntaxError) {
          return res.status(400).json({ error: 'Invalid webhook payload' });
        }
        return res.status(500).json({ error: 'Temporary server error processing webhook' });
      }
    }
  );

  // CJ Webhook route captures raw Buffer before express.json() for HMAC-SHA256 verification
  app.post(
    '/api/webhooks/cj',
    express.raw({ type: 'application/json', limit: '256kb' }),
    async (req: Request, res: Response) => {
      try {
        const rawBody = Buffer.isBuffer((req as any).rawBody)
          ? ((req as any).rawBody as Buffer)
          : Buffer.isBuffer(req.body)
            ? req.body
            : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));

        const signHeader = (req.headers['sign'] || req.headers['Sign']) as string | undefined;
        const customSecretHeader = (req.headers['x-cj-webhook-secret'] || req.headers['X-CJ-Webhook-Secret']) as string | undefined;

        const verification = await cjClient.verifyWebhookSignatureAsync(rawBody, signHeader, customSecretHeader);
        if (!verification.valid) {
          return res.status(401).json({ error: verification.reason || 'Unauthorized webhook signature' });
        }

        const payload = JSON.parse(rawBody.toString('utf8') || '{}');
        const params = payload?.params || payload?.data || payload || {};

        const storeOrderList = Array.isArray(params.storeOrderNumbers)
          ? params.storeOrderNumbers.map((s: any) => String(s).trim())
          : params.storeOrderNumbers
            ? [String(params.storeOrderNumbers).trim()]
            : [];

        const orderNumber = String(
          params.orderNumber ||
          params.orderRef ||
          params.storeOrderId ||
          storeOrderList[0] ||
          ''
        ).trim();

        const cjOrderId = String(params.orderId || params.cjOrderId || '').trim();
        const cjStatus = String(
          params.trackingStatus ||
          params.trackStatus ||
          params.orderStatus ||
          params.status ||
          ''
        ).trim();

        // Support all officially documented tracking number fields from CJ logistics webhooks
        const trackNumber = String(
          params.trackingNumber ||
          params.trackNumber ||
          params.logisticsTrackNumber ||
          params.waybillNumber ||
          params.billCode ||
          ''
        ).trim();

        const logisticName = String(
          params.logisticName ||
          params.logisticsName ||
          params.shippingMethod ||
          ''
        ).trim();

        let order: OrderRecord | null = null;
        if (orderNumber) {
          order = await getOrderByRef(orderNumber);
        }
        if (!order && storeOrderList.length > 0) {
          for (const num of storeOrderList) {
            if (num) {
              order = await getOrderByRef(num);
              if (order) break;
            }
          }
        }
        if (!order && cjOrderId) {
          order = await getOrderByCjOrderId(cjOrderId);
        }

        if (!order) {
          return res.status(200).json({ received: true, matched: false });
        }

        const effectiveTracking = trackNumber || order.tracking_number || '';
        const cjTrackUrl = cjClient.extractTrackingUrlFromData(params);
        const nextStatus = mapCjStatusToLocal(cjStatus, Boolean(effectiveTracking));
        const trackingUrl = effectiveTracking
          ? buildTrackingUrl(effectiveTracking, cjTrackUrl || order.tracking_url)
          : cjTrackUrl || order.tracking_url || null;
        const nextSupplierPayStatus = deriveSupplierPaymentStatusFromCjStatus(
          cjStatus,
          order.cj_payment_status
        );
        const cjPaidConfirmed = isCjPaidOrProcessingStatus(cjStatus);

        const updated = await updateOrderRecord(order.order_ref, {
          status: nextStatus,
          cj_order_id: cjOrderId || order.cj_order_id || null,
          cj_order_status: cjStatus || order.cj_order_status || null,
          cj_payment_status: nextSupplierPayStatus,
          ...(cjPaidConfirmed
            ? {
                cj_paid_at: order.cj_paid_at || new Date().toISOString(),
                cj_payment_error: null,
              }
            : {}),
          tracking_number: effectiveTracking || null,
          tracking_url: trackingUrl,
          logistic_name: logisticName || order.logistic_name || null,
        });

        if (updated) {
          if (nextStatus === 'delivered') {
            await createAdminNotification({
              notificationKey: `order_delivered:${updated.order_ref}`,
              eventType: 'order_delivered',
              severity: 'success',
              orderRef: updated.order_ref,
              title: `Order Delivered (${updated.order_ref})`,
              message: `Carrier confirmed delivery for ${updated.customer_name}.`,
            });
            await sendOrderLifecycleEmail(updated, 'order_delivered');
          } else if (nextStatus === 'shipped' && updated.tracking_number) {
            await createAdminNotification({
              notificationKey: `order_shipped:${updated.order_ref}:${updated.tracking_number}`,
              eventType: 'order_shipped',
              severity: 'info',
              orderRef: updated.order_ref,
              title: `Tracking Assigned & Shipped (${updated.order_ref})`,
              message: `Carrier ${logisticName || updated.logistic_name || 'Courier'} tracking: ${updated.tracking_number}`,
            });
            await sendOrderLifecycleEmail(updated, 'order_shipped');
          } else if (nextStatus === 'cancelled') {
            await createAdminNotification({
              notificationKey: `cj_order_cancelled:${updated.order_ref}`,
              eventType: 'cj_order_failed',
              severity: 'error',
              orderRef: updated.order_ref,
              title: `Supplier Order Cancelled (${updated.order_ref})`,
              message: `Supplier webhook reported status "${cjStatus}" for order ${updated.order_ref}.`,
            });
            await sendOrderLifecycleEmail(updated, 'order_problem', {
              problemReason: 'Your order experienced a fulfillment cancellation or delay and our support team is resolving it.',
            });
          } else if (nextStatus === 'processing' && updated.payment_status === 'paid') {
            await sendOrderLifecycleEmail(updated, 'order_processing');
          }
        }

        return res.status(200).json({
          received: true,
          matched: true,
          orderRef: order.order_ref,
          status: nextStatus,
        });
      } catch (err: any) {
        console.error('[CJ Webhook Error]:', err);
        return res.status(400).json({ error: err.message || 'Invalid webhook payload' });
      }
    }
  );

  app.use(express.json({ limit: '256kb' }));

  // ------------------------------------------------------------------
  // Public CJdropshipping & Storefront Routes (Customer-Safe Only)
  // ------------------------------------------------------------------

  app.get('/api/cj/status', async (req: Request, res: Response) => {
    const limit = checkRateLimit(req, 'cj-status', 30, 60 * 1000);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      return res.status(429).json({ error: 'Too many status requests. Please wait a moment.' });
    }
    try {
      const status = await cjClient.checkStatus();
      return res.json(status);
    } catch (err: any) {
      return res.status(500).json({
        configured: cjClient.hasApiKey(),
        authenticated: false,
        error: err.message || 'Internal server error checking CJ status',
      });
    }
  });

  app.get('/api/cj/products', requireAdmin, async (req: Request, res: Response) => {
    try {
      if (!cjClient.hasApiKey()) {
        return res.json({
          configured: false,
          message: 'CJ_API_KEY environment variable is not set.',
          list: [],
        });
      }
      const keyword = (req.query.keyword as string) || 'wireless charger';
      const page = Number(req.query.page) || 1;
      const size = Number(req.query.size) || 10;
      const result = await cjClient.searchProducts(keyword, page, size);
      return res.json({ configured: true, data: result });
    } catch (err: any) {
      return res.status(500).json({
        configured: cjClient.hasApiKey(),
        error: err.message || 'Failed to retrieve products from CJdropshipping',
      });
    }
  });

  const handlePublicProduct = async (req: Request, res: Response) => {
    try {
      if (!cjClient.hasApiKey()) {
        return res.json({ configured: false, product: null });
      }
      const force = req.query.refresh === '1';
      const adminProduct = await cjClient.getProductDetails(getTargetCjProductSku(), force);
      return res.json({
        configured: true,
        product: cjClient.toPublicProduct(adminProduct),
      });
    } catch (err: any) {
      console.error('[Store Product Error]:', err?.message || err);
      return res.status(500).json({
        configured: cjClient.hasApiKey(),
        error: 'Unable to load product details right now.',
      });
    }
  };
  app.get('/api/store/product', handlePublicProduct);
  app.get('/api/cj/product', handlePublicProduct);

  const handlePublicShipping = async (req: Request, res: Response) => {
    const limit = checkRateLimit(req, 'public-shipping', 60, 60 * 1000);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      return res.status(429).json({ error: 'Too many shipping calculation requests. Please try again shortly.' });
    }
    try {
      const countryCode = String(req.body?.countryCode || 'NG').trim().toUpperCase();
      const optionId = req.body?.optionId ? String(req.body.optionId).trim() : null;
      const quantity = Math.max(1, Number(req.body?.quantity) || 1);
      const rawCurrency = String(req.body?.currency || 'NGN').toUpperCase();
      const currency: SupportedCurrency = (['USD', 'NGN', 'GBP', 'EUR', 'CAD'] as const).includes(
        rawCurrency as SupportedCurrency
      )
        ? (rawCurrency as SupportedCurrency)
        : 'NGN';

      const { pricing } = await getLiveSyncedPricingConfig();
      const isNigeria = countryCode === 'NG';
      const flatUsd = isNigeria ? pricing.nigeriaShippingFeeUsd : pricing.internationalShippingFeeUsd;

      const resolvedVariant = cjClient.hasApiKey()
        ? await cjClient.resolveVariantByOptionId(optionId).catch(() => null)
        : null;

      if (!cjClient.hasApiKey() || !resolvedVariant?.vid) {
        return res.json({
          configured: cjClient.hasApiKey(),
          countryCode,
          options: [
            {
              shippingOptionId: 'ship-0',
              carrierName: isNigeria ? 'Standard Nigeria Delivery' : 'Standard International Delivery',
              estimatedDelivery: 'Calculated at dispatch',
              shippingCostUsd: flatUsd,
              shippingCost: convertUsdAmount(flatUsd, currency, pricing),
              currency,
            },
          ],
        });
      }

      const rawOptions = await cjClient.calculateFreight({
        endCountryCode: countryCode,
        vid: resolvedVariant.vid,
        quantity,
      });

      const options = rawOptions.map((opt, idx) => {
        const customerUsd =
          pricing.shippingPricingMode === 'cj_plus_markup'
            ? Number((opt.logisticPriceUsd + pricing.shippingMarkupUsd).toFixed(2))
            : flatUsd;
        return {
          shippingOptionId: `ship-${idx}`,
          carrierName: cjClient.formatCustomerCarrierName(opt.logisticName),
          estimatedDelivery: opt.logisticAging,
          shippingCostUsd: customerUsd,
          shippingCost: convertUsdAmount(customerUsd, currency, pricing),
          currency,
        };
      });

      return res.json({
        configured: true,
        countryCode,
        options,
      });
    } catch (err: any) {
      return res.status(200).json({
        configured: cjClient.hasApiKey(),
        error: err.message || 'Unable to fetch shipping options right now',
        options: [],
      });
    }
  };
  app.post('/api/store/shipping', handlePublicShipping);
  app.post('/api/cj/shipping', handlePublicShipping);

  app.get('/api/pricing/public', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const limit = checkRateLimit(req, 'pricing-public', 120, 60 * 1000);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      return res.status(429).json({ error: 'Too many pricing requests.' });
    }
    try {
      const { pricing, fxSnapshot } = await getLiveSyncedPricingConfig();
      const paystackMode = paystackClient.getMode();
      return res.json({
        pricing: toPublicPricing(pricing),
        fxRates: fxSnapshot,
        storeInfo: {
          supportEmail: getSupportEmail(),
          supportEmailConfigured: isSupportEmailExplicitlyConfigured(),
          paystackConfigured: paystackClient.isConfigured(),
          paystackMode,
          paystackTestMode: paystackMode !== 'live',
        },
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to load pricing settings' });
    }
  });

  // ------------------------------------------------------------------
  // Paystack Payment Initialization & Backend Verification Routes
  // ------------------------------------------------------------------

  app.get('/api/payments/paystack/config', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json(paystackClient.getPublicConfig());
  });

  app.post('/api/payments/paystack/initialize', async (req: Request, res: Response) => {
    const limit = checkRateLimit(req, 'paystack-init', 25, 5 * 60 * 1000);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      return res.status(429).json({ error: 'Too many checkout attempts. Please wait a moment and try again.' });
    }
    try {
      const config = paystackClient.getPublicConfig();
      if (!config.configured) {
        return res.status(503).json({
          error:
            config.configError ||
            (config.mode === 'mismatch'
              ? 'Payment configuration mismatch between public/secret keys and PAYSTACK_MODE.'
              : 'Paystack payment gateway is not configured on the server.'),
          mode: config.mode,
        });
      }

      // Fail fast BEFORE initializing a Paystack charge if configured Supabase credentials are invalid
      await verifySupabaseConnectionOrThrow();

      const body = req.body || {};
      const idempotencyKey = body.idempotencyKey
        ? String(body.idempotencyKey).trim()
        : `idem-${crypto.randomUUID()}`;

      // Prevent duplicate payments & duplicate orders for same checkout session
      const existingOrder = await getOrderByIdempotencyKey(idempotencyKey);
      if (existingOrder && existingOrder.payment_status === 'paid') {
        return res.json({
          alreadyPaid: true,
          emailConfirmationSent: Boolean(existingOrder.notified_order_confirmed_at),
          orderRef: existingOrder.order_ref,
          currency: existingOrder.currency,
          totalAmount: existingOrder.total_amount,
          paymentStatus: existingOrder.payment_status,
          status: existingOrder.status,
          paymentReference: existingOrder.payment_reference || null,
          paymentMode: existingOrder.payment_mode || config.mode,
        });
      }

      // Enforce NGN for all Test Mode transactions
      const txCurrency = config.currency as SupportedCurrency;
      const draftResult = await buildAuthoritativeOrderDraft(
        { ...body, idempotencyKey },
        txCurrency
      );

      if (draftResult.error || !draftResult.record || !draftResult.amountKobo) {
        return res.status(400).json({ error: draftResult.error || 'Invalid checkout payload.' });
      }

      const reference = `AUGPAY-${Date.now().toString(36).toUpperCase()}-${crypto
        .randomBytes(3)
        .toString('hex')
        .toUpperCase()}`;

      const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
        .split(',')[0]
        .trim()
        .toLowerCase();
      const safeProto = protoHeader === 'http' || protoHeader === 'https' ? protoHeader : 'https';
      const rawHost = String(req.headers['x-forwarded-host'] || req.get('host') || '')
        .split(',')[0]
        .trim();
      const appUrlFallback = (process.env.APP_URL || '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
      const callbackUrl = /^[a-z0-9.-]+(:\d+)?$/i.test(rawHost)
        ? `${safeProto}://${rawHost}/?paystack_ref=${encodeURIComponent(reference)}`
        : appUrlFallback
          ? `${appUrlFallback}/?paystack_ref=${encodeURIComponent(reference)}`
          : undefined;

      const snapshotPayload = {
        reference,
        amountKobo: draftResult.amountKobo,
        currency: txCurrency,
        idempotencyKey,
        orderRefCandidate: draftResult.record.order_ref,
        snapshot: draftResult.record as unknown as Record<string, unknown>,
      };
      const snapshotSig = paystackClient.signMetadataSnapshot(snapshotPayload);

      const initRes = await paystackClient.initializeTransaction({
        email: draftResult.record.email,
        amountKobo: draftResult.amountKobo,
        currency: txCurrency,
        reference,
        callbackUrl,
        metadata: {
          orderRefCandidate: draftResult.record.order_ref,
          idempotencyKey,
          paymentMode: config.mode,
          custom_fields: [
            {
              display_name: 'Order Reference',
              variable_name: 'order_ref',
              value: draftResult.record.order_ref,
            },
            {
              display_name: 'Product',
              variable_name: 'product_name',
              value: `${draftResult.record.product_name} (${draftResult.record.variant_name || 'Standard'}) x${draftResult.record.quantity}`,
            },
          ],
          snapshotPayload,
          snapshotSig,
        },
      });

      const finalReference = initRes.data!.reference || reference;
      const now = new Date().toISOString();
      await savePendingPaymentSession({
        reference: finalReference,
        idempotencyKey,
        orderRefCandidate: draftResult.record.order_ref,
        email: draftResult.record.email,
        amountKobo: draftResult.amountKobo,
        currency: txCurrency,
        mode: config.mode === 'live' ? 'live' : 'test',
        status: 'initialized',
        gatewayResponse: null,
        recordDraft: draftResult.record,
        createdAt: now,
        updatedAt: now,
      });

      await recordPaymentTransaction({
        payment_reference: finalReference,
        order_ref: draftResult.record.order_ref,
        email: draftResult.record.email,
        amount_kobo: draftResult.amountKobo,
        currency: txCurrency,
        payment_mode: config.mode === 'live' ? 'live' : 'test',
        payment_status: 'initialized',
        channel: null,
        gateway_response: null,
        paid_at: null,
      });

      return res.json({
        alreadyPaid: false,
        accessCode: initRes.data!.access_code,
        authorizationUrl: initRes.data!.authorization_url,
        reference: finalReference,
        publicKey: config.publicKey,
        mode: config.mode,
        currency: txCurrency,
        unitPrice: draftResult.unitPrice,
        shippingCost: draftResult.shippingCost,
        amount: draftResult.totalAmount,
        amountKobo: draftResult.amountKobo,
        orderRefCandidate: draftResult.record.order_ref,
      });
    } catch (err: any) {
      console.error('[Paystack Initialize Error]:', err);
      return res.status(500).json({ error: err.message || 'Unable to start payment.' });
    }
  });

  app.post('/api/payments/paystack/verify', async (req: Request, res: Response) => {
    const limit = checkRateLimit(req, 'paystack-verify', 40, 5 * 60 * 1000);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      return res.status(429).json({ error: 'Too many verification requests. Please wait a moment.' });
    }
    try {
      const reference = String(req.body?.reference || '').trim();
      const cancelled = Boolean(req.body?.cancelled === true);
      if (!reference) {
        return res.status(400).json({ error: 'Payment reference is required.' });
      }
      if (!paystackClient.isConfigured()) {
        return res.status(503).json({ error: 'Paystack credentials are not configured.' });
      }

      const result = await finalizeVerifiedPaystackOrder(reference, {
        cancelledByCustomer: cancelled,
      });

      if (!result.verified || !result.order) {
        return res.status(200).json({
          verified: false,
          paymentStatus: result.paymentStatus,
          rawStatus: result.rawStatus,
          gatewayResponse: result.gatewayResponse || null,
          message: result.message || 'Payment could not be verified.',
        });
      }

      return res.json({
        verified: true,
        deduplicated: Boolean(result.deduplicated),
        supabaseSynced: Boolean(result.supabaseSynced),
        emailConfirmationSent: Boolean(result.emailConfirmationSent),
        orderRef: result.order.order_ref,
        currency: result.order.currency,
        unitPrice: result.order.unit_price,
        shippingCost: result.order.shipping_cost,
        totalAmount: result.order.total_amount,
        status: result.order.status,
        paymentStatus: result.order.payment_status,
        paymentReference: result.order.payment_reference || reference,
        paymentMode: result.order.payment_mode || 'test',
        paidAt: result.order.paid_at || null,
        channel: result.channel || null,
      });
    } catch (err: any) {
      console.error('[Paystack Verify Error]:', err?.message || err);
      return res.status(500).json({
        verified: false,
        retryable: true,
        error: err?.message || 'Failed to verify payment.',
      });
    }
  });

  app.post('/api/orders/checkout', async (req: Request, res: Response) => {
    const limit = checkRateLimit(req, 'orders-checkout', 25, 5 * 60 * 1000);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      return res.status(429).json({ error: 'Too many checkout requests. Please wait a moment.' });
    }
    try {
      const body = req.body || {};
      const dryRun = Boolean(body.dryRun === true);
      const paymentReference = body.paymentReference ? String(body.paymentReference).trim() : '';

      if (!dryRun && paystackClient.isConfigured()) {
        if (!paymentReference) {
          return res.status(400).json({
            error: 'Complete Paystack payment before creating an order.',
          });
        }
        const verified = await finalizeVerifiedPaystackOrder(paymentReference);
        if (!verified.verified || !verified.order) {
          return res.status(402).json({
            error: verified.message || 'Payment verification failed. Order was not created.',
            paymentStatus: verified.paymentStatus,
          });
        }
        return res.json({
          success: true,
          deduplicated: Boolean(verified.deduplicated),
          supabaseSynced: Boolean(verified.supabaseSynced),
          orderRef: verified.order.order_ref,
          currency: verified.order.currency,
          unitPrice: verified.order.unit_price,
          shippingCost: verified.order.shipping_cost,
          totalAmount: verified.order.total_amount,
          status: verified.order.status,
          paymentStatus: verified.order.payment_status,
          paymentReference: verified.order.payment_reference,
          paymentMode: verified.order.payment_mode,
          preparedForCj: Boolean(verified.order.prepared_cj_payload),
        });
      }

      const draft = await buildAuthoritativeOrderDraft(body);
      if (draft.error || !draft.record) {
        return res.status(400).json({ error: draft.error || 'All required shipping fields must be provided.' });
      }

      if (dryRun) {
        const paymentConfirmed = Boolean(body.paymentConfirmed === true);
        return res.json({
          success: true,
          dryRun: true,
          deduplicated: false,
          orderRef: draft.record.order_ref,
          currency: draft.currency,
          unitPrice: draft.unitPrice,
          shippingCost: draft.shippingCost,
          totalAmount: draft.totalAmount,
          status: paymentConfirmed ? 'confirmed' : 'awaiting_payment',
          paymentStatus: paymentConfirmed ? 'paid' : 'pending',
          shippingMethod: draft.shippingMethod,
          preparedForCj: true,
        });
      }

      return res.status(503).json({
        error: 'Online payment gateway must be configured before placing live orders.',
      });
    } catch (err: any) {
      console.error('[Checkout API Error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to process checkout.' });
    }
  });

  app.post('/api/orders/track', async (req: Request, res: Response) => {
    try {
      const limit = checkRateLimit(req, 'orders-track', 40, 5 * 60 * 1000);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSec));
        return res.status(429).json({
          error: 'Too many order lookup requests. Please wait a moment and try again.',
        });
      }

      const orderRef = String(req.body?.orderRef || '').trim().toUpperCase();
      const email = String(req.body?.email || '').trim().toLowerCase();

      if (!orderRef || !email) {
        return res.status(400).json({ error: 'Please enter both your Order Reference and Email address.' });
      }

      let order = await getOrderByRef(orderRef);
      if (!order || order.email.trim().toLowerCase() !== email) {
        return res.status(404).json({
          error: 'No order found matching that Order Reference and email address.',
        });
      }

      let trackingEvents: Array<{ status: string; desc: string; time: string }> = [];
      if (cjClient.hasApiKey() && order.cj_order_id) {
        try {
          const detail = await cjClient.getOrderDetail(order.cj_order_id);
          if (detail && (detail.code === 200 || detail.code === '200') && detail.result !== false && detail.data) {
            const cjTrack = cjClient.extractTrackingNumberFromData(detail.data);
            const cjTrackUrl = cjClient.extractTrackingUrlFromData(detail.data);
            const cjStatus = detail.data.orderStatus ? String(detail.data.orderStatus).trim() : '';
            const cjLogistic = detail.data.logisticName ? String(detail.data.logisticName).trim() : '';

            if (cjTrack || cjStatus) {
              const nextStatus = mapCjStatusToLocal(cjStatus, Boolean(cjTrack || order.tracking_number));
              const trackNum = cjTrack || order.tracking_number || null;
              const cjPaidConfirmed = isCjPaidOrProcessingStatus(cjStatus);
              const updated = await updateOrderRecord(order.order_ref, {
                status: nextStatus,
                cj_order_status: cjStatus || order.cj_order_status || null,
                cj_payment_status: deriveSupplierPaymentStatusFromCjStatus(cjStatus, order.cj_payment_status),
                ...(cjPaidConfirmed
                  ? {
                      cj_paid_at: order.cj_paid_at || new Date().toISOString(),
                      cj_payment_error: null,
                    }
                  : {}),
                tracking_number: trackNum,
                tracking_url: trackNum ? buildTrackingUrl(trackNum, cjTrackUrl || order.tracking_url) : cjTrackUrl || order.tracking_url || null,
                logistic_name: cjLogistic || order.logistic_name || null,
              });
              if (updated) {
                order = updated;
                if (nextStatus === 'delivered') {
                  await sendOrderLifecycleEmail(updated, 'order_delivered');
                } else if (nextStatus === 'shipped' && updated.tracking_number) {
                  await sendOrderLifecycleEmail(updated, 'order_shipped');
                } else if (nextStatus === 'processing') {
                  await sendOrderLifecycleEmail(updated, 'order_processing');
                }
              }
            }
          }
        } catch (err) {
          console.warn('[Track Order] Fulfillment detail sync skipped:', err);
        }
      }

      if (cjClient.hasApiKey() && order.tracking_number) {
        try {
          const trackRes = await cjClient.getTrackInfo(order.tracking_number);
          const rawRoutes =
            trackRes?.data?.[0]?.routes ||
            trackRes?.data?.routes ||
            trackRes?.data?.trackList ||
            (Array.isArray(trackRes?.data) ? trackRes.data : []);
          if (Array.isArray(rawRoutes)) {
            trackingEvents = rawRoutes
              .map((ev: any) => ({
                status: String(ev?.trackStatus || ev?.status || ev?.trackingStatus || 'Transit Update'),
                desc: String(ev?.trackInfo || ev?.acceptAddress || ev?.remark || ev?.context || '').replace(/\bcj(?:dropshipping)?\b/gi, '').trim(),
                time: String(ev?.acceptTime || ev?.createTime || ev?.trackingTime || ''),
              }))
              .filter((ev) => Boolean(ev.desc || ev.status));
          }
        } catch {
          // Leave trackingEvents empty if carrier hasn't posted scan checkpoints yet
        }
      }

      const processingStatusLabel =
        order.payment_status !== 'paid'
          ? 'Awaiting Payment'
          : order.status === 'delivered'
            ? 'Completed & Delivered'
            : order.status === 'shipped'
              ? 'Dispatched & In Transit'
              : order.status === 'cancelled'
                ? 'Fulfillment Issue — Under Review'
                : order.status === 'processing'
                  ? 'Order Processing'
                  : 'Payment Confirmed — Preparing Order';

      const fulfilmentStatusLabel =
        order.payment_status !== 'paid'
          ? 'Pending Payment'
          : order.cj_payment_status === 'supplier_payment_confirmed' ||
              order.cj_payment_status === 'supplier_order_processing'
            ? 'Fulfillment In Progress'
            : order.cj_payment_status === 'awaiting_supplier_payment'
              ? 'Scheduled for Dispatch Approval'
              : order.cj_payment_status === 'supplier_payment_failed'
                ? 'Under Fulfillment Review'
                : order.payment_mode === 'test'
                  ? 'Confirmed (Test Mode)'
                  : 'Queued for Fulfillment';

      const shippingStatusLabel =
        order.status === 'delivered'
          ? 'Delivered'
          : order.status === 'shipped' && order.tracking_number
            ? 'In Transit'
            : order.tracking_number
              ? 'Tracking Number Assigned'
              : 'Not Shipped Yet';

      return res.json({
        order: {
          orderRef: order.order_ref,
          status: order.status,
          paymentStatus: order.payment_status,
          paymentProvider: order.payment_provider || null,
          paymentReference: order.payment_reference || null,
          paymentMode: order.payment_mode || null,
          paidAt: order.paid_at || null,
          processingStatus: processingStatusLabel,
          fulfilmentStatus: fulfilmentStatusLabel,
          shippingStatus: shippingStatusLabel,
          deliveryStatus: order.status === 'delivered' ? 'Delivered' : 'Pending',
          usdDisplayPrice: order.usd_display_price ?? null,
          ngnPaymentAmount: order.ngn_payment_amount ?? order.total_amount,
          productName: order.product_name,
          variantName: order.variant_name || 'Standard Edition',
          quantity: order.quantity,
          currency: order.currency || 'NGN',
          shippingCost: order.shipping_cost || 0,
          totalAmount: order.total_amount,
          destination: {
            city: order.city,
            country: order.country,
          },
          carrierName: cjClient.formatCustomerCarrierName(
            order.logistic_name || order.shipping_method || ''
          ),
          trackingNumber: order.tracking_number || null,
          trackingUrl: order.tracking_number
            ? buildTrackingUrl(order.tracking_number, order.tracking_url)
            : null,
          trackingEvents,
          createdAt: order.created_at,
          updatedAt: order.updated_at,
        },
      });
    } catch (err: any) {
      console.error('[Track Order API Error]:', err);
      return res.status(500).json({ error: err.message || 'Unable to look up order right now.' });
    }
  });

  app.post('/api/cj/order', requireAdmin, async (req: Request, res: Response) => {
    try {
      if (!cjClient.hasApiKey()) {
        return res.status(503).json({
          success: false,
          cjConfigured: false,
          message: 'CJ_API_KEY environment variable is not configured.',
        });
      }

      const orderData = req.body || {};
      const orderNumber = String(orderData.orderNumber || orderData.orderRef || '').trim();
      const vid = orderData.vid ? String(orderData.vid).trim() : '';
      const receiverName = String(
        orderData.shippingCustomerName || orderData.receiverName || orderData.customerName || ''
      ).trim();
      const shippingPhone = String(orderData.shippingPhone || orderData.phone || '').trim();
      const shippingAddress = String(orderData.shippingAddress || orderData.address || '').trim();
      const shippingCity = String(orderData.shippingCity || orderData.city || '').trim();
      const shippingProvince = String(orderData.shippingProvince || orderData.state || '').trim();
      const shippingCountryCode = String(orderData.shippingCountryCode || orderData.countryCode || '')
        .trim()
        .toUpperCase();
      const shippingZip = String(orderData.shippingZip || orderData.postalCode || '').trim();
      const quantity = Math.floor(Number(orderData.quantity) || 0);

      if (
        !orderNumber ||
        !vid ||
        !receiverName ||
        !shippingPhone ||
        !shippingAddress ||
        !shippingCity ||
        !shippingProvince ||
        !shippingCountryCode ||
        !shippingZip ||
        quantity < 1
      ) {
        return res.status(400).json({
          success: false,
          error:
            'Missing required CJ order fields (orderNumber, vid, quantity, receiverName, shippingPhone, shippingAddress, shippingCity, shippingProvince, shippingCountryCode, shippingZip).',
        });
      }

      const existingOrder = await getOrderByRef(orderNumber);
      if (existingOrder) {
        if (existingOrder.cj_order_id) {
          return res.json({
            success: true,
            alreadyDispatched: true,
            cjConfigured: true,
            cjOrderId: existingOrder.cj_order_id,
            data: {
              success: true,
              cjOrderId: existingOrder.cj_order_id,
              orderNumber: existingOrder.order_ref,
            },
          });
        }
        if (existingOrder.payment_mode === 'test' && orderData.allowTestMode !== true) {
          return res.status(400).json({
            success: false,
            error:
              'Order was placed in Paystack Test Mode. Real CJdropshipping order creation is blocked.',
          });
        }
      }

      const cjResult = await cjClient.createOrder({
        orderNumber,
        shippingCustomerName: receiverName,
        receiverName,
        shippingPhone,
        shippingAddress,
        shippingCity,
        shippingProvince,
        shippingCountryCode,
        shippingCountry: String(orderData.shippingCountry || orderData.country || shippingCountryCode).trim(),
        fromCountryCode: String(orderData.fromCountryCode || 'CN').trim().toUpperCase(),
        logisticName: String(orderData.logisticName || 'CJ Packet Ordinary').trim(),
        shippingZip,
        email: orderData.email ? String(orderData.email).trim().toLowerCase() : '',
        productName: String(orderData.productName || "Children's Laser Battle Gun & Projection Toy Set").trim(),
        quantity,
        unitPrice: Number(orderData.unitPrice) || 0,
        vid,
        sku: orderData.sku ? String(orderData.sku).trim() : getTargetCjProductSku(),
      });

      if (!cjResult.success) {
        if (existingOrder) {
          await updateOrderRecord(existingOrder.order_ref, {
            cj_dispatch_error: cjResult.message || 'CJdropshipping rejected order creation',
          });
        }
        return res.status(400).json({
          success: false,
          cjConfigured: true,
          error: cjResult.message || 'CJdropshipping rejected order creation',
          data: cjResult,
        });
      }

      if (existingOrder && cjResult.cjOrderId) {
        await updateOrderRecord(existingOrder.order_ref, {
          cj_order_id: cjResult.cjOrderId,
          cj_order_status: 'CREATED',
          cj_payment_status: 'awaiting_supplier_payment',
          status: 'confirmed',
          cj_dispatched_at: new Date().toISOString(),
          cj_dispatch_error: null,
          cj_payment_error: null,
        });
      }

      return res.json({ success: true, cjConfigured: true, data: cjResult });
    } catch (err: any) {
      console.error('[CJ Order API Error]:', err);
      return res.status(500).json({
        success: false,
        cjConfigured: cjClient.hasApiKey(),
        error: err.message || 'Failed to submit order to CJdropshipping',
      });
    }
  });

  // ------------------------------------------------------------------
  // Admin Authentication & Store Management Routes
  // ------------------------------------------------------------------

  app.get('/api/admin/auth/status', async (_req: Request, res: Response) => {
    const status = await getAdminAuthStatus();
    return res.json(status);
  });

  app.post('/api/admin/auth/claim', async (req: Request, res: Response) => {
    const limit = checkRateLimit(req, 'admin-auth', 15, 5 * 60 * 1000);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      return res.status(429).json({
        error: 'Too many authentication attempts. Please wait a few minutes and try again.',
      });
    }
    const password = String(req.body?.password || '');
    const result = await claimInitialAdminPassword(password);
    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }
    const session = issueAdminToken();
    return res.json({ token: session.token, expiresAt: session.expiresAt });
  });

  app.post('/api/admin/auth/login', async (req: Request, res: Response) => {
    const limit = checkRateLimit(req, 'admin-auth', 15, 5 * 60 * 1000);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      return res.status(429).json({
        error: 'Too many authentication attempts. Please wait a few minutes and try again.',
      });
    }
    const password = String(req.body?.password || '');
    const valid = await verifyAdminPassword(password);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid administrator password.' });
    }
    const session = issueAdminToken();
    return res.json({ token: session.token, expiresAt: session.expiresAt });
  });

  app.get('/api/admin/supabase/health', requireAdmin, async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const health = await checkSupabaseHealth();
      return res.json(health);
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || 'Failed verifying Supabase database schema.',
      });
    }
  });

  app.get('/api/admin/dashboard', requireAdmin, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const forceRefresh = req.query.refresh === '1';
      let cjProduct = null;
      let cjNigeriaFreight: any[] = [];
      let cjIntlFreight: any[] = [];
      let cjAuthenticated = false;
      let cjAuthError: string | null = null;

      const emailStatus = getEmailProviderStatus();
      const forceEmailRefresh = forceRefresh;

      const [
        { pricing, fxSnapshot },
        orders,
        notifications,
        adminNotifications,
        paymentTransactions,
        supabaseHealth,
        resendHealth,
      ] = await Promise.all([
        getLiveSyncedPricingConfig({ forceFxRefresh: forceRefresh }),
        listOrdersAdmin(),
        listNotificationsAdmin(),
        listAdminNotifications(),
        listPaymentTransactionsAdmin(),
        checkSupabaseHealth(),
        emailStatus.provider === 'resend'
          ? verifyResendConnectionAndDomain(forceEmailRefresh)
          : Promise.resolve(null),
      ]);

      if (cjClient.hasApiKey()) {
        try {
          cjProduct = await cjClient.getProductDetails(getTargetCjProductSku(), forceRefresh);
          cjAuthenticated = true;
          const defaultVid = cjProduct?.variants?.[0]?.vid;
          if (defaultVid) {
            [cjNigeriaFreight, cjIntlFreight] = await Promise.all([
              cjClient.calculateFreight({ endCountryCode: 'NG', vid: defaultVid, quantity: 1 }).catch(() => []),
              cjClient.calculateFreight({ endCountryCode: 'US', vid: defaultVid, quantity: 1 }).catch(() => []),
            ]);
          }
        } catch (err: any) {
          cjAuthError = err?.message || 'Unable to authenticate with CJdropshipping API.';
          console.warn('[Admin Dashboard] CJ sync notice:', err);
        }
      }

      const orderStats = computeOrderKpiStats(orders, paymentTransactions);
      const unreadAdminAlertsCount = adminNotifications.filter((n) => !n.is_read).length;

      let cjBalance: { amount?: number; currency?: string } | null = null;
      let cjBalanceError: string | null = null;
      if (cjClient.hasApiKey()) {
        try {
          const bal = await cjClient.getBalance();
          if (bal.success) {
            cjBalance = { amount: bal.amount, currency: bal.currency };
            cjAuthenticated = true;
            cjAuthError = null;
          } else if (bal.error) {
            cjBalanceError = bal.error;
          }
        } catch (err: any) {
          cjBalanceError = err?.message || 'Unable to retrieve CJ Wallet balance.';
          console.warn('[Admin Dashboard] CJ balance query notice:', err);
        }
      }

      const emailReadyForCustomers =
        emailStatus.provider === 'resend'
          ? Boolean(
              emailStatus.readyForCustomers &&
                resendHealth?.resendConnected &&
                resendHealth?.domainVerified
            )
          : emailStatus.readyForCustomers;

      const combinedEmailDomainWarning =
        emailStatus.domainWarning ||
        (resendHealth && !resendHealth.domainVerified ? resendHealth.resendError : null);

      const adminAlertEmail = getAdminAlertEmail();

      return res.json({
        pricing,
        fxRates: fxSnapshot,
        cjProduct,
        cjNigeriaFreight,
        cjIntlFreight,
        cjBalance,
        orders,
        orderStats,
        paymentTransactions,
        notifications,
        adminNotifications,
        unreadAdminAlertsCount,
        integrations: {
          cjConfigured: cjClient.hasApiKey(),
          cjAuthenticated: cjClient.hasApiKey() ? cjAuthenticated : false,
          cjAuthError,
          cjBalanceError,
          cjPayType: cjClient.getConfiguredPayType(),
          cjProductSku: getTargetCjProductSku(),
          supabaseAdminConfigured: supabaseHealth.configured,
          supabaseStorageMode: supabaseHealth.storageMode,
          supabaseDiagnosis: supabaseHealth.diagnosis,
          supabaseUrlEnvVar: supabaseHealth.urlEnvVar,
          supabaseKeyEnvVar: supabaseHealth.keyEnvVar,
          supabaseKeyFormat: supabaseHealth.keyFormat,
          supabaseProjectRef: supabaseHealth.projectRef,
          supabaseProjectHost: supabaseHealth.projectHost,
          supabaseSchemaReady: supabaseHealth.schemaReady,
          supabaseSchemaCacheStale: supabaseHealth.schemaCacheStale,
          supabaseAuthError: supabaseHealth.authError,
          supabaseMissingTables: supabaseHealth.missingTables,
          supabasePermissionDeniedTables: supabaseHealth.permissionDeniedTables,
          supabasePendingColumns: supabaseHealth.pendingColumns,
          supabaseVerifiedTablesCount: supabaseHealth.verifiedTablesCount,
          supabaseTotalRequiredTables: supabaseHealth.totalRequiredTables,
          supabaseTableStatuses: supabaseHealth.tableStatuses,
          supabaseCheckedAt: supabaseHealth.checkedAt,
          supabaseError: supabaseHealth.error,
          emailConfigured: emailStatus.configured,
          emailProvider: emailStatus.provider,
          emailFromAddress: emailStatus.fromAddress,
          emailTestingMode: emailStatus.testingMode,
          emailReadyForCustomers,
          emailDomainWarning: combinedEmailDomainWarning,
          resendKeyConfigured: resendHealth?.resendKeyConfigured ?? false,
          resendConnected: resendHealth?.resendConnected ?? null,
          resendError: resendHealth?.resendError ?? null,
          resendDomainVerified: resendHealth?.domainVerified ?? false,
          resendDomainState: resendHealth?.domainState ?? 'unconfigured',
          resendDomainStatusRaw: resendHealth?.domainStatusRaw ?? null,
          resendSenderDomain: resendHealth?.senderDomain ?? emailStatus.senderDomain ?? null,
          supportEmailConfigured: isSupportEmailExplicitlyConfigured(),
          supportEmail: getSupportEmail(),
          emailTestRecipientConfigured: Boolean(adminAlertEmail),
          emailTestRecipient: adminAlertEmail,
          paystackConfigured: paystackClient.isConfigured(),
          paystackMode: paystackClient.getMode(),
          paystackConfigError: paystackClient.getConfigError(),
          paystackDiagnostics: paystackClient.getDiagnostics(),
          smtpConfigured: isSmpConfigured(),
          emailDeliveryMode: emailStatus.configured
            ? emailStatus.provider
            : isSmpConfigured()
              ? 'smtp'
              : 'simulated',
        },
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to load admin dashboard.' });
    }
  });

  app.get('/api/admin/notifications', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const adminNotifications = await listAdminNotifications();
      return res.json({
        notifications: adminNotifications,
        unreadCount: adminNotifications.filter((n) => !n.is_read).length,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed loading admin notifications.' });
    }
  });

  app.post('/api/admin/notifications/read', requireAdmin, async (req: Request, res: Response) => {
    try {
      const id = req.body?.id ? String(req.body.id).trim() : undefined;
      const all = Boolean(req.body?.all === true);
      const updated = await markAdminNotificationRead(id, all);
      return res.json({
        notifications: updated,
        unreadCount: updated.filter((n) => !n.is_read).length,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed marking notifications as read.' });
    }
  });

  app.get('/api/admin/payments', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const paymentTransactions = await listPaymentTransactionsAdmin();
      return res.json({ paymentTransactions });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed loading payment history.' });
    }
  });

  app.post('/api/admin/payments/reconcile', requireAdmin, async (req: Request, res: Response) => {
    try {
      const reference = String(req.body?.reference || '').trim();
      if (!reference) {
        return res.status(400).json({ error: 'Paystack payment reference is required.' });
      }
      if (!paystackClient.isConfigured()) {
        return res.status(503).json({ error: 'Paystack credentials are not configured.' });
      }
      const result = await finalizeVerifiedPaystackOrder(reference);
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed reconciling Paystack payment.' });
    }
  });

  app.post('/api/admin/email/test', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const result = await sendResendTestEmail();
      if (!result.sent) {
        return res.status(400).json({ error: result.error || 'Unable to send test email.', ...result });
      }
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to send test email.' });
    }
  });

  app.post('/api/admin/pricing/refresh-fx', requireAdmin, async (req: Request, res: Response) => {
    try {
      const syncNgnPrice = Boolean(req.body?.syncNgnPrice === true);
      const { pricing, fxSnapshot } = await getLiveSyncedPricingConfig({
        forceFxRefresh: true,
        syncNgnPrice,
      });
      const updated = await updatePricingConfig({
        ngnPaymentAmount: pricing.ngnPaymentAmount,
        fxSource: fxSnapshot?.source || pricing.fxSource,
        fxLastSyncedAt: fxSnapshot?.fetchedAt || pricing.fxLastSyncedAt,
        currencies: pricing.currencies,
      });
      return res.json({ pricing: updated, fxRates: fxSnapshot });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed refreshing Google exchange rates.' });
    }
  });

  app.post('/api/admin/pricing/confirm-ngn', requireAdmin, async (req: Request, res: Response) => {
    try {
      const body = req.body || {};
      const confirm = body.confirm === true || body.ngnChargeConfirmed === true;
      const rawAmount = Number(body.ngnPaymentAmount);

      if (!confirm) {
        return res.status(400).json({
          error: 'Explicit confirmation (confirm: true) is required to activate the NGN Paystack charge amount.',
        });
      }
      if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
        return res.status(400).json({
          error: 'Enter an explicit NGN charge amount greater than zero before confirming.',
        });
      }

      const updated = await updatePricingConfig({
        ngnPaymentAmount: Math.round(rawAmount),
        ngnChargeConfirmed: true,
      });

      return res.json({
        confirmed: Boolean(updated.ngnChargeConfirmed && updated.ngnPaymentAmount > 0),
        ngnPaymentAmount: updated.ngnPaymentAmount,
        pricing: updated,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed confirming NGN charge amount.' });
    }
  });

  app.put('/api/admin/pricing', requireAdmin, async (req: Request, res: Response) => {
    try {
      const body = req.body || {};
      const parsedDisplayUsd = Number(body.displayPriceUsd ?? body.baseSellingPriceUsd);
      const parsedOriginalUsd = Number(body.originalDisplayPriceUsd);
      let parsedNgnAmount = Number(
        body.ngnPaymentAmount ??
          (Array.isArray(body.currencies)
            ? body.currencies.find((c: any) => c?.code === 'NGN')?.customSellingPrice
            : undefined)
      );

      if (body.displayPriceUsd !== undefined && (!Number.isFinite(parsedDisplayUsd) || parsedDisplayUsd <= 0)) {
        return res.status(400).json({ error: 'Display price (USD) must be greater than zero.' });
      }
      if (body.originalDisplayPriceUsd !== undefined && (!Number.isFinite(parsedOriginalUsd) || parsedOriginalUsd <= 0)) {
        return res.status(400).json({ error: 'Original crossed-out price (USD) must be greater than zero.' });
      }
      const currentPricing = await getPricingConfig();
      let wantsNgnConfirmed =
        typeof body.ngnChargeConfirmed === 'boolean' ? body.ngnChargeConfirmed : undefined;
      if (wantsNgnConfirmed === true && (!Number.isFinite(parsedNgnAmount) || parsedNgnAmount <= 0)) {
        return res.status(400).json({
          error: 'Enter an explicit Paystack payment amount (NGN) greater than zero before confirming.',
        });
      }
      if (body.ngnPaymentAmount !== undefined && (!Number.isFinite(parsedNgnAmount) || parsedNgnAmount < 0)) {
        return res.status(400).json({ error: 'Paystack payment amount (NGN) cannot be negative.' });
      }
      // Changing the NGN amount without explicitly re-confirming resets confirmation status
      if (
        body.ngnPaymentAmount !== undefined &&
        Number.isFinite(parsedNgnAmount) &&
        Math.round(parsedNgnAmount) !== Math.round(currentPricing.ngnPaymentAmount) &&
        wantsNgnConfirmed === undefined
      ) {
        wantsNgnConfirmed = false;
      }

      if (body.syncNgnFromFx === true && Number.isFinite(parsedDisplayUsd) && parsedDisplayUsd > 0) {
        const ngnRateFromBody = Array.isArray(body.currencies)
          ? Number(body.currencies.find((c: any) => c?.code === 'NGN')?.exchangeRateFromUsd || 0)
          : 0;
        const fx = ngnRateFromBody > 0 ? null : await getLiveGoogleExchangeRates(false).catch(() => null);
        const effectiveRate = ngnRateFromBody > 0 ? ngnRateFromBody : fx?.rates?.NGN || 1352.77;
        parsedNgnAmount = roundNgnCustomerPrice(parsedDisplayUsd * effectiveRate);
      }

      const updated = await updatePricingConfig({
        displayPriceUsd: Number.isFinite(parsedDisplayUsd) && parsedDisplayUsd > 0 ? parsedDisplayUsd : undefined,
        originalDisplayPriceUsd: Number.isFinite(parsedOriginalUsd) && parsedOriginalUsd > 0 ? parsedOriginalUsd : undefined,
        ngnPaymentAmount: Number.isFinite(parsedNgnAmount) && parsedNgnAmount >= 0 ? parsedNgnAmount : undefined,
        ngnChargeConfirmed: wantsNgnConfirmed,
        baseSellingPriceUsd: Number.isFinite(parsedDisplayUsd) && parsedDisplayUsd > 0 ? parsedDisplayUsd : undefined,
        defaultCurrency: 'USD',
        autoSyncNgnFromFx: typeof body.autoSyncNgnFromFx === 'boolean' ? body.autoSyncNgnFromFx : undefined,
        nigeriaShippingFeeUsd: Number(body.nigeriaShippingFeeUsd),
        internationalShippingFeeUsd: Number(body.internationalShippingFeeUsd),
        shippingPricingMode: body.shippingPricingMode,
        shippingMarkupUsd: Number(body.shippingMarkupUsd),
        paystackLocalFeePercent:
          body.paystackLocalFeePercent !== undefined ? Number(body.paystackLocalFeePercent) : undefined,
        paystackLocalFeeFixedNgn:
          body.paystackLocalFeeFixedNgn !== undefined ? Number(body.paystackLocalFeeFixedNgn) : undefined,
        paystackLocalFeeCapNgn:
          body.paystackLocalFeeCapNgn !== undefined ? Number(body.paystackLocalFeeCapNgn) : undefined,
        paystackLocalFeeWaiverThresholdNgn:
          body.paystackLocalFeeWaiverThresholdNgn !== undefined
            ? Number(body.paystackLocalFeeWaiverThresholdNgn)
            : undefined,
        paystackIntlFeePercent:
          body.paystackIntlFeePercent !== undefined ? Number(body.paystackIntlFeePercent) : undefined,
        paystackIntlFeeFixedNgn:
          body.paystackIntlFeeFixedNgn !== undefined ? Number(body.paystackIntlFeeFixedNgn) : undefined,
        fxConversionFeePercent:
          body.fxConversionFeePercent !== undefined ? Number(body.fxConversionFeePercent) : undefined,
        otherBusinessExpenseUsd:
          body.otherBusinessExpenseUsd !== undefined ? Number(body.otherBusinessExpenseUsd) : undefined,
        otherBusinessExpenseLabel:
          typeof body.otherBusinessExpenseLabel === 'string' ? body.otherBusinessExpenseLabel : undefined,
        paymentFeePercent:
          body.paystackLocalFeePercent !== undefined
            ? Number(body.paystackLocalFeePercent)
            : Number(body.paymentFeePercent),
        paymentFeeFixedUsd: Number(body.paymentFeeFixedUsd),
        currencies: Array.isArray(body.currencies) ? body.currencies : undefined,
      });

      return res.json({ pricing: updated });
    } catch (err: any) {
      return res.status(400).json({ error: err.message || 'Invalid pricing configuration' });
    }
  });

  app.post('/api/admin/cj/freight-preview', requireAdmin, async (req: Request, res: Response) => {
    try {
      const countryCode = String(req.body?.countryCode || 'NG').toUpperCase();
      const vid = String(req.body?.vid || '').trim();
      const quantity = Math.max(1, Number(req.body?.quantity) || 1);
      if (!cjClient.hasApiKey() || !vid) {
        return res.status(400).json({ error: 'CJ API key and variant ID are required.' });
      }
      const options = await cjClient.calculateFreight({
        endCountryCode: countryCode,
        vid,
        quantity,
      });
      return res.json({ options });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to calculate CJ freight' });
    }
  });

  app.post('/api/admin/orders/:orderRef/confirm-payment', requireAdmin, async (req: Request, res: Response) => {
    try {
      const orderRef = String(req.params.orderRef || '').trim().toUpperCase();
      const dispatchToCj = Boolean(req.body?.dispatchToCj === true);
      const dryRun = Boolean(req.body?.dryRun === true);

      const order = await getOrderByRef(orderRef);
      if (!order) {
        return res.status(404).json({ error: 'Order not found.' });
      }

      let updated = await updateOrderRecord(orderRef, {
        payment_status: 'paid',
        status: 'confirmed',
      });

      let emailResult = null;
      if (updated) {
        emailResult = await sendOrderLifecycleEmail(updated, 'order_confirmed', { dryRun });
      }

      let cjDispatchResult = null;
      if (dispatchToCj && !dryRun) {
        if (updated?.payment_mode === 'test') {
          return res.status(400).json({
            error: 'Live CJdropshipping purchases cannot be triggered for Paystack Test Mode transactions.',
            order: updated,
          });
        }

        if (updated && !updated.cj_order_id) {
          cjDispatchResult = await dispatchOrderRecordToCj(updated);
          if (cjDispatchResult.success && cjDispatchResult.order) {
            updated = cjDispatchResult.order;
          }
        }
      }

      return res.json({
        success: true,
        order: updated,
        emailResult,
        cjDispatchResult,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed confirming payment' });
    }
  });

  app.post('/api/admin/orders/:orderRef/status', requireAdmin, async (req: Request, res: Response) => {
    try {
      const orderRef = String(req.params.orderRef || '').trim().toUpperCase();
      const nextStatus = String(req.body?.status || '').trim().toLowerCase();
      const allowedStatuses = ['confirmed', 'processing', 'shipped', 'delivered', 'cancelled'] as const;
      if (!allowedStatuses.includes(nextStatus as any)) {
        return res.status(400).json({
          error: 'Status must be one of: confirmed, processing, shipped, delivered, cancelled.',
        });
      }

      const existing = await getOrderByRef(orderRef);
      if (!existing) {
        return res.status(404).json({ error: 'Order not found.' });
      }

      if (
        (nextStatus === 'processing' || nextStatus === 'shipped' || nextStatus === 'delivered') &&
        existing.payment_status !== 'paid'
      ) {
        return res.status(400).json({
          error: 'Order payment must be verified (paid) before updating status to Processing, Shipped, or Delivered.',
        });
      }

      const rawTracking =
        typeof req.body?.trackingNumber === 'string' ? req.body.trackingNumber.trim() : undefined;
      const rawCourier =
        typeof req.body?.courierName === 'string' ? req.body.courierName.trim() : undefined;
      const rawTrackingUrl =
        typeof req.body?.trackingUrl === 'string' ? req.body.trackingUrl.trim() : undefined;
      const problemReason =
        typeof req.body?.problemReason === 'string' && req.body.problemReason.trim()
          ? req.body.problemReason.trim()
          : undefined;

      const safeRawTrackingUrl =
        rawTrackingUrl && /^https:\/\//i.test(rawTrackingUrl) ? rawTrackingUrl : undefined;
      const effectiveTracking =
        rawTracking !== undefined ? rawTracking || null : existing.tracking_number || null;
      const effectiveCourier =
        rawCourier !== undefined ? rawCourier || null : existing.logistic_name || null;
      const effectiveTrackingUrl = effectiveTracking
        ? buildTrackingUrl(effectiveTracking, safeRawTrackingUrl || existing.tracking_url)
        : safeRawTrackingUrl ||
          (existing.tracking_url && /^https:\/\//i.test(existing.tracking_url)
            ? existing.tracking_url
            : null);

      // Save updated status to Supabase first so email failures can never lose/corrupt order changes
      const updated = await updateOrderRecord(orderRef, {
        status: nextStatus,
        tracking_number: effectiveTracking,
        logistic_name: effectiveCourier,
        tracking_url: effectiveTrackingUrl,
      });

      if (!updated) {
        return res.status(500).json({ error: 'Failed updating order status in database.' });
      }

      let emailEvent: OrderLifecycleEvent | null = null;
      if (nextStatus === 'confirmed') emailEvent = 'order_confirmed';
      else if (nextStatus === 'processing') emailEvent = 'order_processing';
      else if (nextStatus === 'shipped') emailEvent = 'order_shipped';
      else if (nextStatus === 'delivered') emailEvent = 'order_delivered';
      else if (nextStatus === 'cancelled') emailEvent = 'order_problem';

      if (nextStatus === 'shipped') {
        await createAdminNotification({
          notificationKey: `order_shipped:${updated.order_ref}:${updated.tracking_number || 'manual'}`,
          eventType: 'order_shipped',
          severity: 'info',
          orderRef: updated.order_ref,
          title: `Order Marked Shipped (${updated.order_ref})`,
          message: updated.tracking_number
            ? `Shipped via ${updated.logistic_name || 'Courier'} — Tracking: ${updated.tracking_number}`
            : `Order marked Shipped by administrator.`,
        });
      } else if (nextStatus === 'delivered') {
        await createAdminNotification({
          notificationKey: `order_delivered:${updated.order_ref}`,
          eventType: 'order_delivered',
          severity: 'success',
          orderRef: updated.order_ref,
          title: `Order Marked Delivered (${updated.order_ref})`,
          message: `Order delivered for ${updated.customer_name}.`,
        });
      }

      let emailResult: any = null;
      if (emailEvent) {
        try {
          emailResult = await sendOrderLifecycleEmail(updated, emailEvent, { problemReason });
        } catch (emailErr: any) {
          emailResult = {
            sent: false,
            deduplicated: false,
            provider: getEmailProviderStatus().provider,
            status: 'failed',
            error: emailErr?.message || 'Unexpected email dispatch error.',
          };
        }
      }

      const refreshedOrder = (await getOrderByRef(orderRef)) || updated;
      return res.json({
        success: true,
        order: refreshedOrder,
        emailEvent,
        emailResult,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed updating order status.' });
    }
  });

  app.post(
    '/api/admin/orders/:orderRef/notifications/retry',
    requireAdmin,
    async (req: Request, res: Response) => {
      try {
        const orderRef = String(req.params.orderRef || '').trim().toUpperCase();
        const eventType = String(req.body?.eventType || '').trim() as OrderLifecycleEvent;
        const allowedEvents: OrderLifecycleEvent[] = [
          'order_confirmed',
          'order_processing',
          'order_shipped',
          'order_delivered',
          'order_problem',
        ];
        if (!allowedEvents.includes(eventType)) {
          return res.status(400).json({
            error:
              'eventType must be one of: order_confirmed, order_processing, order_shipped, order_delivered, order_problem.',
          });
        }

        const order = await getOrderByRef(orderRef);
        if (!order) {
          return res.status(404).json({ error: 'Order not found.' });
        }

        const problemReason =
          typeof req.body?.problemReason === 'string' && req.body.problemReason.trim()
            ? req.body.problemReason.trim()
            : undefined;

        const emailResult = await sendOrderLifecycleEmail(order, eventType, { problemReason });
        const refreshedOrder = (await getOrderByRef(orderRef)) || order;

        return res.json({
          success: true,
          order: refreshedOrder,
          eventType,
          emailResult,
        });
      } catch (err: any) {
        return res.status(500).json({ error: err?.message || 'Failed retrying customer email.' });
      }
    }
  );

  app.post('/api/admin/orders/:orderRef/dispatch-cj', requireAdmin, async (req: Request, res: Response) => {
    try {
      const orderRef = String(req.params.orderRef || '').trim().toUpperCase();
      const order = await getOrderByRef(orderRef);
      if (!order) {
        return res.status(404).json({ error: 'Order not found.' });
      }

      if (order.payment_status !== 'paid') {
        return res.status(400).json({ error: 'Only paid orders can be dispatched to CJdropshipping.' });
      }

      if (order.cj_order_id) {
        return res.json({
          success: true,
          alreadyDispatched: true,
          cjOrderId: order.cj_order_id,
          order,
        });
      }

      const forceTestDispatch = Boolean(req.body?.forceTestDispatch === true);
      if (order.payment_mode === 'test' && !forceTestDispatch) {
        return res.status(400).json({
          error: 'Order was placed in Paystack Test Mode. Live CJ purchases are blocked to prevent real supplier charges.',
          order,
          isTestMode: true,
        });
      }

      const dispatchRes = await dispatchOrderRecordToCj(order, { allowTestMode: forceTestDispatch });
      if (!dispatchRes.success) {
        return res.status(400).json({
          error: dispatchRes.error || 'Failed to dispatch order to CJdropshipping.',
          raw: dispatchRes.raw,
        });
      }

      return res.json({
        success: true,
        cjOrderId: dispatchRes.cjOrderId,
        order: dispatchRes.order,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to dispatch order to CJ.' });
    }
  });

  app.get('/api/admin/cj/balance', requireAdmin, async (_req: Request, res: Response) => {
    try {
      if (!cjClient.hasApiKey()) {
        return res.json({ configured: false, error: 'CJ_API_KEY environment variable is not configured.' });
      }
      const balance = await cjClient.getBalance();
      return res.json({ configured: true, ...balance });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to check CJ balance.' });
    }
  });

  app.post('/api/admin/orders/:orderRef/pay-cj-balance', requireAdmin, async (req: Request, res: Response) => {
    try {
      const orderRef = String(req.params.orderRef || '').trim().toUpperCase();
      const allowTestMode = Boolean(req.body?.allowTestMode === true);
      const settleRes = await settleCjSupplierPayment(orderRef, {
        trigger: 'admin',
        allowTestMode,
      });

      if (!settleRes.success) {
        return res.status(settleRes.order ? 400 : 404).json({
          error:
            settleRes.error ||
            'CJ balance payment failed. Ensure your CJ Wallet has sufficient USD funds.',
          manualRequired: Boolean(settleRes.manualRequired),
          supplierDueUsd: settleRes.supplierDueUsd,
          availableBalanceUsd: settleRes.availableBalanceUsd,
          supplierPaymentStatus: settleRes.supplierPaymentStatus,
          order: settleRes.order || null,
          raw: settleRes.raw,
        });
      }

      return res.json({
        success: true,
        alreadyPaid: Boolean(settleRes.alreadyPaid),
        supplierDueUsd: settleRes.supplierDueUsd,
        availableBalanceUsd: settleRes.availableBalanceUsd,
        supplierPaymentStatus: settleRes.supplierPaymentStatus,
        order: settleRes.order,
        raw: settleRes.raw,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to process CJ balance payment.' });
    }
  });

  app.get('/api/admin/cj/verify', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const report = await cjClient.runSafeNonPurchasingVerification();
      return res.json(report);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed running safe CJ verification.' });
    }
  });

  app.get('/api/admin/automation/stats', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const stats = await getAutomationStats();
      return res.json({
        ...stats,
        supabaseConfigured: isSupabaseAdminConfigured(),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed fetching automation stats.' });
    }
  });

  app.post('/api/admin/automation/tasks/:id/retry', requireAdmin, async (req: Request, res: Response) => {
    try {
      const taskId = String(req.params.id || '').trim();
      if (!taskId) {
        return res.status(400).json({ error: 'Task ID is required.' });
      }
      const result = await retryEmailTaskByIdWithResult(taskId);
      if (!result.found) {
        return res.status(404).json({ success: false, taskId, error: result.error || 'Email task not found.' });
      }
      if (result.alreadySent) {
        return res.status(409).json({
          success: false,
          alreadySent: true,
          taskId,
          status: result.status,
          error: result.error || 'Email task was already delivered.',
        });
      }
      return res.json({
        success: result.success,
        taskId,
        status: result.status,
        error: result.error || null,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed retrying email task.' });
    }
  });

  app.post('/api/admin/orders/:orderRef/sync-tracking', requireAdmin, async (req: Request, res: Response) => {
    try {
      const orderRef = String(req.params.orderRef || '').trim().toUpperCase();
      const order = await getOrderByRef(orderRef);
      if (!order) {
        return res.status(404).json({ error: 'Order not found.' });
      }
      if (!order.cj_order_id) {
        return res.status(400).json({ error: 'Order has not been dispatched to CJdropshipping yet.' });
      }
      if (!cjClient.hasApiKey()) {
        return res.status(503).json({ error: 'CJ_API_KEY is not configured on the server.' });
      }

      const detail = await cjClient.getOrderDetail(order.cj_order_id);
      if (!detail || (detail.code !== 200 && detail.code !== '200') || detail.result === false || !detail.data) {
        return res.status(502).json({
          error: detail?.message || 'CJdropshipping did not return order details. Existing order status was preserved.',
          cjDetail: detail || null,
        });
      }

      const cjTrack = cjClient.extractTrackingNumberFromData(detail.data);
      const cjTrackUrl = cjClient.extractTrackingUrlFromData(detail.data);
      const cjStatus = detail.data?.orderStatus ? String(detail.data.orderStatus).trim() : '';
      const cjLogistic = detail.data?.logisticName ? String(detail.data.logisticName).trim() : '';

      const nextStatus = mapCjStatusToLocal(cjStatus, Boolean(cjTrack || order.tracking_number));
      const trackNum = cjTrack || order.tracking_number || null;
      const cjPaidConfirmed = isCjPaidOrProcessingStatus(cjStatus);

      const updated = await updateOrderRecord(orderRef, {
        status: nextStatus,
        cj_order_status: cjStatus || order.cj_order_status || null,
        cj_payment_status: deriveSupplierPaymentStatusFromCjStatus(cjStatus, order.cj_payment_status),
        ...(cjPaidConfirmed
          ? {
              cj_paid_at: order.cj_paid_at || new Date().toISOString(),
              cj_payment_error: null,
            }
          : {}),
        tracking_number: trackNum,
        tracking_url: trackNum ? buildTrackingUrl(trackNum, cjTrackUrl || order.tracking_url) : cjTrackUrl || order.tracking_url || null,
        logistic_name: cjLogistic || order.logistic_name || null,
      });

      let emailResult = null;
      if (updated) {
        if (nextStatus === 'delivered') {
          await createAdminNotification({
            notificationKey: `order_delivered:${updated.order_ref}`,
            eventType: 'order_delivered',
            severity: 'success',
            orderRef: updated.order_ref,
            title: `Order Delivered (${updated.order_ref})`,
            message: `CJ confirmed delivery for ${updated.customer_name}.`,
          });
          emailResult = await sendOrderLifecycleEmail(updated, 'order_delivered');
        } else if (nextStatus === 'shipped' && updated.tracking_number) {
          await createAdminNotification({
            notificationKey: `order_shipped:${updated.order_ref}:${updated.tracking_number}`,
            eventType: 'order_shipped',
            severity: 'info',
            orderRef: updated.order_ref,
            title: `Shipped & Tracking Synced (${updated.order_ref})`,
            message: `Tracking number: ${updated.tracking_number}`,
          });
          emailResult = await sendOrderLifecycleEmail(updated, 'order_shipped');
        } else if (nextStatus === 'processing') {
          emailResult = await sendOrderLifecycleEmail(updated, 'order_processing');
        } else if (nextStatus === 'cancelled') {
          emailResult = await sendOrderLifecycleEmail(updated, 'order_problem', {
            problemReason: 'Your order experienced a fulfillment status update and our support team is reviewing it.',
          });
        }
      }

      return res.json({ success: true, order: updated, cjDetail: detail, emailResult });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed syncing CJ tracking' });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    return res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[API Unhandled Error]:', err);
    if (res.headersSent) {
      return;
    }
    const statusCode =
      typeof err?.status === 'number' && err.status >= 400 && err.status < 600
        ? err.status
        : 500;
    return res.status(statusCode).json({
      error:
        err?.type === 'entity.parse.failed'
          ? 'Invalid JSON request body.'
          : err?.message || 'Unexpected internal server error.',
    });
  });

  return app;
}
