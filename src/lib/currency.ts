import { PublicPricingConfig, SupportedCurrency } from '../types.js';

export const REFERENCE_USD_TO_NGN_RATE = 1352.77;
export const REFERENCE_CJ_PRODUCT_COST_USD = 22.92;
export const REFERENCE_CJ_SHIPPING_COST_USD = 41.55;

export const DEFAULT_PUBLIC_PRICING: PublicPricingConfig = {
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
  currencies: [
    {
      code: 'NGN',
      symbol: '₦',
      name: 'Nigerian Naira',
      exchangeRateFromUsd: REFERENCE_USD_TO_NGN_RATE,
      customSellingPrice: null,
    },
    { code: 'USD', symbol: '$', name: 'US Dollar', exchangeRateFromUsd: 1, customSellingPrice: 89.0 },
    { code: 'GBP', symbol: '£', name: 'British Pound', exchangeRateFromUsd: 0.77, customSellingPrice: null },
    { code: 'EUR', symbol: '€', name: 'Euro', exchangeRateFromUsd: 0.92, customSellingPrice: null },
    { code: 'CAD', symbol: 'CA$', name: 'Canadian Dollar', exchangeRateFromUsd: 1.42, customSellingPrice: null },
  ],
  updatedAt: '',
};

export function roundNgnCustomerPrice(rawNgn: number): number {
  if (!Number.isFinite(rawNgn) || rawNgn <= 0) return 0;
  if (rawNgn >= 10000) {
    return Math.round(rawNgn / 500) * 500;
  }
  if (rawNgn >= 1000) {
    return Math.round(rawNgn / 100) * 100;
  }
  return Math.round(rawNgn);
}

export function getDisplayPriceUsd(pricing: PublicPricingConfig): number {
  if (
    typeof pricing.displayPriceUsd === 'number' &&
    Number.isFinite(pricing.displayPriceUsd) &&
    pricing.displayPriceUsd > 0
  ) {
    return Number(pricing.displayPriceUsd.toFixed(2));
  }
  const usdEntry = pricing.currencies?.find((c) => c.code === 'USD');
  if (
    usdEntry?.customSellingPrice !== null &&
    usdEntry?.customSellingPrice !== undefined &&
    Number.isFinite(usdEntry.customSellingPrice) &&
    usdEntry.customSellingPrice > 0
  ) {
    return Number(usdEntry.customSellingPrice.toFixed(2));
  }
  if (
    typeof pricing.baseSellingPriceUsd === 'number' &&
    Number.isFinite(pricing.baseSellingPriceUsd) &&
    pricing.baseSellingPriceUsd > 0
  ) {
    return Number(pricing.baseSellingPriceUsd.toFixed(2));
  }
  return 89.0;
}

export function getOriginalDisplayPriceUsd(pricing: PublicPricingConfig): number {
  if (
    typeof pricing.originalDisplayPriceUsd === 'number' &&
    Number.isFinite(pricing.originalDisplayPriceUsd) &&
    pricing.originalDisplayPriceUsd > 0
  ) {
    return Number(pricing.originalDisplayPriceUsd.toFixed(2));
  }
  return 133.86;
}

export function computeDiscountPercent(currentUsd: number, originalUsd: number): number {
  if (!Number.isFinite(currentUsd) || !Number.isFinite(originalUsd) || originalUsd <= currentUsd || currentUsd <= 0) {
    return 0;
  }
  return Math.round(((originalUsd - currentUsd) / originalUsd) * 100);
}

export function getUsdToNgnRate(pricing: PublicPricingConfig): number {
  const ngnEntry = pricing.currencies?.find((c) => c.code === 'NGN');
  if (
    ngnEntry &&
    typeof ngnEntry.exchangeRateFromUsd === 'number' &&
    Number.isFinite(ngnEntry.exchangeRateFromUsd) &&
    ngnEntry.exchangeRateFromUsd > 0
  ) {
    return ngnEntry.exchangeRateFromUsd;
  }
  return REFERENCE_USD_TO_NGN_RATE;
}

export function isNgnChargeConfirmed(pricing: PublicPricingConfig): boolean {
  const amount =
    typeof pricing.ngnPaymentAmount === 'number' &&
    Number.isFinite(pricing.ngnPaymentAmount) &&
    pricing.ngnPaymentAmount > 0
      ? Math.round(pricing.ngnPaymentAmount)
      : 0;
  return Boolean(pricing.ngnChargeConfirmed) && amount > 0;
}

export function getNgnPaymentAmount(pricing: PublicPricingConfig): number {
  if (!pricing.ngnChargeConfirmed) {
    return 0;
  }
  if (
    typeof pricing.ngnPaymentAmount === 'number' &&
    Number.isFinite(pricing.ngnPaymentAmount) &&
    pricing.ngnPaymentAmount > 0
  ) {
    return Math.round(pricing.ngnPaymentAmount);
  }
  const ngnEntry = pricing.currencies?.find((c) => c.code === 'NGN');
  if (
    ngnEntry?.customSellingPrice !== null &&
    ngnEntry?.customSellingPrice !== undefined &&
    Number.isFinite(ngnEntry.customSellingPrice) &&
    ngnEntry.customSellingPrice > 0
  ) {
    return Math.round(ngnEntry.customSellingPrice);
  }
  return 0;
}

export function formatUsd(amount: number): string {
  const formatted = Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `$${formatted}`;
}

export function formatNgn(amount: number): string {
  const formatted = Math.round(Number(amount || 0)).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  return `₦${formatted}`;
}

export function getCurrencyEntry(
  pricing: PublicPricingConfig,
  currency: SupportedCurrency
) {
  return (
    pricing.currencies.find((c) => c.code === currency) ||
    pricing.currencies[0] || {
      code: 'USD' as SupportedCurrency,
      symbol: '$',
      name: 'US Dollar',
      exchangeRateFromUsd: 1,
      customSellingPrice: 89.0,
    }
  );
}

export function isPriceConfigured(
  pricing: PublicPricingConfig,
  currency: SupportedCurrency
): boolean {
  if (currency === 'USD') {
    return getDisplayPriceUsd(pricing) > 0;
  }
  if (currency === 'NGN') {
    return isNgnChargeConfirmed(pricing);
  }
  const entry = getCurrencyEntry(pricing, currency);
  if (
    entry.customSellingPrice !== null &&
    Number.isFinite(entry.customSellingPrice) &&
    entry.customSellingPrice > 0
  ) {
    return true;
  }
  return (
    pricing.baseSellingPriceUsd !== null &&
    Number.isFinite(pricing.baseSellingPriceUsd) &&
    pricing.baseSellingPriceUsd > 0 &&
    Number.isFinite(entry.exchangeRateFromUsd) &&
    entry.exchangeRateFromUsd > 0
  );
}

export function computeSellingPriceInCurrency(
  pricing: PublicPricingConfig,
  currency: SupportedCurrency
): number {
  if (currency === 'USD') {
    return getDisplayPriceUsd(pricing);
  }
  if (currency === 'NGN') {
    return getNgnPaymentAmount(pricing);
  }
  const entry = getCurrencyEntry(pricing, currency);
  if (
    entry.customSellingPrice !== null &&
    Number.isFinite(entry.customSellingPrice) &&
    entry.customSellingPrice > 0
  ) {
    return Number(entry.customSellingPrice.toFixed(2));
  }
  if (
    pricing.baseSellingPriceUsd === null ||
    !Number.isFinite(pricing.baseSellingPriceUsd) ||
    pricing.baseSellingPriceUsd <= 0
  ) {
    return 0;
  }
  const converted = pricing.baseSellingPriceUsd * (entry.exchangeRateFromUsd || 1);
  return Number(converted.toFixed(2));
}

export function convertUsdToCurrency(
  usdAmount: number,
  pricing: PublicPricingConfig,
  currency: SupportedCurrency
): number {
  const entry = getCurrencyEntry(pricing, currency);
  const converted = usdAmount * (entry.exchangeRateFromUsd || 1);
  return currency === 'NGN' ? Math.round(converted) : Number(converted.toFixed(2));
}

export function formatMoney(
  amount: number,
  pricing: PublicPricingConfig,
  currency: SupportedCurrency
): string {
  const entry = getCurrencyEntry(pricing, currency);
  const formatted = Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: currency === 'NGN' ? 0 : 2,
    maximumFractionDigits: currency === 'NGN' ? 0 : 2,
  });
  return `${entry.symbol}${formatted}`;
}

export interface OrderProfitBreakdown {
  region: 'NG' | 'INTL';
  usdToNgnRate: number;
  displayPriceUsd: number;
  sellingNgn: number;
  sellingUsdEquivalent: number;
  customerShippingUsd: number;
  customerShippingNgn: number;
  grossTransactionNgn: number;
  grossRevenueUsd: number;
  cjProductCostUsd: number;
  cjShippingCostUsd: number;
  cjTotalCostUsd: number;
  grossProfitUsd: number;
  paystackFeeRuleLabel: string;
  paystackFeeNgn: number;
  paystackFeeUsd: number;
  fxConversionFeePercent: number;
  fxConversionCostUsd: number;
  otherBusinessExpenseUsd: number;
  totalFeesAndExpensesUsd: number;
  totalCostsUsd: number;
  netProfitUsd: number;
  netProfitNgn: number;
  netMarginPct: number;
}

/**
 * Computes real net profit in USD & NGN by calculating applicable Paystack
 * fees in NGN (the transaction currency) BEFORE converting to USD, then
 * deducting live CJ supplier product/shipping costs, FX conversion spread,
 * and configured business expenses.
 */
export function calculateOrderProfitBreakdown(params: {
  pricing: PublicPricingConfig & { shippingMarkupUsd?: number };
  region: 'NG' | 'INTL';
  cjProductCostUsd: number;
  cjShippingCostUsd: number;
  quantity?: number;
}): OrderProfitBreakdown {
  const { pricing, region } = params;
  const qty = Math.max(1, Math.floor(Number(params.quantity) || 1));
  const usdToNgnRate = getUsdToNgnRate(pricing);
  const displayPriceUsd = getDisplayPriceUsd(pricing);
  const unitSellingNgn = getNgnPaymentAmount(pricing);
  const sellingNgn = Math.round(unitSellingNgn * qty);

  const cjProductCostUsd = Number((Math.max(0, Number(params.cjProductCostUsd) || 0) * qty).toFixed(2));
  const cjShippingCostUsd = Number(Math.max(0, Number(params.cjShippingCostUsd) || 0).toFixed(2));
  const cjTotalCostUsd = Number((cjProductCostUsd + cjShippingCostUsd).toFixed(2));

  const customerShippingUsd =
    pricing.shippingPricingMode === 'cj_plus_markup'
      ? Number((cjShippingCostUsd + Math.max(0, Number(pricing.shippingMarkupUsd) || 0)).toFixed(2))
      : Number(
          (region === 'NG'
            ? Math.max(0, Number(pricing.nigeriaShippingFeeUsd) || 0)
            : Math.max(0, Number(pricing.internationalShippingFeeUsd) || 0)
          ).toFixed(2)
        );
  const customerShippingNgn = Math.round(customerShippingUsd * usdToNgnRate);
  const grossTransactionNgn = sellingNgn + customerShippingNgn;

  const sellingUsdEquivalent =
    usdToNgnRate > 0 ? Number((sellingNgn / usdToNgnRate).toFixed(2)) : 0;
  const grossRevenueUsd =
    usdToNgnRate > 0 ? Number((grossTransactionNgn / usdToNgnRate).toFixed(2)) : 0;

  const grossProfitUsd = Number((grossRevenueUsd - cjTotalCostUsd).toFixed(2));

  // Paystack fee computed in NGN (transaction currency) BEFORE converting to USD
  const waiverThresholdNgn = Number(pricing.paystackLocalFeeWaiverThresholdNgn ?? 2500);
  const localPct = Number(pricing.paystackLocalFeePercent ?? 1.5);
  const localFixedNgn = Number(pricing.paystackLocalFeeFixedNgn ?? 100);
  const localCapNgn = Number(pricing.paystackLocalFeeCapNgn ?? 2000);
  const intlPct = Number(pricing.paystackIntlFeePercent ?? 3.9);
  const intlFixedNgn = Number(pricing.paystackIntlFeeFixedNgn ?? 100);

  let paystackFeeNgn = 0;
  let paystackFeeRuleLabel = '';

  if (grossTransactionNgn > 0) {
    if (region === 'NG') {
      const fixedApplied = grossTransactionNgn < waiverThresholdNgn ? 0 : localFixedNgn;
      const rawFee = grossTransactionNgn * (localPct / 100) + fixedApplied;
      paystackFeeNgn = Math.min(localCapNgn, Math.round(rawFee));
      paystackFeeRuleLabel =
        grossTransactionNgn < waiverThresholdNgn
          ? `${localPct}% (₦${localFixedNgn} waived < ₦${waiverThresholdNgn.toLocaleString()})`
          : `${localPct}% + ₦${localFixedNgn} (cap ₦${localCapNgn.toLocaleString()})`;
    } else {
      const fixedApplied = grossTransactionNgn < waiverThresholdNgn ? 0 : intlFixedNgn;
      paystackFeeNgn = Math.round(grossTransactionNgn * (intlPct / 100) + fixedApplied);
      paystackFeeRuleLabel = `${intlPct}% + ₦${fixedApplied}`;
    }
  }

  const paystackFeeUsd =
    usdToNgnRate > 0 ? Number((paystackFeeNgn / usdToNgnRate).toFixed(2)) : 0;

  // FX / settlement spread on settled NGN after Paystack fee deduction
  const fxConversionFeePercent = Math.max(0, Number(pricing.fxConversionFeePercent ?? 0));
  const netSettlementAfterPaystackNgn = Math.max(0, grossTransactionNgn - paystackFeeNgn);
  const fxConversionCostUsd =
    usdToNgnRate > 0 && fxConversionFeePercent > 0
      ? Number(
          ((netSettlementAfterPaystackNgn / usdToNgnRate) * (fxConversionFeePercent / 100)).toFixed(2)
        )
      : 0;

  const otherBusinessExpenseUsd = Number(
    (Math.max(0, Number(pricing.otherBusinessExpenseUsd ?? 0)) * qty).toFixed(2)
  );

  const totalFeesAndExpensesUsd = Number(
    (paystackFeeUsd + fxConversionCostUsd + otherBusinessExpenseUsd).toFixed(2)
  );
  const totalCostsUsd = Number((cjTotalCostUsd + totalFeesAndExpensesUsd).toFixed(2));
  const netProfitUsd =
    grossRevenueUsd > 0 ? Number((grossRevenueUsd - totalCostsUsd).toFixed(2)) : 0;
  const netProfitNgn = Math.round(netProfitUsd * usdToNgnRate);
  const netMarginPct =
    grossRevenueUsd > 0 ? Number(((netProfitUsd / grossRevenueUsd) * 100).toFixed(1)) : 0;

  return {
    region,
    usdToNgnRate,
    displayPriceUsd: Number((displayPriceUsd * qty).toFixed(2)),
    sellingNgn,
    sellingUsdEquivalent,
    customerShippingUsd,
    customerShippingNgn,
    grossTransactionNgn,
    grossRevenueUsd,
    cjProductCostUsd,
    cjShippingCostUsd,
    cjTotalCostUsd,
    grossProfitUsd,
    paystackFeeRuleLabel,
    paystackFeeNgn,
    paystackFeeUsd,
    fxConversionFeePercent,
    fxConversionCostUsd,
    otherBusinessExpenseUsd,
    totalFeesAndExpensesUsd,
    totalCostsUsd,
    netProfitUsd,
    netProfitNgn,
    netMarginPct,
  };
}
