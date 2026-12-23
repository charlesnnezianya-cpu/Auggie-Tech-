-- ========================================================
-- AUGGIE TECH SUPABASE DATABASE SETUP & RLS POLICIES
-- ========================================================

-- 1. Orders Table (Base + Extended CJ Fulfillment, Currency, Supplier Settlement & Notification Columns)
CREATE TABLE IF NOT EXISTS public.orders (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    order_ref TEXT UNIQUE NOT NULL,
    customer_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    address TEXT NOT NULL,
    city TEXT NOT NULL,
    state TEXT NOT NULL,
    country TEXT NOT NULL,
    postal_code TEXT NOT NULL,
    product_name TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price NUMERIC(12, 2) NOT NULL,
    total_amount NUMERIC(12, 2) NOT NULL,
    status TEXT DEFAULT 'pending' NOT NULL,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Safe idempotent column upgrades for CJ product variants, pricing separation, payment, supplier settlement & tracking
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS variant_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS variant_sku TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS variant_name TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS product_image TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'USD' NOT NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS usd_display_price NUMERIC(12, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS original_usd_price NUMERIC(12, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS ngn_payment_amount NUMERIC(12, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS shipping_method TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS shipping_cost NUMERIC(12, 2) DEFAULT 0 NOT NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'pending' NOT NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_provider TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_reference TEXT UNIQUE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_mode TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS country_code TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_product_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS supplier_cost_usd NUMERIC(12, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS supplier_shipping_cost_usd NUMERIC(12, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_order_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_order_status TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_payment_status TEXT DEFAULT 'not_dispatched' NOT NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_payment_error TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_paid_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_dispatched_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_dispatch_error TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS tracking_number TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS tracking_url TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS logistic_name TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT UNIQUE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS prepared_cj_payload JSONB;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS notified_order_confirmed_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS notified_processing_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS notified_shipped_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS notified_delivered_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS notified_problem_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_order_ref ON public.orders (order_ref);
CREATE INDEX IF NOT EXISTS idx_orders_cj_order_id ON public.orders (cj_order_id);
CREATE INDEX IF NOT EXISTS idx_orders_payment_reference ON public.orders (payment_reference);
CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON public.orders (payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_cj_payment_status ON public.orders (cj_payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON public.orders (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_email_lower ON public.orders (lower(email));

-- Ensure uniqueness even if payment_reference or idempotency_key existed on older tables prior to UNIQUE constraint
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_payment_reference
  ON public.orders (payment_reference)
  WHERE payment_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_idempotency_key
  ON public.orders (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 2. Customer Notification Ledger (Guarantees zero duplicate emails per order milestone)
-- Note: order_ref is intentionally a soft reference so fallback/reconciliation logs never fail with FK errors.
CREATE TABLE IF NOT EXISTS public.order_notifications (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    order_ref TEXT NOT NULL,
    event_type TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    provider TEXT NOT NULL,
    status TEXT NOT NULL,
    error_message TEXT,
    sent_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT uq_order_notification_event UNIQUE (order_ref, event_type)
);

ALTER TABLE public.order_notifications ADD COLUMN IF NOT EXISTS error_message TEXT;
ALTER TABLE public.order_notifications ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL;

CREATE INDEX IF NOT EXISTS idx_order_notifications_order_ref ON public.order_notifications (order_ref);
CREATE INDEX IF NOT EXISTS idx_order_notifications_sent_at ON public.order_notifications (sent_at DESC);

-- 3. Persistent Administrator Notification Feed (Unread Paid Orders, Supplier Payment & Fulfillment Alerts)
-- Note: order_ref is nullable and intentionally a soft reference because failed payment alerts are logged without creating an order row.
CREATE TABLE IF NOT EXISTS public.admin_notifications (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    notification_key TEXT UNIQUE NOT NULL,
    event_type TEXT NOT NULL,
    severity TEXT DEFAULT 'info' NOT NULL,
    order_ref TEXT,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    metadata JSONB DEFAULT '{}'::jsonb NOT NULL,
    is_read BOOLEAN DEFAULT false NOT NULL,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.admin_notifications ADD COLUMN IF NOT EXISTS severity TEXT DEFAULT 'info' NOT NULL;
ALTER TABLE public.admin_notifications ADD COLUMN IF NOT EXISTS order_ref TEXT;
ALTER TABLE public.admin_notifications ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb NOT NULL;
ALTER TABLE public.admin_notifications ADD COLUMN IF NOT EXISTS is_read BOOLEAN DEFAULT false NOT NULL;
ALTER TABLE public.admin_notifications ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_admin_notifications_unread ON public.admin_notifications (is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_notifications_order_ref ON public.admin_notifications (order_ref);

-- 4. Server-Side Store Settings (Pricing, Currencies, Shipping, Admin Hash, Session Mirror)
CREATE TABLE IF NOT EXISTS public.store_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL;
CREATE INDEX IF NOT EXISTS idx_store_settings_updated_at ON public.store_settings (updated_at DESC);

-- 5. Paystack Payment Transactions Ledger (Saves all initialized, paid, failed, abandoned, cancelled attempts)
-- Note: order_ref is intentionally a soft reference because initialized/failed/abandoned/cancelled attempts occur before or without an order row.
CREATE TABLE IF NOT EXISTS public.payment_transactions (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    payment_reference TEXT UNIQUE NOT NULL,
    order_ref TEXT,
    email TEXT NOT NULL,
    amount_kobo BIGINT NOT NULL,
    currency TEXT DEFAULT 'NGN' NOT NULL,
    payment_mode TEXT DEFAULT 'test' NOT NULL,
    payment_status TEXT NOT NULL,
    channel TEXT,
    gateway_response TEXT,
    paid_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS order_ref TEXT;
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS payment_mode TEXT DEFAULT 'test' NOT NULL;
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS channel TEXT;
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS gateway_response TEXT;
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payment_transactions_ref ON public.payment_transactions (payment_reference);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_order_ref ON public.payment_transactions (order_ref);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_updated_at ON public.payment_transactions (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_status ON public.payment_transactions (payment_status);

-- 6. Enable Strict Row Level Security (RLS)
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;

-- Drop old policies cleanly if re-running script
DROP POLICY IF EXISTS "Allow public customer order creation" ON public.orders;
DROP POLICY IF EXISTS "Allow admin read access on orders" ON public.orders;
DROP POLICY IF EXISTS "Service role full access on orders" ON public.orders;
DROP POLICY IF EXISTS "Service role full access on order_notifications" ON public.order_notifications;
DROP POLICY IF EXISTS "Service role full access on admin_notifications" ON public.admin_notifications;
DROP POLICY IF EXISTS "Service role full access on store_settings" ON public.store_settings;
DROP POLICY IF EXISTS "Service role full access on payment_transactions" ON public.payment_transactions;

-- Orders, payments, notifications, and settings are managed strictly server-side via SUPABASE_SERVICE_ROLE_KEY.
-- Public anon and authenticated browser clients have zero direct read/write access to any table.
CREATE POLICY "Service role full access on orders"
ON public.orders
FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

CREATE POLICY "Service role full access on order_notifications"
ON public.order_notifications
FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

CREATE POLICY "Service role full access on admin_notifications"
ON public.admin_notifications
FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

CREATE POLICY "Service role full access on store_settings"
ON public.store_settings
FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

CREATE POLICY "Service role full access on payment_transactions"
ON public.payment_transactions
FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

-- 7. Seed Default Store Selling Price ($89.00 USD display / $133.86 original; Paystack NGN requires explicit confirmation in Admin Dashboard)
INSERT INTO public.store_settings (key, value)
VALUES (
  'pricing_config',
  '{
    "pricingVersion": 3,
    "displayPriceUsd": 89.0,
    "originalDisplayPriceUsd": 133.86,
    "ngnPaymentAmount": 0,
    "ngnChargeConfirmed": false,
    "baseSellingPriceUsd": 89.0,
    "defaultCurrency": "USD",
    "nigeriaShippingFeeUsd": 0,
    "internationalShippingFeeUsd": 0,
    "shippingPricingMode": "flat",
    "shippingMarkupUsd": 0,
    "autoSyncNgnFromFx": false,
    "fxSource": "fallback",
    "fxLastSyncedAt": null,
    "paystackLocalFeePercent": 1.5,
    "paystackLocalFeeFixedNgn": 100,
    "paystackLocalFeeCapNgn": 2000,
    "paystackLocalFeeWaiverThresholdNgn": 2500,
    "paystackIntlFeePercent": 3.9,
    "paystackIntlFeeFixedNgn": 100,
    "fxConversionFeePercent": 0,
    "otherBusinessExpenseUsd": 0,
    "otherBusinessExpenseLabel": "Ads, Packaging & Ops",
    "paymentFeePercent": 1.5,
    "paymentFeeFixedUsd": 0.07,
    "currencies": [
      { "code": "NGN", "symbol": "₦", "name": "Nigerian Naira", "exchangeRateFromUsd": 1352.77, "customSellingPrice": null },
      { "code": "USD", "symbol": "$", "name": "US Dollar", "exchangeRateFromUsd": 1, "customSellingPrice": 89.0 },
      { "code": "GBP", "symbol": "£", "name": "British Pound", "exchangeRateFromUsd": 0.77, "customSellingPrice": null },
      { "code": "EUR", "symbol": "€", "name": "Euro", "exchangeRateFromUsd": 0.92, "customSellingPrice": null },
      { "code": "CAD", "symbol": "CA$", "name": "Canadian Dollar", "exchangeRateFromUsd": 1.42, "customSellingPrice": null }
    ]
  }'::jsonb
)
ON CONFLICT (key) DO NOTHING;
