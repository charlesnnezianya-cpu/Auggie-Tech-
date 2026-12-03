import express, { Express, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { cjClient, TARGET_CJ_PRODUCT_SKU } from './cjClient.js';
import { paystackClient } from './paystackClient.js';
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
  listOrdersAdmin,
  updateOrderRecord,
  listNotificationsAdmin,
  isSupabaseAdminConfigured,
  checkSupabaseHealth,
  SupportedCurrency,
  OrderRecord,
  PricingConfig,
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
  sendResendTestEmail,
  getEmailProviderStatus,
  buildTrackingUrl,
} from './emailService.js';

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

const inFlightFinalizations = new Map<string, Promise<any>>();
const inFlightCjDispatches = new Map<string, Promise<any>>();

function computeCurrencySellingPrice(
  baseUsd: number | null,
  currencyCode: SupportedCurrency,
  pricing: PricingConfig
): number {
  if (currencyCode === 'NGN') {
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
    return 44000;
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
  if ((upper === 'SHIPPED' || upper === 'IN_TRANSIT' || upper === 'DISPATCHED') && hasTracking) {
    return 'shipped';
  }
  if (upper === 'CANCELLED' || upper === 'CANCELED') {
    return 'cancelled';
  }
  if (upper === 'CREATED' || upper === 'UNPAID' || upper === 'IN_CART' || upper === 'PENDING') {
    return 'processing';
  }
  return hasTracking ? 'shipped' : 'processing';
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
  const email = String(body.email || '').trim();
  const phone = String(body.phone || '').trim();
  const address = String(body.address || '').trim();
  const city = String(body.city || '').trim();
  const state = String(body.state || '').trim();
  const country = String(body.country || '').trim();
  const countryCode = String(body.countryCode || 'NG').trim().toUpperCase();
  const postalCode = String(body.postalCode || '').trim();
  const productName = String(
    body.productName || 'FD-308 3-in-1 Magnetic Foldable Wireless Charger'
  ).trim();
  const optionId = body.optionId ? String(body.optionId).trim() : null;
  const shippingOptionId = body.shippingOptionId ? String(body.shippingOptionId).trim() : null;

  if (!customerName || !email || !phone || !address || !city || !state || !country || !postalCode) {
    return { error: 'All required shipping fields must be provided.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: 'Please enter a valid email address.' };
  }

  const rawCurrency = String(forcedCurrency || body.currency || 'NGN').toUpperCase();
  const currency: SupportedCurrency = (['USD', 'NGN', 'GBP', 'EUR', 'CAD'] as const).includes(
    rawCurrency as SupportedCurrency
  )
    ? (rawCurrency as SupportedCurrency)
    : 'NGN';
  const idempotencyKey = body.idempotencyKey ? String(body.idempotencyKey).trim() : null;

  const pricing = await getPricingConfig();
  const unitPrice = computeCurrencySellingPrice(pricing.baseSellingPriceUsd, currency, pricing);
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    return {
      error: `Selling price in ${currency} has not been set in the Admin Dashboard yet.`,
    };
  }

  const resolvedVariant = cjClient.hasApiKey()
    ? await withTimeout(
        cjClient.resolveVariantByOptionId(optionId).catch(() => null),
        4000,
        null
      )
    : null;
  const variantId = resolvedVariant?.vid || null;
  const variantSku = resolvedVariant?.sku || TARGET_CJ_PRODUCT_SKU;
  const variantName =
    resolvedVariant?.variantKey ||
    (body.variantName ? String(body.variantName).trim() : 'Standard Edition');
  const supplierCostUsd =
    resolvedVariant?.supplierPriceUsd && resolvedVariant.supplierPriceUsd > 0
      ? Number(resolvedVariant.supplierPriceUsd.toFixed(2))
      : 15.77;
  const quantity = Math.max(1, Math.min(99, Number(body.quantity) || 1));

  let internalLogisticName = 'CJ Packet Ordinary';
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
  const preparedCjPayload = {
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
    products: [
      {
        vid: variantId || undefined,
        sku: variantSku || TARGET_CJ_PRODUCT_SKU,
        productName,
        quantity,
        unitPrice: supplierCostUsd, // USD supplier price for CJ fulfilment
      },
    ],
  };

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
    variant_id: variantId,
    variant_sku: variantSku,
    variant_name: variantName,
    quantity,
    currency,
    unit_price: unitPrice,
    supplier_cost_usd: supplierCostUsd,
    shipping_method: shippingMethod,
    shipping_cost: shippingCost,
    total_amount: totalAmount,
    status: 'awaiting_payment',
    payment_status: 'pending',
    payment_provider: 'paystack',
    payment_mode: paystackClient.getMode() === 'live' ? 'live' : 'test',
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
  let vid = order.variant_id ? String(order.variant_id).trim() : '';
  let sku = order.variant_sku ? String(order.variant_sku).trim() : TARGET_CJ_PRODUCT_SKU;
  let supplierPriceUsd = order.supplier_cost_usd || 15.77;

  if (!vid) {
    try {
      const prod = await cjClient.getProductDetails(TARGET_CJ_PRODUCT_SKU);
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
      await updateOrderRecord(order.order_ref, { cj_dispatch_error: errorMsg });
      return { success: false, error: errorMsg, raw: cjRes.raw };
    }

    const updated = await updateOrderRecord(order.order_ref, {
      cj_order_id: cjRes.cjOrderId,
      cj_order_status: 'CREATED',
      status: 'processing',
      cj_dispatched_at: new Date().toISOString(),
      cj_dispatch_error: null,
      variant_id: vid,
      variant_sku: sku,
      supplier_cost_usd: supplierPriceUsd,
    });

    return {
      success: true,
      cjOrderId: cjRes.cjOrderId,
      order: updated || order,
      raw: cjRes.raw,
    };
  } catch (err: any) {
    const errorMsg = err?.message || 'Unexpected error communicating with CJdropshipping.';
    await updateOrderRecord(order.order_ref, { cj_dispatch_error: errorMsg });
    return { success: false, error: errorMsg };
  }
}

async function finalizeVerifiedPaystackOrder(
  reference: string,
  options?: { cancelledByCustomer?: boolean }
): Promise<{
  verified: boolean;
  deduplicated?: boolean;
  supabaseSynced?: boolean;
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
        paymentStatus: 'paid',
        order: existingByIdem,
      };
    }
  }

  const rawStatus = String(tx?.status || '').toLowerCase();

  if (rawStatus === 'success') {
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
    if (!deduplicated) {
      await sendOrderLifecycleEmail(orderToReturn, 'order_confirmed').catch((err) => {
        console.warn('[Paystack Verify] Confirmation email warning:', err);
      });
    }

    // Auto-dispatch verified Live Mode orders to CJdropshipping (keep Test Mode strictly blocked)
    if (expectedMode === 'live' && cjClient.hasApiKey() && !orderToReturn.cj_order_id) {
      try {
        console.log(
          `[Auto-Fulfillment] Auto-dispatching live verified order ${orderToReturn.order_ref} to CJdropshipping...`
        );
        const dispatchRes = await dispatchOrderRecordToCj(orderToReturn);
        if (dispatchRes.success && dispatchRes.order) {
          orderToReturn = dispatchRes.order;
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

  // Paystack Webhook route captures raw Buffer before express.json() for HMAC-SHA512 verification
  app.post(
    '/api/webhooks/paystack',
    express.raw({ type: 'application/json' }),
    async (req: Request, res: Response) => {
      try {
        const rawBody = Buffer.isBuffer(req.body)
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
          await updatePendingPaymentSession(ref, {
            status: nextStatus,
            gatewayResponse: eventPayload?.data?.gateway_response || eventName,
          });
          await recordPaymentTransaction({
            payment_reference: ref,
            order_ref: null,
            email: eventPayload?.data?.customer?.email || 'unknown',
            amount_kobo: Number(eventPayload?.data?.amount || 0),
            currency: (String(eventPayload?.data?.currency || 'NGN').toUpperCase() as SupportedCurrency),
            payment_mode: eventPayload?.data?.domain === 'live' ? 'live' : 'test',
            payment_status: nextStatus,
            channel: eventPayload?.data?.channel || null,
            gateway_response: eventPayload?.data?.gateway_response || eventName,
            paid_at: null,
          });
        }

        return res.status(200).json({ received: true });
      } catch (err: any) {
        console.error('[Paystack Webhook Error]:', err);
        return res.status(400).json({ error: 'Invalid webhook payload' });
      }
    }
  );

  // CJ Webhook route captures raw Buffer before express.json() for HMAC-SHA256 verification
  app.post(
    '/api/webhooks/cj',
    express.raw({ type: 'application/json' }),
    async (req: Request, res: Response) => {
      try {
        const rawBody = Buffer.isBuffer(req.body)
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
        const nextStatus = mapCjStatusToLocal(cjStatus, Boolean(effectiveTracking));
        const trackingUrl = effectiveTracking
          ? buildTrackingUrl(effectiveTracking, order.tracking_url)
          : order.tracking_url || null;

        const updated = await updateOrderRecord(order.order_ref, {
          status: nextStatus,
          cj_order_id: cjOrderId || order.cj_order_id || null,
          cj_order_status: cjStatus || order.cj_order_status || null,
          tracking_number: effectiveTracking || null,
          tracking_url: trackingUrl,
          logistic_name: logisticName || order.logistic_name || null,
        });

        if (updated) {
          if (nextStatus === 'delivered') {
            await sendOrderLifecycleEmail(updated, 'order_delivered');
          } else if (nextStatus === 'shipped' && updated.tracking_number) {
            await sendOrderLifecycleEmail(updated, 'order_shipped');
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

  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (req.body !== undefined && req.readableEnded) {
      (req as any)._body = true;
    }
    next();
  });
  app.use(express.json());

  // ------------------------------------------------------------------
  // Public CJdropshipping & Storefront Routes (Customer-Safe Only)
  // ------------------------------------------------------------------

  app.get('/api/cj/status', async (_req: Request, res: Response) => {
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
      const adminProduct = await cjClient.getProductDetails(TARGET_CJ_PRODUCT_SKU, force);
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

      const pricing = await getPricingConfig();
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

  app.get('/api/pricing/public', async (_req: Request, res: Response) => {
    try {
      const pricing = await getPricingConfig();
      return res.json({ pricing: toPublicPricing(pricing) });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to load pricing settings' });
    }
  });

  // ------------------------------------------------------------------
  // Paystack Payment Initialization & Backend Verification Routes
  // ------------------------------------------------------------------

  app.get('/api/payments/paystack/config', (_req: Request, res: Response) => {
    return res.json(paystackClient.getPublicConfig());
  });

  app.post('/api/payments/paystack/initialize', async (req: Request, res: Response) => {
    try {
      const config = paystackClient.getPublicConfig();
      if (!config.configured) {
        return res.status(503).json({
          error:
            config.mode === 'mismatch'
              ? 'Payment configuration mismatch between public/secret keys and PAYSTACK_MODE.'
              : 'Paystack payment gateway is not configured on the server.',
        });
      }

      const body = req.body || {};
      const idempotencyKey = body.idempotencyKey
        ? String(body.idempotencyKey).trim()
        : `idem-${crypto.randomUUID()}`;

      // Prevent duplicate payments & duplicate orders for same checkout session
      const existingOrder = await getOrderByIdempotencyKey(idempotencyKey);
      if (existingOrder && existingOrder.payment_status === 'paid') {
        return res.json({
          alreadyPaid: true,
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
      const rawHost = String(req.headers['x-forwarded-host'] || req.get('host') || '').trim();
      const callbackUrl = /^[a-z0-9.-]+(:\d+)?$/i.test(rawHost)
        ? `${safeProto}://${rawHost}/?paystack_ref=${encodeURIComponent(reference)}`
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
      console.error('[Paystack Verify Error]:', err);
      return res.status(500).json({ error: err.message || 'Failed to verify payment.' });
    }
  });

  app.post('/api/orders/checkout', async (req: Request, res: Response) => {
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
          if (detail?.code === 200 && detail?.data) {
            const cjTrack = String(
              detail.data.trackNumber || detail.data.trackingNumber || detail.data.logisticsTrackNumber || ''
            ).trim();
            const cjStatus = detail.data.orderStatus ? String(detail.data.orderStatus).trim() : '';
            const cjLogistic = detail.data.logisticName ? String(detail.data.logisticName).trim() : '';

            if (cjTrack || cjStatus) {
              const nextStatus = mapCjStatusToLocal(cjStatus, Boolean(cjTrack || order.tracking_number));
              const trackNum = cjTrack || order.tracking_number || null;
              const updated = await updateOrderRecord(order.order_ref, {
                status: nextStatus,
                cj_order_status: cjStatus || order.cj_order_status || null,
                tracking_number: trackNum,
                tracking_url: trackNum ? buildTrackingUrl(trackNum, order.tracking_url) : order.tracking_url || null,
                logistic_name: cjLogistic || order.logistic_name || null,
              });
              if (updated) {
                order = updated;
                if (nextStatus === 'delivered') {
                  await sendOrderLifecycleEmail(updated, 'order_delivered');
                } else if (nextStatus === 'shipped' && updated.tracking_number) {
                  await sendOrderLifecycleEmail(updated, 'order_shipped');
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

      return res.json({
        order: {
          orderRef: order.order_ref,
          status: order.status,
          paymentStatus: order.payment_status,
          paymentProvider: order.payment_provider || null,
          paymentReference: order.payment_reference || null,
          paymentMode: order.payment_mode || null,
          paidAt: order.paid_at || null,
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
        return res.json({
          success: false,
          cjConfigured: false,
          message: 'CJ_API_KEY environment variable is not configured.',
        });
      }

      const orderData = req.body || {};
      const vid = orderData.vid ? String(orderData.vid).trim() : '';
      if (!vid) {
        return res.status(400).json({
          success: false,
          error: 'A valid CJ variant ID (vid) is required for order creation.',
        });
      }

      const cjResult = await cjClient.createOrder({
        orderNumber: orderData.orderNumber || orderData.orderRef,
        shippingCustomerName: orderData.shippingCustomerName || orderData.receiverName || orderData.customerName,
        receiverName: orderData.receiverName || orderData.customerName,
        shippingPhone: orderData.shippingPhone || orderData.phone,
        shippingAddress: orderData.shippingAddress || orderData.address,
        shippingCity: orderData.shippingCity || orderData.city,
        shippingProvince: orderData.shippingProvince || orderData.state,
        shippingCountryCode: orderData.shippingCountryCode || orderData.countryCode || 'US',
        shippingCountry: orderData.shippingCountry || orderData.country || 'United States',
        fromCountryCode: orderData.fromCountryCode || 'CN',
        logisticName: orderData.logisticName || 'CJ Packet Ordinary',
        shippingZip: orderData.shippingZip || orderData.postalCode,
        email: orderData.email,
        productName: orderData.productName,
        quantity: Number(orderData.quantity) || 1,
        unitPrice: Number(orderData.unitPrice) || 0,
        vid,
        sku: orderData.sku || TARGET_CJ_PRODUCT_SKU,
      });

      if (!cjResult.success) {
        return res.status(400).json({
          success: false,
          cjConfigured: true,
          error: cjResult.message || 'CJdropshipping rejected order creation',
          data: cjResult,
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
    const password = String(req.body?.password || '');
    const result = await claimInitialAdminPassword(password);
    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }
    const session = issueAdminToken();
    return res.json({ token: session.token, expiresAt: session.expiresAt });
  });

  app.post('/api/admin/auth/login', async (req: Request, res: Response) => {
    const password = String(req.body?.password || '');
    const valid = await verifyAdminPassword(password);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid administrator password.' });
    }
    const session = issueAdminToken();
    return res.json({ token: session.token, expiresAt: session.expiresAt });
  });

  app.get('/api/admin/dashboard', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const pricing = await getPricingConfig();
      let cjProduct = null;
      let cjNigeriaFreight: any[] = [];
      let cjIntlFreight: any[] = [];

      if (cjClient.hasApiKey()) {
        try {
          cjProduct = await cjClient.getProductDetails(TARGET_CJ_PRODUCT_SKU);
          const defaultVid = cjProduct?.variants?.[0]?.vid;
          if (defaultVid) {
            [cjNigeriaFreight, cjIntlFreight] = await Promise.all([
              cjClient.calculateFreight({ endCountryCode: 'NG', vid: defaultVid, quantity: 1 }).catch(() => []),
              cjClient.calculateFreight({ endCountryCode: 'US', vid: defaultVid, quantity: 1 }).catch(() => []),
            ]);
          }
        } catch (err) {
          console.warn('[Admin Dashboard] CJ sync notice:', err);
        }
      }

      const [orders, notifications, supabaseHealth] = await Promise.all([
        listOrdersAdmin(),
        listNotificationsAdmin(),
        checkSupabaseHealth(),
      ]);

      const emailStatus = getEmailProviderStatus();

      let cjBalance: { amount?: number; currency?: string } | null = null;
      if (cjClient.hasApiKey()) {
        try {
          const bal = await cjClient.getBalance();
          if (bal.success) {
            cjBalance = { amount: bal.amount, currency: bal.currency };
          }
        } catch (err) {
          console.warn('[Admin Dashboard] CJ balance query notice:', err);
        }
      }

      return res.json({
        pricing,
        cjProduct,
        cjNigeriaFreight,
        cjIntlFreight,
        cjBalance,
        orders,
        notifications,
        integrations: {
          cjConfigured: cjClient.hasApiKey(),
          supabaseAdminConfigured: supabaseHealth.configured,
          supabaseSchemaReady: supabaseHealth.schemaReady,
          supabaseError: supabaseHealth.error,
          emailConfigured: emailStatus.configured,
          emailProvider: emailStatus.provider,
          emailTestingMode: emailStatus.testingMode,
          emailDomainWarning: emailStatus.domainWarning,
          paystackConfigured: paystackClient.isConfigured(),
          paystackMode: paystackClient.getMode(),
        },
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to load admin dashboard.' });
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

  app.put('/api/admin/pricing', requireAdmin, async (req: Request, res: Response) => {
    try {
      const body = req.body || {};
      const parsedDisplayUsd = Number(body.displayPriceUsd ?? body.baseSellingPriceUsd);
      const parsedOriginalUsd = Number(body.originalDisplayPriceUsd);
      const parsedNgnAmount = Number(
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
      if (body.ngnPaymentAmount !== undefined && (!Number.isFinite(parsedNgnAmount) || parsedNgnAmount <= 0)) {
        return res.status(400).json({ error: 'Paystack payment amount (NGN) must be greater than zero.' });
      }

      const updated = await updatePricingConfig({
        displayPriceUsd: Number.isFinite(parsedDisplayUsd) && parsedDisplayUsd > 0 ? parsedDisplayUsd : undefined,
        originalDisplayPriceUsd: Number.isFinite(parsedOriginalUsd) && parsedOriginalUsd > 0 ? parsedOriginalUsd : undefined,
        ngnPaymentAmount: Number.isFinite(parsedNgnAmount) && parsedNgnAmount > 0 ? parsedNgnAmount : undefined,
        baseSellingPriceUsd: Number.isFinite(parsedDisplayUsd) && parsedDisplayUsd > 0 ? parsedDisplayUsd : undefined,
        defaultCurrency: 'USD',
        nigeriaShippingFeeUsd: Number(body.nigeriaShippingFeeUsd),
        internationalShippingFeeUsd: Number(body.internationalShippingFeeUsd),
        shippingPricingMode: body.shippingPricingMode,
        shippingMarkupUsd: Number(body.shippingMarkupUsd),
        paymentFeePercent: Number(body.paymentFeePercent),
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
      const order = await getOrderByRef(orderRef);
      if (!order) {
        return res.status(404).json({ error: 'Order not found.' });
      }
      if (!order.cj_order_id) {
        return res.status(400).json({ error: 'Order must be created in CJdropshipping before balance payment.' });
      }
      const payRes = await cjClient.payBalance(order.cj_order_id);
      if (!payRes.success) {
        return res.status(400).json({
          error: payRes.error || 'CJ balance payment failed. Ensure your CJ Wallet has sufficient USD funds.',
          raw: payRes.data,
        });
      }
      const updated = await updateOrderRecord(orderRef, {
        cj_order_status: 'PAID',
      });
      return res.json({ success: true, order: updated, raw: payRes.data });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to process CJ balance payment.' });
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
      const detail = await cjClient.getOrderDetail(order.cj_order_id);
      const cjTrack = String(
        detail?.data?.trackingNumber ||
          detail?.data?.trackNumber ||
          detail?.data?.logisticsTrackNumber ||
          detail?.data?.waybillNumber ||
          detail?.data?.billCode ||
          ''
      ).trim();
      const cjStatus = detail?.data?.orderStatus ? String(detail.data.orderStatus).trim() : '';
      const cjLogistic = detail?.data?.logisticName ? String(detail.data.logisticName).trim() : '';

      const nextStatus = mapCjStatusToLocal(cjStatus, Boolean(cjTrack || order.tracking_number));
      const trackNum = cjTrack || order.tracking_number || null;

      const updated = await updateOrderRecord(orderRef, {
        status: nextStatus,
        cj_order_status: cjStatus || order.cj_order_status || null,
        tracking_number: trackNum,
        tracking_url: trackNum ? buildTrackingUrl(trackNum, order.tracking_url) : order.tracking_url || null,
        logistic_name: cjLogistic || order.logistic_name || null,
      });

      let emailResult = null;
      if (updated) {
        if (nextStatus === 'delivered') {
          emailResult = await sendOrderLifecycleEmail(updated, 'order_delivered');
        } else if (nextStatus === 'shipped' && updated.tracking_number) {
          emailResult = await sendOrderLifecycleEmail(updated, 'order_shipped');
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
