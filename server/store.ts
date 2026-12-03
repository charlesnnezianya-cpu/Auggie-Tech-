import { createClient, SupabaseClient } from '@supabase/supabase-js';
import fs from 'fs';
import os from 'os';
import path from 'path';

export type SupportedCurrency = 'USD' | 'NGN' | 'GBP' | 'EUR' | 'CAD';

export interface CurrencyConfig {
  code: SupportedCurrency;
  symbol: string;
  name: string;
  exchangeRateFromUsd: number;
  customSellingPrice: number | null;
}

export interface PricingConfig {
  displayPriceUsd: number;
  originalDisplayPriceUsd: number;
  ngnPaymentAmount: number;
  baseSellingPriceUsd: number | null;
  defaultCurrency: SupportedCurrency;
  nigeriaShippingFeeUsd: number;
  internationalShippingFeeUsd: number;
  shippingPricingMode: 'flat' | 'cj_plus_markup';
  shippingMarkupUsd: number;
  paymentFeePercent: number;
  paymentFeeFixedUsd: number;
  currencies: CurrencyConfig[];
  updatedAt: string;
}

export interface PublicPricingConfig {
  displayPriceUsd: number;
  originalDisplayPriceUsd: number;
  ngnPaymentAmount: number;
  baseSellingPriceUsd: number | null;
  defaultCurrency: SupportedCurrency;
  nigeriaShippingFeeUsd: number;
  internationalShippingFeeUsd: number;
  shippingPricingMode: 'flat' | 'cj_plus_markup';
  currencies: CurrencyConfig[];
  updatedAt: string;
}

export interface OrderRecord {
  order_ref: string;
  customer_name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  country: string;
  country_code?: string;
  postal_code: string;
  product_name: string;
  variant_id?: string | null;
  variant_sku?: string | null;
  variant_name?: string | null;
  quantity: number;
  currency: SupportedCurrency;
  unit_price: number;
  supplier_cost_usd?: number | null;
  shipping_method?: string | null;
  shipping_cost: number;
  total_amount: number;
  status: string;
  payment_status: 'pending' | 'paid' | 'failed';
  payment_provider?: string | null;
  payment_reference?: string | null;
  payment_mode?: 'test' | 'live' | null;
  paid_at?: string | null;
  cj_order_id?: string | null;
  cj_order_status?: string | null;
  cj_dispatched_at?: string | null;
  cj_dispatch_error?: string | null;
  tracking_number?: string | null;
  tracking_url?: string | null;
  logistic_name?: string | null;
  idempotency_key?: string | null;
  prepared_cj_payload?: Record<string, unknown> | null;
  notified_order_confirmed_at?: string | null;
  notified_shipped_at?: string | null;
  notified_delivered_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PendingPaymentSession {
  reference: string;
  idempotencyKey: string;
  orderRefCandidate: string;
  email: string;
  amountKobo: number;
  currency: SupportedCurrency;
  mode: 'test' | 'live';
  status: 'initialized' | 'paid' | 'failed' | 'abandoned' | 'cancelled';
  gatewayResponse?: string | null;
  recordDraft: OrderRecord;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationLogRecord {
  order_ref: string;
  event_type: 'order_confirmed' | 'order_shipped' | 'order_delivered';
  recipient_email: string;
  provider: string;
  status: 'sent' | 'skipped_not_configured' | 'failed';
  error_message?: string | null;
  sent_at: string;
}

export interface PaymentTransactionRecord {
  payment_reference: string;
  order_ref?: string | null;
  email: string;
  amount_kobo: number;
  currency: SupportedCurrency;
  payment_mode: 'test' | 'live';
  payment_status: 'initialized' | 'paid' | 'failed' | 'abandoned' | 'cancelled';
  channel?: string | null;
  gateway_response?: string | null;
  paid_at?: string | null;
  updated_at: string;
}

export const DEFAULT_PRICING_CONFIG: PricingConfig = {
  displayPriceUsd: 31.5,
  originalDisplayPriceUsd: 50.0,
  ngnPaymentAmount: 44000,
  baseSellingPriceUsd: 31.5,
  defaultCurrency: 'USD',
  nigeriaShippingFeeUsd: 0,
  internationalShippingFeeUsd: 0,
  shippingPricingMode: 'flat',
  shippingMarkupUsd: 0,
  paymentFeePercent: 2.9,
  paymentFeeFixedUsd: 0.3,
  currencies: [
    { code: 'NGN', symbol: '₦', name: 'Nigerian Naira', exchangeRateFromUsd: 1600, customSellingPrice: 44000 },
    { code: 'USD', symbol: '$', name: 'US Dollar', exchangeRateFromUsd: 1, customSellingPrice: 31.5 },
    { code: 'GBP', symbol: '£', name: 'British Pound', exchangeRateFromUsd: 0.79, customSellingPrice: null },
    { code: 'EUR', symbol: '€', name: 'Euro', exchangeRateFromUsd: 0.92, customSellingPrice: null },
    { code: 'CAD', symbol: 'CA$', name: 'Canadian Dollar', exchangeRateFromUsd: 1.39, customSellingPrice: null },
  ],
  updatedAt: new Date().toISOString(),
};

interface PersistedState {
  pricing: PricingConfig;
  adminPasswordHash: string | null;
  orders: OrderRecord[];
  notifications: NotificationLogRecord[];
  paymentSessions: PendingPaymentSession[];
}

const LOCAL_STATE_PATH = path.join(os.tmpdir(), 'auggie_tech_store_state.json');

let supabaseAdminClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.VITE_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey || url.includes('placeholder.supabase.co')) {
    return null;
  }
  if (!supabaseAdminClient) {
    supabaseAdminClient = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return supabaseAdminClient;
}

export function isSupabaseAdminConfigured(): boolean {
  return Boolean(getSupabaseAdmin());
}

export async function checkSupabaseHealth(): Promise<{
  configured: boolean;
  schemaReady: boolean;
  missingTables: string[];
  error: string | null;
}> {
  const sb = getSupabaseAdmin();
  if (!sb) {
    return {
      configured: false,
      schemaReady: false,
      missingTables: [],
      error: 'VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured.',
    };
  }

  const tables = ['orders', 'order_notifications', 'store_settings', 'payment_transactions'];
  const missingTables: string[] = [];
  let lastError: string | null = null;

  for (const table of tables) {
    try {
      const { error } = await sb.from(table).select('*').limit(1);
      if (error) {
        missingTables.push(table);
        lastError = error.message;
      }
    } catch (err: any) {
      missingTables.push(table);
      lastError = err?.message || `Failed querying ${table}`;
    }
  }

  return {
    configured: true,
    schemaReady: missingTables.length === 0,
    missingTables,
    error:
      missingTables.length > 0
        ? `Missing Supabase tables (${missingTables.join(', ')}). Run supabase-schema.sql in your Supabase SQL Editor.`
        : lastError,
  };
}

function loadLocalState(): PersistedState {
  try {
    if (fs.existsSync(LOCAL_STATE_PATH)) {
      const raw = fs.readFileSync(LOCAL_STATE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      return {
        pricing: { ...DEFAULT_PRICING_CONFIG, ...(parsed.pricing || {}) },
        adminPasswordHash: parsed.adminPasswordHash || null,
        orders: Array.isArray(parsed.orders) ? parsed.orders : [],
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
        paymentSessions: Array.isArray(parsed.paymentSessions) ? parsed.paymentSessions : [],
      };
    }
  } catch (err) {
    console.warn('[Store] Failed reading local fallback state:', err);
  }
  return {
    pricing: { ...DEFAULT_PRICING_CONFIG },
    adminPasswordHash: null,
    orders: [],
    notifications: [],
    paymentSessions: [],
  };
}

function saveLocalState(state: PersistedState): void {
  try {
    fs.writeFileSync(LOCAL_STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.warn('[Store] Failed saving local fallback state:', err);
  }
}

export function toPublicPricing(config: PricingConfig): PublicPricingConfig {
  return {
    displayPriceUsd: config.displayPriceUsd,
    originalDisplayPriceUsd: config.originalDisplayPriceUsd,
    ngnPaymentAmount: config.ngnPaymentAmount,
    baseSellingPriceUsd: config.baseSellingPriceUsd,
    defaultCurrency: config.defaultCurrency,
    nigeriaShippingFeeUsd: config.nigeriaShippingFeeUsd,
    internationalShippingFeeUsd: config.internationalShippingFeeUsd,
    shippingPricingMode: config.shippingPricingMode,
    currencies: config.currencies,
    updatedAt: config.updatedAt,
  };
}

function hasAnyConfiguredSellingPrice(config: Partial<PricingConfig>): boolean {
  if (
    typeof config.displayPriceUsd === 'number' &&
    Number.isFinite(config.displayPriceUsd) &&
    config.displayPriceUsd > 0
  ) {
    return true;
  }
  if (
    typeof config.ngnPaymentAmount === 'number' &&
    Number.isFinite(config.ngnPaymentAmount) &&
    config.ngnPaymentAmount > 0
  ) {
    return true;
  }
  if (
    typeof config.baseSellingPriceUsd === 'number' &&
    Number.isFinite(config.baseSellingPriceUsd) &&
    config.baseSellingPriceUsd > 0
  ) {
    return true;
  }
  return Boolean(
    Array.isArray(config.currencies) &&
      config.currencies.some(
        (c) =>
          typeof c.customSellingPrice === 'number' &&
          Number.isFinite(c.customSellingPrice) &&
          c.customSellingPrice > 0
      )
  );
}

function isLegacyDefaultPricing(config: Partial<PricingConfig>): boolean {
  const noCustomOverrides =
    !Array.isArray(config.currencies) ||
    config.currencies.every(
      (c) => c.customSellingPrice === null || c.customSellingPrice === undefined
    );
  const isVeryOldDefault =
    config.baseSellingPriceUsd === 79.99 &&
    (!config.defaultCurrency || config.defaultCurrency === 'USD') &&
    noCustomOverrides;

  // Migrate previous pre-USD-display seed (baseSellingPriceUsd: 27.5, defaultCurrency: 'NGN', without displayPriceUsd)
  const isPreviousNgnSeed =
    config.displayPriceUsd === undefined &&
    config.originalDisplayPriceUsd === undefined &&
    config.baseSellingPriceUsd === 27.5 &&
    config.defaultCurrency === 'NGN';

  return isVeryOldDefault || isPreviousNgnSeed;
}

function normalizeStoredPricing(stored: Partial<PricingConfig>): PricingConfig {
  const baseCurrencies = Array.isArray(stored.currencies) && stored.currencies.length > 0
    ? stored.currencies
    : DEFAULT_PRICING_CONFIG.currencies;

  const ngnEntry = baseCurrencies.find((c) => c.code === 'NGN');
  const resolvedNgn =
    typeof stored.ngnPaymentAmount === 'number' &&
    Number.isFinite(stored.ngnPaymentAmount) &&
    stored.ngnPaymentAmount > 0
      ? Math.round(stored.ngnPaymentAmount)
      : typeof ngnEntry?.customSellingPrice === 'number' &&
          Number.isFinite(ngnEntry.customSellingPrice) &&
          ngnEntry.customSellingPrice > 0
        ? Math.round(ngnEntry.customSellingPrice)
        : DEFAULT_PRICING_CONFIG.ngnPaymentAmount;

  const usdEntry = baseCurrencies.find((c) => c.code === 'USD');
  const resolvedDisplayUsd =
    typeof stored.displayPriceUsd === 'number' &&
    Number.isFinite(stored.displayPriceUsd) &&
    stored.displayPriceUsd > 0
      ? Number(stored.displayPriceUsd.toFixed(2))
      : typeof usdEntry?.customSellingPrice === 'number' &&
          Number.isFinite(usdEntry.customSellingPrice) &&
          usdEntry.customSellingPrice > 0
        ? Number(usdEntry.customSellingPrice.toFixed(2))
        : DEFAULT_PRICING_CONFIG.displayPriceUsd;

  const resolvedOriginalUsd =
    typeof stored.originalDisplayPriceUsd === 'number' &&
    Number.isFinite(stored.originalDisplayPriceUsd) &&
    stored.originalDisplayPriceUsd > 0
      ? Number(stored.originalDisplayPriceUsd.toFixed(2))
      : DEFAULT_PRICING_CONFIG.originalDisplayPriceUsd;

  const normalizedCurrencies = baseCurrencies.map((c) => {
    if (c.code === 'NGN') return { ...c, customSellingPrice: resolvedNgn };
    if (c.code === 'USD') return { ...c, customSellingPrice: resolvedDisplayUsd };
    return c;
  });

  return {
    ...DEFAULT_PRICING_CONFIG,
    ...stored,
    displayPriceUsd: resolvedDisplayUsd,
    originalDisplayPriceUsd: resolvedOriginalUsd,
    ngnPaymentAmount: resolvedNgn,
    baseSellingPriceUsd: resolvedDisplayUsd,
    defaultCurrency: 'USD',
    currencies: normalizedCurrencies,
  };
}

export async function getPricingConfig(): Promise<PricingConfig> {
  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('store_settings')
        .select('value')
        .eq('key', 'pricing_config')
        .maybeSingle();
      if (!error && data?.value) {
        const stored = data.value as Partial<PricingConfig>;
        if (hasAnyConfiguredSellingPrice(stored) && !isLegacyDefaultPricing(stored)) {
          return normalizeStoredPricing(stored);
        }
      }
      if (!error) {
        // Persist initial $31.50 USD display / ₦44,000 NGN Paystack store pricing in Supabase
        const seeded = { ...DEFAULT_PRICING_CONFIG, updatedAt: new Date().toISOString() };
        await sb.from('store_settings').upsert({
          key: 'pricing_config',
          value: seeded,
          updated_at: seeded.updatedAt,
        });
        const state = loadLocalState();
        state.pricing = seeded;
        saveLocalState(state);
        return seeded;
      }
    } catch {
      // Fallback gracefully if store_settings table hasn't been created in Supabase yet
    }
  }
  const localPricing = loadLocalState().pricing;
  if (!hasAnyConfiguredSellingPrice(localPricing) || isLegacyDefaultPricing(localPricing)) {
    const seeded = { ...DEFAULT_PRICING_CONFIG, updatedAt: new Date().toISOString() };
    const state = loadLocalState();
    state.pricing = seeded;
    saveLocalState(state);
    return seeded;
  }
  return normalizeStoredPricing(localPricing);
}

export async function updatePricingConfig(next: Partial<PricingConfig>): Promise<PricingConfig> {
  const current = await getPricingConfig();

  const nextDisplayUsd =
    typeof next.displayPriceUsd === 'number' &&
    Number.isFinite(next.displayPriceUsd) &&
    next.displayPriceUsd > 0
      ? Number(next.displayPriceUsd.toFixed(2))
      : typeof next.baseSellingPriceUsd === 'number' &&
          Number.isFinite(next.baseSellingPriceUsd) &&
          next.baseSellingPriceUsd > 0
        ? Number(next.baseSellingPriceUsd.toFixed(2))
        : current.displayPriceUsd;

  const nextOriginalUsd =
    typeof next.originalDisplayPriceUsd === 'number' &&
    Number.isFinite(next.originalDisplayPriceUsd) &&
    next.originalDisplayPriceUsd > 0
      ? Number(next.originalDisplayPriceUsd.toFixed(2))
      : current.originalDisplayPriceUsd;

  const ngnFromCurrencies = Array.isArray(next.currencies)
    ? next.currencies.find((c) => c.code === 'NGN')?.customSellingPrice
    : undefined;

  const nextNgnAmount =
    typeof next.ngnPaymentAmount === 'number' &&
    Number.isFinite(next.ngnPaymentAmount) &&
    next.ngnPaymentAmount > 0
      ? Math.round(next.ngnPaymentAmount)
      : typeof ngnFromCurrencies === 'number' &&
          Number.isFinite(ngnFromCurrencies) &&
          ngnFromCurrencies > 0
        ? Math.round(ngnFromCurrencies)
        : current.ngnPaymentAmount;

  const sanitizedCurrencies =
    (Array.isArray(next.currencies) && next.currencies.length > 0
      ? next.currencies
      : current.currencies
    ).map((c) => {
      const fallback =
        current.currencies.find((cur) => cur.code === c.code) || c;
      const rate =
        typeof c.exchangeRateFromUsd === 'number' &&
        Number.isFinite(c.exchangeRateFromUsd) &&
        c.exchangeRateFromUsd > 0
          ? Number(c.exchangeRateFromUsd)
          : fallback.exchangeRateFromUsd || 1;
      let custom =
        typeof c.customSellingPrice === 'number' &&
        Number.isFinite(c.customSellingPrice) &&
        c.customSellingPrice > 0
          ? Number(c.customSellingPrice.toFixed(2))
          : null;
      if (c.code === 'NGN') custom = nextNgnAmount;
      if (c.code === 'USD') custom = nextDisplayUsd;
      return {
        code: c.code,
        symbol: c.symbol || fallback.symbol,
        name: c.name || fallback.name,
        exchangeRateFromUsd: rate,
        customSellingPrice: custom,
      };
    });

  const merged: PricingConfig = {
    ...current,
    ...next,
    displayPriceUsd: nextDisplayUsd,
    originalDisplayPriceUsd: nextOriginalUsd,
    ngnPaymentAmount: nextNgnAmount,
    baseSellingPriceUsd: nextDisplayUsd,
    defaultCurrency: 'USD',
    nigeriaShippingFeeUsd:
      typeof next.nigeriaShippingFeeUsd === 'number' &&
      Number.isFinite(next.nigeriaShippingFeeUsd) &&
      next.nigeriaShippingFeeUsd >= 0
        ? Number(next.nigeriaShippingFeeUsd.toFixed(2))
        : current.nigeriaShippingFeeUsd,
    internationalShippingFeeUsd:
      typeof next.internationalShippingFeeUsd === 'number' &&
      Number.isFinite(next.internationalShippingFeeUsd) &&
      next.internationalShippingFeeUsd >= 0
        ? Number(next.internationalShippingFeeUsd.toFixed(2))
        : current.internationalShippingFeeUsd,
    shippingMarkupUsd:
      typeof next.shippingMarkupUsd === 'number' &&
      Number.isFinite(next.shippingMarkupUsd) &&
      next.shippingMarkupUsd >= 0
        ? Number(next.shippingMarkupUsd.toFixed(2))
        : current.shippingMarkupUsd,
    paymentFeePercent:
      typeof next.paymentFeePercent === 'number' &&
      Number.isFinite(next.paymentFeePercent) &&
      next.paymentFeePercent >= 0
        ? Number(next.paymentFeePercent.toFixed(2))
        : current.paymentFeePercent,
    paymentFeeFixedUsd:
      typeof next.paymentFeeFixedUsd === 'number' &&
      Number.isFinite(next.paymentFeeFixedUsd) &&
      next.paymentFeeFixedUsd >= 0
        ? Number(next.paymentFeeFixedUsd.toFixed(2))
        : current.paymentFeeFixedUsd,
    currencies: sanitizedCurrencies,
    updatedAt: new Date().toISOString(),
  };

  const state = loadLocalState();
  state.pricing = merged;
  saveLocalState(state);

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      await sb.from('store_settings').upsert({
        key: 'pricing_config',
        value: merged,
        updated_at: merged.updatedAt,
      });
    } catch (err) {
      console.warn('[Store] Supabase store_settings upsert notice:', err);
    }
  }

  return merged;
}

export async function getStoredAdminHash(): Promise<string | null> {
  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('store_settings')
        .select('value')
        .eq('key', 'admin_auth_hash')
        .maybeSingle();
      if (!error && data?.value && typeof (data.value as any).hash === 'string') {
        return (data.value as any).hash;
      }
    } catch {
      // Fallback to local state
    }
  }
  return loadLocalState().adminPasswordHash;
}

export async function setStoredAdminHash(hash: string): Promise<void> {
  const state = loadLocalState();
  state.adminPasswordHash = hash;
  saveLocalState(state);

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      await sb.from('store_settings').upsert({
        key: 'admin_auth_hash',
        value: { hash },
        updated_at: new Date().toISOString(),
      });
    } catch (err) {
      console.warn('[Store] Failed saving admin hash to Supabase:', err);
    }
  }
}

export async function getOrderByPaymentRef(paymentRef: string): Promise<OrderRecord | null> {
  const cleanRef = paymentRef.trim();
  if (!cleanRef) return null;

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('orders')
        .select('*')
        .eq('payment_reference', cleanRef)
        .maybeSingle();
      if (!error && data) {
        return data as OrderRecord;
      }
    } catch {
      // Fallback to local state
    }
  }

  const local = loadLocalState().orders.find((o) => o.payment_reference === cleanRef);
  return local || null;
}

export async function getOrderByIdempotencyKey(idempotencyKey: string): Promise<OrderRecord | null> {
  const cleanKey = idempotencyKey.trim();
  if (!cleanKey) return null;

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('orders')
        .select('*')
        .eq('idempotency_key', cleanKey)
        .maybeSingle();
      if (!error && data) {
        return data as OrderRecord;
      }
    } catch {
      // Fallback to local state
    }
  }

  const local = loadLocalState().orders.find((o) => o.idempotency_key === cleanKey);
  return local || null;
}

export async function savePendingPaymentSession(session: PendingPaymentSession): Promise<void> {
  const state = loadLocalState();
  const cutoff = Date.now() - 48 * 60 * 60 * 1000;
  state.paymentSessions = state.paymentSessions.filter(
    (s) => s.reference !== session.reference && new Date(s.createdAt).getTime() > cutoff
  );
  state.paymentSessions.unshift(session);
  saveLocalState(state);

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      await sb.from('store_settings').upsert({
        key: `paystack_session_${session.reference}`,
        value: session,
        updated_at: session.updatedAt,
      });
    } catch {
      // Optional table mirror
    }
  }
}

export async function getPendingPaymentSession(reference: string): Promise<PendingPaymentSession | null> {
  const cleanRef = reference.trim();
  if (!cleanRef) return null;

  const local = loadLocalState().paymentSessions.find((s) => s.reference === cleanRef);
  if (local) return local;

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('store_settings')
        .select('value')
        .eq('key', `paystack_session_${cleanRef}`)
        .maybeSingle();
      if (!error && data?.value) {
        return data.value as PendingPaymentSession;
      }
    } catch {
      // Fallback
    }
  }

  return null;
}

export async function recordPaymentTransaction(
  entry: Omit<PaymentTransactionRecord, 'updated_at'>
): Promise<boolean> {
  const record: PaymentTransactionRecord = {
    ...entry,
    updated_at: new Date().toISOString(),
  };

  const sb = getSupabaseAdmin();
  if (!sb) return false;

  let synced = false;
  try {
    const { error } = await sb
      .from('payment_transactions')
      .upsert(record, { onConflict: 'payment_reference' });
    if (!error) {
      synced = true;
    }
  } catch {
    // Table may not be migrated yet; mirror cleanly into store_settings below
  }

  try {
    const { error: mirrorErr } = await sb.from('store_settings').upsert({
      key: `paystack_payment_${record.payment_reference}`,
      value: record,
      updated_at: record.updated_at,
    });
    if (!mirrorErr) {
      synced = true;
    }
  } catch {
    // Ignore optional fallback failure
  }

  return synced;
}

export async function updatePendingPaymentSession(
  reference: string,
  patch: Partial<PendingPaymentSession>
): Promise<PendingPaymentSession | null> {
  const cleanRef = reference.trim();
  const existing = await getPendingPaymentSession(cleanRef);
  if (!existing) return null;

  const updated: PendingPaymentSession = {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  };

  await savePendingPaymentSession(updated);
  return updated;
}

function extractMissingColumnName(message: string): string | null {
  const cacheMatch = message.match(/Could not find the '([^']+)' column/i);
  if (cacheMatch?.[1]) return cacheMatch[1];
  const pgMatch = message.match(/column "([^"]+)" of relation "[^"]+" does not exist/i);
  if (pgMatch?.[1]) return pgMatch[1];
  const genericMatch = message.match(/column "([^"]+)" does not exist/i);
  return genericMatch?.[1] || null;
}

export async function createOrGetIdempotentOrder(record: OrderRecord): Promise<{
  order: OrderRecord;
  deduplicated: boolean;
  supabaseSynced: boolean;
}> {
  const state = loadLocalState();

  if (record.payment_reference) {
    const existingByPayRef = state.orders.find(
      (o) => o.payment_reference === record.payment_reference
    );
    if (existingByPayRef) {
      return { order: existingByPayRef, deduplicated: true, supabaseSynced: false };
    }
  }

  if (record.idempotency_key) {
    const existingLocal = state.orders.find((o) => o.idempotency_key === record.idempotency_key);
    if (existingLocal) {
      return { order: existingLocal, deduplicated: true, supabaseSynced: false };
    }
  }

  let supabaseSynced = false;
  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      if (record.payment_reference) {
        const { data: existingPaySb, error: payLookupErr } = await sb
          .from('orders')
          .select('*')
          .eq('payment_reference', record.payment_reference)
          .maybeSingle();
        if (!payLookupErr && existingPaySb) {
          return { order: existingPaySb as OrderRecord, deduplicated: true, supabaseSynced: true };
        }
      }

      if (record.idempotency_key) {
        const { data: existingSb, error: lookupErr } = await sb
          .from('orders')
          .select('*')
          .eq('idempotency_key', record.idempotency_key)
          .maybeSingle();
        if (!lookupErr && existingSb) {
          return { order: existingSb as OrderRecord, deduplicated: true, supabaseSynced: true };
        }
      }

      const payloadToInsert: Record<string, unknown> = { ...record };
      for (let attempt = 0; attempt < 12; attempt++) {
        const { error } = await sb.from('orders').insert([payloadToInsert]);
        if (!error) {
          supabaseSynced = true;
          break;
        }
        const missingCol = extractMissingColumnName(error.message);
        if (missingCol && Object.prototype.hasOwnProperty.call(payloadToInsert, missingCol)) {
          delete payloadToInsert[missingCol];
          continue;
        }
        if (
          error.message.includes('schema cache') ||
          error.message.includes('does not exist') ||
          error.message.includes('Could not find the table')
        ) {
          console.warn(
            '[Store] Supabase orders table missing; persisted order to server fallback store:',
            error.message
          );
          break;
        }
        throw new Error(error.message);
      }
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      if (msg.includes('schema cache') || msg.includes('does not exist') || msg.includes('Could not find the table')) {
        console.warn('[Store] Supabase orders fallback notice:', msg);
      } else {
        throw err;
      }
    }
  }

  state.orders.unshift(record);
  saveLocalState(state);
  return { order: record, deduplicated: false, supabaseSynced };
}

export async function getOrderByRef(orderRef: string): Promise<OrderRecord | null> {
  const cleanRef = orderRef.trim().toUpperCase();
  const sb = getSupabaseAdmin();
  if (sb) {
    const { data, error } = await sb
      .from('orders')
      .select('*')
      .ilike('order_ref', cleanRef)
      .maybeSingle();
    if (!error && data) {
      return data as OrderRecord;
    }
  }

  const local = loadLocalState().orders.find((o) => o.order_ref.toUpperCase() === cleanRef);
  return local || null;
}

export async function getOrderByCjOrderId(cjOrderId: string): Promise<OrderRecord | null> {
  const cleanId = cjOrderId.trim();
  const sb = getSupabaseAdmin();
  if (sb) {
    const { data, error } = await sb
      .from('orders')
      .select('*')
      .eq('cj_order_id', cleanId)
      .maybeSingle();
    if (!error && data) {
      return data as OrderRecord;
    }
  }

  const local = loadLocalState().orders.find((o) => o.cj_order_id === cleanId);
  return local || null;
}

export async function listOrdersAdmin(): Promise<OrderRecord[]> {
  const state = loadLocalState();
  const sb = getSupabaseAdmin();
  if (sb) {
    const { data, error } = await sb
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    if (!error && Array.isArray(data)) {
      return data as OrderRecord[];
    }
  }
  return state.orders;
}

export async function updateOrderRecord(orderRef: string, patch: Partial<OrderRecord>): Promise<OrderRecord | null> {
  const cleanRef = orderRef.trim().toUpperCase();
  const updatedAt = new Date().toISOString();

  const state = loadLocalState();
  const idx = state.orders.findIndex((o) => o.order_ref.toUpperCase() === cleanRef);
  let merged: OrderRecord | null = null;
  if (idx >= 0) {
    merged = { ...state.orders[idx], ...patch, updated_at: updatedAt };
    state.orders[idx] = merged;
    saveLocalState(state);
  }

  const sb = getSupabaseAdmin();
  if (sb) {
    const updatePayload: Record<string, unknown> = { ...patch, updated_at: updatedAt };
    for (let attempt = 0; attempt < 10; attempt++) {
      const { data, error } = await sb
        .from('orders')
        .update(updatePayload)
        .ilike('order_ref', cleanRef)
        .select('*')
        .maybeSingle();
      if (!error && data) {
        return data as OrderRecord;
      }
      if (error) {
        const missingCol = extractMissingColumnName(error.message);
        if (missingCol && Object.prototype.hasOwnProperty.call(updatePayload, missingCol)) {
          delete updatePayload[missingCol];
          if (Object.keys(updatePayload).length === 0) break;
          continue;
        }
      }
      break;
    }
  }

  return merged;
}

export async function hasNotificationBeenSent(
  orderRef: string,
  eventType: NotificationLogRecord['event_type']
): Promise<boolean> {
  const cleanRef = orderRef.trim().toUpperCase();
  const state = loadLocalState();
  if (
    state.notifications.some(
      (n) => n.order_ref.toUpperCase() === cleanRef && n.event_type === eventType && n.status === 'sent'
    )
  ) {
    return true;
  }

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      const { data } = await sb
        .from('order_notifications')
        .select('id, status')
        .ilike('order_ref', cleanRef)
        .eq('event_type', eventType)
        .eq('status', 'sent')
        .maybeSingle();
      if (data) return true;
    } catch {
      // Table may not be migrated yet
    }
  }

  return false;
}

export async function recordNotificationLog(entry: NotificationLogRecord): Promise<void> {
  const state = loadLocalState();
  const existingIdx = state.notifications.findIndex(
    (n) => n.order_ref.toUpperCase() === entry.order_ref.toUpperCase() && n.event_type === entry.event_type
  );
  if (existingIdx >= 0) {
    state.notifications[existingIdx] = entry;
  } else {
    state.notifications.unshift(entry);
  }
  saveLocalState(state);

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      await sb.from('order_notifications').upsert(entry, { onConflict: 'order_ref,event_type' });
    } catch (err) {
      console.warn('[Store] Supabase notification log warning:', err);
    }
  }
}

export async function listNotificationsAdmin(): Promise<NotificationLogRecord[]> {
  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('order_notifications')
        .select('*')
        .order('sent_at', { ascending: false })
        .limit(100);
      if (!error && Array.isArray(data)) {
        return data as NotificationLogRecord[];
      }
    } catch {
      // fallback
    }
  }
  return loadLocalState().notifications;
}
