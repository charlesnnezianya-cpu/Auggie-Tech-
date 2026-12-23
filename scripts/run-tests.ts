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
  getEmailProviderStatus,
  sendOrderLifecycleEmail,
} from '../server/emailService.js';
import { createApiApp } from '../server/createApiApp.js';
import type { OrderRecord } from '../server/store.js';

const LOCAL_STATE_PATH = path.join(os.tmpdir(), 'auggie_tech_store_state.json');

const ENV_KEYS = [
  'PAYSTACK_PUBLIC_KEY',
  'PAYSTACK_SECRET_KEY',
  'PAYSTACK_TEST_PUBLIC_KEY',
  'PAYSTACK_TEST_SECRET_KEY',
  'PAYSTACK_LIVE_PUBLIC_KEY',
  'PAYSTACK_LIVE_SECRET_KEY',
  'PAYSTACK_MODE',
  'ADMIN_PASSWORD',
  'ADMIN_TOKEN_SECRET',
  'CJ_WEBHOOK_SECRET',
  'CJ_OPEN_ID',
  'EMAIL_FROM',
  'RESEND_API_KEY',
  'SUPPORT_EMAIL',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_SECURE',
  'SMTP_FROM',
  'SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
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

test('Local automation engine, email queue, templates, dev mailbox, and admin automation API routes', async () => {
  const { renderEmailTemplate, queueEmailTask, getAutomationStats } = await import('../server/automationEngine.js');

  // 1. Single-product order with real HTTPS image and exact template wording
  const singleProductRender = renderEmailTemplate('order_confirmation', {
    customerName: 'Ada Lovelace',
    orderNumber: 'AUG-ORD-001',
    orderRef: 'AUG-ORD-001',
    productName: "Children's Laser Battle Gun & Projection Toy Set",
    productImage: 'https://oss-cf.cjdropshipping.com/product/2026/12/08/10/f742a4bf-ce1d-4b76-afb6-2a685e846a6e.jpg',
    variantName: 'Random Red And Blue Set-Color Box',
    quantity: 1,
    unitPrice: 120500,
    subtotal: 120500,
    shippingFee: 0,
    amountPaid: '120,500',
    currency: 'NGN',
    paymentStatus: 'Paid',
    paymentReference: 'payref_auto_single',
    address: '14 Marina Road',
    city: 'Lagos',
    country: 'Nigeria',
  });

  // Verify exact subject line
  assert.equal(singleProductRender.subject, 'Thank You for Your Order! — Auggie Tech');

  // Verify exact body copy in HTML
  assert.ok(singleProductRender.html.includes('Hello <strong>Ada Lovelace</strong>,'));
  assert.ok(singleProductRender.html.includes('Thank you so much for choosing Auggie Tech!'));
  assert.ok(singleProductRender.html.includes('We truly appreciate your patronage and are grateful for your trust in us.'));
  assert.ok(singleProductRender.html.includes("Your order has been successfully received, and we're getting everything ready for you."));
  assert.ok(singleProductRender.html.includes('Your order details and purchased products are displayed below.'));
  assert.ok(singleProductRender.html.includes('WHAT HAPPENS NEXT?'));
  assert.ok(singleProductRender.html.includes("Your order is expected to arrive within 7–14 days, subject to delivery location and logistics. We'll keep you informed as your order progresses."));

  // Verify exact ORDER DETAILS list items
  assert.ok(singleProductRender.html.includes('Order Number:</strong> AUG-ORD-001'));
  assert.ok(singleProductRender.html.includes("Children&#039;s Laser Battle Gun &amp; Projection Toy Set"));
  assert.ok(singleProductRender.html.includes('Quantity:</strong> 1'));
  assert.ok(singleProductRender.html.includes('Amount Paid:</strong> <span style="color:#34d399; font-weight:bold;">120,500 NGN</span>'));

  // Verify HTTPS image rendering & meaningful alt text
  assert.ok(singleProductRender.html.includes('<img src="https://oss-cf.cjdropshipping.com/product/2026/12/08/10/f742a4bf-ce1d-4b76-afb6-2a685e846a6e.jpg"'));
  assert.ok(singleProductRender.html.includes('alt="Children&#039;s Laser Battle Gun &amp; Projection Toy Set"'));

  // Verify Plain-Text output matches exact wording
  assert.ok(singleProductRender.text.includes('Subject: Thank You for Your Order! — Auggie Tech'));
  assert.ok(singleProductRender.text.includes('Hello Ada Lovelace,'));
  assert.ok(singleProductRender.text.includes('Thank you so much for choosing Auggie Tech!'));
  assert.ok(singleProductRender.text.includes('Your order is expected to arrive within 7–14 days, subject to delivery location and logistics. We\'ll keep you informed as your order progresses.'));
  assert.ok(singleProductRender.text.includes('- Order Number: AUG-ORD-001'));
  assert.ok(singleProductRender.text.includes('- Quantity: 1'));
  assert.ok(singleProductRender.text.includes('- Amount Paid: 120,500 NGN'));
  assert.ok(singleProductRender.text.includes('Image: https://oss-cf.cjdropshipping.com/product/2026/12/08/10/f742a4bf-ce1d-4b76-afb6-2a685e846a6e.jpg'));
  assert.ok(singleProductRender.text.includes('Warm regards,\nThe Auggie Tech Team.'));

  // 2. Multiple products order with different images, line totals, and full order breakdown
  const multiProductRender = renderEmailTemplate('payment_confirmation', {
    customerName: 'Chidi Anagonye',
    orderNumber: 'AUG-MULTI-99',
    orderRef: 'AUG-MULTI-99',
    currency: 'USD',
    amountPaid: 198,
    subtotal: 178,
    shippingFee: 20,
    discount: 0,
    paymentStatus: 'Paid',
    paymentReference: 'payref_multi_002',
    address: '25 Victoria Island Ave',
    city: 'Lagos',
    country: 'Nigeria',
    items: [
      {
        productName: "Children's Laser Battle Gun & Projection Toy Set",
        variantName: 'Red/Blue Set with Case',
        productImage: 'https://oss-cf.cjdropshipping.com/product/item1.jpg',
        quantity: 2,
        unitPrice: 89,
        lineTotal: 178,
      },
      {
        productName: 'Extra Interactive Laser Target Dome',
        variantName: 'Compact White Edition',
        productImage: 'https://oss-cf.cjdropshipping.com/product/target_dome.png',
        quantity: 1,
        unitPrice: 20,
        lineTotal: 20,
      },
    ],
  });

  assert.equal(multiProductRender.subject, 'Thank You for Your Order! — Auggie Tech');
  assert.ok(multiProductRender.html.includes('2 Products:'));
  assert.ok(multiProductRender.html.includes('Quantity:</strong> 3'));
  assert.ok(multiProductRender.html.includes('https://oss-cf.cjdropshipping.com/product/item1.jpg'));
  assert.ok(multiProductRender.html.includes('https://oss-cf.cjdropshipping.com/product/target_dome.png'));
  assert.ok(multiProductRender.html.includes('Subtotal:</td>'));
  assert.ok(multiProductRender.html.includes('178.00 USD'));
  assert.ok(multiProductRender.html.includes('Shipping Fee:</td>'));
  assert.ok(multiProductRender.html.includes('20.00 USD'));
  assert.ok(multiProductRender.html.includes('198.00 USD'));
  assert.ok(multiProductRender.text.includes('Quantity: 3'));
  assert.ok(multiProductRender.text.includes('Extra Interactive Laser Target Dome'));

  // 3. Missing product image fallback handling (no fabricated external URLs or broken img tags)
  const missingImageRender = renderEmailTemplate('order_confirmation', {
    customerName: 'Kofi Mensah',
    orderNumber: 'AUG-NOIMG-01',
    productName: 'Auggie Smart Drone Companion',
    productImage: null, // intentionally null/missing
    quantity: 1,
    amountPaid: '45,000 NGN',
    currency: 'NGN',
    items: [
      {
        productName: 'Auggie Smart Drone Companion',
        productImage: undefined, // undefined image
        quantity: 1,
        unitPrice: '45,000 NGN',
        lineTotal: '45,000 NGN',
      },
    ],
  });

  // Verify graceful fallback box without broken img tags or fabricated stock photo URLs
  assert.ok(missingImageRender.html.includes('No Image'));
  assert.ok(!missingImageRender.html.includes('unsplash.com'));
  assert.ok(!missingImageRender.html.includes('placeholder.com'));
  assert.ok(!missingImageRender.html.includes('<img src="undefined"'));
  assert.ok(!missingImageRender.html.includes('<img src="null"'));
  assert.ok(missingImageRender.text.includes('Image: [Image not available]'));

  // 4. Order with completely missing product records handled gracefully
  const blankRender = renderEmailTemplate('order_confirmation', {});
  assert.equal(blankRender.subject, 'Thank You for Your Order! — Auggie Tech');
  assert.ok(blankRender.html.includes('Hello <strong>Valued Customer</strong>,'));
  assert.ok(blankRender.html.includes('7–14 days'));
  assert.ok(blankRender.text.includes('The Auggie Tech Team.'));

  // 5. Discount rendering in totals
  const discountRender = renderEmailTemplate('order_confirmation', {
    customerName: 'Ngozi Eze',
    orderNumber: 'AUG-DISC-01',
    amountPaid: 100000,
    subtotal: 120000,
    discount: 20000,
    shippingFee: 0,
    currency: 'NGN',
  });
  assert.ok(discountRender.html.includes('Discount:</td>'));
  assert.ok(discountRender.html.includes('-20,000 NGN'));
  assert.ok(discountRender.text.includes('- Discount: -20,000 NGN'));

  // 6. Queue email task execution & dev mailbox storage
  const task = await queueEmailTask('order_confirmation', 'ada@example.com', 'AUG-AUTO01', {
    customerName: 'Ada Lovelace',
    orderNumber: 'AUG-AUTO01',
    orderRef: 'AUG-AUTO01',
    productName: "Children's Laser Battle Gun & Projection Toy Set",
    productImage: 'https://oss-cf.cjdropshipping.com/product/laser_gun.jpg',
    quantity: 1,
    amountPaid: '120,500 NGN',
  });
  assert.ok(task !== null);
  assert.equal(task?.status, 'simulated'); // simulated in dev mailbox — strictly distinct from real SMTP delivery
  assert.equal(task?.sent_at, null);
  assert.equal(task?.subject, 'Thank You for Your Order! — Auggie Tech');

  // 7. Duplicate email prevention check (also blocks duplicate simulated confirmation emails)
  const dupTask = await queueEmailTask('order_confirmation', 'ada@example.com', 'AUG-AUTO01', {
    customerName: 'Ada Lovelace',
    orderNumber: 'AUG-AUTO01',
    orderRef: 'AUG-AUTO01',
  });
  assert.equal(dupTask, null);

  // 8. Admin automation stats API route clearly distinguishes simulated vs actually delivered
  const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
  });
  const loginData: any = await loginRes.json();

  const statsRes = await fetch(`${baseUrl}/api/admin/automation/stats`, {
    headers: { Authorization: `Bearer ${loginData.token}` },
  });
  assert.equal(statsRes.status, 200);
  const statsData: any = await statsRes.json();
  assert.ok(typeof statsData.totalEvents === 'number');
  assert.ok(Array.isArray(statsData.recentMailbox));
  assert.equal(statsData.smtpConfigured, false);
  assert.equal(statsData.deliveryMode, 'simulated');
  assert.equal(statsData.successfullyDelivered, 0);
  assert.ok(statsData.simulatedTasks >= 1);
  assert.ok(statsData.simulatedCount >= 1);
  assert.equal(statsData.supabaseConfigured, false);
});

test('Production configuration checks: Paystack missing/mismatch/test, NGN confirm endpoint, SMTP fallback, and optional Supabase', async () => {
  const { isSmpConfigured, getSmtpConfigSummary } = await import('../server/automationEngine.js');
  const { checkSupabaseHealth, verifySupabaseConnectionOrThrow } = await import('../server/store.js');

  const snapshotKeys = [
    'PAYSTACK_PUBLIC_KEY',
    'PAYSTACK_SECRET_KEY',
    'PAYSTACK_TEST_PUBLIC_KEY',
    'PAYSTACK_TEST_SECRET_KEY',
    'PAYSTACK_LIVE_PUBLIC_KEY',
    'PAYSTACK_LIVE_SECRET_KEY',
    'PAYSTACK_MODE',
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_FROM',
    'EMAIL_FROM',
    'SUPABASE_URL',
    'VITE_SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
  ] as const;
  const saved: Record<string, string | undefined> = {};
  for (const k of snapshotKeys) saved[k] = process.env[k];

  try {
    // A. Missing Paystack credentials
    delete process.env.PAYSTACK_PUBLIC_KEY;
    delete process.env.PAYSTACK_SECRET_KEY;
    delete process.env.PAYSTACK_TEST_PUBLIC_KEY;
    delete process.env.PAYSTACK_TEST_SECRET_KEY;
    delete process.env.PAYSTACK_MODE;

    const missingRes = await fetch(`${baseUrl}/api/payments/paystack/config`);
    assert.equal(missingRes.status, 200);
    const missingCfg: any = await missingRes.json();
    assert.equal(missingCfg.configured, false);
    assert.equal(missingCfg.mode, 'unconfigured');
    assert.equal(missingCfg.publicKey, '');
    assert.match(missingCfg.configError || '', /not configured/i);

    const initMissing = await fetch(`${baseUrl}/api/payments/paystack/initialize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(initMissing.status, 503);
    const initMissingBody: any = await initMissing.json();
    assert.equal(initMissingBody.mode, 'unconfigured');
    assert.match(initMissingBody.error || '', /not configured/i);

    // B. Mismatched Paystack keys (never expose secret or key value!)
    process.env.PAYSTACK_PUBLIC_KEY = 'pk_test_synthetic_pub';
    process.env.PAYSTACK_SECRET_KEY = 'sk_live_synthetic_should_never_leak';
    process.env.PAYSTACK_MODE = 'test';
    const mismatchRes = await fetch(`${baseUrl}/api/payments/paystack/config`);
    const mismatchText = await mismatchRes.text();
    const mismatchCfg: any = JSON.parse(mismatchText);
    assert.equal(mismatchCfg.configured, false);
    assert.equal(mismatchCfg.mode, 'mismatch');
    assert.equal(mismatchCfg.publicKey, '');
    assert.match(mismatchCfg.configError || '', /mismatch/i);
    assert.ok(!mismatchText.includes('sk_live_synthetic_should_never_leak'));
    assert.ok(!mismatchText.includes('pk_test_synthetic_pub'));

    const initMismatch = await fetch(`${baseUrl}/api/payments/paystack/initialize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(initMismatch.status, 503);
    const initMismatchBody: any = await initMismatch.json();
    assert.equal(initMismatchBody.mode, 'mismatch');

    // C. Valid mode-specific Paystack test keys (PAYSTACK_TEST_*)
    delete process.env.PAYSTACK_PUBLIC_KEY;
    delete process.env.PAYSTACK_SECRET_KEY;
    process.env.PAYSTACK_MODE = 'test';
    process.env.PAYSTACK_TEST_PUBLIC_KEY = 'pk_test_dedicated_test_pub';
    process.env.PAYSTACK_TEST_SECRET_KEY = 'sk_test_dedicated_secret_never_leak';
    const testRes = await fetch(`${baseUrl}/api/payments/paystack/config`);
    const testText = await testRes.text();
    const testCfg: any = JSON.parse(testText);
    assert.equal(testCfg.configured, true);
    assert.equal(testCfg.mode, 'test');
    assert.equal(testCfg.testMode, true);
    assert.equal(testCfg.currency, 'NGN');
    assert.equal(testCfg.configError, null);
    assert.equal(testCfg.publicKey, 'pk_test_dedicated_test_pub');
    assert.ok(!testText.includes('sk_test_dedicated_secret_never_leak'));

    // C2. When both LIVE and TEST key pairs exist and PAYSTACK_MODE is unset, LIVE mode is the default
    delete process.env.PAYSTACK_MODE;
    process.env.PAYSTACK_LIVE_PUBLIC_KEY = 'pk_live_default_live_pub';
    process.env.PAYSTACK_LIVE_SECRET_KEY = 'sk_live_default_secret_never_leak';
    const defaultLiveRes = await fetch(`${baseUrl}/api/payments/paystack/config`);
    const defaultLiveText = await defaultLiveRes.text();
    const defaultLiveCfg: any = JSON.parse(defaultLiveText);
    assert.equal(defaultLiveCfg.configured, true);
    assert.equal(defaultLiveCfg.mode, 'live');
    assert.equal(defaultLiveCfg.testMode, false);
    assert.equal(defaultLiveCfg.publicKey, 'pk_live_default_live_pub');
    assert.ok(!defaultLiveText.includes('sk_live_default_secret_never_leak'));
    assert.ok(!defaultLiveText.includes('pk_test_dedicated_test_pub'));
    delete process.env.PAYSTACK_LIVE_PUBLIC_KEY;
    delete process.env.PAYSTACK_LIVE_SECRET_KEY;

    // D. Dedicated admin NGN confirmation endpoint & public reflection
    const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
    });
    const { token }: any = await loginRes.json();

    // Unauthenticated rejected
    const unauthConfirm = await fetch(`${baseUrl}/api/admin/pricing/confirm-ngn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ngnPaymentAmount: 120500, confirm: true }),
    });
    assert.equal(unauthConfirm.status, 401);

    // Reject missing confirmation flag or zero amount
    const noFlagRes = await fetch(`${baseUrl}/api/admin/pricing/confirm-ngn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ngnPaymentAmount: 120500, confirm: false }),
    });
    assert.equal(noFlagRes.status, 400);

    const zeroRes = await fetch(`${baseUrl}/api/admin/pricing/confirm-ngn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ngnPaymentAmount: 0, confirm: true }),
    });
    assert.equal(zeroRes.status, 400);

    // Confirm explicit amount
    const okConfirm = await fetch(`${baseUrl}/api/admin/pricing/confirm-ngn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ngnPaymentAmount: 125000, confirm: true }),
    });
    assert.equal(okConfirm.status, 200);
    const okConfirmBody: any = await okConfirm.json();
    assert.equal(okConfirmBody.confirmed, true);
    assert.equal(okConfirmBody.ngnPaymentAmount, 125000);

    const pubAfterConfirm: any = await (await fetch(`${baseUrl}/api/pricing/public`)).json();
    assert.equal(pubAfterConfirm.pricing.ngnPaymentAmount, 125000);
    assert.equal(pubAfterConfirm.pricing.ngnChargeConfirmed, true);

    // Changing NGN amount via PUT without explicit re-confirmation resets ngnChargeConfirmed to false
    const changedRes = await fetch(`${baseUrl}/api/admin/pricing`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ngnPaymentAmount: 130000 }),
    });
    assert.equal(changedRes.status, 200);
    const changedData: any = await changedRes.json();
    assert.equal(changedData.pricing.ngnPaymentAmount, 130000);
    assert.equal(changedData.pricing.ngnChargeConfirmed, false);

    const pubAfterChange: any = await (await fetch(`${baseUrl}/api/pricing/public`)).json();
    assert.equal(pubAfterChange.pricing.ngnPaymentAmount, 130000);
    assert.equal(pubAfterChange.pricing.ngnChargeConfirmed, false);

    // E. SMTP accepts EMAIL_FROM fallback, rejects placeholder domain, and never leaks SMTP_PASS
    delete process.env.SMTP_FROM;
    process.env.SMTP_HOST = 'smtp.example.org';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_USER = 'mailer@example.org';
    process.env.SMTP_PASS = 'super_secret_smtp_password_999';
    process.env.EMAIL_FROM = 'Auggie Tech <orders@yourdomain.com>';
    assert.equal(isSmpConfigured(), false); // placeholder domain rejected

    process.env.EMAIL_FROM = 'Auggie Tech <orders@auggieshop.example>';
    assert.equal(isSmpConfigured(), true);
    const smtpSummary = getSmtpConfigSummary();
    assert.equal(smtpSummary.configured, true);
    assert.equal(smtpSummary.deliveryMode, 'smtp');
    assert.ok(!JSON.stringify(smtpSummary).includes('super_secret_smtp_password_999'));

    // F. Missing optional Supabase credentials never throw or crash
    delete process.env.SUPABASE_URL;
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await assert.doesNotReject(async () => {
      await verifySupabaseConnectionOrThrow();
    });
    const sbHealth = await checkSupabaseHealth();
    assert.equal(sbHealth.configured, false);
    assert.equal(sbHealth.storageMode, 'local_fallback');
    assert.equal(sbHealth.diagnosis, 'unconfigured');
    assert.equal(sbHealth.urlEnvVar, null);
    assert.equal(sbHealth.keyEnvVar, null);
    assert.equal(sbHealth.keyFormat, 'missing');
    assert.deepEqual(sbHealth.permissionDeniedTables, []);
    assert.equal(sbHealth.authError, false);
    assert.equal(sbHealth.totalRequiredTables, 8);
    assert.equal(sbHealth.verifiedTablesCount, 0);
    assert.equal(typeof sbHealth.checkedAt, 'string');

    // G. Admin Supabase health endpoint requires auth and disables caching
    const unauthSbHealth = await fetch(`${baseUrl}/api/admin/supabase/health`);
    assert.equal(unauthSbHealth.status, 401);

    const authSbHealth = await fetch(`${baseUrl}/api/admin/supabase/health`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(authSbHealth.status, 200);
    assert.match(authSbHealth.headers.get('cache-control') || '', /no-store/i);
    const authSbBody: any = await authSbHealth.json();
    assert.equal(authSbBody.configured, false);
    assert.equal(authSbBody.storageMode, 'local_fallback');
    assert.equal(authSbBody.diagnosis, 'unconfigured');
    assert.equal(authSbBody.keyFormat, 'missing');
    assert.deepEqual(authSbBody.permissionDeniedTables, []);
    assert.equal(authSbBody.totalRequiredTables, 8);

    // Public pricing & paystack config disable caching so updates propagate immediately
    const pubPriceCheck = await fetch(`${baseUrl}/api/pricing/public`);
    assert.match(pubPriceCheck.headers.get('cache-control') || '', /no-store/i);
    const pubPayCheck = await fetch(`${baseUrl}/api/payments/paystack/config`);
    assert.match(pubPayCheck.headers.get('cache-control') || '', /no-store/i);

    // Invalid anon/publishable key is detected safely without crashing startup or leaking key
    process.env.SUPABASE_URL = 'example-proj.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_publishable_wrong_anon_key_value';
    await assert.rejects(
      async () => {
        await verifySupabaseConnectionOrThrow();
      },
      (err: Error) =>
        /public\/anon key/i.test(err.message) &&
        !err.message.includes('sb_publishable_wrong_anon_key_value')
    );
    const sbHealthBadKey = await checkSupabaseHealth();
    assert.equal(sbHealthBadKey.configured, true);
    assert.equal(sbHealthBadKey.diagnosis, 'auth_error');
    assert.equal(sbHealthBadKey.urlEnvVar, 'SUPABASE_URL');
    assert.equal(sbHealthBadKey.keyEnvVar, 'SUPABASE_SERVICE_ROLE_KEY');
    assert.equal(sbHealthBadKey.keyFormat, 'publishable_or_anon');
    assert.deepEqual(sbHealthBadKey.permissionDeniedTables, []);
    assert.equal(sbHealthBadKey.authError, true);
    assert.equal(sbHealthBadKey.projectRef, 'example-proj');
    assert.equal(sbHealthBadKey.projectHost, 'example-proj.supabase.co');
    assert.ok(!JSON.stringify(sbHealthBadKey).includes('sb_publishable_wrong_anon_key_value'));
  } finally {
    for (const k of snapshotKeys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test('End-to-end reliability fixes: Paystack live signing, SMTP_FROM parity, complete order email, safe URLs, charge.failed webhook & retry guards', async () => {
  const { renderEmailTemplate, queueEmailTask, getAutomationStats, retryEmailTaskByIdWithResult } =
    await import('../server/automationEngine.js');
  const { listAdminNotifications, getOrderByRef } = await import('../server/store.js');

  const keys = [
    'PAYSTACK_MODE',
    'PAYSTACK_PUBLIC_KEY',
    'PAYSTACK_SECRET_KEY',
    'PAYSTACK_LIVE_PUBLIC_KEY',
    'PAYSTACK_LIVE_SECRET_KEY',
    'SESSION_SECRET',
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_USER',
    'SMTP_PASS',
    'SMTP_FROM',
    'EMAIL_FROM',
    'RESEND_API_KEY',
    'SUPPORT_EMAIL',
  ] as const;
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) saved[k] = process.env[k];

  try {
    // 1. Metadata snapshot signing uses PAYSTACK_LIVE_SECRET_KEY cleanly (no random ephemeral fallback)
    delete process.env.SESSION_SECRET;
    delete process.env.PAYSTACK_SECRET_KEY;
    delete process.env.PAYSTACK_PUBLIC_KEY;
    process.env.PAYSTACK_MODE = 'live';
    process.env.PAYSTACK_LIVE_PUBLIC_KEY = 'pk_live_unit_test_pub_123';
    process.env.PAYSTACK_LIVE_SECRET_KEY = 'sk_live_unit_test_sec_123';

    const payload = {
      reference: 'AUGPAY-UNIT-LIVE',
      amountKobo: 12581400,
      currency: 'NGN',
      idempotencyKey: 'idem-unit-live',
      orderRefCandidate: 'AUG-999111',
      snapshot: { order_ref: 'AUG-999111', total_amount: 125814 },
    };
    const sig = paystackClient.signMetadataSnapshot(payload);
    assert.equal(paystackClient.verifyMetadataSnapshot(payload, sig), true);
    assert.equal(
      paystackClient.verifyMetadataSnapshot({ ...payload, amountKobo: 100 }, sig),
      false
    );

    // 2. emailService recognizes SMTP_FROM consistently with automationEngine
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    process.env.SMTP_HOST = 'smtp.example.org';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_USER = 'mailer@example.org';
    process.env.SMTP_PASS = 'secret_unit_pass';
    process.env.SMTP_FROM = 'Auggie Tech <orders@example.org>';
    const smtpStatus = getEmailProviderStatus();
    assert.equal(smtpStatus.configured, true);
    assert.equal(smtpStatus.provider, 'smtp');
    assert.equal(smtpStatus.fromAddress, 'Auggie Tech <orders@example.org>');

    // 3. buildCustomerOrderEmailContent includes EVERY required order confirmation field
    process.env.SUPPORT_EMAIL = 'support@auggietech.example';
    const orderWithDiscount = makeTestOrder({
      order_ref: 'AUG-COMPLETE-1',
      customer_name: 'Chidi Okonkwo',
      quantity: 2,
      unit_price: 125814,
      shipping_cost: 5000,
      total_amount: 256628,
      usd_display_price: 89,
      original_usd_price: 133.86,
      currency: 'NGN',
      status: 'confirmed',
      payment_status: 'paid',
      payment_provider: 'paystack',
      product_image: 'https://oss-cf.cjdropshipping.com/product/2026/12/08/10/f742a4bf-ce1d-4b76-afb6-2a685e846a6e.jpg',
    });
    const renderedConfirm = buildCustomerOrderEmailContent(orderWithDiscount, 'order_confirmed');
    const htmlEscapedProduct = orderWithDiscount.product_name
      .replace(/&/g, '&amp;')
      .replace(/'/g, '&#39;');
    assert.ok(renderedConfirm.html.includes(htmlEscapedProduct), 'HTML email missing escaped product name');
    assert.ok(renderedConfirm.text.includes(orderWithDiscount.product_name), 'Text email missing product name');
    assert.ok(
      renderedConfirm.html.includes('https://oss-cf.cjdropshipping.com/product/2026/12/08/10/f742a4bf-ce1d-4b76-afb6-2a685e846a6e.jpg'),
      'HTML email missing product image URL'
    );
    for (const needle of [
      'Chidi Okonkwo',
      'AUG-COMPLETE-1',
      '125,814',
      '251,628', // Individual product total / subtotal (2 x 125,814)
      '5,000',   // Shipping
      '256,628', // Final total paid
      '89.72',   // Discount vs list price (2 x (133.86 - 89.00))
      'CONFIRMED',
      '7–14 days',
      'support@auggietech.example',
    ]) {
      assert.ok(renderedConfirm.html.includes(needle), `HTML email missing expected field: ${needle}`);
      assert.ok(renderedConfirm.text.includes(needle), `Text email missing expected field: ${needle}`);
    }

    // Missing image falls back gracefully (no broken <img> tag)
    const noImgEmail = buildCustomerOrderEmailContent(
      makeTestOrder({ product_image: null }),
      'order_confirmed'
    );
    assert.ok(!noImgEmail.html.includes('<img src=""'));

    // 4. automationEngine blocks unsafe javascript: links and renders order status + support email
    const dispatchTpl = renderEmailTemplate('order_dispatch', {
      customerName: 'Ada',
      orderRef: 'AUG-SAFE-URL',
      trackingNumber: 'TRK-123',
      trackingUrl: 'javascript:alert(1)',
      resetLink: 'javascript:alert(2)',
      orderStatus: 'SHIPPED',
      supportEmail: 'support@auggietech.example',
    });
    assert.ok(!dispatchTpl.html.toLowerCase().includes('javascript:'));
    assert.ok(dispatchTpl.text.includes('SHIPPED'));

    const resetTpl = renderEmailTemplate('password_recovery', {
      customerName: 'Ada',
      orderRef: 'AUG-SAFE-URL',
      resetLink: 'javascript:evil()',
    });
    assert.ok(!resetTpl.html.toLowerCase().includes('javascript:'));

    // 5. Simulated dispatch logs accurate event_type (order_shipped, NOT order_confirmed) & blocks duplicate confirmation
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.SMTP_FROM;
    delete process.env.EMAIL_FROM;

    const dispatchTask = await queueEmailTask('order_dispatch', 'ada@example.org', 'AUG-EVENT-MAP', {
      customerName: 'Ada',
      orderRef: 'AUG-EVENT-MAP',
      trackingNumber: 'TRK-999',
      orderStatus: 'SHIPPED',
    });
    assert.ok(dispatchTask);
    assert.equal(dispatchTask!.status, 'simulated');
    const { listNotificationsAdmin } = await import('../server/store.js');
    const allNotifs = await listNotificationsAdmin();
    const mappedNotif = allNotifs.find((n) => n.order_ref === 'AUG-EVENT-MAP');
    assert.ok(mappedNotif, 'Expected notification ledger row for AUG-EVENT-MAP');
    assert.equal(mappedNotif!.event_type, 'order_shipped');

    const confTask1 = await queueEmailTask('payment_confirmation', 'ada@example.org', 'AUG-DUP-GUARD', {
      customerName: 'Ada',
      orderRef: 'AUG-DUP-GUARD',
      productName: 'Laser Battle Set',
      quantity: 1,
      unitPrice: '125,814 NGN',
      subtotal: '125,814 NGN',
      shippingFee: 'Free',
      amountPaid: '125,814 NGN',
      currency: 'NGN',
      orderStatus: 'CONFIRMED',
      paymentStatus: 'Paid',
      supportEmail: 'support@auggietech.example',
    });
    assert.ok(confTask1);
    assert.equal(confTask1!.status, 'simulated');
    // Duplicate confirmation task for same order must be blocked
    const confTask2 = await queueEmailTask('payment_confirmation', 'ada@example.org', 'AUG-DUP-GUARD', {
      customerName: 'Ada',
      orderRef: 'AUG-DUP-GUARD',
    });
    assert.equal(confTask2, null);

    const stats = await getAutomationStats();
    assert.equal(stats.storageSource, 'local_fallback');
    assert.equal(stats.deliveryMode, 'simulated');
    assert.ok(stats.simulatedTasks >= 2);
    assert.ok(typeof stats.retryScheduled === 'number');

    // Retry endpoint protects against unauthenticated access and missing task IDs
    const unauthRetry = await fetch(`${baseUrl}/api/admin/automation/tasks/does-not-exist/retry`, {
      method: 'POST',
    });
    assert.equal(unauthRetry.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
    });
    const loginBody: any = await loginRes.json();
    assert.equal(loginRes.status, 200);
    assert.ok(loginBody.token);

    const missingRetry = await fetch(`${baseUrl}/api/admin/automation/tasks/does-not-exist/retry`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(missingRetry.status, 404);

    // Manually mark task as 'sent' and verify retry guard refuses to resend
    confTask1!.status = 'sent';
    const resendAttempt = await retryEmailTaskByIdWithResult(confTask1!.id);
    assert.equal(resendAttempt.alreadySent, true);
    assert.equal(resendAttempt.success, false);

    // 6. Paystack charge.failed webhook creates admin notification & never creates an order
    const failRef = `AUGPAY-FAIL-${Date.now()}`;
    const webhookBody = JSON.stringify({
      event: 'charge.failed',
      data: {
        reference: failRef,
        amount: 12581400,
        currency: 'NGN',
        domain: 'live',
        gateway_response: 'Insufficient Funds',
        customer: { email: 'declined@example.org' },
      },
    });
    const badSigRes = await fetch(`${baseUrl}/api/webhooks/paystack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-paystack-signature': 'deadbeef',
      },
      body: webhookBody,
    });
    assert.equal(badSigRes.status, 401);

    const validSig = crypto
      .createHmac('sha512', process.env.PAYSTACK_LIVE_SECRET_KEY!)
      .update(webhookBody)
      .digest('hex');
    const goodSigRes = await fetch(`${baseUrl}/api/webhooks/paystack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-paystack-signature': validSig,
      },
      body: webhookBody,
    });
    assert.equal(goodSigRes.status, 200);
    assert.equal(await getOrderByRef(failRef), null);
    const alerts = await listAdminNotifications();
    assert.ok(
      alerts.some((a) => a.notification_key === `payment_failed:${failRef}`),
      'charge.failed webhook must create an admin notification alert'
    );
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});


