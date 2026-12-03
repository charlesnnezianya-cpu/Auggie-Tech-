-- ========================================================
-- AUGGIE TECH SUPABASE DATABASE SETUP & RLS POLICIES
-- ========================================================

-- 1. Orders Table (Base + Extended CJ Fulfillment, Currency & Notification Columns)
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

-- Safe idempotent column upgrades for CJ product variants, multi-currency, payment & tracking
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS variant_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS variant_sku TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS variant_name TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'USD' NOT NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS shipping_method TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS shipping_cost NUMERIC(12, 2) DEFAULT 0 NOT NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'pending' NOT NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_provider TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_reference TEXT UNIQUE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_mode TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS country_code TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS supplier_cost_usd NUMERIC(12, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_order_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_order_status TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_dispatched_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cj_dispatch_error TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS tracking_number TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS tracking_url TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS logistic_name TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT UNIQUE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS prepared_cj_payload JSONB;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS notified_order_confirmed_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS notified_shipped_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS notified_delivered_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_order_ref ON public.orders (order_ref);
CREATE INDEX IF NOT EXISTS idx_orders_cj_order_id ON public.orders (cj_order_id);
CREATE INDEX IF NOT EXISTS idx_orders_payment_reference ON public.orders (payment_reference);

-- 2. Notification Ledger (Guarantees zero duplicate emails per order milestone)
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

-- 3. Server-Side Store Settings (Flexible Pricing, Currencies, Shipping, Admin Hash)
CREATE TABLE IF NOT EXISTS public.store_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 4. Paystack Payment Transactions Ledger (Saves payment references & statuses in Supabase)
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

CREATE INDEX IF NOT EXISTS idx_payment_transactions_ref ON public.payment_transactions (payment_reference);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_order_ref ON public.payment_transactions (order_ref);

-- 5. Enable Strict Row Level Security (RLS)
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;

-- Drop old policies cleanly if re-running script
DROP POLICY IF EXISTS "Allow public customer order creation" ON public.orders;
DROP POLICY IF EXISTS "Allow admin read access on orders" ON public.orders;
DROP POLICY IF EXISTS "Service role full access on orders" ON public.orders;

-- Orders are created and updated strictly server-side via SUPABASE_SERVICE_ROLE_KEY
-- after Paystack payment verification (service_role bypasses RLS automatically).
-- Public anon clients have zero direct read/write access to orders, payments, or settings.
CREATE POLICY "Allow admin read access on orders"
ON public.orders
FOR SELECT
TO service_role
USING (true);

-- 6. Seed Default Store Selling Price ($31.50 USD display / $50.00 original / ₦44,000 NGN Paystack, editable anytime in Admin Dashboard)
INSERT INTO public.store_settings (key, value)
VALUES (
  'pricing_config',
  '{
    "displayPriceUsd": 31.5,
    "originalDisplayPriceUsd": 50.0,
    "ngnPaymentAmount": 44000,
    "baseSellingPriceUsd": 31.5,
    "defaultCurrency": "USD",
    "nigeriaShippingFeeUsd": 0,
    "internationalShippingFeeUsd": 0,
    "shippingPricingMode": "flat",
    "shippingMarkupUsd": 0,
    "paymentFeePercent": 2.9,
    "paymentFeeFixedUsd": 0.3,
    "currencies": [
      { "code": "NGN", "symbol": "₦", "name": "Nigerian Naira", "exchangeRateFromUsd": 1600, "customSellingPrice": 44000 },
      { "code": "USD", "symbol": "$", "name": "US Dollar", "exchangeRateFromUsd": 1, "customSellingPrice": 31.5 },
      { "code": "GBP", "symbol": "£", "name": "British Pound", "exchangeRateFromUsd": 0.79, "customSellingPrice": null },
      { "code": "EUR", "symbol": "€", "name": "Euro", "exchangeRateFromUsd": 0.92, "customSellingPrice": null },
      { "code": "CAD", "symbol": "CA$", "name": "Canadian Dollar", "exchangeRateFromUsd": 1.39, "customSellingPrice": null }
    ]
  }'::jsonb
)
ON CONFLICT (key) DO NOTHING;
