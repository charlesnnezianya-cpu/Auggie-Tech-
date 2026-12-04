import { SupportedCurrency } from '../src/types.js';

export interface LiveFxSnapshot {
  base: 'USD';
  source: 'google_finance' | 'exchange_rate_api' | 'fallback';
  rates: Record<SupportedCurrency, number>;
  fetchedAt: string;
}

export const REFERENCE_USD_TO_NGN_RATE = 1352.77;

const FALLBACK_RATES: Record<SupportedCurrency, number> = {
  USD: 1,
  NGN: REFERENCE_USD_TO_NGN_RATE,
  GBP: 0.77,
  EUR: 0.92,
  CAD: 1.42,
};

let cachedFx: { snapshot: LiveFxSnapshot; expiresAt: number } | null = null;
let inFlightFx: Promise<LiveFxSnapshot> | null = null;

/**
 * Sensibly rounds a converted NGN price for clean customer checkout display
 * (e.g. $37 * 1352.77 = ₦50,052.49 -> ₦50,000; $37 * 1356.50 = ₦50,190.50 -> ₦50,000).
 */
export function roundNgnCustomerPrice(rawNgn: number): number {
  if (!Number.isFinite(rawNgn) || rawNgn <= 0) return 50000;
  if (rawNgn >= 10000) {
    return Math.round(rawNgn / 500) * 500;
  }
  if (rawNgn >= 1000) {
    return Math.round(rawNgn / 100) * 100;
  }
  return Math.round(rawNgn);
}

async function fetchGoogleFinanceRate(quoteCurrency: 'NGN' | 'GBP' | 'EUR' | 'CAD'): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`https://www.google.com/finance/quote/USD-${quoteCurrency}`, {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const html = await res.text();

    // 1. Standard rendered DOM quote attribute if present
    const attrMatch =
      html.match(/data-last-price="([0-9.,]+)"/) ||
      html.match(/class="[^"]*YMlKec[^"]*fxKbKc[^"]*"[^>]*>([0-9.,]+)</);
    if (attrMatch?.[1]) {
      const val = Number(attrMatch[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val > 0) return val;
    }

    // 2. Latest intraday tick inside Google Finance AF_initDataCallback payload
    const tickMatches = [
      ...html.matchAll(
        /\[\[\d{4},\d{1,2},\d{1,2},\d{1,2},\d{1,2},null,null,\[\]\],\[(\d+(?:\.\d+)?),/g
      ),
    ];
    if (tickMatches.length > 0) {
      const lastRaw = tickMatches[tickMatches.length - 1]?.[1];
      const val = Number(lastRaw);
      if (Number.isFinite(val) && val > 0) return val;
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenExchangeRatesFallback(): Promise<Partial<Record<SupportedCurrency, number>> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    const r = json?.rates;
    if (!r || typeof r !== 'object') return null;
    return {
      NGN: typeof r.NGN === 'number' && r.NGN > 0 ? r.NGN : undefined,
      GBP: typeof r.GBP === 'number' && r.GBP > 0 ? r.GBP : undefined,
      EUR: typeof r.EUR === 'number' && r.EUR > 0 ? r.EUR : undefined,
      CAD: typeof r.CAD === 'number' && r.CAD > 0 ? r.CAD : undefined,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getLiveGoogleExchangeRates(forceRefresh = false): Promise<LiveFxSnapshot> {
  if (!forceRefresh && cachedFx && Date.now() < cachedFx.expiresAt) {
    return cachedFx.snapshot;
  }
  if (!forceRefresh && inFlightFx) {
    return inFlightFx;
  }

  const run = (async (): Promise<LiveFxSnapshot> => {
    const [ngnGf, gbpGf, eurGf, cadGf] = await Promise.all([
      fetchGoogleFinanceRate('NGN'),
      fetchGoogleFinanceRate('GBP'),
      fetchGoogleFinanceRate('EUR'),
      fetchGoogleFinanceRate('CAD'),
    ]);

    let source: LiveFxSnapshot['source'] = 'google_finance';
    let fallbackRates: Partial<Record<SupportedCurrency, number>> | null = null;

    if (!ngnGf || !gbpGf || !eurGf || !cadGf) {
      fallbackRates = await fetchOpenExchangeRatesFallback();
      if (!ngnGf) {
        source = fallbackRates?.NGN ? 'exchange_rate_api' : 'fallback';
      }
    }

    const rates: Record<SupportedCurrency, number> = {
      USD: 1,
      NGN: Number((ngnGf || fallbackRates?.NGN || FALLBACK_RATES.NGN).toFixed(2)),
      GBP: Number((gbpGf || fallbackRates?.GBP || FALLBACK_RATES.GBP).toFixed(4)),
      EUR: Number((eurGf || fallbackRates?.EUR || FALLBACK_RATES.EUR).toFixed(4)),
      CAD: Number((cadGf || fallbackRates?.CAD || FALLBACK_RATES.CAD).toFixed(4)),
    };

    const snapshot: LiveFxSnapshot = {
      base: 'USD',
      source,
      rates,
      fetchedAt: new Date().toISOString(),
    };

    cachedFx = {
      snapshot,
      expiresAt: Date.now() + 15 * 60 * 1000,
    };
    return snapshot;
  })().finally(() => {
    inFlightFx = null;
  });

  inFlightFx = run;
  return run;
}
