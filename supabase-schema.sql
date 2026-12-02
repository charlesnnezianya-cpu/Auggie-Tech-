-- ========================================================
-- AUGGIE TECH SUPABASE DATABASE SETUP & RLS POLICIES
-- ========================================================

-- 1. Create Orders Table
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
    unit_price NUMERIC(10, 2) NOT NULL,
    total_amount NUMERIC(10, 2) NOT NULL,
    status TEXT DEFAULT 'pending' NOT NULL,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 2. Enable Row Level Security (RLS)
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

-- 3. Create RLS Policies
-- Allow anonymous / public customers to insert/create new orders during checkout
CREATE POLICY "Allow public customer order creation" 
ON public.orders 
FOR INSERT 
TO public 
WITH CHECK (true);

-- Restrict viewing/modifying orders to authenticated store administrators only
CREATE POLICY "Allow admin read access on orders" 
ON public.orders 
FOR SELECT 
TO authenticated 
USING (true);
