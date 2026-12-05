import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/**
 * CJdropshipping API v2.0 Client & Token Manager
 *
 * Handles server-side authentication with CJ_API_KEY, token & openId caching,
 * catalog & variant lookup, inventory queries, freight estimation (including Nigeria),
 * order creation/detail/tracking queries, and HMAC webhook signature verification.
 */

export const DEFAULT_CJ_PRODUCT_SKU = 'CJCD167028701AZ';

function cleanCjEnv(name: string): string {
  return (process.env[name] || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[\r\n]+/g, '')
    .trim();
}

export function getTargetCjProductSku(): string {
  const raw = cleanCjEnv('CJ_PRODUCT_SKU');
  return raw && raw !== 'CJ_PRODUCT_SKU' ? raw : DEFAULT_CJ_PRODUCT_SKU;
}

export const TARGET_CJ_PRODUCT_SKU = getTargetCjProductSku();

interface CJAuthResponse {
  code: number;
  result: boolean;
  message: string;
  data?: {
    openId: number;
    accessToken: string;
    accessTokenExpiryDate: string;
    refreshToken: string;
    refreshTokenExpiryDate: string;
    createDate: string;
  };
}

export interface CJVariantAdmin {
  vid: string;
  sku: string;
  name: string;
  variantKey: string;
  image: string;
  supplierPriceUsd: number;
  stock: number;
  inStock: boolean;
  weightGrams?: number;
}

export interface CJVariantPublic {
  optionId: string;
  name: string;
  variantKey: string;
  image: string;
  stock: number;
  inStock: boolean;
}

export interface CJProductAdmin {
  pid: string;
  sku: string;
  name: string;
  description: string;
  images: string[];
  supplierBasePriceUsd: number;
  totalStock: number;
  variants: CJVariantAdmin[];
  specs: { label: string; value: string }[];
  lastSyncedAt: string;
}

export interface CJProductPublic {
  name: string;
  description: string;
  images: string[];
  totalStock: number;
  variants: CJVariantPublic[];
  specs: { label: string; value: string }[];
  lastSyncedAt: string;
}

export interface CJFreightOptionAdmin {
  logisticName: string;
  logisticPriceUsd: number;
  logisticAging: string;
}

export interface CJCreateOrderParams {
  orderNumber: string;
  receiverName: string;
  shippingCustomerName?: string;
  shippingPhone: string;
  shippingAddress: string;
  shippingCity: string;
  shippingProvince: string;
  shippingCountryCode: string;
  shippingCountry?: string;
  fromCountryCode?: string;
  logisticName?: string;
  shippingZip: string;
  email?: string;
  houseNumber?: string;
  productName: string;
  quantity: number;
  unitPrice: number; // Supplier USD price
  vid: string; // Valid CJ variant ID (required)
  sku?: string;
  payType?: number;
}

export interface CJCreateOrderResult {
  success: boolean;
  cjOrderId?: string;
  orderNumber: string;
  message?: string;
  data?: any;
  raw?: any;
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeImageUrl(url: unknown): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('http://')) return `https://${trimmed.slice(7)}`;
  return '';
}

function parseImageList(raw: unknown): string[] {
  const urls: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const normalized = normalizeImageUrl(item);
      if (normalized && !urls.includes(normalized)) urls.push(normalized);
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const normalized = normalizeImageUrl(item);
          if (normalized && !urls.includes(normalized)) urls.push(normalized);
        }
      } else {
        const normalized = normalizeImageUrl(raw);
        if (normalized) urls.push(normalized);
      }
    } catch {
      for (const part of raw.split(',')) {
        const normalized = normalizeImageUrl(part);
        if (normalized && !urls.includes(normalized)) urls.push(normalized);
      }
    }
  }
  return urls;
}

function parsePriceNumber(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    // CJ sometimes returns range strings like "15.77 -- 18.20"; pick the lowest base price cleanly
    const match = val.match(/\d+(?:\.\d+)?/);
    if (match) {
      const n = Number(match[0]);
      if (Number.isFinite(n)) return n;
    }
  }
  return 0;
}

const TOKEN_CACHE_FILE = path.join('/tmp', 'auggie_cj_token_cache.json');
const PRODUCT_CACHE_FILE = path.join('/tmp', 'auggie_cj_product_cache.json');
const CJ_REQUEST_TIMEOUT_MS = 12000;

class CJTokenManager {
  private accessToken: string | null = null;
  private tokenExpiry: number | null = null;
  private openId: string | null = null;
  private isFetchingToken: Promise<string> | null = null;
  private lastCjCallAt = 0;
  private cjQueue: Promise<unknown> = Promise.resolve();

  private productCache: Map<string, { data: CJProductAdmin; expiresAt: number }> = new Map();
  private freightCache: Map<string, { data: CJFreightOptionAdmin[]; expiresAt: number }> = new Map();

  public hasApiKey(): boolean {
    return Boolean(cleanCjEnv('CJ_API_KEY'));
  }

  public getConfiguredPayType(): 2 | 3 {
    return Number(cleanCjEnv('CJ_PAY_TYPE')) === 2 ? 2 : 3;
  }

  public getOpenId(): string | null {
    return this.openId || cleanCjEnv('CJ_OPEN_ID') || null;
  }

  public async getOpenIdAsync(): Promise<string | null> {
    const explicit = cleanCjEnv('CJ_OPEN_ID');
    if (explicit) return explicit;
    if (this.openId) return this.openId;

    const apiKey = cleanCjEnv('CJ_API_KEY');
    if (apiKey) {
      const hash = this.getApiKeyHash(apiKey);
      if (this.loadPersistedToken(hash) && this.openId) {
        return this.openId;
      }
      try {
        await this.getAccessToken();
        if (this.openId) return this.openId;
      } catch (err) {
        console.warn('[CJ Client] Failed obtaining openId via getAccessToken:', err);
      }
    }
    return null;
  }

  private invalidateCachedToken(): void {
    this.accessToken = null;
    this.tokenExpiry = null;
    try {
      if (fs.existsSync(TOKEN_CACHE_FILE)) {
        fs.unlinkSync(TOKEN_CACHE_FILE);
      }
    } catch {
      // Ignore cache cleanup failure
    }
  }

  private getApiKeyHash(apiKey: string): string {
    return crypto.createHash('sha256').update(apiKey.trim()).digest('hex').slice(0, 16);
  }

  private loadPersistedToken(apiKeyHash: string): boolean {
    try {
      if (!fs.existsSync(TOKEN_CACHE_FILE)) return false;
      const parsed = JSON.parse(fs.readFileSync(TOKEN_CACHE_FILE, 'utf8'));
      if (
        parsed?.apiKeyHash === apiKeyHash &&
        typeof parsed?.accessToken === 'string' &&
        typeof parsed?.tokenExpiry === 'number' &&
        Date.now() < parsed.tokenExpiry - 300000
      ) {
        this.accessToken = parsed.accessToken;
        this.tokenExpiry = parsed.tokenExpiry;
        this.openId = parsed.openId ? String(parsed.openId) : this.openId;
        return true;
      }
    } catch {
      // Ignore corrupt cache file
    }
    return false;
  }

  private savePersistedToken(apiKeyHash: string): void {
    try {
      fs.writeFileSync(
        TOKEN_CACHE_FILE,
        JSON.stringify({
          apiKeyHash,
          accessToken: this.accessToken,
          tokenExpiry: this.tokenExpiry,
          openId: this.openId,
        }),
        'utf8'
      );
    } catch {
      // Ignore ephemeral write failure
    }
  }

  private isExpiredTokenResponse(status: number, json: any): boolean {
    const code = Number(json?.code);
    const msg = String(json?.message || '');
    return (
      status === 401 ||
      [1600001, 1600002, 1600003].includes(code) ||
      /access\s*token.*(expired|invalid)/i.test(msg)
    );
  }

  private async cjFetchJson(url: string, init: RequestInit): Promise<any> {
    const task = async (): Promise<any> => {
      const executeOnce = async (): Promise<{ status: number; ok: boolean; json: any }> => {
        const waitMs = Math.max(0, 1100 - (Date.now() - this.lastCjCallAt));
        if (waitMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }
        this.lastCjCallAt = Date.now();
        let res: globalThis.Response;
        try {
          res = await fetch(url, {
            ...init,
            signal: init.signal || AbortSignal.timeout(CJ_REQUEST_TIMEOUT_MS),
          });
        } catch (err: any) {
          if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
            throw new Error('CJdropshipping API request timed out.');
          }
          throw err;
        }
        const text = await res.text();
        let json: any = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = null;
        }
        return { status: res.status, ok: res.ok, json };
      };

      let attempt = await executeOnce();
      if (attempt.status === 429 || attempt.json?.code === 1600200) {
        await new Promise((resolve) => setTimeout(resolve, 1300));
        attempt = await executeOnce();
      }
      const isAuthEndpoint = url.includes('/authentication/');
      if (!isAuthEndpoint && this.isExpiredTokenResponse(attempt.status, attempt.json)) {
        this.invalidateCachedToken();
      }
      if (!attempt.ok && !attempt.json) {
        const httpErr: any = new Error(`CJ API HTTP error: ${attempt.status}`);
        httpErr.status = attempt.status;
        throw httpErr;
      }
      return attempt.json;
    };

    const next = this.cjQueue.then(task, task);
    this.cjQueue = next.catch(() => undefined);
    return next;
  }

  private async cjAuthorizedFetchJson(
    url: string,
    init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }
  ): Promise<any> {
    let token = await this.getAccessToken(false);
    const runWithToken = (activeToken: string) =>
      this.cjFetchJson(url, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(init.headers || {}),
          'CJ-Access-Token': activeToken,
        },
      });

    try {
      const json = await runWithToken(token);
      if (this.isExpiredTokenResponse(200, json)) {
        this.invalidateCachedToken();
        token = await this.getAccessToken(true);
        return await runWithToken(token);
      }
      return json;
    } catch (err: any) {
      if (err?.status === 401) {
        this.invalidateCachedToken();
        token = await this.getAccessToken(true);
        return await runWithToken(token);
      }
      throw err;
    }
  }

  public async getAccessToken(forceRefresh = false): Promise<string> {
    const apiKey = cleanCjEnv('CJ_API_KEY');
    if (!apiKey) {
      throw new Error('CJ_API_KEY environment variable is not configured.');
    }

    if (forceRefresh) {
      this.invalidateCachedToken();
    }

    const apiKeyHash = this.getApiKeyHash(apiKey);
    const now = Date.now();
    if (!forceRefresh && this.accessToken && this.tokenExpiry && now < this.tokenExpiry - 300000) {
      return this.accessToken;
    }

    if (!forceRefresh && this.loadPersistedToken(apiKeyHash) && this.accessToken) {
      return this.accessToken;
    }

    if (this.isFetchingToken) {
      return this.isFetchingToken;
    }

    this.isFetchingToken = (async () => {
      try {
        console.log('[CJ Client] Requesting new access token from CJ API...');
        const data = (await this.cjFetchJson(
          'https://developers.cjdropshipping.com/api2.0/v1/authentication/getAccessToken',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ apiKey }),
          }
        )) as CJAuthResponse;

        if (!data || data.code !== 200 || !data.result || !data.data?.accessToken) {
          throw new Error(data?.message || 'Failed to authenticate with CJdropshipping API');
        }

        this.accessToken = data.data.accessToken;
        if (data.data.openId !== undefined && data.data.openId !== null) {
          this.openId = String(data.data.openId);
        }
        this.tokenExpiry = data.data.accessTokenExpiryDate
          ? new Date(data.data.accessTokenExpiryDate).getTime()
          : now + 180 * 24 * 60 * 60 * 1000;

        this.savePersistedToken(apiKeyHash);
        console.log('[CJ Client] Successfully authenticated with CJdropshipping API.');
        return this.accessToken;
      } finally {
        this.isFetchingToken = null;
      }
    })();

    return this.isFetchingToken;
  }

  /**
   * Verify official CJ Webhook HMAC-SHA256 signature (openId secret + Base64)
   * or fallback custom shared token header when CJ_WEBHOOK_SECRET is configured.
   */
  public verifyWebhookSignature(rawBody: Buffer, signHeader?: string, customSecretHeader?: string): {
    valid: boolean;
    reason?: string;
  } {
    const customSecret = cleanCjEnv('CJ_WEBHOOK_SECRET');
    if (customSecret && customSecretHeader) {
      const expected = Buffer.from(customSecret, 'utf8');
      const provided = Buffer.from(customSecretHeader.trim(), 'utf8');
      if (expected.length === provided.length && crypto.timingSafeEqual(expected, provided)) {
        return { valid: true };
      }
      if (!signHeader) {
        return { valid: false, reason: 'Invalid CJ webhook secret header' };
      }
    }

    const openId = this.getOpenId();
    if (signHeader && openId) {
      const computed = crypto.createHmac('sha256', openId).update(rawBody).digest('base64');
      const a = Buffer.from(computed, 'utf8');
      const b = Buffer.from(signHeader.trim(), 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return { valid: true };
      }
      return { valid: false, reason: 'Invalid CJ webhook signature' };
    }

    if (signHeader && !openId) {
      return { valid: false, reason: 'Cannot verify CJ signature before CJ openId is initialized' };
    }

    if (customSecret && !customSecretHeader && !signHeader) {
      return { valid: false, reason: 'Missing webhook authorization signature' };
    }

    return {
      valid: false,
      reason: 'Unauthorized webhook: valid CJ HMAC signature or CJ_WEBHOOK_SECRET header is required',
    };
  }

  /**
   * Asynchronous webhook signature verification that resolves CJ openId from cache or CJ API
   * before checking the HMAC-SHA256 signature.
   */
  public async verifyWebhookSignatureAsync(
    rawBody: Buffer,
    signHeader?: string,
    customSecretHeader?: string
  ): Promise<{ valid: boolean; reason?: string }> {
    const customSecret = cleanCjEnv('CJ_WEBHOOK_SECRET');
    if (customSecret && customSecretHeader) {
      const expected = Buffer.from(customSecret, 'utf8');
      const provided = Buffer.from(customSecretHeader.trim(), 'utf8');
      if (expected.length === provided.length && crypto.timingSafeEqual(expected, provided)) {
        return { valid: true };
      }
      if (!signHeader) {
        return { valid: false, reason: 'Invalid CJ webhook secret header' };
      }
    }

    if (signHeader) {
      const openId = await this.getOpenIdAsync();
      if (!openId) {
        return {
          valid: false,
          reason: 'Cannot verify CJ signature: CJ openId is unconfigured and could not be retrieved from CJ API.',
        };
      }
      const computed = crypto.createHmac('sha256', openId).update(rawBody).digest('base64');
      const a = Buffer.from(computed, 'utf8');
      const b = Buffer.from(signHeader.trim(), 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return { valid: true };
      }
      return { valid: false, reason: 'Invalid CJ webhook signature' };
    }

    if (customSecret && !customSecretHeader && !signHeader) {
      return { valid: false, reason: 'Missing webhook authorization signature' };
    }

    return {
      valid: false,
      reason: 'Unauthorized webhook: valid CJ HMAC signature or CJ_WEBHOOK_SECRET header is required',
    };
  }

  /**
   * Fetch exact CJdropshipping product details, variants, images, supplier prices, and stock.
   */
  public async getProductDetails(productIdOrSku: string = TARGET_CJ_PRODUCT_SKU, forceRefresh = false): Promise<CJProductAdmin> {
    const cleanInput = (productIdOrSku || '').trim().replace(/^["']|["']$/g, '');
    const key = cleanInput || TARGET_CJ_PRODUCT_SKU;
    const cached = this.productCache.get(key) || this.productCache.get(DEFAULT_CJ_PRODUCT_SKU);
    if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
      return cached.data;
    }

    let staleFileFallback: CJProductAdmin | null = null;
    try {
      if (fs.existsSync(PRODUCT_CACHE_FILE)) {
        const fileCache = JSON.parse(fs.readFileSync(PRODUCT_CACHE_FILE, 'utf8'));
        if (fileCache?.data) {
          staleFileFallback = fileCache.data;
          if (
            !forceRefresh &&
            (fileCache?.key === key || fileCache?.key === DEFAULT_CJ_PRODUCT_SKU) &&
            Date.now() < fileCache.expiresAt
          ) {
            this.productCache.set(key, { data: fileCache.data, expiresAt: fileCache.expiresAt });
            return fileCache.data;
          }
        }
      }
    } catch {
      // Ignore disk cache read failure
    }

    const queryEndpoint = async (paramName: 'productSku' | 'variantSku' | 'pid', value: string) => {
      const url = new URL('https://developers.cjdropshipping.com/api2.0/v1/product/query');
      url.searchParams.set(paramName, value);
      url.searchParams.set('features', 'enable_inventory');
      const json = await this.cjAuthorizedFetchJson(url.toString(), {
        method: 'GET',
      });
      if (json?.code === 200 && json?.result && json?.data) {
        return json.data;
      }
      if (json?.message && json?.code !== 200) {
        console.warn(`[CJ Client] product/query (${paramName}=${value}) -> code=${json.code}: ${json.message}`);
      }
      return null;
    };

    let rawProduct = await queryEndpoint('variantSku', key);
    if (!rawProduct) rawProduct = await queryEndpoint('productSku', key);
    if (!rawProduct && /^\d+$/.test(key)) rawProduct = await queryEndpoint('pid', key);

    let fallbackListSummary: any = null;
    if (!rawProduct) {
      const searchRes = await this.searchProducts(key, 1, 5);
      const listItem = searchRes?.data?.content?.[0]?.productList?.[0];
      if (listItem?.pid || listItem?.id) {
        fallbackListSummary = listItem;
        rawProduct = await queryEndpoint('pid', String(listItem.pid || listItem.id));
      }
    }

    if (!rawProduct && !fallbackListSummary && key !== DEFAULT_CJ_PRODUCT_SKU) {
      rawProduct = await queryEndpoint('variantSku', DEFAULT_CJ_PRODUCT_SKU);
      if (!rawProduct) rawProduct = await queryEndpoint('productSku', DEFAULT_CJ_PRODUCT_SKU);
    }

    if (!rawProduct && !fallbackListSummary) {
      if (staleFileFallback) {
        console.warn('[CJ Client] Serving stale product cache after transient CJ lookup miss.');
        return staleFileFallback;
      }
      throw new Error(`Product ${key} was not found on CJdropshipping.`);
    }

    const pid = String(rawProduct?.pid || rawProduct?.id || fallbackListSummary?.id || '');
    let rawVariants: any[] = Array.isArray(rawProduct?.variants) ? rawProduct.variants : [];

    // Fetch complete variant list by pid so all color/plug variants are imported
    if (pid) {
      try {
        const varUrl = new URL('https://developers.cjdropshipping.com/api2.0/v1/product/variant/query');
        varUrl.searchParams.set('pid', pid);
        const varJson = await this.cjAuthorizedFetchJson(varUrl.toString(), {
          method: 'GET',
        });
        if (varJson?.code === 200 && Array.isArray(varJson?.data) && varJson.data.length > rawVariants.length) {
          rawVariants = varJson.data;
        }
      } catch (err) {
        console.warn('[CJ Client] Variant query warning:', err);
      }
    }

    // Fetch live warehouse stock per variant sequentially through QPS queue (bounded up to 12 variants)
    const variantsToProcess = rawVariants.slice(0, 12);
    const stockByVid = new Map<string, number>();

    for (const v of variantsToProcess) {
      const vid = String(v?.vid || '');
      if (!vid) continue;
      const inlineStock = Number(v?.variantInventoryNum ?? v?.inventoryNum ?? NaN);
      if (Number.isFinite(inlineStock) && inlineStock >= 0) {
        stockByVid.set(vid, inlineStock);
        continue;
      }
      try {
        const sUrl = new URL('https://developers.cjdropshipping.com/api2.0/v1/product/stock/queryByVid');
        sUrl.searchParams.set('vid', vid);
        const sJson = await this.cjAuthorizedFetchJson(sUrl.toString(), {
          method: 'GET',
        });
        if (sJson?.code === 200 && Array.isArray(sJson?.data)) {
          const total = sJson.data.reduce(
            (sum: number, wh: any) => sum + (Number(wh?.totalInventoryNum ?? wh?.storageNum ?? wh?.cjInventoryNum ?? 0) || 0),
            0
          );
          stockByVid.set(vid, total);
        }
      } catch {
        // Leave unset if stock call fails
      }
    }

    const images: string[] = [];
    for (const imgUrl of [
      ...parseImageList(rawProduct?.productImageSet),
      ...parseImageList(rawProduct?.productImage),
      ...parseImageList(fallbackListSummary?.bigImage),
    ]) {
      if (imgUrl && !images.includes(imgUrl)) images.push(imgUrl);
    }

    const variants: CJVariantAdmin[] = variantsToProcess.map((v, idx) => {
      const vid = String(v?.vid || '');
      const vSku = String(v?.variantSku || rawProduct?.productSku || key);
      const vImg = normalizeImageUrl(v?.variantImage) || images[0] || '';
      if (vImg && !images.includes(vImg)) images.push(vImg);
      const stock = stockByVid.get(vid) ?? Number(v?.variantInventoryNum ?? fallbackListSummary?.warehouseInventoryNum ?? 0);
      const label =
        String(v?.variantKey || v?.variantNameEn || v?.variantProperty || '').trim() ||
        `Option ${idx + 1}`;

      return {
        vid,
        sku: vSku,
        name: label,
        variantKey: String(v?.variantKey || label),
        image: vImg,
        supplierPriceUsd: parsePriceNumber(v?.variantSellPrice ?? rawProduct?.sellPrice ?? fallbackListSummary?.sellPrice),
        stock: Number.isFinite(stock) ? stock : 0,
        inStock: (Number.isFinite(stock) ? stock : 0) > 0,
        weightGrams: Number(v?.variantWeight || rawProduct?.productWeight || 0) || undefined,
      };
    });

    const totalStockFromVariants = variants.reduce((sum, v) => sum + v.stock, 0);
    const totalStock =
      totalStockFromVariants > 0
        ? totalStockFromVariants
        : Number(
            rawProduct?.warehouseInventoryNum ??
              fallbackListSummary?.warehouseInventoryNum ??
              0
          ) || 0;

    const formatAttr = (raw: unknown): string => {
      if (typeof raw !== 'string') return '';
      const trimmed = raw.trim();
      if (trimmed.startsWith('[')) {
        try {
          const arr = JSON.parse(trimmed);
          if (Array.isArray(arr)) return arr.map(String).join(', ');
        } catch {
          // ignore
        }
      }
      return trimmed;
    };

    const specs: { label: string; value: string }[] = [];
    const material = formatAttr(rawProduct?.materialNameEn);
    if (material) specs.push({ label: 'Material', value: material });
    if (rawProduct?.productWeight) specs.push({ label: 'Product Weight', value: `${rawProduct.productWeight}g` });
    const packing = formatAttr(rawProduct?.packingNameEn);
    if (packing) specs.push({ label: 'Packaging', value: packing });
    if (rawProduct?.productUnit) specs.push({ label: 'Unit', value: String(rawProduct.productUnit) });

    let cleanDescription = rawProduct?.description
      ? stripHtmlTags(String(rawProduct.description)).replace(/\bcj(?:dropshipping)?\b/gi, '').trim()
      : '';
    if (cleanDescription.length > 520) {
      cleanDescription = cleanDescription.slice(0, 520).replace(/\s+\S*$/, '') + '...';
    }

    const normalized: CJProductAdmin = {
      pid,
      sku: String(rawProduct?.productSku || fallbackListSummary?.sku || key),
      name: String(rawProduct?.productNameEn || fallbackListSummary?.nameEn || 'FD-308 3-in-1 Magnetic Foldable Wireless Charger'),
      description: cleanDescription,
      images,
      supplierBasePriceUsd: parsePriceNumber(
        variants[0]?.supplierPriceUsd || rawProduct?.sellPrice || fallbackListSummary?.sellPrice
      ),
      totalStock,
      variants,
      specs,
      lastSyncedAt: new Date().toISOString(),
    };

    const expiresAt = Date.now() + 5 * 60 * 1000;
    this.productCache.set(key, { data: normalized, expiresAt });
    try {
      fs.writeFileSync(
        PRODUCT_CACHE_FILE,
        JSON.stringify({ key, data: normalized, expiresAt }),
        'utf8'
      );
    } catch {
      // Ignore disk write error
    }
    return normalized;
  }

  public toPublicProduct(adminProduct: CJProductAdmin): CJProductPublic {
    return {
      name: adminProduct.name,
      description: adminProduct.description,
      images: adminProduct.images,
      totalStock: adminProduct.totalStock,
      specs: adminProduct.specs.filter((s) => !/sku|cj/i.test(s.label)),
      lastSyncedAt: adminProduct.lastSyncedAt,
      variants: adminProduct.variants.map((v, idx) => ({
        optionId: `opt-${idx}`,
        name: v.variantKey || v.name,
        variantKey: v.variantKey,
        image: v.image,
        stock: v.stock,
        inStock: v.inStock,
      })),
    };
  }

  public async resolveVariantWithProduct(
    optionId?: string | null
  ): Promise<{ product: CJProductAdmin; variant: CJVariantAdmin } | null> {
    const prod = await this.getProductDetails(TARGET_CJ_PRODUCT_SKU);
    if (!prod.variants.length) return null;
    if (optionId && /^opt-\d+$/.test(optionId)) {
      const idx = Number(optionId.slice(4));
      if (prod.variants[idx]) return { product: prod, variant: prod.variants[idx] };
    }
    return { product: prod, variant: prod.variants[0] };
  }

  public async resolveVariantByOptionId(optionId?: string | null): Promise<CJVariantAdmin | null> {
    const resolved = await this.resolveVariantWithProduct(optionId);
    return resolved?.variant || null;
  }

  public extractTrackingNumberFromData(data: any): string {
    if (!data || typeof data !== 'object') return '';
    return String(
      data.trackingNumber ||
        data.trackNumber ||
        data.logisticsTrackNumber ||
        data.waybillNumber ||
        data.billCode ||
        ''
    ).trim();
  }

  public extractTrackingUrlFromData(data: any): string {
    if (!data || typeof data !== 'object') return '';
    const raw = String(data.trackingUrl || data.trackUrl || '').trim();
    return /^https:\/\//i.test(raw) ? raw : '';
  }

  public formatCustomerCarrierName(logisticName: string): string {
    const clean = (logisticName || '').trim();
    if (!clean) return 'Standard Tracked Delivery';
    if (/cjp\w*\s*postal/i.test(clean)) return 'International Tracked Postal';
    if (/cjp\w*\s*liquid/i.test(clean)) return 'Standard Tracked Express';
    if (/cj\s*packet|cjpacket/i.test(clean)) {
      return clean.replace(/cj\s*packet/gi, 'Express Tracked').trim();
    }
    return clean.replace(/\bcj(?:dropshipping)?\b/gi, 'Express').trim();
  }

  /**
   * Calculate live CJ shipping options, supplier freight prices, and delivery estimates
   * for Nigeria (NG) or any destination country.
   */
  public async calculateFreight(params: {
    endCountryCode: string;
    vid: string;
    quantity: number;
    startCountryCode?: string;
  }): Promise<CJFreightOptionAdmin[]> {
    const endCode = (params.endCountryCode || 'NG').toUpperCase();
    const startCode = (params.startCountryCode || 'CN').toUpperCase();
    const qty = Math.max(1, Number(params.quantity) || 1);
    const vid = params.vid.trim();

    if (!vid) {
      throw new Error('Variant ID (vid) is required to calculate CJ shipping.');
    }

    const cacheKey = `${startCode}:${endCode}:${vid}:${qty}`;
    const cached = this.freightCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.data;
    }

    const json = await this.cjAuthorizedFetchJson(
      'https://developers.cjdropshipping.com/api2.0/v1/logistic/freightCalculate',
      {
        method: 'POST',
        body: JSON.stringify({
          startCountryCode: startCode,
          endCountryCode: endCode,
          products: [{ quantity: qty, vid }],
        }),
      }
    );

    if (json?.code !== 200 || !json?.result || !Array.isArray(json?.data)) {
      throw new Error(json?.message || `No CJ shipping methods returned for ${endCode}`);
    }

    const options: CJFreightOptionAdmin[] = json.data
      .map((item: any) => ({
        logisticName: String(item?.logisticName || '').trim(),
        logisticPriceUsd: Number(item?.logisticPrice || 0),
        logisticAging: String(item?.logisticAging || '').trim() || 'Estimated at checkout',
      }))
      .filter((o: CJFreightOptionAdmin) => Boolean(o.logisticName));

    this.freightCache.set(cacheKey, { data: options, expiresAt: Date.now() + 5 * 60 * 1000 });
    return options;
  }

  public buildCreateOrderV3Payload(params: CJCreateOrderParams) {
    const vid = params.vid ? String(params.vid).trim() : '';
    const envPayType = this.getConfiguredPayType();
    const payType =
      typeof params.payType === 'number' && (params.payType === 2 || params.payType === 3)
        ? params.payType
        : envPayType;

    return {
      orderNumber: params.orderNumber,
      shippingCustomerName: params.shippingCustomerName || params.receiverName,
      receiverName: params.receiverName || params.shippingCustomerName || '',
      fromCountryCode: params.fromCountryCode || 'CN',
      logisticName: params.logisticName || 'CJ Packet Ordinary',
      shopLogisticsType: 2,
      shippingCountryCode: params.shippingCountryCode,
      shippingCountry: params.shippingCountry || params.shippingCountryCode,
      shippingProvince: params.shippingProvince,
      shippingCity: params.shippingCity,
      shippingAddress: params.shippingAddress,
      shippingZip: params.shippingZip,
      shippingPhone: params.shippingPhone,
      email: params.email || '',
      houseNumber: params.houseNumber || '',
      payType,
      remark: `Auggie Tech Order: ${params.productName} (Qty: ${params.quantity})`,
      products: [
        {
          vid,
          sku: params.sku || getTargetCjProductSku(),
          productName: params.productName,
          quantity: params.quantity,
          unitPrice: params.unitPrice,
        },
      ],
    };
  }

  /**
   * Create an order in CJdropshipping (Order Creation v3)
   *
   * Officially supported payType options:
   *  - payType: 3 (default & safe): Creates order layout in CJ system without immediate wallet deduction.
   *  - payType: 2: Direct balance payment from CJ Wallet at creation time (requires pre-funded CJ Wallet).
   */
  public async createOrder(params: CJCreateOrderParams): Promise<CJCreateOrderResult> {
    const vid = params.vid ? String(params.vid).trim() : '';
    if (!vid) {
      throw new Error('A valid CJ variant ID (vid) is required for CJdropshipping order creation.');
    }

    const orderPayload = this.buildCreateOrderV3Payload(params);
    const payType = orderPayload.payType;

    console.log(
      `[CJ Client] Creating order ${params.orderNumber} in CJdropshipping (payType: ${payType}, vid: ${vid})...`
    );

    const json = await this.cjAuthorizedFetchJson(
      'https://developers.cjdropshipping.com/api2.0/v1/shopping/order/createOrderV3',
      {
        method: 'POST',
        body: JSON.stringify(orderPayload),
      }
    );

    // Validate CJ API response according to official schema
    const isOk = Boolean(
      json &&
        (json.code === 200 || json.code === '200') &&
        (json.result === true || json.result === 'true')
    );

    let cjOrderId: string | undefined = undefined;
    if (typeof json?.data === 'string' && json.data.trim()) {
      cjOrderId = json.data.trim();
    } else if (json?.data && typeof json.data === 'object') {
      cjOrderId =
        json.data.orderId ||
        json.data.cjOrderId ||
        json.data.id ||
        json.data.orderNumber ||
        undefined;
      if (cjOrderId) cjOrderId = String(cjOrderId).trim();
    }

    if (!isOk || !cjOrderId) {
      const errMsg = json?.message || 'CJdropshipping rejected order creation';
      console.warn(
        `[CJ Client] createOrderV3 failed: code=${json?.code}, result=${json?.result}, message=${errMsg}`
      );
      return {
        success: false,
        orderNumber: params.orderNumber,
        message: errMsg,
        raw: json,
      };
    }

    console.log(
      `[CJ Client] createOrderV3 success: CJ Order ID ${cjOrderId} for store order ${params.orderNumber}`
    );
    return {
      success: true,
      cjOrderId,
      orderNumber: params.orderNumber,
      message: json?.message || 'Order created successfully in CJdropshipping',
      data: json.data,
      raw: json,
    };
  }

  /**
   * Check available CJ Wallet balance (USD).
   * Official API: GET https://developers.cjdropshipping.com/api2.0/v1/shopping/pay/getBalance
   */
  public async getBalance(): Promise<{
    success: boolean;
    amount?: number;
    currency?: string;
    raw?: any;
    error?: string;
  }> {
    const json = await this.cjAuthorizedFetchJson(
      'https://developers.cjdropshipping.com/api2.0/v1/shopping/pay/getBalance',
      {
        method: 'GET',
      }
    );

    if (json?.code === 200 && (json?.result === true || json?.result === 'true')) {
      const rawAmount = json?.data?.amount ?? json?.data?.balance ?? json?.data;
      const amount = typeof rawAmount === 'number' ? rawAmount : Number(rawAmount) || 0;
      return {
        success: true,
        amount,
        currency: String(json?.data?.currency || 'USD'),
        raw: json,
      };
    }

    return {
      success: false,
      error: json?.message || 'Failed to retrieve CJ balance',
      raw: json,
    };
  }

  /**
   * Pay for an unpaid CJ order using your pre-funded CJ Wallet balance.
   * Official API: POST https://developers.cjdropshipping.com/api2.0/v1/shopping/pay/payBalance
   */
  public async payBalance(cjOrderId: string): Promise<{
    success: boolean;
    data?: any;
    error?: string;
  }> {
    const cleanId = cjOrderId.trim();
    if (!cleanId) {
      throw new Error('CJ Order ID is required for balance payment.');
    }
    console.log(`[CJ Client] Paying CJ order ${cleanId} with CJ Wallet balance...`);
    const json = await this.cjAuthorizedFetchJson(
      'https://developers.cjdropshipping.com/api2.0/v1/shopping/pay/payBalance',
      {
        method: 'POST',
        body: JSON.stringify({ orderId: cleanId }),
      }
    );

    if (
      json &&
      (json.code === 200 || json.code === '200') &&
      (json.result === true || json.result === 'true')
    ) {
      return { success: true, data: json.data };
    }

    return {
      success: false,
      error:
        json?.message ||
        'CJ balance payment failed. Check that your CJ Wallet has sufficient USD balance.',
      data: json,
    };
  }

  /**
   * Query CJ order details & tracking number by CJ Order ID.
   */
  public async getOrderDetail(cjOrderId: string) {
    const url = new URL('https://developers.cjdropshipping.com/api2.0/v1/shopping/order/getOrderDetail');
    url.searchParams.set('orderId', cjOrderId.trim());

    return this.cjAuthorizedFetchJson(url.toString(), {
      method: 'GET',
    });
  }

  /**
   * Query live tracking milestones from CJ Logistics by tracking number.
   */
  public async getTrackInfo(trackNumber: string) {
    const url = new URL('https://developers.cjdropshipping.com/api2.0/v1/logistic/getTrackInfo');
    url.searchParams.set('trackNumber', trackNumber.trim());

    return this.cjAuthorizedFetchJson(url.toString(), {
      method: 'GET',
    });
  }

  /**
   * Product retrieval / search (CJ Catalog v2)
   */
  public async searchProducts(keyWord: string = 'wireless charger', page: number = 1, size: number = 10) {
    const url = new URL('https://developers.cjdropshipping.com/api2.0/v1/product/listV2');
    url.searchParams.set('keyWord', keyWord);
    url.searchParams.set('page', String(page));
    url.searchParams.set('size', String(size));

    return this.cjAuthorizedFetchJson(url.toString(), {
      method: 'GET',
    });
  }

  public async checkStatus() {
    if (!this.hasApiKey()) {
      return {
        configured: false,
        authenticated: false,
        message: 'CJ_API_KEY environment variable is not set.',
      };
    }

    try {
      await this.getAccessToken();
      return {
        configured: true,
        authenticated: true,
        message: 'Successfully connected and authenticated with CJdropshipping API.',
      };
    } catch (err: any) {
      return {
        configured: true,
        authenticated: false,
        message: err.message || 'Authentication with CJdropshipping failed.',
      };
    }
  }

  /**
   * Executes strictly non-purchasing live CJ API checks:
   * - Confirms env key/SKU/payType configuration
   * - Tests live getAccessToken() & openId
   * - Retrieves live product details, variants, stock, and NG/US freight quotes
   * - Reads CJ wallet balance (no deduction)
   * - Builds a dry-run createOrderV3 payload preview WITHOUT invoking createOrderV3 or payBalance
   */
  public async runSafeNonPurchasingVerification(): Promise<{
    verifiedAt: string;
    nonPurchasingOnly: true;
    config: {
      cjApiKeyConfigured: boolean;
      cjProductSku: string;
      matchesExpectedSku: boolean;
      cjPayType: 2 | 3;
      cjWebhookSecretConfigured: boolean;
      openIdAvailable: boolean;
    };
    checks: {
      authentication: { ok: boolean; message: string; openIdResolved: boolean };
      productLookup: {
        ok: boolean;
        pid?: string;
        sku?: string;
        name?: string;
        variantCount?: number;
        totalStock?: number;
        primaryVid?: string;
        supplierBasePriceUsd?: number;
        message: string;
      };
      freightNigeria: { ok: boolean; optionCount: number; options: CJFreightOptionAdmin[]; message: string };
      freightInternational: { ok: boolean; optionCount: number; options: CJFreightOptionAdmin[]; message: string };
      walletReadOnly: { ok: boolean; amountUsd?: number; currency?: string; message: string };
      orderSubmissionDryRun: {
        ok: boolean;
        createOrderCalled: false;
        payBalanceCalled: false;
        samplePayload?: Record<string, unknown>;
        message: string;
      };
    };
  }> {
    const sku = getTargetCjProductSku();
    const cjApiKeyConfigured = this.hasApiKey();
    const cjPayType = this.getConfiguredPayType();

    const baseResult: Awaited<ReturnType<CJTokenManager['runSafeNonPurchasingVerification']>> = {
      verifiedAt: new Date().toISOString(),
      nonPurchasingOnly: true,
      config: {
        cjApiKeyConfigured,
        cjProductSku: sku,
        matchesExpectedSku: sku === DEFAULT_CJ_PRODUCT_SKU,
        cjPayType,
        cjWebhookSecretConfigured: Boolean(cleanCjEnv('CJ_WEBHOOK_SECRET')),
        openIdAvailable: Boolean(this.getOpenId()),
      },
      checks: {
        authentication: {
          ok: false,
          message: 'CJ_API_KEY is not configured on the server.',
          openIdResolved: false,
        },
        productLookup: { ok: false, message: 'Skipped until CJ_API_KEY is configured.' },
        freightNigeria: { ok: false, optionCount: 0, options: [], message: 'Skipped.' },
        freightInternational: { ok: false, optionCount: 0, options: [], message: 'Skipped.' },
        walletReadOnly: { ok: false, message: 'Skipped.' },
        orderSubmissionDryRun: {
          ok: false,
          createOrderCalled: false,
          payBalanceCalled: false,
          message: 'Skipped.',
        },
      },
    };

    if (!cjApiKeyConfigured) {
      return baseResult;
    }

    try {
      await this.getAccessToken(false);
      baseResult.config.openIdAvailable = Boolean(this.getOpenId());
      baseResult.checks.authentication = {
        ok: true,
        openIdResolved: Boolean(this.getOpenId()),
        message: 'Authenticated with CJdropshipping API v2.0 (cached/valid read-only session token).',
      };
    } catch (err: any) {
      baseResult.checks.authentication = {
        ok: false,
        openIdResolved: false,
        message: err?.message || 'CJdropshipping authentication failed.',
      };
      return baseResult;
    }

    let primaryVariant: CJVariantAdmin | null = null;
    let product: CJProductAdmin | null = null;
    try {
      product = await this.getProductDetails(sku, true);
      primaryVariant = product.variants[0] || null;
      baseResult.checks.productLookup = {
        ok: Boolean(product.pid && primaryVariant?.vid),
        pid: product.pid,
        sku: product.sku,
        name: product.name,
        variantCount: product.variants.length,
        totalStock: product.totalStock,
        primaryVid: primaryVariant?.vid,
        supplierBasePriceUsd: product.supplierBasePriceUsd,
        message: primaryVariant?.vid
          ? `Retrieved ${product.variants.length} variant(s) and live stock (${product.totalStock}) for SKU ${product.sku}.`
          : 'Product retrieved, but no valid variant ID (vid) was returned.',
      };
    } catch (err: any) {
      baseResult.checks.productLookup = {
        ok: false,
        message: err?.message || `Failed retrieving SKU ${sku} from CJdropshipping.`,
      };
    }

    let ngOptions: CJFreightOptionAdmin[] = [];
    if (primaryVariant?.vid) {
      try {
        ngOptions = await this.calculateFreight({
          endCountryCode: 'NG',
          vid: primaryVariant.vid,
          quantity: 1,
        });
        baseResult.checks.freightNigeria = {
          ok: ngOptions.length > 0,
          optionCount: ngOptions.length,
          options: ngOptions.slice(0, 5),
          message:
            ngOptions.length > 0
              ? `Retrieved ${ngOptions.length} live Nigeria shipping method(s).`
              : 'No shipping methods returned for Nigeria (NG).',
        };
      } catch (err: any) {
        baseResult.checks.freightNigeria = {
          ok: false,
          optionCount: 0,
          options: [],
          message: err?.message || 'Nigeria freight calculation failed.',
        };
      }

      try {
        const usOptions = await this.calculateFreight({
          endCountryCode: 'US',
          vid: primaryVariant.vid,
          quantity: 1,
        });
        baseResult.checks.freightInternational = {
          ok: usOptions.length > 0,
          optionCount: usOptions.length,
          options: usOptions.slice(0, 5),
          message:
            usOptions.length > 0
              ? `Retrieved ${usOptions.length} live US international shipping method(s).`
              : 'No shipping methods returned for US.',
        };
      } catch (err: any) {
        baseResult.checks.freightInternational = {
          ok: false,
          optionCount: 0,
          options: [],
          message: err?.message || 'International freight calculation failed.',
        };
      }
    }

    try {
      const bal = await this.getBalance();
      baseResult.checks.walletReadOnly = {
        ok: Boolean(bal.success),
        amountUsd: bal.amount,
        currency: bal.currency || 'USD',
        message: bal.success
          ? `Read-only CJ Wallet query succeeded ($${Number(bal.amount || 0).toFixed(2)} ${bal.currency || 'USD'}). Zero funds deducted.`
          : bal.error || 'Unable to read CJ Wallet balance.',
      };
    } catch (err: any) {
      baseResult.checks.walletReadOnly = {
        ok: false,
        message: err?.message || 'CJ Wallet balance query failed.',
      };
    }

    if (product && primaryVariant?.vid) {
      const samplePayload = this.buildCreateOrderV3Payload({
        orderNumber: 'AUG-DRYRUN-CHECK',
        shippingCustomerName: 'Auggie Verification Sample',
        receiverName: 'Auggie Verification Sample',
        shippingPhone: '+2348000000000',
        shippingAddress: 'Verification Address Line 1',
        shippingCity: 'Lagos',
        shippingProvince: 'Lagos',
        shippingCountryCode: 'NG',
        shippingCountry: 'Nigeria',
        fromCountryCode: 'CN',
        logisticName: ngOptions[0]?.logisticName || 'CJ Packet Ordinary',
        shippingZip: '100001',
        email: 'verification@auggietech.example',
        productName: product.name,
        quantity: 1,
        unitPrice: primaryVariant.supplierPriceUsd || product.supplierBasePriceUsd || 15.77,
        vid: primaryVariant.vid,
        sku: primaryVariant.sku || sku,
        payType: cjPayType,
      });

      baseResult.checks.orderSubmissionDryRun = {
        ok: Boolean(samplePayload.products?.[0]?.vid && samplePayload.payType === cjPayType),
        createOrderCalled: false,
        payBalanceCalled: false,
        samplePayload,
        message: `Validated complete createOrderV3 payload (payType=${cjPayType}, vid=${primaryVariant.vid}, sku=${primaryVariant.sku}) without submitting a live CJ order.`,
      };
    }

    return baseResult;
  }
}

export const cjClient = new CJTokenManager();
