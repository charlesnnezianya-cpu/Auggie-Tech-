import { createClient, SupabaseClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

export type SupportedCurrency = 'USD' | 'NGN' | 'GBP' | 'EUR' | 'CAD';

export type SupplierPaymentStatus =
  | 'not_dispatched'
  | 'awaiting_supplier_payment'
  | 'supplier_payment_processing'
  | 'supplier_payment_confirmed'
  | 'supplier_payment_failed'
  | 'supplier_order_processing';

export interface CurrencyConfig {
  code: SupportedCurrency;
  symbol: string;
  name: string;
  exchangeRateFromUsd: number;
  customSellingPrice: number | null;
}

export interface PricingConfig {
  pricingVersion?: number;
  displayPriceUsd: number;
  originalDisplayPriceUsd: number;
  ngnPaymentAmount: number;
  ngnChargeConfirmed?: boolean;
  baseSellingPriceUsd: number | null;
  defaultCurrency: SupportedCurrency;
  nigeriaShippingFeeUsd: number;
  internationalShippingFeeUsd: number;
  shippingPricingMode: 'flat' | 'cj_plus_markup';
  shippingMarkupUsd: number;
  autoSyncNgnFromFx: boolean;
  fxSource: 'google_finance' | 'exchange_rate_api' | 'fallback' | 'manual';
  fxLastSyncedAt: string | null;
  paystackLocalFeePercent: number;
  paystackLocalFeeFixedNgn: number;
  paystackLocalFeeCapNgn: number;
  paystackLocalFeeWaiverThresholdNgn: number;
  paystackIntlFeePercent: number;
  paystackIntlFeeFixedNgn: number;
  fxConversionFeePercent: number;
  otherBusinessExpenseUsd: number;
  otherBusinessExpenseLabel: string;
  paymentFeePercent: number;
  paymentFeeFixedUsd: number;
  currencies: CurrencyConfig[];
  updatedAt: string;
}

export interface PublicPricingConfig {
  pricingVersion?: number;
  displayPriceUsd: number;
  originalDisplayPriceUsd: number;
  ngnPaymentAmount: number;
  ngnChargeConfirmed?: boolean;
  baseSellingPriceUsd: number | null;
  defaultCurrency: SupportedCurrency;
  nigeriaShippingFeeUsd: number;
  internationalShippingFeeUsd: number;
  shippingPricingMode: 'flat' | 'cj_plus_markup';
  autoSyncNgnFromFx?: boolean;
  fxSource?: 'google_finance' | 'exchange_rate_api' | 'fallback' | 'manual';
  fxLastSyncedAt?: string | null;
  paystackLocalFeePercent?: number;
  paystackLocalFeeFixedNgn?: number;
  paystackLocalFeeCapNgn?: number;
  paystackLocalFeeWaiverThresholdNgn?: number;
  paystackIntlFeePercent?: number;
  paystackIntlFeeFixedNgn?: number;
  fxConversionFeePercent?: number;
  otherBusinessExpenseUsd?: number;
  otherBusinessExpenseLabel?: string;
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
  product_image?: string | null;
  cj_product_id?: string | null;
  variant_id?: string | null;
  variant_sku?: string | null;
  variant_name?: string | null;
  quantity: number;
  currency: SupportedCurrency;
  unit_price: number;
  usd_display_price?: number | null;
  original_usd_price?: number | null;
  ngn_payment_amount?: number | null;
  supplier_cost_usd?: number | null;
  supplier_shipping_cost_usd?: number | null;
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
  cj_payment_status?: SupplierPaymentStatus | null;
  cj_payment_error?: string | null;
  cj_paid_at?: string | null;
  cj_dispatched_at?: string | null;
  cj_dispatch_error?: string | null;
  tracking_number?: string | null;
  tracking_url?: string | null;
  logistic_name?: string | null;
  idempotency_key?: string | null;
  prepared_cj_payload?: Record<string, unknown> | null;
  notified_order_confirmed_at?: string | null;
  notified_processing_at?: string | null;
  notified_shipped_at?: string | null;
  notified_delivered_at?: string | null;
  notified_problem_at?: string | null;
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
  event_type:
    | 'order_confirmed'
    | 'order_processing'
    | 'order_shipped'
    | 'order_delivered'
    | 'order_problem';
  recipient_email: string;
  provider: string;
  status: 'sent' | 'skipped_not_configured' | 'failed';
  error_message?: string | null;
  sent_at: string;
}

export type AdminNotificationEventType =
  | 'new_paid_order'
  | 'cj_order_created'
  | 'cj_order_failed'
  | 'awaiting_supplier_payment'
  | 'supplier_payment_confirmed'
  | 'supplier_payment_failed'
  | 'tracking_updated'
  | 'order_shipped'
  | 'order_delivered'
  | 'webhook_error';

export interface AdminNotificationRecord {
  id: string;
  notification_key: string;
  event_type: AdminNotificationEventType;
  severity: 'info' | 'success' | 'warning' | 'error';
  order_ref?: string | null;
  title: string;
  message: string;
  metadata?: Record<string, unknown> | null;
  is_read: boolean;
  read_at?: string | null;
  created_at: string;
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
  pricingVersion: 3,
  displayPriceUsd: 89.0,
  originalDisplayPriceUsd: 133.86,
  ngnPaymentAmount: 0,
  ngnChargeConfirmed: false,
  baseSellingPriceUsd: 89.0,
  defaultCurrency: 'USD',
  nigeriaShippingFeeUsd: 0,
  internationalShippingFeeUsd: 0,
  shippingPricingMode: 'flat',
  shippingMarkupUsd: 0,
  autoSyncNgnFromFx: false,
  fxSource: 'fallback',
  fxLastSyncedAt: null,
  paystackLocalFeePercent: 1.5,
  paystackLocalFeeFixedNgn: 100,
  paystackLocalFeeCapNgn: 2000,
  paystackLocalFeeWaiverThresholdNgn: 2500,
  paystackIntlFeePercent: 3.9,
  paystackIntlFeeFixedNgn: 100,
  fxConversionFeePercent: 0,
  otherBusinessExpenseUsd: 0,
  otherBusinessExpenseLabel: 'Ads, Packaging & Ops',
  paymentFeePercent: 1.5,
  paymentFeeFixedUsd: 0.07,
  currencies: [
    { code: 'NGN', symbol: '₦', name: 'Nigerian Naira', exchangeRateFromUsd: 1352.77, customSellingPrice: null },
    { code: 'USD', symbol: '$', name: 'US Dollar', exchangeRateFromUsd: 1, customSellingPrice: 89.0 },
    { code: 'GBP', symbol: '£', name: 'British Pound', exchangeRateFromUsd: 0.77, customSellingPrice: null },
    { code: 'EUR', symbol: '€', name: 'Euro', exchangeRateFromUsd: 0.92, customSellingPrice: null },
    { code: 'CAD', symbol: 'CA$', name: 'Canadian Dollar', exchangeRateFromUsd: 1.42, customSellingPrice: null },
  ],
  updatedAt: new Date().toISOString(),
};

interface PersistedState {
  pricing: PricingConfig;
  adminPasswordHash: string | null;
  orders: OrderRecord[];
  notifications: NotificationLogRecord[];
  adminNotifications: AdminNotificationRecord[];
  paymentSessions: PendingPaymentSession[];
  paymentTransactions: PaymentTransactionRecord[];
}

const LOCAL_STATE_PATH = path.join(os.tmpdir(), 'auggie_tech_store_state.json');

let supabaseAdminClient: SupabaseClient | null = null;
let supabaseAdminCacheKey = '';

function cleanEnvValue(name: string): string {
  return (process.env[name] || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[\r\n]+/g, '')
    .trim();
}

function getSupabaseUrlInfo(): { url: string; envVar: string | null } {
  const candidates: Array<{ name: string; value: string }> = [
    { name: 'VITE_SUPABASE_URL', value: cleanEnvValue('VITE_SUPABASE_URL') },
    { name: 'SUPABASE_URL', value: cleanEnvValue('SUPABASE_URL') },
    { name: 'NEXT_PUBLIC_SUPABASE_URL', value: cleanEnvValue('NEXT_PUBLIC_SUPABASE_URL') },
  ];
  const hit = candidates.find((c) => c.value);
  if (!hit) return { url: '', envVar: null };
  let raw = hit.value;
  if (!/^https?:\/\//i.test(raw) && raw.includes('.')) {
    raw = `https://${raw}`;
  }
  try {
    return { url: new URL(raw).origin, envVar: hit.name };
  } catch {
    return { url: raw.replace(/\/+$/, ''), envVar: hit.name };
  }
}

function getSupabaseUrlFromEnv(): string {
  return getSupabaseUrlInfo().url;
}

function getSupabaseServiceKeyInfo(): {
  key: string;
  envVar: string | null;
  format: 'sb_secret' | 'jwt_service_role' | 'publishable_or_anon' | 'unknown' | 'missing';
} {
  const candidates: Array<{ name: string; value: string }> = [
    { name: 'SUPABASE_SERVICE_ROLE_KEY', value: cleanEnvValue('SUPABASE_SERVICE_ROLE_KEY') },
    { name: 'SUPABASE_SERVICE_KEY', value: cleanEnvValue('SUPABASE_SERVICE_KEY') },
    { name: 'SUPABASE_SECRET_KEY', value: cleanEnvValue('SUPABASE_SECRET_KEY') },
  ];
  const hit = candidates.find((c) => c.value);
  if (!hit) return { key: '', envVar: null, format: 'missing' };
  const key = hit.value.replace(/^Bearer\s+/i, '').trim();
  let format: 'sb_secret' | 'jwt_service_role' | 'publishable_or_anon' | 'unknown' = 'unknown';
  if (key.startsWith('sb_secret_')) {
    format = 'sb_secret';
  } else if (isPublishableOrAnonSupabaseKey(key)) {
    format = 'publishable_or_anon';
  } else {
    const payload = decodeJwtPayload(key);
    if (payload?.role === 'service_role') {
      format = 'jwt_service_role';
    }
  }
  return { key, envVar: hit.name, format };
}

function getSupabaseServiceKeyFromEnv(): string {
  return getSupabaseServiceKeyInfo().key;
}

function getSupabaseProjectMetadata(url: string): {
  projectHost: string | null;
  projectRef: string | null;
} {
  if (!url) return { projectHost: null, projectRef: null };
  try {
    const parsed = new URL(url);
    const host = parsed.hostname;
    const ref = host.endsWith('.supabase.co') ? host.split('.')[0] : null;
    return { projectHost: host, projectRef: ref };
  } catch {
    return { projectHost: null, projectRef: null };
  }
}

function decodeJwtPayload(key: string): Record<string, any> | null {
  if (!key || key.split('.').length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function isPublishableOrAnonSupabaseKey(key: string): boolean {
  if (!key) return false;
  if (key.startsWith('sb_publishable_')) return true;
  const payload = decodeJwtPayload(key);
  return payload?.role === 'anon';
}

function getProjectRefMismatchMessage(url: string, key: string): string | null {
  if (!url || !key || key.startsWith('sb_secret_')) return null;
  const payload = decodeJwtPayload(key);
  const jwtRef = typeof payload?.ref === 'string' ? payload.ref.trim() : '';
  if (!jwtRef) return null;
  try {
    const host = new URL(url).hostname;
    const urlRef = host.endsWith('.supabase.co') ? host.split('.')[0] : '';
    if (urlRef && urlRef !== jwtRef) {
      return `Database authentication failed: SUPABASE_SERVICE_ROLE_KEY belongs to Supabase project "${jwtRef}", while VITE_SUPABASE_URL points to "${urlRef}". Ensure both environment variables come from the same Supabase project.`;
    }
  } catch {
    // Ignore non-standard URLs
  }
  return null;
}

export function isSupabaseAuthErrorMessage(msg?: string | null): boolean {
  if (!msg) return false;
  return /invalid api key|invalid jwt|jwt expired|no api key found/i.test(msg);
}

export function formatSupabaseErrorMessage(rawMessage: string, context?: string): string {
  if (isSupabaseAuthErrorMessage(rawMessage)) {
    const url = getSupabaseUrlFromEnv();
    const key = getSupabaseServiceKeyFromEnv();
    if (isPublishableOrAnonSupabaseKey(key)) {
      return 'Database authentication failed: SUPABASE_SERVICE_ROLE_KEY is set to a public/anon key instead of your Supabase secret (sb_secret_...) or service_role key.';
    }
    const mismatch = getProjectRefMismatchMessage(url, key);
    if (mismatch) return mismatch;
    return 'Database authentication failed: Supabase rejected SUPABASE_SERVICE_ROLE_KEY ("Invalid API key"). Verify that VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel belong to the same Supabase project and that the secret key has not been rotated or revoked.';
  }
  if (/row-level security/i.test(rawMessage)) {
    return 'Database permission error: SUPABASE_SERVICE_ROLE_KEY must be the Supabase secret (sb_secret_...) or service_role key (not the public anon key).';
  }
  return context ? `${context}: ${rawMessage}` : rawMessage;
}

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = getSupabaseUrlFromEnv();
  const serviceKey = getSupabaseServiceKeyFromEnv();
  if (!url || !serviceKey || url.includes('placeholder.supabase.co')) {
    return null;
  }
  const cacheKey = `${url}::${serviceKey.length}::${serviceKey.slice(0, 12)}`;
  if (!supabaseAdminClient || supabaseAdminCacheKey !== cacheKey) {
    // New-format Supabase secret keys (sb_secret_...) are non-JWT keys and belong in the `apikey` header only.
    const isNewSecretFormat = serviceKey.startsWith('sb_secret_');
    const customFetch: typeof fetch | undefined = isNewSecretFormat
      ? (input, init) => {
          const headers = new Headers(init?.headers || {});
          headers.set('apikey', serviceKey);
          if (headers.get('Authorization') === `Bearer ${serviceKey}`) {
            headers.delete('Authorization');
          }
          return fetch(input, { ...init, headers });
        }
      : undefined;

    supabaseAdminClient = createClient(url, serviceKey, {
      db: { schema: 'public' },
      auth: { autoRefreshToken: false, persistSession: false },
      ...(customFetch ? { global: { fetch: customFetch } } : {}),
    });
    supabaseAdminCacheKey = cacheKey;
  }
  return supabaseAdminClient;
}

export function isSupabaseAdminConfigured(): boolean {
  return Boolean(getSupabaseAdmin());
}

export async function verifySupabaseConnectionOrThrow(): Promise<void> {
  const sb = getSupabaseAdmin();
  if (!sb) return;
  const url = getSupabaseUrlFromEnv();
  const serviceKey = getSupabaseServiceKeyFromEnv();
  if (isPublishableOrAnonSupabaseKey(serviceKey)) {
    const msg =
      'Database authentication failed: SUPABASE_SERVICE_ROLE_KEY is set to a public/anon key instead of your Supabase secret (sb_secret_...) or service_role key.';
    console.error('[Supabase Config Error]:', msg);
    throw new Error(msg);
  }
  const mismatch = getProjectRefMismatchMessage(url, serviceKey);
  if (mismatch) {
    console.error('[Supabase Config Error]:', mismatch);
    throw new Error(mismatch);
  }
  const { error } = await sb.from('store_settings').select('key').limit(1);
  if (error && isSupabaseAuthErrorMessage(error.message)) {
    const friendly = formatSupabaseErrorMessage(error.message);
    console.error('[Supabase Auth Error]:', friendly);
    throw new Error(friendly);
  }
}

export type SupabaseDiagnosis =
  | 'ready'
  | 'unconfigured'
  | 'auth_error'
  | 'project_mismatch'
  | 'permission_denied'
  | 'schema_cache_stale'
  | 'network_error'
  | 'missing_objects';

export interface SupabaseTableHealth {
  table: string;
  exists: boolean;
  missingColumns: string[];
  errorCode: string | null;
  error: string | null;
  errorKind:
    | 'ok'
    | 'auth_error'
    | 'permission_denied'
    | 'schema_cache_stale'
    | 'network_error'
    | 'missing_table'
    | 'column_error';
  schemaCacheStale: boolean;
}

export interface SupabaseHealthReport {
  configured: boolean;
  storageMode: 'supabase' | 'local_fallback';
  diagnosis: SupabaseDiagnosis;
  urlEnvVar: string | null;
  keyEnvVar: string | null;
  keyFormat: 'sb_secret' | 'jwt_service_role' | 'publishable_or_anon' | 'unknown' | 'missing';
  projectRef: string | null;
  projectHost: string | null;
  schemaReady: boolean;
  schemaCacheStale: boolean;
  authError: boolean;
  missingTables: string[];
  permissionDeniedTables: string[];
  pendingColumns: string[];
  verifiedTablesCount: number;
  totalRequiredTables: number;
  tableStatuses: SupabaseTableHealth[];
  checkedAt: string;
  error: string | null;
}

const REQUIRED_SUPABASE_SCHEMA: Array<{ table: string; columns: string[] }> = [
  {
    table: 'orders',
    columns: [
      'id',
      'order_ref',
      'customer_name',
      'email',
      'phone',
      'address',
      'city',
      'state',
      'country',
      'postal_code',
      'product_name',
      'quantity',
      'unit_price',
      'total_amount',
      'status',
      'created_at',
      'variant_id',
      'variant_sku',
      'variant_name',
      'product_image',
      'currency',
      'usd_display_price',
      'original_usd_price',
      'ngn_payment_amount',
      'shipping_method',
      'shipping_cost',
      'payment_status',
      'payment_provider',
      'payment_reference',
      'payment_mode',
      'paid_at',
      'country_code',
      'cj_product_id',
      'supplier_cost_usd',
      'supplier_shipping_cost_usd',
      'cj_order_id',
      'cj_order_status',
      'cj_payment_status',
      'cj_payment_error',
      'cj_paid_at',
      'cj_dispatched_at',
      'cj_dispatch_error',
      'tracking_number',
      'tracking_url',
      'logistic_name',
      'idempotency_key',
      'prepared_cj_payload',
      'notified_order_confirmed_at',
      'notified_processing_at',
      'notified_shipped_at',
      'notified_delivered_at',
      'notified_problem_at',
      'updated_at',
    ],
  },
  {
    table: 'order_notifications',
    columns: [
      'id',
      'order_ref',
      'event_type',
      'recipient_email',
      'provider',
      'status',
      'error_message',
      'sent_at',
    ],
  },
  {
    table: 'admin_notifications',
    columns: [
      'id',
      'notification_key',
      'event_type',
      'severity',
      'order_ref',
      'title',
      'message',
      'metadata',
      'is_read',
      'read_at',
      'created_at',
    ],
  },
  {
    table: 'store_settings',
    columns: ['key', 'value', 'updated_at'],
  },
  {
    table: 'payment_transactions',
    columns: [
      'id',
      'payment_reference',
      'order_ref',
      'email',
      'amount_kobo',
      'currency',
      'payment_mode',
      'payment_status',
      'channel',
      'gateway_response',
      'paid_at',
      'created_at',
      'updated_at',
    ],
  },
  {
    table: 'email_tasks',
    columns: [
      'id',
      'recipient',
      'subject',
      'template_id',
      'order_ref',
      'status',
      'attempt_count',
      'max_attempts',
      'last_error',
      'payload',
      'created_at',
      'updated_at',
      'sent_at',
    ],
  },
  {
    table: 'automation_logs',
    columns: ['id', 'event_type', 'description', 'order_ref', 'status', 'created_at'],
  },
  {
    table: 'dev_mailbox',
    columns: [
      'id',
      'recipient',
      'subject',
      'template_id',
      'order_ref',
      'html_content',
      'text_content',
      'status',
      'created_at',
    ],
  },
];

function isSchemaCacheMissError(code?: string | null, msg?: string | null): boolean {
  const c = String(code || '').toUpperCase();
  const m = String(msg || '');
  return (
    c === 'PGRST205' ||
    c === 'PGRST204' ||
    /schema cache|could not find the table|could not find the '.*' column/i.test(m)
  );
}

function isPermissionDeniedError(code?: string | null, msg?: string | null): boolean {
  const c = String(code || '').toUpperCase();
  const m = String(msg || '');
  return c === '42501' || /permission denied|insufficient privilege/i.test(m);
}

function isNetworkFailureError(msg?: string | null): boolean {
  const m = String(msg || '');
  return /fetch failed|enotfound|econnrefused|etimedout|eai_again|networkerror|invalid url|abort/i.test(
    m
  );
}

function classifySupabaseTableError(
  code?: string | null,
  msg?: string | null
): SupabaseTableHealth['errorKind'] {
  if (isSupabaseAuthErrorMessage(msg)) return 'auth_error';
  if (isPermissionDeniedError(code, msg)) return 'permission_denied';
  if (isNetworkFailureError(msg)) return 'network_error';
  if (isSchemaCacheMissError(code, msg)) return 'schema_cache_stale';
  return 'missing_table';
}

export async function checkSupabaseHealth(): Promise<SupabaseHealthReport> {
  const checkedAt = new Date().toISOString();
  const { url, envVar: urlEnvVar } = getSupabaseUrlInfo();
  const { key: serviceKey, envVar: keyEnvVar, format: keyFormat } = getSupabaseServiceKeyInfo();
  const { projectHost, projectRef } = getSupabaseProjectMetadata(url);
  const totalRequiredTables = REQUIRED_SUPABASE_SCHEMA.length;
  const sb = getSupabaseAdmin();

  if (!sb) {
    return {
      configured: false,
      storageMode: 'local_fallback',
      diagnosis: 'unconfigured',
      urlEnvVar,
      keyEnvVar,
      keyFormat,
      projectRef,
      projectHost,
      schemaReady: false,
      schemaCacheStale: false,
      authError: false,
      missingTables: [],
      permissionDeniedTables: [],
      pendingColumns: [],
      verifiedTablesCount: 0,
      totalRequiredTables,
      tableStatuses: [],
      checkedAt,
      error:
        'Supabase environment variables (SUPABASE_URL / VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY) are not configured on this server. Using temporary local fallback storage.',
    };
  }

  if (isPublishableOrAnonSupabaseKey(serviceKey)) {
    return {
      configured: true,
      storageMode: 'supabase',
      diagnosis: 'auth_error',
      urlEnvVar,
      keyEnvVar,
      keyFormat,
      projectRef,
      projectHost,
      schemaReady: false,
      schemaCacheStale: false,
      authError: true,
      missingTables: [],
      permissionDeniedTables: [],
      pendingColumns: [],
      verifiedTablesCount: 0,
      totalRequiredTables,
      tableStatuses: [],
      checkedAt,
      error:
        'SUPABASE_SERVICE_ROLE_KEY is set to a public/anon key. Replace it with your Supabase secret (sb_secret_...) or service_role key.',
    };
  }

  const projectMismatch = getProjectRefMismatchMessage(url, serviceKey);
  if (projectMismatch) {
    return {
      configured: true,
      storageMode: 'supabase',
      diagnosis: 'project_mismatch',
      urlEnvVar,
      keyEnvVar,
      keyFormat,
      projectRef,
      projectHost,
      schemaReady: false,
      schemaCacheStale: false,
      authError: true,
      missingTables: [],
      permissionDeniedTables: [],
      pendingColumns: [],
      verifiedTablesCount: 0,
      totalRequiredTables,
      tableStatuses: [],
      checkedAt,
      error: projectMismatch,
    };
  }

  // Probe all required tables and their exact columns in parallel against the live database
  const tableStatuses = await Promise.all(
    REQUIRED_SUPABASE_SCHEMA.map(async ({ table, columns }): Promise<SupabaseTableHealth> => {
      try {
        const { error: probeErr } = await sb.from(table).select(columns.join(',')).limit(1);
        if (!probeErr) {
          return {
            table,
            exists: true,
            missingColumns: [],
            errorCode: null,
            error: null,
            errorKind: 'ok',
            schemaCacheStale: false,
          };
        }

        const probeKind = classifySupabaseTableError(probeErr.code, probeErr.message);
        if (
          probeKind === 'auth_error' ||
          probeKind === 'permission_denied' ||
          probeKind === 'network_error'
        ) {
          return {
            table,
            exists: false,
            missingColumns: [],
            errorCode: probeErr.code || probeKind.toUpperCase(),
            error:
              probeKind === 'auth_error'
                ? formatSupabaseErrorMessage(probeErr.message)
                : probeErr.message,
            errorKind: probeKind,
            schemaCacheStale: false,
          };
        }

        // Check whether the table itself exists (select only *)
        const { error: existsErr } = await sb.from(table).select('*').limit(1);
        if (existsErr) {
          const existsKind = classifySupabaseTableError(existsErr.code, existsErr.message);
          return {
            table,
            exists: false,
            missingColumns: [],
            errorCode: existsErr.code || null,
            error: existsErr.message,
            errorKind: existsKind,
            schemaCacheStale: existsKind === 'schema_cache_stale',
          };
        }

        // Table exists, probe exact missing columns in parallel
        const colChecks = await Promise.all(
          columns.map(async (col) => {
            try {
              const { error } = await sb.from(table).select(col).limit(1);
              return error ? { col, error } : null;
            } catch (err: any) {
              return { col, error: { code: null, message: err?.message || `Failed querying ${col}` } };
            }
          })
        );

        const failedCols = colChecks.filter(Boolean) as Array<{
          col: string;
          error: { code?: string | null; message?: string | null };
        }>;
        const cacheStale = failedCols.some((c) =>
          isSchemaCacheMissError(c.error.code, c.error.message)
        );

        return {
          table,
          exists: true,
          missingColumns: failedCols.map((c) => c.col),
          errorCode: failedCols[0]?.error?.code || probeErr.code || null,
          error: failedCols.length > 0 ? probeErr.message : null,
          errorKind: cacheStale ? 'schema_cache_stale' : 'column_error',
          schemaCacheStale: cacheStale || isSchemaCacheMissError(probeErr.code, probeErr.message),
        };
      } catch (err: any) {
        const msg = err?.message || `Failed querying ${table}`;
        const kind = classifySupabaseTableError(null, msg);
        return {
          table,
          exists: false,
          missingColumns: [],
          errorCode: kind === 'network_error' ? 'NETWORK_ERROR' : null,
          error: msg,
          errorKind: kind,
          schemaCacheStale: false,
        };
      }
    })
  );

  const authFailure = tableStatuses.find((s) => s.errorKind === 'auth_error');
  if (authFailure) {
    return {
      configured: true,
      storageMode: 'supabase',
      diagnosis: 'auth_error',
      urlEnvVar,
      keyEnvVar,
      keyFormat,
      projectRef,
      projectHost,
      schemaReady: false,
      schemaCacheStale: false,
      authError: true,
      missingTables: [],
      permissionDeniedTables: [],
      pendingColumns: [],
      verifiedTablesCount: 0,
      totalRequiredTables,
      tableStatuses,
      checkedAt,
      error: authFailure.error || 'Database authentication failed.',
    };
  }

  const networkFailure = tableStatuses.find((s) => s.errorKind === 'network_error');
  if (networkFailure && tableStatuses.every((s) => s.errorKind === 'network_error')) {
    return {
      configured: true,
      storageMode: 'supabase',
      diagnosis: 'network_error',
      urlEnvVar,
      keyEnvVar,
      keyFormat,
      projectRef,
      projectHost,
      schemaReady: false,
      schemaCacheStale: false,
      authError: false,
      missingTables: [],
      permissionDeniedTables: [],
      pendingColumns: [],
      verifiedTablesCount: 0,
      totalRequiredTables,
      tableStatuses,
      checkedAt,
      error: `Unable to reach Supabase host ${projectHost || '(unknown)'} (${urlEnvVar || 'URL'}). Error: ${networkFailure.error}`,
    };
  }

  const permissionDeniedTables = tableStatuses
    .filter((s) => s.errorKind === 'permission_denied')
    .map((s) => s.table);
  const missingTables = tableStatuses
    .filter((s) => !s.exists && s.errorKind !== 'permission_denied' && s.errorKind !== 'network_error')
    .map((s) => s.table);
  const pendingColumns = tableStatuses.flatMap((s) =>
    s.missingColumns.map((col) => `${s.table}.${col}`)
  );
  const verifiedTablesCount = tableStatuses.filter(
    (s) => s.exists && s.missingColumns.length === 0
  ).length;
  const schemaCacheStale = tableStatuses.some((s) => s.schemaCacheStale);
  const schemaReady =
    verifiedTablesCount === totalRequiredTables &&
    missingTables.length === 0 &&
    permissionDeniedTables.length === 0 &&
    pendingColumns.length === 0;

  let diagnosis: SupabaseDiagnosis = 'ready';
  if (!schemaReady) {
    if (permissionDeniedTables.length > 0 && missingTables.length === 0) {
      diagnosis = 'permission_denied';
    } else if (schemaCacheStale) {
      diagnosis = 'schema_cache_stale';
    } else {
      diagnosis = 'missing_objects';
    }
  }

  const issues: string[] = [];
  if (permissionDeniedTables.length > 0) {
    issues.push(
      `Permission denied (42501) for service_role on: ${permissionDeniedTables.join(', ')}. Run the GRANT USAGE/ALL statements at the bottom of supabase-schema.sql in Supabase SQL Editor.`
    );
  }
  if (schemaCacheStale) {
    const cacheTables = tableStatuses
      .filter((s) => s.schemaCacheStale && !s.exists)
      .map((s) => s.table);
    issues.push(
      `PostgREST schema cache cannot see ${cacheTables.length > 0 ? cacheTables.join(', ') : 'some updated columns'} on project "${projectRef || projectHost || 'unknown'}". Verify you executed the SQL in project "${projectRef || projectHost}" and run: NOTIFY pgrst, 'reload schema';`
    );
  } else if (missingTables.length > 0) {
    issues.push(
      `Tables not found in public schema of project "${projectRef || projectHost || 'unknown'}": ${missingTables.join(', ')}.`
    );
  }
  if (pendingColumns.length > 0) {
    issues.push(`Columns not found: ${pendingColumns.join(', ')}.`);
  }
  const sampleErr = tableStatuses.find((s) => s.error)?.error;
  const sampleCode = tableStatuses.find((s) => s.errorCode)?.errorCode;
  if (!schemaReady && sampleErr) {
    issues.push(`Supabase error${sampleCode ? ` [${sampleCode}]` : ''}: ${sampleErr}`);
  }

  return {
    configured: true,
    storageMode: 'supabase',
    diagnosis,
    urlEnvVar,
    keyEnvVar,
    keyFormat,
    projectRef,
    projectHost,
    schemaReady,
    schemaCacheStale,
    authError: false,
    missingTables,
    permissionDeniedTables,
    pendingColumns,
    verifiedTablesCount,
    totalRequiredTables,
    tableStatuses,
    checkedAt,
    error: issues.length > 0 ? issues.join(' ') : null,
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
        adminNotifications: Array.isArray(parsed.adminNotifications) ? parsed.adminNotifications : [],
        paymentSessions: Array.isArray(parsed.paymentSessions) ? parsed.paymentSessions : [],
        paymentTransactions: Array.isArray(parsed.paymentTransactions) ? parsed.paymentTransactions : [],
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
    adminNotifications: [],
    paymentSessions: [],
    paymentTransactions: [],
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
    pricingVersion: config.pricingVersion ?? 3,
    displayPriceUsd: config.displayPriceUsd,
    originalDisplayPriceUsd: config.originalDisplayPriceUsd,
    ngnPaymentAmount: config.ngnPaymentAmount,
    ngnChargeConfirmed: Boolean(config.ngnChargeConfirmed && config.ngnPaymentAmount > 0),
    baseSellingPriceUsd: config.baseSellingPriceUsd,
    defaultCurrency: config.defaultCurrency,
    nigeriaShippingFeeUsd: config.nigeriaShippingFeeUsd,
    internationalShippingFeeUsd: config.internationalShippingFeeUsd,
    shippingPricingMode: config.shippingPricingMode,
    autoSyncNgnFromFx: config.autoSyncNgnFromFx,
    fxSource: config.fxSource,
    fxLastSyncedAt: config.fxLastSyncedAt,
    paystackLocalFeePercent: config.paystackLocalFeePercent,
    paystackLocalFeeFixedNgn: config.paystackLocalFeeFixedNgn,
    paystackLocalFeeCapNgn: config.paystackLocalFeeCapNgn,
    paystackLocalFeeWaiverThresholdNgn: config.paystackLocalFeeWaiverThresholdNgn,
    paystackIntlFeePercent: config.paystackIntlFeePercent,
    paystackIntlFeeFixedNgn: config.paystackIntlFeeFixedNgn,
    fxConversionFeePercent: config.fxConversionFeePercent,
    otherBusinessExpenseUsd: config.otherBusinessExpenseUsd,
    otherBusinessExpenseLabel: config.otherBusinessExpenseLabel,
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

  const isPreviousNgnSeed =
    config.displayPriceUsd === undefined &&
    config.originalDisplayPriceUsd === undefined &&
    config.baseSellingPriceUsd === 27.5 &&
    config.defaultCurrency === 'NGN';

  const isPreviousV1Seed =
    (!config.pricingVersion || config.pricingVersion < 2) &&
    Number(config.displayPriceUsd) === 31.5 &&
    Number(config.ngnPaymentAmount) === 44000;

  // Migrate old Wireless Charging Station ($37.00 / ₦50,000) v2 seed cleanly to $89.00 Laser Battle Set
  const isLegacyWirelessChargerSeed =
    (!config.pricingVersion || config.pricingVersion < 3) &&
    (Number(config.displayPriceUsd) === 37 || Number(config.baseSellingPriceUsd) === 37);

  return isVeryOldDefault || isPreviousNgnSeed || isPreviousV1Seed || isLegacyWirelessChargerSeed;
}

function normalizeStoredPricing(stored: Partial<PricingConfig>): PricingConfig {
  const baseCurrencies =
    Array.isArray(stored.currencies) && stored.currencies.length > 0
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
        : 0;

  const resolvedNgnConfirmed =
    typeof stored.ngnChargeConfirmed === 'boolean'
      ? stored.ngnChargeConfirmed && resolvedNgn > 0
      : Number(stored.pricingVersion || 0) >= 3 && resolvedNgn > 0;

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
    if (c.code === 'NGN') {
      const rate =
        c.exchangeRateFromUsd === 1600 && (!stored.pricingVersion || stored.pricingVersion < 2)
          ? DEFAULT_PRICING_CONFIG.currencies[0].exchangeRateFromUsd
          : c.exchangeRateFromUsd;
      return {
        ...c,
        exchangeRateFromUsd: rate,
        customSellingPrice: resolvedNgnConfirmed && resolvedNgn > 0 ? resolvedNgn : null,
      };
    }
    if (c.code === 'USD') return { ...c, customSellingPrice: resolvedDisplayUsd };
    return c;
  });

  const isLegacyFeeDefault =
    (!stored.pricingVersion || stored.pricingVersion < 2) &&
    Number(stored.paymentFeePercent) === 2.9 &&
    Number(stored.paymentFeeFixedUsd) === 0.3;

  return {
    ...DEFAULT_PRICING_CONFIG,
    ...stored,
    pricingVersion: 3,
    displayPriceUsd: resolvedDisplayUsd,
    originalDisplayPriceUsd: resolvedOriginalUsd,
    ngnPaymentAmount: resolvedNgn,
    ngnChargeConfirmed: resolvedNgnConfirmed,
    baseSellingPriceUsd: resolvedDisplayUsd,
    defaultCurrency: 'USD',
    paystackLocalFeePercent:
      typeof stored.paystackLocalFeePercent === 'number' && Number.isFinite(stored.paystackLocalFeePercent)
        ? stored.paystackLocalFeePercent
        : DEFAULT_PRICING_CONFIG.paystackLocalFeePercent,
    paystackLocalFeeFixedNgn:
      typeof stored.paystackLocalFeeFixedNgn === 'number' && Number.isFinite(stored.paystackLocalFeeFixedNgn)
        ? stored.paystackLocalFeeFixedNgn
        : DEFAULT_PRICING_CONFIG.paystackLocalFeeFixedNgn,
    paystackLocalFeeCapNgn:
      typeof stored.paystackLocalFeeCapNgn === 'number' && Number.isFinite(stored.paystackLocalFeeCapNgn)
        ? stored.paystackLocalFeeCapNgn
        : DEFAULT_PRICING_CONFIG.paystackLocalFeeCapNgn,
    paystackLocalFeeWaiverThresholdNgn:
      typeof stored.paystackLocalFeeWaiverThresholdNgn === 'number' && Number.isFinite(stored.paystackLocalFeeWaiverThresholdNgn)
        ? stored.paystackLocalFeeWaiverThresholdNgn
        : DEFAULT_PRICING_CONFIG.paystackLocalFeeWaiverThresholdNgn,
    paystackIntlFeePercent:
      typeof stored.paystackIntlFeePercent === 'number' && Number.isFinite(stored.paystackIntlFeePercent)
        ? stored.paystackIntlFeePercent
        : DEFAULT_PRICING_CONFIG.paystackIntlFeePercent,
    paystackIntlFeeFixedNgn:
      typeof stored.paystackIntlFeeFixedNgn === 'number' && Number.isFinite(stored.paystackIntlFeeFixedNgn)
        ? stored.paystackIntlFeeFixedNgn
        : DEFAULT_PRICING_CONFIG.paystackIntlFeeFixedNgn,
    fxConversionFeePercent:
      typeof stored.fxConversionFeePercent === 'number' && Number.isFinite(stored.fxConversionFeePercent)
        ? stored.fxConversionFeePercent
        : DEFAULT_PRICING_CONFIG.fxConversionFeePercent,
    otherBusinessExpenseUsd:
      typeof stored.otherBusinessExpenseUsd === 'number' && Number.isFinite(stored.otherBusinessExpenseUsd)
        ? stored.otherBusinessExpenseUsd
        : DEFAULT_PRICING_CONFIG.otherBusinessExpenseUsd,
    otherBusinessExpenseLabel:
      typeof stored.otherBusinessExpenseLabel === 'string' && stored.otherBusinessExpenseLabel.trim()
        ? stored.otherBusinessExpenseLabel.trim()
        : DEFAULT_PRICING_CONFIG.otherBusinessExpenseLabel,
    paymentFeePercent: isLegacyFeeDefault
      ? DEFAULT_PRICING_CONFIG.paystackLocalFeePercent
      : Number(stored.paymentFeePercent ?? DEFAULT_PRICING_CONFIG.paymentFeePercent),
    paymentFeeFixedUsd: isLegacyFeeDefault
      ? DEFAULT_PRICING_CONFIG.paymentFeeFixedUsd
      : Number(stored.paymentFeeFixedUsd ?? DEFAULT_PRICING_CONFIG.paymentFeeFixedUsd),
    currencies: normalizedCurrencies,
  };
}

function hydrateOrderRecord(raw: OrderRecord): OrderRecord {
  const payload = (raw.prepared_cj_payload || {}) as Record<string, any>;
  const pricingMeta = (payload._auggieMeta || {}) as Record<string, any>;
  return {
    ...raw,
    product_image: raw.product_image ?? pricingMeta.product_image ?? null,
    usd_display_price: raw.usd_display_price ?? pricingMeta.usd_display_price ?? null,
    original_usd_price: raw.original_usd_price ?? pricingMeta.original_usd_price ?? null,
    ngn_payment_amount: raw.ngn_payment_amount ?? pricingMeta.ngn_payment_amount ?? null,
    cj_product_id: raw.cj_product_id ?? pricingMeta.cj_product_id ?? null,
    supplier_shipping_cost_usd:
      raw.supplier_shipping_cost_usd ?? pricingMeta.supplier_shipping_cost_usd ?? null,
    cj_payment_status:
      raw.cj_payment_status ??
      pricingMeta.cj_payment_status ??
      (raw.cj_order_status === 'PAID'
        ? 'supplier_payment_confirmed'
        : raw.cj_order_id
          ? 'awaiting_supplier_payment'
          : 'not_dispatched'),
    cj_payment_error: raw.cj_payment_error ?? pricingMeta.cj_payment_error ?? null,
    cj_paid_at: raw.cj_paid_at ?? pricingMeta.cj_paid_at ?? null,
    notified_order_confirmed_at:
      raw.notified_order_confirmed_at ?? pricingMeta.notified_order_confirmed_at ?? null,
    notified_processing_at:
      raw.notified_processing_at ?? pricingMeta.notified_processing_at ?? null,
    notified_shipped_at:
      raw.notified_shipped_at ?? pricingMeta.notified_shipped_at ?? null,
    notified_delivered_at:
      raw.notified_delivered_at ?? pricingMeta.notified_delivered_at ?? null,
    notified_problem_at:
      raw.notified_problem_at ?? pricingMeta.notified_problem_at ?? null,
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
      // Fallback gracefully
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
    next.ngnPaymentAmount >= 0
      ? Math.round(next.ngnPaymentAmount)
      : typeof ngnFromCurrencies === 'number' &&
          Number.isFinite(ngnFromCurrencies) &&
          ngnFromCurrencies > 0
        ? Math.round(ngnFromCurrencies)
        : current.ngnPaymentAmount;

  const nextNgnConfirmed =
    typeof next.ngnChargeConfirmed === 'boolean'
      ? next.ngnChargeConfirmed && nextNgnAmount > 0
      : Boolean(current.ngnChargeConfirmed) && nextNgnAmount > 0;

  const sanitizedCurrencies =
    (Array.isArray(next.currencies) && next.currencies.length > 0
      ? next.currencies
      : current.currencies
    ).map((c) => {
      const fallback = current.currencies.find((cur) => cur.code === c.code) || c;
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
      if (c.code === 'NGN') custom = nextNgnConfirmed && nextNgnAmount > 0 ? nextNgnAmount : null;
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
    pricingVersion: 3,
    displayPriceUsd: nextDisplayUsd,
    originalDisplayPriceUsd: nextOriginalUsd,
    ngnPaymentAmount: nextNgnAmount,
    ngnChargeConfirmed: nextNgnConfirmed,
    baseSellingPriceUsd: nextDisplayUsd,
    defaultCurrency: 'USD',
    autoSyncNgnFromFx:
      typeof next.autoSyncNgnFromFx === 'boolean'
        ? next.autoSyncNgnFromFx
        : current.autoSyncNgnFromFx,
    fxSource: next.fxSource || current.fxSource || 'manual',
    fxLastSyncedAt:
      next.fxLastSyncedAt !== undefined ? next.fxLastSyncedAt : current.fxLastSyncedAt,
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
    paystackLocalFeePercent:
      typeof next.paystackLocalFeePercent === 'number' &&
      Number.isFinite(next.paystackLocalFeePercent) &&
      next.paystackLocalFeePercent >= 0
        ? Number(next.paystackLocalFeePercent.toFixed(2))
        : current.paystackLocalFeePercent,
    paystackLocalFeeFixedNgn:
      typeof next.paystackLocalFeeFixedNgn === 'number' &&
      Number.isFinite(next.paystackLocalFeeFixedNgn) &&
      next.paystackLocalFeeFixedNgn >= 0
        ? Math.round(next.paystackLocalFeeFixedNgn)
        : current.paystackLocalFeeFixedNgn,
    paystackLocalFeeCapNgn:
      typeof next.paystackLocalFeeCapNgn === 'number' &&
      Number.isFinite(next.paystackLocalFeeCapNgn) &&
      next.paystackLocalFeeCapNgn >= 0
        ? Math.round(next.paystackLocalFeeCapNgn)
        : current.paystackLocalFeeCapNgn,
    paystackLocalFeeWaiverThresholdNgn:
      typeof next.paystackLocalFeeWaiverThresholdNgn === 'number' &&
      Number.isFinite(next.paystackLocalFeeWaiverThresholdNgn) &&
      next.paystackLocalFeeWaiverThresholdNgn >= 0
        ? Math.round(next.paystackLocalFeeWaiverThresholdNgn)
        : current.paystackLocalFeeWaiverThresholdNgn,
    paystackIntlFeePercent:
      typeof next.paystackIntlFeePercent === 'number' &&
      Number.isFinite(next.paystackIntlFeePercent) &&
      next.paystackIntlFeePercent >= 0
        ? Number(next.paystackIntlFeePercent.toFixed(2))
        : current.paystackIntlFeePercent,
    paystackIntlFeeFixedNgn:
      typeof next.paystackIntlFeeFixedNgn === 'number' &&
      Number.isFinite(next.paystackIntlFeeFixedNgn) &&
      next.paystackIntlFeeFixedNgn >= 0
        ? Math.round(next.paystackIntlFeeFixedNgn)
        : current.paystackIntlFeeFixedNgn,
    fxConversionFeePercent:
      typeof next.fxConversionFeePercent === 'number' &&
      Number.isFinite(next.fxConversionFeePercent) &&
      next.fxConversionFeePercent >= 0
        ? Number(next.fxConversionFeePercent.toFixed(2))
        : current.fxConversionFeePercent,
    otherBusinessExpenseUsd:
      typeof next.otherBusinessExpenseUsd === 'number' &&
      Number.isFinite(next.otherBusinessExpenseUsd) &&
      next.otherBusinessExpenseUsd >= 0
        ? Number(next.otherBusinessExpenseUsd.toFixed(2))
        : current.otherBusinessExpenseUsd,
    otherBusinessExpenseLabel:
      typeof next.otherBusinessExpenseLabel === 'string' && next.otherBusinessExpenseLabel.trim()
        ? next.otherBusinessExpenseLabel.trim().slice(0, 60)
        : current.otherBusinessExpenseLabel,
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

  const sb = getSupabaseAdmin();
  if (sb) {
    const { error } = await sb.from('store_settings').upsert({
      key: 'pricing_config',
      value: merged,
      updated_at: merged.updatedAt,
    });
    if (error) {
      const friendly = formatSupabaseErrorMessage(
        error.message,
        'Failed saving pricing configuration to Supabase'
      );
      console.error('[Store] Supabase store_settings upsert error:', friendly);
      throw new Error(friendly);
    }
  }

  const state = loadLocalState();
  state.pricing = merged;
  saveLocalState(state);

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
      // Fallback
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
        return hydrateOrderRecord(data as OrderRecord);
      }
    } catch {
      // Fallback
    }
  }

  const local = loadLocalState().orders.find((o) => o.payment_reference === cleanRef);
  return local ? hydrateOrderRecord(local) : null;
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
        return hydrateOrderRecord(data as OrderRecord);
      }
    } catch {
      // Fallback
    }
  }

  const local = loadLocalState().orders.find((o) => o.idempotency_key === cleanKey);
  return local ? hydrateOrderRecord(local) : null;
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
    const { error } = await sb.from('store_settings').upsert({
      key: `paystack_session_${session.reference}`,
      value: session,
      updated_at: session.updatedAt,
    });
    if (error) {
      if (isSupabaseAuthErrorMessage(error.message)) {
        const friendly = formatSupabaseErrorMessage(error.message);
        console.error('[Store] Supabase pending session upsert auth error:', friendly);
        throw new Error(friendly);
      }
      console.warn('[Store] Supabase pending session upsert notice:', error.message);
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

  const state = loadLocalState();
  const idx = state.paymentTransactions.findIndex(
    (p) => p.payment_reference === record.payment_reference
  );
  if (idx >= 0) {
    state.paymentTransactions[idx] = record;
  } else {
    state.paymentTransactions.unshift(record);
  }
  state.paymentTransactions = state.paymentTransactions.slice(0, 200);
  saveLocalState(state);

  const sb = getSupabaseAdmin();
  if (!sb) return false;

  let synced = false;
  const { error } = await sb
    .from('payment_transactions')
    .upsert(record, { onConflict: 'payment_reference' });
  if (!error) {
    synced = true;
  } else if (isSupabaseAuthErrorMessage(error.message)) {
    const friendly = formatSupabaseErrorMessage(error.message);
    console.error('[Store] Supabase payment_transactions auth error:', friendly);
    throw new Error(friendly);
  }

  const { error: mirrorErr } = await sb.from('store_settings').upsert({
    key: `paystack_payment_${record.payment_reference}`,
    value: record,
    updated_at: record.updated_at,
  });
  if (!mirrorErr) {
    synced = true;
  } else if (isSupabaseAuthErrorMessage(mirrorErr.message)) {
    const friendly = formatSupabaseErrorMessage(mirrorErr.message);
    console.error('[Store] Supabase store_settings payment mirror auth error:', friendly);
    throw new Error(friendly);
  }

  return synced;
}

export async function listPaymentTransactionsAdmin(limit = 100): Promise<PaymentTransactionRecord[]> {
  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('payment_transactions')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(limit);
      if (!error && Array.isArray(data)) {
        return data as PaymentTransactionRecord[];
      }
    } catch {
      // Fallback to store_settings mirror
    }
    try {
      const { data, error } = await sb
        .from('store_settings')
        .select('value')
        .like('key', 'paystack_payment_%')
        .order('updated_at', { ascending: false })
        .limit(limit);
      if (!error && Array.isArray(data) && data.length > 0) {
        return data.map((row: any) => row.value as PaymentTransactionRecord);
      }
    } catch {
      // Fallback local
    }
  }
  return loadLocalState().paymentTransactions.slice(0, limit);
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

function attachOrderMetaToCjPayload(record: OrderRecord): Record<string, unknown> {
  const base =
    record.prepared_cj_payload && typeof record.prepared_cj_payload === 'object'
      ? { ...record.prepared_cj_payload }
      : {};
  base._auggieMeta = {
    product_image: record.product_image ?? null,
    usd_display_price: record.usd_display_price ?? null,
    original_usd_price: record.original_usd_price ?? null,
    ngn_payment_amount: record.ngn_payment_amount ?? null,
    cj_product_id: record.cj_product_id ?? null,
    supplier_shipping_cost_usd: record.supplier_shipping_cost_usd ?? null,
    cj_payment_status: record.cj_payment_status ?? 'not_dispatched',
    cj_payment_error: record.cj_payment_error ?? null,
    cj_paid_at: record.cj_paid_at ?? null,
    notified_order_confirmed_at: record.notified_order_confirmed_at ?? null,
    notified_processing_at: record.notified_processing_at ?? null,
    notified_shipped_at: record.notified_shipped_at ?? null,
    notified_delivered_at: record.notified_delivered_at ?? null,
    notified_problem_at: record.notified_problem_at ?? null,
  };
  return base;
}

export async function createOrGetIdempotentOrder(record: OrderRecord): Promise<{
  order: OrderRecord;
  deduplicated: boolean;
  supabaseSynced: boolean;
}> {
  const state = loadLocalState();
  const enrichedRecord: OrderRecord = {
    ...record,
    prepared_cj_payload: attachOrderMetaToCjPayload(record),
  };

  let supabaseSynced = false;
  let storedFromSb: OrderRecord | null = null;
  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      if (enrichedRecord.payment_reference) {
        const { data: existingPaySb, error: payLookupErr } = await sb
          .from('orders')
          .select('*')
          .eq('payment_reference', enrichedRecord.payment_reference)
          .maybeSingle();
        if (payLookupErr && isSupabaseAuthErrorMessage(payLookupErr.message)) {
          throw new Error(formatSupabaseErrorMessage(payLookupErr.message));
        }
        if (!payLookupErr && existingPaySb) {
          return {
            order: hydrateOrderRecord(existingPaySb as OrderRecord),
            deduplicated: true,
            supabaseSynced: true,
          };
        }
      }

      if (enrichedRecord.idempotency_key) {
        const { data: existingSb, error: lookupErr } = await sb
          .from('orders')
          .select('*')
          .eq('idempotency_key', enrichedRecord.idempotency_key)
          .maybeSingle();
        if (lookupErr && isSupabaseAuthErrorMessage(lookupErr.message)) {
          throw new Error(formatSupabaseErrorMessage(lookupErr.message));
        }
        if (!lookupErr && existingSb) {
          return {
            order: hydrateOrderRecord(existingSb as OrderRecord),
            deduplicated: true,
            supabaseSynced: true,
          };
        }
      }

      const payloadToInsert: Record<string, unknown> = { ...enrichedRecord };
      for (let attempt = 0; attempt < 24; attempt++) {
        const { data, error } = await sb.from('orders').insert([payloadToInsert]).select('*').maybeSingle();
        if (!error) {
          supabaseSynced = true;
          if (data) storedFromSb = hydrateOrderRecord(data as OrderRecord);
          break;
        }
        if (isSupabaseAuthErrorMessage(error.message) || /row-level security/i.test(error.message)) {
          const friendly = formatSupabaseErrorMessage(error.message, 'Failed saving order to Supabase');
          console.error('[Store] Supabase orders insert auth error:', friendly);
          throw new Error(friendly);
        }
        if ((error as any)?.code === '23505' || /duplicate key/i.test(error.message)) {
          if (enrichedRecord.payment_reference) {
            const { data: racedPay } = await sb
              .from('orders')
              .select('*')
              .eq('payment_reference', enrichedRecord.payment_reference)
              .maybeSingle();
            if (racedPay) {
              return {
                order: hydrateOrderRecord(racedPay as OrderRecord),
                deduplicated: true,
                supabaseSynced: true,
              };
            }
          }
          if (enrichedRecord.idempotency_key) {
            const { data: racedIdem } = await sb
              .from('orders')
              .select('*')
              .eq('idempotency_key', enrichedRecord.idempotency_key)
              .maybeSingle();
            if (racedIdem) {
              return {
                order: hydrateOrderRecord(racedIdem as OrderRecord),
                deduplicated: true,
                supabaseSynced: true,
              };
            }
          }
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
        throw new Error(formatSupabaseErrorMessage(error.message, 'Failed saving order to Supabase'));
      }
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      if (msg.includes('schema cache') || msg.includes('does not exist') || msg.includes('Could not find the table')) {
        console.warn('[Store] Supabase orders fallback notice:', msg);
      } else {
        throw err;
      }
    }
  } else {
    if (enrichedRecord.payment_reference) {
      const existingByPayRef = state.orders.find(
        (o) => o.payment_reference === enrichedRecord.payment_reference
      );
      if (existingByPayRef) {
        return { order: hydrateOrderRecord(existingByPayRef), deduplicated: true, supabaseSynced: false };
      }
    }

    if (enrichedRecord.idempotency_key) {
      const existingLocal = state.orders.find((o) => o.idempotency_key === enrichedRecord.idempotency_key);
      if (existingLocal) {
        return { order: hydrateOrderRecord(existingLocal), deduplicated: true, supabaseSynced: false };
      }
    }
  }

  const finalOrder = storedFromSb ? hydrateOrderRecord({ ...enrichedRecord, ...storedFromSb }) : hydrateOrderRecord(enrichedRecord);
  const existingIdx = state.orders.findIndex((o) => o.order_ref === finalOrder.order_ref);
  if (existingIdx >= 0) {
    state.orders[existingIdx] = finalOrder;
  } else {
    state.orders.unshift(finalOrder);
  }
  saveLocalState(state);
  return { order: finalOrder, deduplicated: false, supabaseSynced };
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
      return hydrateOrderRecord(data as OrderRecord);
    }
  }

  const local = loadLocalState().orders.find((o) => o.order_ref.toUpperCase() === cleanRef);
  return local ? hydrateOrderRecord(local) : null;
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
      return hydrateOrderRecord(data as OrderRecord);
    }
  }

  const local = loadLocalState().orders.find((o) => o.cj_order_id === cleanId);
  return local ? hydrateOrderRecord(local) : null;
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
      return data.map((row) => hydrateOrderRecord(row as OrderRecord));
    }
  }
  return state.orders.map(hydrateOrderRecord);
}

export async function updateOrderRecord(orderRef: string, patch: Partial<OrderRecord>): Promise<OrderRecord | null> {
  const cleanRef = orderRef.trim().toUpperCase();
  const updatedAt = new Date().toISOString();

  const existingOrder = await getOrderByRef(cleanRef);
  const nextCombined: Partial<OrderRecord> = existingOrder
    ? { ...existingOrder, ...patch, updated_at: updatedAt }
    : { ...patch, updated_at: updatedAt };

  const enrichedPayload = existingOrder
    ? attachOrderMetaToCjPayload(nextCombined as OrderRecord)
    : undefined;

  const state = loadLocalState();
  const idx = state.orders.findIndex((o) => o.order_ref.toUpperCase() === cleanRef);
  let merged: OrderRecord | null = null;
  if (idx >= 0) {
    merged = hydrateOrderRecord({
      ...state.orders[idx],
      ...patch,
      ...(enrichedPayload ? { prepared_cj_payload: enrichedPayload } : {}),
      updated_at: updatedAt,
    });
    state.orders[idx] = merged;
    saveLocalState(state);
  } else if (existingOrder) {
    merged = hydrateOrderRecord({
      ...existingOrder,
      ...patch,
      ...(enrichedPayload ? { prepared_cj_payload: enrichedPayload } : {}),
      updated_at: updatedAt,
    });
    state.orders.unshift(merged);
    saveLocalState(state);
  }

  const sb = getSupabaseAdmin();
  if (sb) {
    const updatePayload: Record<string, unknown> = {
      ...patch,
      ...(enrichedPayload ? { prepared_cj_payload: enrichedPayload } : {}),
      updated_at: updatedAt,
    };
    for (let attempt = 0; attempt < 24; attempt++) {
      const { data, error } = await sb
        .from('orders')
        .update(updatePayload)
        .ilike('order_ref', cleanRef)
        .select('*')
        .maybeSingle();
      if (!error && data) {
        const hydrated = hydrateOrderRecord(data as OrderRecord);
        const s2 = loadLocalState();
        const i2 = s2.orders.findIndex((o) => o.order_ref.toUpperCase() === cleanRef);
        if (i2 >= 0) {
          s2.orders[i2] = hydrated;
          saveLocalState(s2);
        }
        return hydrated;
      }
      if (error) {
        if (isSupabaseAuthErrorMessage(error.message) || /row-level security/i.test(error.message)) {
          const friendly = formatSupabaseErrorMessage(error.message, 'Failed updating order in Supabase');
          console.error('[Store] Supabase orders update auth error:', friendly);
          throw new Error(friendly);
        }
        const missingCol = extractMissingColumnName(error.message);
        if (missingCol && Object.prototype.hasOwnProperty.call(updatePayload, missingCol)) {
          delete updatePayload[missingCol];
          if (Object.keys(updatePayload).length === 0) break;
          continue;
        }
        console.error('[Store] Supabase orders update warning:', error.message);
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
      const { data, error } = await sb
        .from('order_notifications')
        .select('id, status')
        .ilike('order_ref', cleanRef)
        .eq('event_type', eventType)
        .eq('status', 'sent')
        .limit(1)
        .maybeSingle();
      if (!error && data) return true;
    } catch {
      // ignore
    }
  }

  return false;
}

export async function recordNotificationLog(entry: NotificationLogRecord): Promise<void> {
  const normalizedEntry: NotificationLogRecord = {
    ...entry,
    order_ref: entry.order_ref.trim().toUpperCase(),
  };

  const state = loadLocalState();
  const existingIdx = state.notifications.findIndex(
    (n) =>
      n.order_ref.toUpperCase() === normalizedEntry.order_ref &&
      n.event_type === normalizedEntry.event_type
  );
  if (existingIdx >= 0) {
    state.notifications[existingIdx] = normalizedEntry;
  } else {
    state.notifications.unshift(normalizedEntry);
  }
  saveLocalState(state);

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      const { error } = await sb
        .from('order_notifications')
        .upsert(normalizedEntry, { onConflict: 'order_ref,event_type' });
      if (error) {
        console.warn('[Store] Supabase notification log warning:', error.message);
      }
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
        .limit(200);
      if (!error && Array.isArray(data)) {
        return data as NotificationLogRecord[];
      }
    } catch {
      // fallback
    }
  }
  return loadLocalState().notifications;
}

// ------------------------------------------------------------------
// Persistent Admin Notifications (Table + Store Settings Mirror + Local)
// ------------------------------------------------------------------

export async function createAdminNotification(input: {
  notificationKey: string;
  eventType: AdminNotificationEventType;
  severity: 'info' | 'success' | 'warning' | 'error';
  orderRef?: string | null;
  title: string;
  message: string;
  metadata?: Record<string, unknown> | null;
}): Promise<{ created: boolean; notification: AdminNotificationRecord }> {
  const now = new Date().toISOString();
  const cleanKey = input.notificationKey.trim();

  const record: AdminNotificationRecord = {
    id: crypto.randomUUID(),
    notification_key: cleanKey,
    event_type: input.eventType,
    severity: input.severity,
    order_ref: input.orderRef ? input.orderRef.trim().toUpperCase() : null,
    title: input.title,
    message: input.message,
    metadata: input.metadata || {},
    is_read: false,
    read_at: null,
    created_at: now,
  };

  const state = loadLocalState();
  const existingLocal = state.adminNotifications.find((n) => n.notification_key === cleanKey);
  if (existingLocal) {
    return { created: false, notification: existingLocal };
  }
  state.adminNotifications.unshift(record);
  state.adminNotifications = state.adminNotifications.slice(0, 150);
  saveLocalState(state);

  const sb = getSupabaseAdmin();
  if (sb) {
    let tableStored = false;
    try {
      const { data: existingSb, error: lookupErr } = await sb
        .from('admin_notifications')
        .select('*')
        .eq('notification_key', cleanKey)
        .maybeSingle();
      if (!lookupErr && existingSb) {
        return { created: false, notification: existingSb as AdminNotificationRecord };
      }

      const { data: inserted, error: insertErr } = await sb
        .from('admin_notifications')
        .insert([
          {
            notification_key: record.notification_key,
            event_type: record.event_type,
            severity: record.severity,
            order_ref: record.order_ref,
            title: record.title,
            message: record.message,
            metadata: record.metadata,
            is_read: false,
            created_at: record.created_at,
          },
        ])
        .select('*')
        .maybeSingle();

      if (!insertErr && inserted) {
        tableStored = true;
        return { created: true, notification: inserted as AdminNotificationRecord };
      }
    } catch {
      // admin_notifications table may not be migrated yet; fall through to store_settings mirror
    }

    if (!tableStored) {
      try {
        const { data: mirrorRow } = await sb
          .from('store_settings')
          .select('value')
          .eq('key', 'admin_alert_feed')
          .maybeSingle();
        const existingFeed: AdminNotificationRecord[] = Array.isArray((mirrorRow?.value as any)?.items)
          ? (mirrorRow?.value as any).items
          : [];
        if (existingFeed.some((item) => item.notification_key === cleanKey)) {
          const found = existingFeed.find((item) => item.notification_key === cleanKey)!;
          return { created: false, notification: found };
        }
        const nextFeed = [record, ...existingFeed].slice(0, 150);
        await sb.from('store_settings').upsert({
          key: 'admin_alert_feed',
          value: { items: nextFeed },
          updated_at: now,
        });
      } catch {
        // Ignore mirror warning
      }
    }
  }

  return { created: true, notification: record };
}

export async function listAdminNotifications(limit = 80): Promise<AdminNotificationRecord[]> {
  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      const { data, error } = await sb
        .from('admin_notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (!error && Array.isArray(data)) {
        return data as AdminNotificationRecord[];
      }
    } catch {
      // Fallback to store_settings mirror
    }

    try {
      const { data, error } = await sb
        .from('store_settings')
        .select('value')
        .eq('key', 'admin_alert_feed')
        .maybeSingle();
      if (!error && Array.isArray((data?.value as any)?.items)) {
        return ((data?.value as any).items as AdminNotificationRecord[]).slice(0, limit);
      }
    } catch {
      // Fallback to local
    }
  }

  return loadLocalState().adminNotifications.slice(0, limit);
}

export async function markAdminNotificationRead(
  notificationId?: string,
  markAll = false
): Promise<AdminNotificationRecord[]> {
  const now = new Date().toISOString();
  const state = loadLocalState();
  state.adminNotifications = state.adminNotifications.map((n) => {
    if (markAll || (notificationId && (n.id === notificationId || n.notification_key === notificationId))) {
      return { ...n, is_read: true, read_at: n.read_at || now };
    }
    return n;
  });
  saveLocalState(state);

  const sb = getSupabaseAdmin();
  if (sb) {
    try {
      if (markAll) {
        await sb
          .from('admin_notifications')
          .update({ is_read: true, read_at: now })
          .eq('is_read', false);
      } else if (notificationId) {
        await sb
          .from('admin_notifications')
          .update({ is_read: true, read_at: now })
          .eq('id', notificationId);
      }
    } catch {
      // ignore if table pending
    }

    try {
      const { data } = await sb
        .from('store_settings')
        .select('value')
        .eq('key', 'admin_alert_feed')
        .maybeSingle();
      if (Array.isArray((data?.value as any)?.items)) {
        const updatedItems = ((data?.value as any).items as AdminNotificationRecord[]).map((n) =>
          markAll || (notificationId && (n.id === notificationId || n.notification_key === notificationId))
            ? { ...n, is_read: true, read_at: n.read_at || now }
            : n
        );
        await sb.from('store_settings').upsert({
          key: 'admin_alert_feed',
          value: { items: updatedItems },
          updated_at: now,
        });
      }
    } catch {
      // ignore
    }
  }

  return listAdminNotifications();
}
