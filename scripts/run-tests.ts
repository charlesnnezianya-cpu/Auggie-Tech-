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
    product_name: 'FD-308 3-in-1 Magnetic Wireless Charging Station',
    product_image: 'https://example.com/product.jpg',
    cj_product_id: 'pid-test',
    variant_id: 'vid-test',
    variant_sku: 'CJCD167028701AZ',
    variant_name: 'Black',
    quantity: 1,
    currency: 'NGN',
    unit_price: 50000,
    usd_display_price: 37,
    original_usd_price: 50,
    ngn_payment_amount: 50000,
    supplier_cost_usd: 15.77,
    supplier_shipping_cost_usd: 8.66,
    shipping_method: 'Standard Nigeria Delivery',
    shipping_cost: 0,
    total_amount: 50000,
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

  // Ephemeral in-process test configuration only (no external network calls)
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

test('Currency rounding and multi-currency pricing engine', () => {
  assert.equal(roundNgnCustomerPrice(37 * 1352.77), 50000);
  assert.equal(computeSellingPriceInCurrency(DEFAULT_PUBLIC_PRICING, 'USD'), 37);
  assert.equal(computeSellingPriceInCurrency(DEFAULT_PUBLIC_PRICING, 'NGN'), 50000);

  const ngProfit = calculateOrderProfitBreakdown({
    pricing: {
      ...DEFAULT_PUBLIC_PRICING,
      fxConversionFeePercent: 1.0,
      otherBusinessExpenseUsd: 1.5,
    },
    region: 'NG',
    cjProductCostUsd: 15.77,
    cjShippingCostUsd: 8.66,
    quantity: 1,
  });

  // 50,000 * 1.5% + 100 = 850 NGN (< 2,000 cap)
  assert.equal(ngProfit.paystackFeeNgn, 850);
  assert.equal(ngProfit.cjTotalCostUsd, 24.43);
  assert.ok(ngProfit.fxConversionCostUsd > 0);
  assert.equal(ngProfit.otherBusinessExpenseUsd, 1.5);
  assert.ok(ngProfit.netProfitUsd > 0 && ngProfit.netProfitUsd < 15);

  // Under waiver threshold (< ₦2,500) omits ₦100 fixed fee
  const waivedLocal = calculateOrderProfitBreakdown({
    pricing: {
      ...DEFAULT_PUBLIC_PRICING,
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
    pricing: DEFAULT_PUBLIC_PRICING,
    region: 'INTL',
    cjProductCostUsd: 15.77,
    cjShippingCostUsd: 8.66,
    quantity: 2,
  });
  assert.equal(intlProfit.paystackFeeNgn, Math.round(100000 * 0.039 + 100));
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
    amountKobo: 5000000,
    currency: 'NGN',
    idempotencyKey: 'idem-1',
    orderRefCandidate: 'AUG-111111',
    snapshot: { quantity: 1, variantId: 'vid-1' },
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
    productName: 'FD-308 Charger',
    quantity: 1,
    unitPrice: 15.77,
    vid: 'vid-sample',
  });
  assert.equal(payload.payType, 3);
  assert.equal(payload.products[0].vid, 'vid-sample');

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

  // Testing sender (onboarding@resend.dev) must pause customer emails safely without sending
  const skippedTestSender = await sendOrderLifecycleEmail(
    makeTestOrder({ order_ref: 'AUG-EMAILSKIP', payment_status: 'paid', status: 'confirmed' }),
    'order_confirmed'
  );
  assert.equal(skippedTestSender.sent, false);
  assert.equal(skippedTestSender.skippedNotConfigured, true);
  assert.equal(skippedTestSender.status, 'skipped_not_configured');
});

test('HTTP API routes enforce validation, auth, webhooks, dryRun checkout, and privacy', async () => {
  // 1. Public pricing & storeInfo
  const pubRes = await fetch(`${baseUrl}/api/pricing/public`);
  assert.equal(pubRes.status, 200);
  const pubData: any = await pubRes.json();
  assert.equal(pubData.pricing.displayPriceUsd, 37);
  assert.equal(pubData.pricing.ngnPaymentAmount, 50000);
  assert.equal(pubData.storeInfo.paystackMode, 'test');
  assert.equal(pubData.storeInfo.paystackTestMode, true);

  // 2. Unauthenticated admin dashboard rejected with 401
  const unauthRes = await fetch(`${baseUrl}/api/admin/dashboard`);
  assert.equal(unauthRes.status, 401);

  // 3. Admin login + dashboard + pricing update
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

  const putPriceRes = await fetch(`${baseUrl}/api/admin/pricing`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginData.token}`,
    },
    body: JSON.stringify({
      displayPriceUsd: 37,
      ngnPaymentAmount: 50000,
      otherBusinessExpenseUsd: 2.25,
    }),
  });
  assert.equal(putPriceRes.status, 200);
  const putPriceData: any = await putPriceRes.json();
  assert.equal(putPriceData.pricing.otherBusinessExpenseUsd, 2.25);

  // 4. Checkout validation rejects bad email / short phone / bad countryCode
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

  // 5. Webhook signature enforcement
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

  // 6. Checkout dryRun validates authoritative server pricing without storing an order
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
  assert.equal(dryRunData.totalAmount, 50000);
  assert.equal(dryRunData.preparedForCj, true);

  // 7. Track order requires matching ref + email
  const trackMiss = await fetch(`${baseUrl}/api/orders/track`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderRef: 'AUG-NOPE00', email: 'wrong@example.com' }),
  });
  assert.equal(trackMiss.status, 404);
});
