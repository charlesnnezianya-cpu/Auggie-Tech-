export type SupportedCurrency = 'USD' | 'NGN' | 'GBP' | 'EUR' | 'CAD';

export interface CurrencyConfig {
  code: SupportedCurrency;
  symbol: string;
  name: string;
  exchangeRateFromUsd: number;
  customSellingPrice: number | null;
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

export interface CJVariantPublic {
  optionId: string;
  name: string;
  variantKey: string;
  image: string;
  stock: number;
  inStock: boolean;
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

export interface CJShippingOptionPublic {
  shippingOptionId: string;
  carrierName: string;
  estimatedDelivery: string;
  shippingCostUsd: number;
  shippingCost: number;
  currency: SupportedCurrency;
}

export interface Product {
  id: string;
  name: string;
  description: string;
  basePrice?: number | null;
  specs: { label: string; value: string }[];
  compatibility: { category: string; items: string[] }[];
}
