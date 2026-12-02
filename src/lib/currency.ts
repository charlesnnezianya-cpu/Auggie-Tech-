import { PublicPricingConfig, SupportedCurrency } from '../types';

export const DEFAULT_PUBLIC_PRICING: PublicPricingConfig = {
  baseSellingPriceUsd: 27.5,
  defaultCurrency: 'NGN',
  nigeriaShippingFeeUsd: 0,
  internationalShippingFeeUsd: 0,
  shippingPricingMode: 'flat',
  currencies: [
    { code: 'NGN', symbol: '₦', name: 'Nigerian Naira', exchangeRateFromUsd: 1600, customSellingPrice: 44000 },
    { code: 'USD', symbol: '$', name: 'US Dollar', exchangeRateFromUsd: 1, customSellingPrice: null },
    { code: 'GBP', symbol: '£', name: 'British Pound', exchangeRateFromUsd: 0.79, customSellingPrice: null },
    { code: 'EUR', symbol: '€', name: 'Euro', exchangeRateFromUsd: 0.92, customSellingPrice: null },
    { code: 'CAD', symbol: 'CA$', name: 'Canadian Dollar', exchangeRateFromUsd: 1.39, customSellingPrice: null },
  ],
  updatedAt: '',
};

export function getCurrencyEntry(
  pricing: PublicPricingConfig,
  currency: SupportedCurrency
) {
  return (
    pricing.currencies.find((c) => c.code === currency) ||
    pricing.currencies[0] || {
      code: 'NGN' as SupportedCurrency,
      symbol: '₦',
      name: 'Nigerian Naira',
      exchangeRateFromUsd: 1600,
      customSellingPrice: null,
    }
  );
}

export function isPriceConfigured(
  pricing: PublicPricingConfig,
  currency: SupportedCurrency
): boolean {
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
  const entry = getCurrencyEntry(pricing, currency);
  if (
    entry.customSellingPrice !== null &&
    Number.isFinite(entry.customSellingPrice) &&
    entry.customSellingPrice > 0
  ) {
    return currency === 'NGN'
      ? Math.round(entry.customSellingPrice)
      : Number(entry.customSellingPrice.toFixed(2));
  }
  if (
    pricing.baseSellingPriceUsd === null ||
    !Number.isFinite(pricing.baseSellingPriceUsd) ||
    pricing.baseSellingPriceUsd <= 0
  ) {
    return 0;
  }
  const converted = pricing.baseSellingPriceUsd * (entry.exchangeRateFromUsd || 1);
  return currency === 'NGN' ? Math.round(converted) : Number(converted.toFixed(2));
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
