import { PublicPricingConfig, SupportedCurrency } from '../types';

export const DEFAULT_PUBLIC_PRICING: PublicPricingConfig = {
  displayPriceUsd: 31.5,
  originalDisplayPriceUsd: 50.0,
  ngnPaymentAmount: 44000,
  baseSellingPriceUsd: 31.5,
  defaultCurrency: 'USD',
  nigeriaShippingFeeUsd: 0,
  internationalShippingFeeUsd: 0,
  shippingPricingMode: 'flat',
  currencies: [
    { code: 'NGN', symbol: '₦', name: 'Nigerian Naira', exchangeRateFromUsd: 1600, customSellingPrice: 44000 },
    { code: 'USD', symbol: '$', name: 'US Dollar', exchangeRateFromUsd: 1, customSellingPrice: 31.5 },
    { code: 'GBP', symbol: '£', name: 'British Pound', exchangeRateFromUsd: 0.79, customSellingPrice: null },
    { code: 'EUR', symbol: '€', name: 'Euro', exchangeRateFromUsd: 0.92, customSellingPrice: null },
    { code: 'CAD', symbol: 'CA$', name: 'Canadian Dollar', exchangeRateFromUsd: 1.39, customSellingPrice: null },
  ],
  updatedAt: '',
};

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
  return 31.5;
}

export function getOriginalDisplayPriceUsd(pricing: PublicPricingConfig): number {
  if (
    typeof pricing.originalDisplayPriceUsd === 'number' &&
    Number.isFinite(pricing.originalDisplayPriceUsd) &&
    pricing.originalDisplayPriceUsd > 0
  ) {
    return Number(pricing.originalDisplayPriceUsd.toFixed(2));
  }
  return 50.0;
}

export function computeDiscountPercent(currentUsd: number, originalUsd: number): number {
  if (!Number.isFinite(currentUsd) || !Number.isFinite(originalUsd) || originalUsd <= currentUsd || currentUsd <= 0) {
    return 0;
  }
  return Math.round(((originalUsd - currentUsd) / originalUsd) * 100);
}

export function getNgnPaymentAmount(pricing: PublicPricingConfig): number {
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
  return 44000;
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
      customSellingPrice: 31.5,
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
    return getNgnPaymentAmount(pricing) > 0;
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
