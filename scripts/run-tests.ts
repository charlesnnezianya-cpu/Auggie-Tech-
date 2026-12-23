import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_PUBLIC_PRICING,
  roundNgnCustomerPrice,
  calculateOrderProfitBreakdown,
  computeSellingPriceInCurrency,
  isPriceConfigured,
} from '../src/lib/currency.js';
import { paystackClient } from '../server/paystackClient.js';
import { cjClient } from '../server/cjClient.js';
import {
  buildCustomerOrderEmailContent,
  sendOrderLifecycleEmail,
} from '../server/emailService.js';
import { createApiApp } from '../server/createApiApp.js';
import type { OrderRecord } from '../server/store.js';

const LOCAL_STATE_PATH = path.join(os.tmpdir(), 'auggie_tech_store_state.json');

const ENV_KEYS = [
  'PAYSTACK_PUBLIC_KEY',
  'PAYSTACK_SECRET_KEY',
  'PAYSTACK_MODE',
  'ADMIN_PASSWORD',
  'ADMIN_TOKEN_SECRET',
  'CJ_WEBHOOK_SECRET',
  'CJ_OPEN_ID',
  'EMAIL_FROM',
  'RESEND_API_KEY',
  'SUPPORT_EMAIL',
] as const;

let priorEnv: Record<string, string | undefined> = {};
let priorStateFile: Buffer | null = null;
let server: http.Server | null = null;
let baseUrl = '';

function makeTestOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  const now = new Date().toISOString();
  return {
    order_ref: 'AUG-TEST01',
    customer_name: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: '+2348012345678',
    address: '14 Marina Road',
    city: 'Lagos',
    state: 'Lagos',
    country: 'Nigeria',
    country_code: 'NG',
    postal_code: '100001',
    product_name: "Children's Laser Battle Gun & Projection Toy Set",
    product_image: 'https://oss-cf.cjdropshipping.com/product/2026/12/08/10/f742a4bf-ce1d-4b76-afb6-2a685e846a6e.jpg',
    cj_product_id: '2612080744311672400',
    variant_id: '2612080744311673500',
    variant_sku: 'CJYD379785801AZ',
    variant_name: 'Random Red And Blue Set-Color Box',
    quantity: 1,
    currency: 'NGN',
    unit_price: 120500,
    usd_display_price: 89,
    original_usd_price: 133.86,
    ngn_payment_amount: 120500,
    supplier_cost_usd: 22.92,
    supplier_shipping_cost_usd: 41.55,
    shipping_method: 'CJPacket Liquid Line',
    shipping_cost: 0,
    total_amount: 120500,
    status: 'confirmed',
    payment_status: 'paid',
    payment_provider: 'paystack',
    payment_mode: 'test',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

test.before(async () => {
  for (const k of ENV_KEYS) {
    priorEnv[k] = process.env[k];
  }
  if (fs.existsSync(LOCAL_STATE_PATH)) {
    priorStateFile = fs.readFileSync(LOCAL_STATE_PATH);
    fs.unlinkSync(LOCAL_STATE_PATH);
  }

  process.env.PAYSTACK_PUBLIC_KEY = 'pk_test_synthetic_unit_test_key';
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_synthetic_unit_test_secret';
  process.env.PAYSTACK_MODE = 'test';
  process.env.ADMIN_PASSWORD = 'TestAdminPassword_123!';
  process.env.ADMIN_TOKEN_SECRET = 'synthetic_admin_signing_secret_for_tests';
  process.env.CJ_WEBHOOK_SECRET = 'synthetic_cj_webhook_secret';
  process.env.CJ_OPEN_ID = '999888777';
  process.env.EMAIL_FROM = 'onboarding@resend.dev';
  process.env.RESEND_API_KEY = 're_synthetic_test_key';
  process.env.SUPPORT_EMAIL = '';

  const app = createApiApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server!.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  for (const k of ENV_KEYS) {
    if (priorEnv[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = priorEnv[k];
    }
  }
  if (priorStateFile) {
    fs.writeFileSync(LOCAL_STATE_PATH, priorStateFile);
  } else if (fs.existsSync(LOCAL_STATE_PATH)) {
    fs.unlinkSync(LOCAL_STATE_PATH);
  }
});

test('Currency rounding, $89.00 USD pricing, and explicit NGN confirmation guard', () => {
  assert.equal(roundNgnCustomerPrice(89 * 1352.77), 120500);
  assert.equal(computeSellingPriceInCurrency(DEFAULT_PUBLIC_PRICING, 'USD'), 89);

  // Default $89 product leaves NGN charge explicitly unconfirmed (0) so it never assumes 125k vs 189k
  assert.equal(isPriceConfigured(DEFAULT_PUBLIC_PRICING, 'NGN'), false);
  assert.equal(computeSellingPriceInCurrency(DEFAULT_PUBLIC_PRICING, 'NGN'), 0);

  // Once explicitly confirmed by the store owner, NGN checkout & profit math activate cleanly
  const confirmedPricing = {
    ...DEFAULT_PUBLIC_PRICING,
    ngnPaymentAmount: 120500,
    ngnChargeConfirmed: true,
    fxConversionFeePercent: 1.0,
    otherBusinessExpenseUsd: 1.5,
  };
  assert.equal(isPriceConfigured(confirmedPricing, 'NGN'), true);
  assert.equal(computeSellingPriceInCurrency(confirmedPricing, 'NGN'), 120500);

  const ngProfit = calculateOrderProfitBreakdown({
    pricing: confirmedPricing,
    region: 'NG',
    cjProductCostUsd: 22.92,
    cjShippingCostUsd: 41.55,
    quantity: 1,
  });

  // 120,500 * 1.5% + 100 = 1,908 NGN (< 2,000 cap)
  assert.equal(ngProfit.paystackFeeNgn, 1908);
  assert.equal(ngProfit.cjTotalCostUsd, 64.47);
  assert.ok(ngProfit.fxConversionCostUsd > 0);
  assert.equal(ngProfit.otherBusinessExpenseUsd, 1.5);
  assert.ok(Number.isFinite(ngProfit.netProfitUsd));

  // Under waiver threshold (< ₦2,500) omits ₦100 fixed fee
  const waivedLocal = calculateOrderProfitBreakdown({
    pricing: {
      ...confirmedPricing,
      ngnPaymentAmount: 2000,
    },
    region: 'NG',
    cjProductCostUsd: 0,
    cjShippingCostUsd: 0,
    quantity: 1,
  });
  assert.equal(waivedLocal.paystackFeeNgn, 30);

  // International 3.9% + ₦100 is uncapped even above ₦2,000 fee
  const intlProfit = calculateOrderProfitBreakdown({
    pricing: confirmedPricing,
    region: 'INTL',
    cjProductCostUsd: 22.92,
    cjShippingCostUsd: 41.55,
    quantity: 2,
  });
  assert.equal(intlProfit.paystackFeeNgn, Math.round(241000 * 0.039 + 100));
});

test('Paystack mode detection, webhook HMAC-SHA512, and metadata snapshot signing', () => {
  assert.equal(paystackClient.getMode(), 'test');

  const prevPub = process.env.PAYSTACK_PUBLIC_KEY;
  process.env.PAYSTACK_PUBLIC_KEY = 'pk_live_mismatch_check';
  assert.equal(paystackClient.getMode(), 'mismatch');
  process.env.PAYSTACK_PUBLIC_KEY = prevPub;

  const rawBody = Buffer.from(JSON.stringify({ event: 'charge.success', data: { reference: 'ref-1' } }));
  const validSig = crypto
    .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY!)
    .update(rawBody)
    .digest('hex');

  assert.equal(paystackClient.verifyWebhookSignature(rawBody, validSig), true);
  assert.equal(paystackClient.verifyWebhookSignature(rawBody, '0'.repeat(128)), false);
  assert.equal(paystackClient.verifyWebhookSignature(rawBody, undefined), false);

  const metaPayload = {
    reference: 'AUG-REF-1',
    amountKobo: 12050000,
    currency: 'NGN',
    idempotencyKey: 'idem-1',
    orderRefCandidate: 'AUG-111111',
    snapshot: { quantity: 1, variantId: '2612080744311673500' },
  };
  const sig = paystackClient.signMetadataSnapshot(metaPayload);
  assert.equal(paystackClient.verifyMetadataSnapshot(metaPayload, sig), true);
  assert.equal(
    paystackClient.verifyMetadataSnapshot({ ...metaPayload, amountKobo: 100 }, sig),
    false
  );
});

test('CJdropshipping payload safety and webhook HMAC-SHA256 verification', async () => {
  const payload = cjClient.buildCreateOrderV3Payload({
    orderNumber: 'AUG-SAFE01',
    receiverName: 'Test Customer',
    shippingPhone: '+2348012345678',
    shippingAddress: '12 Example Street',
    shippingCity: 'Lagos',
    shippingProvince: 'Lagos',
    shippingCountryCode: 'NG',
    shippingZip: '100001',
    productName: "Children's Laser Battle Gun & Projection Toy Set",
    quantity: 1,
    unitPrice: 22.92,
    vid: '2612080744311673500',
    sku: 'CJYD379785801AZ',
  });
  assert.equal(payload.payType, 3);
  assert.equal(payload.products[0].vid, '2612080744311673500');
  assert.equal(payload.products[0].sku, 'CJYD379785801AZ');

  const rawBody = Buffer.from(JSON.stringify({ type: 'ORDER', params: { orderId: 'CJ123' } }));
  const hmacSig = crypto
    .createHmac('sha256', process.env.CJ_OPEN_ID!)
    .update(rawBody)
    .digest('base64');

  const validHmac = await cjClient.verifyWebhookSignatureAsync(rawBody, hmacSig, undefined);
  assert.equal(validHmac.valid, true);

  const validCustomSecret = await cjClient.verifyWebhookSignatureAsync(
    rawBody,
    undefined,
    process.env.CJ_WEBHOOK_SECRET!
  );
  assert.equal(validCustomSecret.valid, true);

  const badSig = await cjClient.verifyWebhookSignatureAsync(rawBody, 'invalid-base64', 'wrong');
  assert.equal(badSig.valid, false);
});

test('Email service stage gating, testing-sender safety, and HTML escaping', async () => {
  const xssOrder = makeTestOrder({
    customer_name: '<script>alert("xss")</script>',
    address: '10 "Bad" <img src=x onerror=alert(1)> Rd',
  });
  const rendered = buildCustomerOrderEmailContent(xssOrder, 'order_confirmed');
  assert.ok(!rendered.html.includes('<script>alert'));
  assert.ok(rendered.html.includes('&lt;script&gt;alert'));
  assert.ok(!rendered.html.includes('<img src=x'));

  const unpaidResult = await sendOrderLifecycleEmail(
    makeTestOrder({ payment_status: 'pending', status: 'awaiting_payment' }),
    'order_confirmed'
  );
  assert.equal(unpaidResult.sent, false);
  assert.match(unpaidResult.error || '', /after successful payment/i);

  const prematureShip = await sendOrderLifecycleEmail(
    makeTestOrder({ payment_status: 'paid', status: 'confirmed' }),
    'order_shipped'
  );
  assert.equal(prematureShip.sent, false);
  assert.match(prematureShip.error || '', /Shipped/i);

  const skippedTestSender = await sendOrderLifecycleEmail(
    makeTestOrder({ order_ref: 'AUG-EMAILSKIP', payment_status: 'paid', status: 'confirmed' }),
    'order_confirmed'
  );
  assert.equal(skippedTestSender.sent, false);
  assert.equal(skippedTestSender.skippedNotConfigured, true);
  assert.equal(skippedTestSender.status, 'skipped_not_configured');
});

test('HTTP API routes enforce $89 USD, NGN confirmation guard, auth, webhooks, dryRun, and privacy', async () => {
  // 1. Public pricing & storeInfo starts at $89.00 USD with unconfirmed NGN
  const pubRes = await fetch(`${baseUrl}/api/pricing/public`);
  assert.equal(pubRes.status, 200);
  const pubData: any = await pubRes.json();
  assert.equal(pubData.pricing.displayPriceUsd, 89);
  assert.equal(pubData.pricing.ngnChargeConfirmed, false);
  assert.equal(pubData.storeInfo.paystackMode, 'test');
  assert.equal(pubData.storeInfo.paystackTestMode, true);

  // 2. Unconfirmed NGN blocks checkout dryRun cleanly with helpful message
  const blockedDryRun = await fetch(`${baseUrl}/api/orders/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dryRun: true,
      customerName: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '+2348012345678',
      address: '14 Marina Road',
      city: 'Lagos',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NG',
      postalCode: '100001',
      quantity: 1,
    }),
  });
  assert.equal(blockedDryRun.status, 400);
  const blockedData: any = await blockedDryRun.json();
  assert.match(blockedData.error || '', /NGN charge amount/i);

  // 3. Unauthenticated admin dashboard rejected with 401
  const unauthRes = await fetch(`${baseUrl}/api/admin/dashboard`);
  assert.equal(unauthRes.status, 401);

  // 4. Admin login + dashboard + confirm explicit NGN amount
  const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  assert.equal(loginRes.status, 200);
  const loginData: any = await loginRes.json();
  assert.ok(typeof loginData.token === 'string' && loginData.token.length > 20);

  const adminDashRes = await fetch(`${baseUrl}/api/admin/dashboard`, {
    headers: { Authorization: `Bearer ${loginData.token}` },
  });
  assert.equal(adminDashRes.status, 200);
  const adminDash: any = await adminDashRes.json();
  assert.equal(adminDash.integrations.paystackMode, 'test');
  assert.equal(adminDash.integrations.cjProductSku, 'CJYD379785801AZ');

  // Cannot confirm NGN with zero amount
  const invalidConfirm = await fetch(`${baseUrl}/api/admin/pricing`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginData.token}`,
    },
    body: JSON.stringify({
      displayPriceUsd: 89,
      ngnPaymentAmount: 0,
      ngnChargeConfirmed: true,
    }),
  });
  assert.equal(invalidConfirm.status, 400);

  // Explicitly confirm fixed NGN amount (synthetic test value)
  const putPriceRes = await fetch(`${baseUrl}/api/admin/pricing`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginData.token}`,
    },
    body: JSON.stringify({
      displayPriceUsd: 89,
      ngnPaymentAmount: 120500,
      ngnChargeConfirmed: true,
      otherBusinessExpenseUsd: 2.25,
    }),
  });
  assert.equal(putPriceRes.status, 200);
  const putPriceData: any = await putPriceRes.json();
  assert.equal(putPriceData.pricing.otherBusinessExpenseUsd, 2.25);
  assert.equal(putPriceData.pricing.ngnChargeConfirmed, true);

  // 5. Checkout validation rejects bad email / short phone / bad countryCode
  const badInitRes = await fetch(`${baseUrl}/api/payments/paystack/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: 'Test Buyer',
      email: 'not-an-email',
      phone: '123',
      address: '10 Marina',
      city: 'Lagos',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NGA',
      postalCode: '100001',
      quantity: 1,
    }),
  });
  assert.equal(badInitRes.status, 400);

  // 6. Webhook signature enforcement
  const badPaystackWebhook = await fetch(`${baseUrl}/api/webhooks/paystack`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-paystack-signature': 'invalid' },
    body: JSON.stringify({ event: 'charge.success' }),
  });
  assert.equal(badPaystackWebhook.status, 401);

  const badCjWebhook = await fetch(`${baseUrl}/api/webhooks/cj`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-cj-sign': 'invalid' },
    body: JSON.stringify({ type: 'ORDER' }),
  });
  assert.equal(badCjWebhook.status, 401);

  // 7. Checkout dryRun succeeds once NGN is explicitly confirmed
  const dryRunRes = await fetch(`${baseUrl}/api/orders/checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dryRun: true,
      customerName: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '+2348012345678',
      address: '14 Marina Road',
      city: 'Lagos',
      state: 'Lagos',
      country: 'Nigeria',
      countryCode: 'NG',
      postalCode: '100001',
      quantity: 1,
    }),
  });
  assert.equal(dryRunRes.status, 200);
  const dryRunData: any = await dryRunRes.json();
  assert.equal(dryRunData.dryRun, true);
  assert.equal(dryRunData.totalAmount, 120500);
  assert.equal(dryRunData.preparedForCj, true);

  // 8. Track order requires matching ref + email
  const trackMiss = await fetch(`${baseUrl}/api/orders/track`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderRef: 'AUG-NOPE00', email: 'wrong@example.com' }),
  });
  assert.equal(trackMiss.status, 404);
});
