import React, { useState, useEffect, useCallback, useRef } from 'react';
import PaystackPop from '@paystack/inline-js';
import {
  X,
  CheckCircle2,
  Lock,
  AlertCircle,
  Loader2,
  Truck,
  PackageSearch,
  ShieldCheck,
} from 'lucide-react';
import {
  Product,
  CJProductPublic,
  CJShippingOptionPublic,
  PublicPricingConfig,
  SupportedCurrency,
} from '../types';
import { InternationalPhoneInput } from './InternationalPhoneInput';
import { CountrySelect } from './CountrySelect';
import {
  Country,
  findCountryByCode,
  findCountryByName,
  validatePhoneForCountry,
} from '../data/countries';
import {
  computeDiscountPercent,
  computeSellingPriceInCurrency,
  convertUsdToCurrency,
  formatMoney,
  formatNgn,
  formatUsd,
  getDisplayPriceUsd,
  getOriginalDisplayPriceUsd,
  isPriceConfigured,
} from '../lib/currency';
import { safeFetchJson } from '../lib/safeFetch';
import {
  VERIFIED_LOCAL_FALLBACKS,
  VERIFIED_PRODUCT_IMAGES,
  handleProductImageError,
  isValidImageUrl,
} from '../data/productData';

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  product: Product;
  cjProduct: CJProductPublic | null;
  selectedVariantIdx: number;
  onSelectVariant: (idx: number) => void;
  quantity: number;
  pricing: PublicPricingConfig;
  onPricingUpdated?: (nextPricing: PublicPricingConfig) => void;
  currency: SupportedCurrency;
  onTrackOrder: (orderRef: string) => void;
}

interface PaystackPublicConfig {
  loaded: boolean;
  configured: boolean;
  mode: 'test' | 'live' | 'unconfigured' | 'mismatch';
  currency: SupportedCurrency;
  testMode: boolean;
  configError?: string | null;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const INPUT_CLASS =
  'w-full min-h-[42px] bg-white/[0.045] border border-white/15 rounded-lg px-3 py-2 text-white text-sm placeholder:text-slate-500 focus:outline-none focus:border-sky-400 focus:bg-white/[0.07] transition-colors disabled:opacity-50';

const LABEL_CLASS = 'block text-xs font-medium text-slate-300 mb-1';

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  isOpen,
  onClose,
  product,
  cjProduct,
  selectedVariantIdx,
  onSelectVariant,
  quantity,
  pricing,
  onPricingUpdated,
  currency,
  onTrackOrder,
}) => {
  const [step, setStep] = useState<'form' | 'paystack' | 'success'>('form');
  const [selectedCountry, setSelectedCountry] = useState<Country>(() => findCountryByCode('NG'));
  const [phoneValue, setPhoneValue] = useState('');
  const [isPhoneValid, setIsPhoneValid] = useState(false);

  const [formData, setFormData] = useState(() => {
    const ng = findCountryByCode('NG');
    return {
      fullName: '',
      email: '',
      address: '',
      city: '',
      state: '',
      postalCode: '',
      country: ng.name,
    };
  });

  const [shippingOptions, setShippingOptions] = useState<CJShippingOptionPublic[]>([]);
  const [selectedShippingIdx, setSelectedShippingIdx] = useState(0);
  const [loadingShipping, setLoadingShipping] = useState(false);

  const [livePricing, setLivePricing] = useState<PublicPricingConfig>(pricing);
  const onPricingUpdatedRef = useRef(onPricingUpdated);
  onPricingUpdatedRef.current = onPricingUpdated;

  const [paystackConfig, setPaystackConfig] = useState<PaystackPublicConfig>({
    loaded: false,
    configured: false,
    mode: 'unconfigured',
    currency: 'NGN',
    testMode: false,
    configError: null,
  });

  useEffect(() => {
    setLivePricing(pricing);
  }, [pricing]);

  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateIdempotencyKey());
  const [errorMsg, setErrorMsg] = useState('');
  const [statusNotice, setStatusNotice] = useState('');
  const [paymentPhase, setPaymentPhase] = useState<
    'idle' | 'initializing' | 'awaiting_gateway' | 'verifying'
  >('idle');

  const [paystackSession, setPaystackSession] = useState<{
    accessCode: string;
    reference: string;
    amount: number;
    currency: SupportedCurrency;
  } | null>(null);

  const [orderRef, setOrderRef] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [confirmedTotalNgn, setConfirmedTotalNgn] = useState<number>(0);
  const [confirmedCurrency, setConfirmedCurrency] = useState<SupportedCurrency>('NGN');
  const [confirmedMode, setConfirmedMode] = useState<'test' | 'live'>('live');
  const [emailConfirmationSent, setEmailConfirmationSent] = useState<boolean>(false);

  const isBusy = paymentPhase !== 'idle';
  const activeVariant = cjProduct?.variants?.[selectedVariantIdx] || cjProduct?.variants?.[0];
  const destinationCountryObj =
    findCountryByName(formData.country) || selectedCountry;
  const destinationCode = destinationCountryObj?.code || 'NG';

  const handlePhoneInputChange = useCallback(
    (phone: string, country: Country, isValid: boolean) => {
      setPhoneValue(phone);
      setSelectedCountry(country);
      setIsPhoneValid(isValid);
    },
    []
  );

  // Reset form alerts cleanly when opened and load fresh Paystack config & public pricing
  useEffect(() => {
    if (!isOpen) return;
    setStep('form');
    setPaystackSession(null);
    setIdempotencyKey(generateIdempotencyKey());
    setErrorMsg('');
    setStatusNotice('');
    setPaymentPhase('idle');

    let cancelled = false;
    setPaystackConfig((prev) => ({ ...prev, loaded: false }));

    Promise.all([
      safeFetchJson<any>('/api/payments/paystack/config'),
      safeFetchJson<any>('/api/pricing/public'),
    ]).then(([paystackRes, pricingRes]) => {
      if (cancelled) return;

      if (pricingRes.ok && pricingRes.data?.pricing) {
        setLivePricing(pricingRes.data.pricing);
        onPricingUpdatedRef.current?.(pricingRes.data.pricing);
      }

      if (paystackRes.ok && paystackRes.data) {
        setPaystackConfig({
          loaded: true,
          configured: Boolean(paystackRes.data.configured),
          mode: paystackRes.data.mode || 'unconfigured',
          currency: (paystackRes.data.currency || 'NGN') as SupportedCurrency,
          testMode: Boolean(paystackRes.data.testMode ?? false),
          configError:
            typeof paystackRes.data.configError === 'string'
              ? paystackRes.data.configError
              : null,
        });
      } else {
        setPaystackConfig((prev) => ({
          ...prev,
          loaded: true,
          configured: false,
          configError:
            paystackRes.error ||
            'Unable to verify payment gateway status right now. Please try again.',
        }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Fetch shipping options & estimated delivery times for Nigeria and worldwide destinations
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const loadShipping = async () => {
      setLoadingShipping(true);
      try {
        const { ok, data } = await safeFetchJson<any>('/api/store/shipping', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            countryCode: destinationCode,
            optionId: activeVariant?.optionId || 'opt-0',
            quantity,
            currency: 'USD',
          }),
        });
        if (!cancelled && ok && Array.isArray(data?.options)) {
          setShippingOptions(data.options);
          setSelectedShippingIdx(0);
        } else if (!cancelled && !ok) {
          setShippingOptions([]);
        }
      } catch {
        if (!cancelled) setShippingOptions([]);
      } finally {
        if (!cancelled) setLoadingShipping(false);
      }
    };

    loadShipping();
    return () => {
      cancelled = true;
    };
  }, [isOpen, destinationCode, activeVariant?.optionId, quantity]);

  if (!isOpen) return null;

  const activePricing = livePricing || pricing;

  // Storefront & Checkout Details Display (Fixed USD — never auto-converted to NGN)
  const unitDisplayUsd = getDisplayPriceUsd(activePricing);
  const unitOriginalUsd = getOriginalDisplayPriceUsd(activePricing);
  const discountPercent = computeDiscountPercent(unitDisplayUsd, unitOriginalUsd);
  const displayPriceConfigured = unitDisplayUsd > 0;
  const selectedShipping = shippingOptions[selectedShippingIdx] || shippingOptions[0] || null;
  const shippingCostUsd = selectedShipping ? selectedShipping.shippingCostUsd : 0;
  const subtotalUsd = Number((unitDisplayUsd * quantity).toFixed(2));
  const originalSubtotalUsd = Number((unitOriginalUsd * quantity).toFixed(2));
  const savingsUsd =
    originalSubtotalUsd > subtotalUsd ? Number((originalSubtotalUsd - subtotalUsd).toFixed(2)) : 0;
  const displayTotalUsd = Number((subtotalUsd + shippingCostUsd).toFixed(2));

  // Paystack Payment Stage (Authoritative transaction currency calculation)
  const txCurrency: SupportedCurrency = paystackConfig.currency || 'NGN';
  const txPriceConfigured = isPriceConfigured(activePricing, txCurrency);
  const txUnitPrice = computeSellingPriceInCurrency(activePricing, txCurrency);
  const txShippingCost = selectedShipping
    ? convertUsdToCurrency(selectedShipping.shippingCostUsd, activePricing, txCurrency)
    : 0;
  const txTotal =
    txCurrency === 'NGN'
      ? Math.round(txUnitPrice * quantity + txShippingCost)
      : Number((txUnitPrice * quantity + txShippingCost).toFixed(2));
  const variantOutOfStock = Boolean(
    cjProduct && activeVariant && (!activeVariant.inStock || activeVariant.stock <= 0)
  );
  const exceedsVariantStock = Boolean(
    cjProduct &&
      activeVariant &&
      activeVariant.inStock &&
      activeVariant.stock > 0 &&
      quantity > activeVariant.stock
  );
  const needsNgnConfirmation =
    paystackConfig.loaded &&
    paystackConfig.configured &&
    displayPriceConfigured &&
    txCurrency === 'NGN' &&
    !txPriceConfigured;
  const isCheckoutBlocked =
    isBusy ||
    !paystackConfig.loaded ||
    !paystackConfig.configured ||
    !txPriceConfigured ||
    !displayPriceConfigured ||
    variantOutOfStock ||
    exceedsVariantStock;
  const isCheckingStatus = !paystackConfig.loaded;

  const productThumb =
    (isValidImageUrl(activeVariant?.image) ? activeVariant!.image : null) ||
    (cjProduct?.images || []).find(isValidImageUrl) ||
    VERIFIED_PRODUCT_IMAGES.main;

  const handleDestinationCountrySelect = (country: Country) => {
    setFormData((prev) => ({ ...prev, country: country.name }));
  };

  const verifyPaymentOnBackend = async (reference: string, cancelled = false) => {
    setPaymentPhase('verifying');
    setErrorMsg('');
    setStatusNotice('');

    try {
      const verifyResult = await safeFetchJson<any>('/api/payments/paystack/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference, cancelled }),
      });

      if (!verifyResult.ok || !verifyResult.data) {
        setStep('paystack');
        setErrorMsg(
          verifyResult.error ||
            'Unable to verify payment right now. Your payment reference has been preserved — please click Retry Verification.'
        );
        setPaymentPhase('idle');
        return;
      }
      const verifyData = verifyResult.data;

      if (!verifyData.verified || !verifyData.orderRef) {
        setIdempotencyKey(generateIdempotencyKey());
        setPaystackSession(null);
        setStep('form');
        if (verifyData.paymentStatus === 'cancelled') {
          setStatusNotice(
            verifyData.message ||
              'Payment was cancelled. No order was created — you can retry whenever ready.'
          );
        } else {
          setErrorMsg(
            verifyData.message ||
              'Payment was not completed. No order was created — please try again.'
          );
        }
        setPaymentPhase('idle');
        return;
      }

      setOrderRef(verifyData.orderRef);
      setPaymentReference(verifyData.paymentReference || reference);
      setConfirmedTotalNgn(verifyData.totalAmount ?? txTotal);
      setConfirmedCurrency((verifyData.currency || txCurrency) as SupportedCurrency);
      setConfirmedMode(verifyData.paymentMode === 'live' ? 'live' : 'test');
      setEmailConfirmationSent(Boolean(verifyData.emailConfirmationSent));
      setPaymentPhase('idle');
      setStep('success');
    } catch (err: any) {
      setStep('paystack');
      setErrorMsg(
        err?.message ||
          'Payment verification could not be completed. Your reference is preserved — click Retry Verification.'
      );
      setPaymentPhase('idle');
    }
  };

  const launchPaystackGateway = (accessCode: string, reference: string) => {
    setPaymentPhase('awaiting_gateway');
    const popup = new PaystackPop();
    popup.resumeTransaction(accessCode, {
      onSuccess: (transaction) => {
        verifyPaymentOnBackend(transaction?.reference || reference, false);
      },
      onCancel: () => {
        verifyPaymentOnBackend(reference, true);
      },
      onError: (err) => {
        setIdempotencyKey(generateIdempotencyKey());
        setPaystackSession(null);
        setStep('form');
        setErrorMsg(err?.message || 'Unable to open Paystack payment window. Please try again.');
        setPaymentPhase('idle');
      },
    });
  };

  const handlePayNow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    if (variantOutOfStock) {
      setErrorMsg(
        'The selected product option is currently out of stock. Please choose another option.'
      );
      return;
    }

    if (exceedsVariantStock) {
      setErrorMsg('Requested quantity exceeds available stock.');
      return;
    }

    if (!paystackConfig.configured) {
      setErrorMsg(
        paystackConfig.configError ||
          (paystackConfig.mode === 'mismatch'
            ? 'Payment gateway configuration mismatch. Please contact store support.'
            : 'Payment gateway is not currently configured. Please contact store support.')
      );
      return;
    }

    if (!displayPriceConfigured) {
      setErrorMsg('Product pricing has not been configured yet. Please contact store support.');
      return;
    }

    if (!txPriceConfigured || txUnitPrice <= 0) {
      setErrorMsg(
        txCurrency === 'NGN'
          ? 'Checkout is waiting for the store administrator to confirm the final NGN payment amount in the Admin Console (/admin → Pricing).'
          : `Selling price in ${txCurrency} has not been configured yet. Please contact store support.`
      );
      return;
    }

    if (
      !formData.fullName.trim() ||
      !formData.email.trim() ||
      !phoneValue.trim() ||
      !formData.address.trim() ||
      !formData.city.trim() ||
      !formData.state.trim() ||
      !formData.postalCode.trim()
    ) {
      setErrorMsg('Please fill in all required shipping fields.');
      return;
    }

    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(formData.email.trim())) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }

    const validatedPhone = validatePhoneForCountry(phoneValue, selectedCountry.code);
    if (!isPhoneValid && !validatedPhone.isValid) {
      setErrorMsg(
        `Please enter a valid ${selectedCountry.name} phone number (${selectedCountry.dialCode}).`
      );
      return;
    }

    setPaymentPhase('initializing');
    setErrorMsg('');
    setStatusNotice('');

    const trimmedPhone = phoneValue.trim();
    const fullPhoneNumber =
      validatedPhone.e164 ||
      (trimmedPhone.startsWith('+')
        ? trimmedPhone
        : `${selectedCountry.dialCode} ${trimmedPhone}`);

    try {
      const initResult = await safeFetchJson<any>('/api/payments/paystack/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: formData.fullName.trim(),
          email: formData.email.trim(),
          phone: fullPhoneNumber,
          address: formData.address.trim(),
          city: formData.city.trim(),
          state: formData.state.trim(),
          country: formData.country,
          countryCode: destinationCode,
          postalCode: formData.postalCode.trim(),
          productName: cjProduct?.name || product.name,
          optionId: activeVariant?.optionId || 'opt-0',
          variantName: activeVariant?.variantKey || 'Standard Edition',
          quantity,
          shippingOptionId: selectedShipping?.shippingOptionId || 'ship-0',
          idempotencyKey,
        }),
      });

      if (!initResult.ok || !initResult.data) {
        throw new Error(initResult.error || 'Failed to initialize payment.');
      }
      const initData = initResult.data;

      if (initData.alreadyPaid && initData.orderRef) {
        setOrderRef(initData.orderRef);
        setPaymentReference(initData.paymentReference || '');
        setConfirmedTotalNgn(initData.totalAmount ?? txTotal);
        setConfirmedCurrency((initData.currency || txCurrency) as SupportedCurrency);
        setConfirmedMode(initData.paymentMode === 'live' ? 'live' : 'test');
        setEmailConfirmationSent(Boolean(initData.emailConfirmationSent));
        setPaymentPhase('idle');
        setStep('success');
        return;
      }

      if (!initData.accessCode || !initData.reference) {
        throw new Error('Payment session did not return a valid access code.');
      }

      const reference = initData.reference as string;
      const authoritativeAmount =
        typeof initData.amount === 'number' && initData.amount > 0 ? initData.amount : txTotal;
      const authoritativeCurrency = (initData.currency || txCurrency) as SupportedCurrency;

      setPaystackSession({
        accessCode: initData.accessCode,
        reference,
        amount: authoritativeAmount,
        currency: authoritativeCurrency,
      });
      setStep('paystack');
      launchPaystackGateway(initData.accessCode, reference);
    } catch (err: any) {
      console.error('Paystack initialization error:', err);
      setErrorMsg(err.message || 'Unable to start Paystack payment. Please try again.');
      setPaymentPhase('idle');
    }
  };

  const handleClose = () => {
    if (isBusy) return;
    setStep('form');
    setPaystackSession(null);
    setErrorMsg('');
    setStatusNotice('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-start sm:items-center justify-center p-0 sm:p-6">
      <div
        className="fixed inset-0 bg-[#050b16]/80 backdrop-blur-sm transition-opacity"
        onClick={handleClose}
      />

      <div className="relative bg-[#0e192d] sm:rounded-2xl max-w-2xl w-full min-h-[100dvh] sm:min-h-0 px-5 py-6 sm:px-8 sm:py-7 shadow-2xl z-10 overflow-visible sm:my-auto">
        {step === 'form' ? (
          <div>
            {/* Clean Modal Header */}
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-white/10 mb-5">
              <div className="min-w-0">
                <p className="text-xs font-medium text-sky-300 mb-0.5">
                  Auggie Tech checkout
                  {paystackConfig.configured && paystackConfig.testMode ? ' · Test mode' : ''}
                </p>
                <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                  Shipping &amp; payment details
                </h2>
              </div>
              <button
                type="button"
                onClick={handleClose}
                disabled={isBusy}
                className="p-2 -mr-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors disabled:opacity-40"
                aria-label="Close checkout"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Flat Unboxed Product Summary Row */}
            <div className="pb-5 mb-5 border-b border-white/10 space-y-3">
              <div className="flex items-center gap-3.5">
                <img
                  src={productThumb}
                  alt={product.name}
                  referrerPolicy="no-referrer"
                  onError={(e) => handleProductImageError(e, VERIFIED_LOCAL_FALLBACKS.main)}
                  className="w-16 h-16 object-contain rounded-lg bg-white p-1 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <h3 className="text-white font-semibold text-sm leading-snug line-clamp-2">
                    {cjProduct?.name || product.name}
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-1 text-xs text-slate-400">
                    <span>
                      Qty <span className="text-slate-200 font-medium tabular-nums">{quantity}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {formatUsd(unitDisplayUsd)} each
                    </span>
                    {unitOriginalUsd > unitDisplayUsd && (
                      <span className="line-through tabular-nums text-slate-500">
                        {formatUsd(unitOriginalUsd)}
                      </span>
                    )}
                    {discountPercent > 0 && (
                      <span className="text-emerald-300 font-medium tabular-nums">
                        {discountPercent}% off
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-white font-bold text-base tabular-nums block">
                    {formatUsd(subtotalUsd)}
                  </span>
                  {originalSubtotalUsd > subtotalUsd && (
                    <span className="text-xs text-slate-400 line-through tabular-nums block">
                      {formatUsd(originalSubtotalUsd)}
                    </span>
                  )}
                </div>
              </div>

              {cjProduct && cjProduct.variants.length > 0 && (
                <div className="flex items-center gap-3 min-w-0">
                  <label
                    htmlFor="checkout-variant-select"
                    className="text-xs text-slate-400 shrink-0"
                  >
                    Option
                  </label>
                  <select
                    id="checkout-variant-select"
                    value={selectedVariantIdx}
                    onChange={(e) => onSelectVariant(Number(e.target.value))}
                    disabled={isBusy}
                    className="flex-1 min-w-0 max-w-full bg-white/[0.045] border border-white/12 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-sky-400 truncate"
                  >
                    {cjProduct.variants.map((v, idx) => (
                      <option key={v.optionId} value={idx} className="bg-[#0e192d] text-white">
                        {v.variantKey}{!v.inStock ? ' (Out of stock)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {statusNotice && (
              <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-amber-500/10 border border-amber-400/25 text-amber-200 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                <span>{statusNotice}</span>
              </div>
            )}

            {paystackConfig.loaded && !paystackConfig.configured && (
              <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-400/25 text-rose-200 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
                <div>
                  <p className="font-semibold text-rose-100">
                    {paystackConfig.mode === 'mismatch'
                      ? 'Payment configuration mismatch'
                      : 'Payment gateway unavailable'}
                  </p>
                  <p className="mt-0.5 leading-relaxed">
                    {paystackConfig.configError ||
                      'Checkout payments are currently unavailable because Paystack credentials are missing or mismatched on the server.'}
                  </p>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-400/25 text-rose-200 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handlePayNow} className="space-y-4">
              {/* Contact Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="checkout-name" className={LABEL_CLASS}>
                    Full name
                  </label>
                  <input
                    id="checkout-name"
                    type="text"
                    required
                    maxLength={120}
                    autoComplete="name"
                    disabled={isBusy}
                    placeholder="Alex Mercer"
                    value={formData.fullName}
                    onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                    className={INPUT_CLASS}
                  />
                </div>

                <div>
                  <label htmlFor="checkout-email" className={LABEL_CLASS}>
                    Email address
                  </label>
                  <input
                    id="checkout-email"
                    type="email"
                    required
                    maxLength={160}
                    autoComplete="email"
                    disabled={isBusy}
                    placeholder="alex@example.com"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="checkout-phone" className={LABEL_CLASS}>
                  Phone number
                </label>
                <InternationalPhoneInput
                  id="checkout-phone"
                  value={phoneValue}
                  onChange={handlePhoneInputChange}
                  defaultCountryCode={destinationCode}
                  disabled={isBusy}
                />
              </div>

              {/* Delivery Address */}
              <div>
                <label htmlFor="checkout-address" className={LABEL_CLASS}>
                  Delivery address
                </label>
                <input
                  id="checkout-address"
                  type="text"
                  required
                  maxLength={250}
                  autoComplete="street-address"
                  disabled={isBusy}
                  placeholder="14 Adeola Odeku Street"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className={INPUT_CLASS}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label htmlFor="checkout-city" className={LABEL_CLASS}>
                    City
                  </label>
                  <input
                    id="checkout-city"
                    type="text"
                    required
                    maxLength={100}
                    autoComplete="address-level2"
                    disabled={isBusy}
                    placeholder="Lagos"
                    value={formData.city}
                    onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    className={INPUT_CLASS}
                  />
                </div>

                <div>
                  <label htmlFor="checkout-state" className={LABEL_CLASS}>
                    State / Province
                  </label>
                  <input
                    id="checkout-state"
                    type="text"
                    required
                    maxLength={100}
                    autoComplete="address-level1"
                    disabled={isBusy}
                    placeholder="Lagos State"
                    value={formData.state}
                    onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                    className={INPUT_CLASS}
                  />
                </div>

                <div>
                  <label htmlFor="checkout-postal" className={LABEL_CLASS}>
                    Postal code
                  </label>
                  <input
                    id="checkout-postal"
                    type="text"
                    required
                    maxLength={32}
                    autoComplete="postal-code"
                    disabled={isBusy}
                    placeholder="100001"
                    value={formData.postalCode}
                    onChange={(e) => setFormData({ ...formData, postalCode: e.target.value })}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="checkout-country" className={LABEL_CLASS}>
                  Country
                </label>
                <CountrySelect
                  id="checkout-country"
                  value={destinationCode}
                  onChange={handleDestinationCountrySelect}
                  disabled={isBusy}
                />
              </div>

              {/* Shipping Method Selection (DHL Official Prioritized at Top, Compact & Scannable) */}
              <div className="pt-4 border-t border-white/10">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                    <Truck className="w-4 h-4 text-sky-400" />
                    <span>Shipping method · {destinationCountryObj?.name}</span>
                  </span>
                  {loadingShipping && (
                    <span className="text-xs text-sky-300 flex items-center gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" /> Loading...
                    </span>
                  )}
                </div>

                {shippingOptions.length > 0 ? (
                  (() => {
                    const sortedWithOriginalIndex = shippingOptions
                      .map((opt, originalIdx) => ({
                        opt,
                        originalIdx,
                        isDhl: /dhl/i.test(opt.carrierName),
                      }))
                      .sort((a, b) => (b.isDhl ? 1 : 0) - (a.isDhl ? 1 : 0));

                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {sortedWithOriginalIndex.map(({ opt, originalIdx, isDhl }) => {
                          const isSelected = originalIdx === selectedShippingIdx;
                          return (
                            <label
                              key={opt.shippingOptionId}
                              className={`flex items-start justify-between gap-3 px-3 py-2.5 rounded-lg text-xs cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-sky-500/15 ring-1 ring-sky-400/70 text-white'
                                  : 'bg-white/[0.04] hover:bg-white/[0.08] text-slate-300'
                              }`}
                            >
                              <div className="flex items-start gap-2.5 min-w-0">
                                <input
                                  type="radio"
                                  name="shippingMethod"
                                  checked={isSelected}
                                  onChange={() => setSelectedShippingIdx(originalIdx)}
                                  className="accent-sky-400 mt-0.5 shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-semibold text-white truncate">
                                      {isDhl ? 'DHL Official Express' : opt.carrierName}
                                    </span>
                                    {isDhl && (
                                      <span className="text-[10px] font-medium text-sky-300">
                                        · Recommended
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[11px] text-slate-400 block mt-0.5">
                                    {opt.estimatedDelivery}{' '}
                                    {/^\d+(-\d+)?$/.test(opt.estimatedDelivery) ? 'days' : ''}
                                  </span>
                                </div>
                              </div>
                              <span className="font-semibold text-white text-xs shrink-0 tabular-nums">
                                {opt.shippingCostUsd === 0 ? 'Free' : formatUsd(opt.shippingCostUsd)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    );
                  })()
                ) : (
                  <p className="text-xs text-slate-400">
                    Shipping options calculated upon destination confirmation.
                  </p>
                )}
              </div>

              {(variantOutOfStock || exceedsVariantStock) && (
                <div className="px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-400/25 text-rose-200 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-300" />
                  <span>
                    {variantOutOfStock
                      ? 'This product option is currently out of stock. Please select another option.'
                      : 'Requested quantity exceeds available stock.'}
                  </span>
                </div>
              )}

              {/* Clear Itemized Order Breakdown & Pay CTA */}
              <div className="pt-4 border-t border-white/10 space-y-4">
                <dl className="space-y-1.5 text-xs">
                  <div className="flex justify-between text-slate-300">
                    <dt>
                      Subtotal ({quantity} item{quantity > 1 ? 's' : ''})
                    </dt>
                    <dd className="tabular-nums text-white">
                      {formatUsd(subtotalUsd)}
                    </dd>
                  </div>
                  {displayPriceConfigured && savingsUsd > 0 && (
                    <div className="flex justify-between text-emerald-300">
                      <dt>Discount savings ({discountPercent}% off)</dt>
                      <dd className="tabular-nums">−{formatUsd(savingsUsd)}</dd>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-300">
                    <dt>Shipping</dt>
                    <dd className="tabular-nums text-white">
                      {selectedShipping
                        ? shippingCostUsd === 0
                          ? 'Free'
                          : formatUsd(shippingCostUsd)
                        : 'Calculated next'}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between pt-2.5 mt-2 border-t border-white/10">
                    <dt className="text-sm font-semibold text-white">Total ({currency})</dt>
                    <dd className="text-right">
                      <span className="text-2xl font-bold text-white tabular-nums">
                        {formatUsd(displayTotalUsd)}
                      </span>
                      {txPriceConfigured && txCurrency === 'NGN' && (
                        <span className="block text-xs font-medium text-sky-300 tabular-nums mt-0.5">
                          Payable: {formatNgn(txTotal)} NGN
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>

                {needsNgnConfirmation && (
                  <div className="px-3.5 py-3 rounded-lg bg-amber-500/10 border border-amber-400/30 text-amber-100 text-xs flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                    <div className="space-y-0.5 leading-relaxed">
                      <p className="font-semibold text-amber-200">
                        Final NGN payment amount confirmation required
                      </p>
                      <p className="text-amber-100/90">
                        Paystack is connected in {paystackConfig.testMode ? 'TEST' : 'LIVE'} mode,
                        but checkout cannot start until the store administrator confirms the final
                        NGN settlement amount in the Admin Console (
                        <span className="font-mono text-amber-200">/admin</span> → Pricing).
                      </p>
                    </div>
                  </div>
                )}

                {paystackConfig.loaded &&
                  paystackConfig.configured &&
                  !displayPriceConfigured && (
                    <div className="px-3.5 py-2.5 rounded-lg bg-amber-500/10 border border-amber-400/30 text-amber-100 text-xs flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                      <span>
                        Product pricing is not configured yet. Please set the display price in the
                        Admin Console before starting checkout.
                      </span>
                    </div>
                  )}

                {paystackConfig.loaded &&
                  paystackConfig.configured &&
                  displayPriceConfigured &&
                  !txPriceConfigured &&
                  txCurrency !== 'NGN' && (
                    <div className="px-3.5 py-2.5 rounded-lg bg-amber-500/10 border border-amber-400/30 text-amber-100 text-xs flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                      <span>
                        Checkout pricing in {txCurrency} has not been confirmed yet. Please update
                        pricing in the Admin Console before continuing.
                      </span>
                    </div>
                  )}

                <button
                  type="submit"
                  disabled={isCheckoutBlocked}
                  className={`w-full min-h-[48px] px-6 py-3 font-semibold text-sm rounded-lg flex items-center justify-center gap-2 transition-all ${
                    isBusy || isCheckingStatus
                      ? 'bg-gradient-to-r from-sky-500 to-blue-600 text-white opacity-75 cursor-wait'
                      : isCheckoutBlocked
                        ? 'bg-slate-800/80 text-slate-400 border border-white/10 cursor-not-allowed'
                        : 'bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white shadow-lg shadow-sky-500/25 active:scale-[0.99] cursor-pointer'
                  }`}
                >
                  {paymentPhase === 'initializing' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Starting Paystack...</span>
                    </>
                  ) : isCheckingStatus ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Checking payment...</span>
                    </>
                  ) : !paystackConfig.configured ? (
                    <>
                      <AlertCircle className="w-4 h-4" />
                      <span>Payment unavailable</span>
                    </>
                  ) : variantOutOfStock ? (
                    <>
                      <AlertCircle className="w-4 h-4" />
                      <span>Out of stock</span>
                    </>
                  ) : exceedsVariantStock ? (
                    <>
                      <AlertCircle className="w-4 h-4" />
                      <span>Quantity unavailable</span>
                    </>
                  ) : !displayPriceConfigured ? (
                    <>
                      <AlertCircle className="w-4 h-4" />
                      <span>Price not configured</span>
                    </>
                  ) : !txPriceConfigured ? (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>
                        {needsNgnConfirmation
                          ? 'NGN price confirmation required'
                          : 'Checkout paused'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>Pay now · {formatUsd(displayTotalUsd)}</span>
                    </>
                  )}
                </button>

                <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>
                    Secured by Paystack
                    {paystackConfig.configured && paystackConfig.testMode ? ' (Test mode)' : ''} · Order created after verification
                  </span>
                </p>
              </div>
            </form>
          </div>
        ) : step === 'paystack' && paystackSession ? (
          <div className="py-8 text-center space-y-5">
            <div className="w-12 h-12 mx-auto rounded-full bg-sky-500/15 flex items-center justify-center text-sky-400">
              {paymentPhase === 'verifying' ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : (
                <Lock className="w-6 h-6" />
              )}
            </div>

            <div>
              <p className="text-xs font-medium text-sky-300 mb-1">
                Paystack secure payment{paystackConfig.testMode ? ' · Test mode' : ''}
              </p>
              <h2 className="text-2xl font-bold text-white">Complete your payment</h2>
              <p className="text-sm text-slate-300 mt-1.5 max-w-md mx-auto leading-relaxed">
                {paymentPhase === 'verifying'
                  ? 'Verifying your Paystack transaction with the server...'
                  : 'Complete your payment in the Paystack window to confirm your order.'}
              </p>
            </div>

            <div className="border-y border-white/10 py-4 max-w-sm mx-auto space-y-1.5 text-xs">
              <div className="text-xl font-bold text-white tabular-nums">
                {paystackSession.currency === 'NGN'
                  ? `${formatNgn(paystackSession.amount)} NGN`
                  : formatUsd(paystackSession.amount)}
              </div>
              <div className="text-slate-400 font-mono">
                Ref: <span className="text-slate-200">{paystackSession.reference}</span>
              </div>
              <div className="text-slate-400">
                Email: <span className="text-slate-200">{formData.email}</span>
              </div>
            </div>

            {errorMsg && (
              <div className="max-w-md mx-auto px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-400/25 text-rose-200 text-xs text-left flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
                <div>
                  <p className="font-semibold text-rose-100">Payment verification error</p>
                  <p className="mt-0.5">{errorMsg}</p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {errorMsg ? (
                <button
                  type="button"
                  disabled={paymentPhase === 'verifying'}
                  onClick={() => verifyPaymentOnBackend(paystackSession.reference, false)}
                  className="min-h-[42px] px-6 py-2.5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-semibold text-xs rounded-lg inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{paymentPhase === 'verifying' ? 'Verifying...' : 'Retry verification'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={paymentPhase === 'verifying'}
                  onClick={() =>
                    launchPaystackGateway(paystackSession.accessCode, paystackSession.reference)
                  }
                  className="min-h-[42px] px-6 py-2.5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-semibold text-xs rounded-lg inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <Lock className="w-4 h-4" />
                  <span>Open Paystack payment</span>
                </button>
              )}
              <button
                type="button"
                disabled={paymentPhase === 'verifying'}
                onClick={() => {
                  if (errorMsg) {
                    setIdempotencyKey(generateIdempotencyKey());
                    setPaystackSession(null);
                    setErrorMsg('');
                    setStep('form');
                  } else {
                    verifyPaymentOnBackend(paystackSession.reference, true);
                  }
                }}
                className="min-h-[42px] px-5 py-2.5 bg-white/[0.07] hover:bg-white/[0.12] text-slate-200 font-medium text-xs rounded-lg disabled:opacity-50"
              >
                Back to details
              </button>
            </div>
          </div>
        ) : (
          <div className="text-center py-6 space-y-5">
            <div className="w-12 h-12 mx-auto rounded-full bg-emerald-500/15 flex items-center justify-center text-emerald-400">
              <CheckCircle2 className="w-6 h-6" />
            </div>

            <div>
              <p className="text-xs font-medium text-emerald-300 mb-1">
                Payment verified &amp; order confirmed{confirmedMode === 'test' ? ' (Test mode)' : ''}
              </p>
              <h2 className="text-2xl font-bold text-white">Thank you, {formData.fullName}</h2>
              <p className="text-slate-300 text-sm max-w-md mx-auto mt-1.5 leading-relaxed">
                Your payment for {quantity}x {activeVariant?.variantKey || 'Standard'} ({product.name}) has been verified.{' '}
                {emailConfirmationSent
                  ? `Confirmation updates have been sent to ${formData.email}.`
                  : 'Save your order reference below to track live status anytime.'}
              </p>
            </div>

            <dl className="border-y border-white/10 py-4 max-w-sm mx-auto text-left text-xs space-y-2">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">Order reference</dt>
                <dd className="font-mono font-semibold text-sky-300">{orderRef}</dd>
              </div>
              {paymentReference && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Payment ref</dt>
                  <dd className="font-mono text-slate-200 truncate max-w-[190px]">
                    {paymentReference}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">Paid total</dt>
                <dd className="text-emerald-300 font-semibold tabular-nums">
                  {confirmedCurrency === 'NGN'
                    ? `${formatNgn(confirmedTotalNgn)} NGN`
                    : formatMoney(confirmedTotalNgn, activePricing, confirmedCurrency)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">Shipping</dt>
                <dd className="text-white truncate max-w-[190px]">
                  {selectedShipping?.carrierName || 'Standard'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">Country</dt>
                <dd className="text-white">{formData.country}</dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  const ref = orderRef;
                  handleClose();
                  onTrackOrder(ref);
                }}
                className="min-h-[42px] px-6 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs rounded-lg inline-flex items-center gap-2 transition-colors"
              >
                <PackageSearch className="w-4 h-4" />
                <span>Track my order</span>
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="min-h-[42px] px-6 py-2.5 bg-white/[0.07] hover:bg-white/[0.12] text-white font-medium text-xs rounded-lg transition-colors"
              >
                Return to home
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
