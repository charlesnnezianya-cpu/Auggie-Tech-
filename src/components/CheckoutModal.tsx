import React, { useState, useEffect } from 'react';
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
import { WORLD_COUNTRIES, Country } from '../data/countries';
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

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  product: Product;
  cjProduct: CJProductPublic | null;
  selectedVariantIdx: number;
  onSelectVariant: (idx: number) => void;
  quantity: number;
  pricing: PublicPricingConfig;
  currency: SupportedCurrency;
  onTrackOrder: (orderRef: string) => void;
}

interface PaystackPublicConfig {
  configured: boolean;
  mode: 'test' | 'live' | 'unconfigured' | 'mismatch';
  currency: SupportedCurrency;
  testMode: boolean;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  isOpen,
  onClose,
  product,
  cjProduct,
  selectedVariantIdx,
  onSelectVariant,
  quantity,
  pricing,
  currency,
  onTrackOrder,
}) => {
  const [step, setStep] = useState<'form' | 'paystack' | 'success'>('form');
  const [selectedCountry, setSelectedCountry] = useState<Country>(
    WORLD_COUNTRIES.find((c) => c.code === 'NG') || WORLD_COUNTRIES[0]
  );
  const [phoneValue, setPhoneValue] = useState('');
  const [isPhoneValid, setIsPhoneValid] = useState(false);

  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    address: '',
    city: '',
    state: '',
    postalCode: '',
    country: WORLD_COUNTRIES.find((c) => c.code === 'NG')?.name || 'Nigeria',
  });

  const [shippingOptions, setShippingOptions] = useState<CJShippingOptionPublic[]>([]);
  const [selectedShippingIdx, setSelectedShippingIdx] = useState(0);
  const [loadingShipping, setLoadingShipping] = useState(false);

  const [paystackConfig, setPaystackConfig] = useState<PaystackPublicConfig>({
    configured: false,
    mode: 'unconfigured',
    currency: 'NGN',
    testMode: true,
  });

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
  const [confirmedMode, setConfirmedMode] = useState<'test' | 'live'>('test');
  const [emailConfirmationSent, setEmailConfirmationSent] = useState<boolean>(false);

  const isBusy = paymentPhase !== 'idle';
  const activeVariant = cjProduct?.variants?.[selectedVariantIdx] || cjProduct?.variants?.[0];
  const destinationCountryObj =
    WORLD_COUNTRIES.find((c) => c.name === formData.country) || selectedCountry;
  const destinationCode = destinationCountryObj?.code || 'NG';

  // Reset form alerts cleanly when opened and load Paystack public mode config
  useEffect(() => {
    if (!isOpen) return;
    setStep('form');
    setPaystackSession(null);
    setIdempotencyKey(generateIdempotencyKey());
    setErrorMsg('');
    setStatusNotice('');
    setPaymentPhase('idle');

    safeFetchJson<any>('/api/payments/paystack/config').then(({ ok, data }) => {
      if (ok && data) {
        setPaystackConfig({
          configured: Boolean(data.configured),
          mode: data.mode || 'unconfigured',
          currency: (data.currency || 'NGN') as SupportedCurrency,
          testMode: Boolean(data.testMode ?? true),
        });
      }
    });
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

  // Storefront & Checkout Details Display (Fixed USD — never auto-converted to NGN)
  const unitDisplayUsd = getDisplayPriceUsd(pricing);
  const unitOriginalUsd = getOriginalDisplayPriceUsd(pricing);
  const discountPercent = computeDiscountPercent(unitDisplayUsd, unitOriginalUsd);
  const displayPriceConfigured = unitDisplayUsd > 0;
  const selectedShipping = shippingOptions[selectedShippingIdx] || shippingOptions[0] || null;
  const shippingCostUsd = selectedShipping ? selectedShipping.shippingCostUsd : 0;
  const subtotalUsd = Number((unitDisplayUsd * quantity).toFixed(2));
  const originalSubtotalUsd = Number((unitOriginalUsd * quantity).toFixed(2));
  const displayTotalUsd = Number((subtotalUsd + shippingCostUsd).toFixed(2));

  // Paystack Payment Stage (Authoritative transaction currency calculation)
  const txCurrency: SupportedCurrency = paystackConfig.currency || 'NGN';
  const txPriceConfigured = isPriceConfigured(pricing, txCurrency);
  const txUnitPrice = computeSellingPriceInCurrency(pricing, txCurrency);
  const txShippingCost = selectedShipping
    ? convertUsdToCurrency(selectedShipping.shippingCostUsd, pricing, txCurrency)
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

  const productThumb =
    activeVariant?.image ||
    cjProduct?.images?.[0] ||
    '/src/assets/images/fd308_unfolded_trio_1796218535155.jpg';

  const handleCountryDropdownChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const found = WORLD_COUNTRIES.find((c) => c.name === e.target.value);
    if (found) {
      setFormData({ ...formData, country: found.name });
    }
  };

  const verifyPaymentOnBackend = async (
    reference: string,
    cancelled = false
  ) => {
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
        // Server or database error during verification: preserve Paystack session & reference
        // so customer can retry verification instead of silently kicking back to checkout form.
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
        // Paystack explicitly reported cancelled, abandoned, or declined: NO order was created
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
        setErrorMsg(
          err?.message || 'Unable to open Paystack payment window. Please try again.'
        );
        setPaymentPhase('idle');
      },
    });
  };

  const handlePayNow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    if (variantOutOfStock) {
      setErrorMsg('The selected product option is currently out of stock. Please choose another option.');
      return;
    }

    if (exceedsVariantStock) {
      setErrorMsg(
        `Requested quantity (${quantity}) exceeds available stock (${activeVariant?.stock || 0}).`
      );
      return;
    }

    if (!txPriceConfigured || txUnitPrice <= 0) {
      setErrorMsg('Product payment configuration has not been completed in the Admin Dashboard yet.');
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

    if (!isPhoneValid) {
      setErrorMsg('Please enter a valid international phone number.');
      return;
    }

    setPaymentPhase('initializing');
    setErrorMsg('');
    setStatusNotice('');

    const trimmedPhone = phoneValue.trim();
    const fullPhoneNumber = trimmedPhone.startsWith('+')
      ? trimmedPhone
      : `${selectedCountry.dialCode} ${trimmedPhone}`;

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

      // Duplicate payment guard: if checkout session already paid, show verified confirmation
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
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-2.5 sm:p-6">
      <div
        className="fixed inset-0 bg-slate-950/85 backdrop-blur-md transition-opacity"
        onClick={handleClose}
      />

      <div className="relative bg-slate-950 border border-cyan-500/40 rounded-2xl sm:rounded-3xl max-w-2xl w-full p-4 sm:p-8 shadow-2xl z-10 overflow-hidden my-auto">
        {step === 'form' ? (
          <div>
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-900 mb-5 sm:mb-6">
              <div className="min-w-0">
                <span className="text-[10px] text-cyan-400 font-mono font-bold uppercase tracking-wider block mb-0.5 truncate">
                  Auggie Tech Secure Checkout{' '}
                  {paystackConfig.configured && paystackConfig.testMode ? '· Test Mode' : ''}
                </span>
                <h2 className="text-lg sm:text-2xl font-black text-white">
                  Customer Shipping & Details
                </h2>
              </div>
              <button
                type="button"
                onClick={handleClose}
                disabled={isBusy}
                className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white disabled:opacity-40"
                aria-label="Close checkout"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Product & Variant Summary */}
            <div className="bg-slate-900 border border-cyan-500/30 rounded-2xl p-4 mb-5 space-y-3">
              <div className="flex items-center gap-4">
                <img
                  src={productThumb}
                  alt={product.name}
                  onError={(e) => {
                    const fallback = '/src/assets/images/fd308_unfolded_trio_1796218535155.jpg';
                    if (e.currentTarget.getAttribute('src') !== fallback) {
                      e.currentTarget.src = fallback;
                    }
                  }}
                  className="w-16 h-16 object-cover rounded-xl bg-slate-950 border border-slate-800 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <h4 className="text-white font-bold text-sm truncate">
                    {cjProduct?.name || product.name}
                  </h4>
                  <div className="flex flex-wrap items-center justify-between gap-2 mt-1 text-xs text-slate-300">
                    <span>
                      Qty: <strong className="text-cyan-400 font-mono">{quantity}</strong>
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span>Unit:</span>
                      <strong className="text-white font-mono">
                        {displayPriceConfigured ? formatUsd(unitDisplayUsd) : 'Price Pending'}
                      </strong>
                      {displayPriceConfigured && unitOriginalUsd > unitDisplayUsd && (
                        <span className="text-slate-400 line-through font-mono text-[11px]">
                          {formatUsd(unitOriginalUsd)}
                        </span>
                      )}
                      {discountPercent > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[9px] font-extrabold uppercase tracking-wider">
                          {discountPercent}% OFF
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-[10px] text-slate-400 block">Subtotal</span>
                  <span className="text-white font-black font-mono text-base block">
                    {displayPriceConfigured ? formatUsd(subtotalUsd) : 'Price Pending'}
                  </span>
                  {displayPriceConfigured && originalSubtotalUsd > subtotalUsd && (
                    <span className="text-[11px] text-slate-400 line-through font-mono block">
                      {formatUsd(originalSubtotalUsd)}
                    </span>
                  )}
                </div>
              </div>

              {cjProduct && cjProduct.variants.length > 0 && (
                <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2 sm:gap-3 min-w-0">
                  <span className="text-xs text-slate-400 shrink-0">Option:</span>
                  <select
                    value={selectedVariantIdx}
                    onChange={(e) => onSelectVariant(Number(e.target.value))}
                    disabled={isBusy}
                    className="flex-1 min-w-0 max-w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 sm:px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-400 truncate"
                  >
                    {cjProduct.variants.map((v, idx) => (
                      <option key={v.optionId} value={idx}>
                        {v.variantKey} (
                        {v.inStock ? `${v.stock.toLocaleString()} in stock` : 'Out of stock'})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {statusNotice && (
              <div className="mb-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{statusNotice}</span>
              </div>
            )}

            {errorMsg && (
              <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handlePayNow} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    disabled={isBusy}
                    placeholder="Alex Mercer"
                    value={formData.fullName}
                    onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Email Address *</label>
                  <input
                    type="email"
                    required
                    maxLength={160}
                    disabled={isBusy}
                    placeholder="alex@example.com"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Phone Number (Worldwide International) *
                </label>
                <InternationalPhoneInput
                  value={phoneValue}
                  onChange={(phone, country, isValid) => {
                    setPhoneValue(phone);
                    setSelectedCountry(country);
                    setIsPhoneValid(isValid);
                  }}
                  defaultCountryCode={destinationCode}
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Delivery Address *</label>
                <input
                  type="text"
                  required
                  maxLength={250}
                  disabled={isBusy}
                  placeholder="14 Adeola Odeku Street"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">City *</label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    disabled={isBusy}
                    placeholder="Lagos / Abuja"
                    value={formData.city}
                    onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">State / Province *</label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    disabled={isBusy}
                    placeholder="Lagos State"
                    value={formData.state}
                    onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Postal Code *</label>
                  <input
                    type="text"
                    required
                    maxLength={32}
                    disabled={isBusy}
                    placeholder="100001"
                    value={formData.postalCode}
                    onChange={(e) => setFormData({ ...formData, postalCode: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 font-mono disabled:opacity-50"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Country *</label>
                <select
                  value={formData.country}
                  disabled={isBusy}
                  onChange={handleCountryDropdownChange}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                >
                  {WORLD_COUNTRIES.map((c) => (
                    <option key={c.code} value={c.name}>
                      {c.flag} {c.name} ({c.dialCode})
                    </option>
                  ))}
                </select>
              </div>

              {/* Customer-Facing Shipping Options (DHL Official Prioritized) */}
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Shipping Method ({destinationCountryObj?.name})</span>
                  </span>
                  {loadingShipping && (
                    <span className="text-[11px] text-cyan-400 flex items-center gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" /> Loading couriers...
                    </span>
                  )}
                </div>

                {shippingOptions.length > 0 ? (() => {
                  const sortedWithOriginalIndex = shippingOptions.map((opt, originalIdx) => ({
                    opt,
                    originalIdx,
                    isDhl: /dhl/i.test(opt.carrierName),
                  })).sort((a, b) => (b.isDhl ? 1 : 0) - (a.isDhl ? 1 : 0));

                  return (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                      {sortedWithOriginalIndex.map(({ opt, originalIdx, isDhl }) => {
                        const isSelected = originalIdx === selectedShippingIdx;
                        return (
                          <div
                            key={opt.shippingOptionId}
                            onClick={() => setSelectedShippingIdx(originalIdx)}
                            className={`relative flex flex-col justify-between p-3 rounded-2xl border text-xs cursor-pointer transition-all ${
                              isSelected
                                ? 'bg-cyan-500/15 border-cyan-400 text-white shadow-md shadow-cyan-500/10 ring-1 ring-cyan-400/50'
                                : 'bg-slate-950 border-slate-800 hover:border-slate-700 text-slate-300'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2 mb-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <input
                                  type="radio"
                                  name="shippingMethod"
                                  checked={isSelected}
                                  onChange={() => setSelectedShippingIdx(originalIdx)}
                                  className="accent-cyan-400 mt-0.5 shrink-0"
                                />
                                <span className="font-bold text-white truncate text-xs">
                                  {isDhl ? 'DHL Official Express' : opt.carrierName}
                                </span>
                              </div>
                              {isDhl && (
                                <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[9px] font-extrabold uppercase tracking-wider shrink-0 border border-cyan-400/30">
                                  Recommended
                                </span>
                              )}
                            </div>
                            <div className="flex items-center justify-between gap-2 mt-1 pt-1.5 border-t border-slate-800/80">
                              <span className="text-[11px] text-slate-400">
                                ⏱ {opt.estimatedDelivery}{' '}
                                {/^\d+(-\d+)?$/.test(opt.estimatedDelivery) ? 'days' : ''}
                              </span>
                              <span className="font-mono font-bold text-cyan-300 text-xs shrink-0">
                                {opt.shippingCostUsd === 0 ? 'Free' : formatUsd(opt.shippingCostUsd)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })() : (
                  <p className="text-xs text-slate-400">
                    Shipping options calculated upon destination confirmation.
                  </p>
                )}
              </div>

              {(variantOutOfStock || exceedsVariantStock) && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    {variantOutOfStock
                      ? 'This product option is currently out of stock. Select an in-stock option above.'
                      : `Requested quantity (${quantity}) exceeds available stock (${activeVariant?.stock || 0}).`}
                  </span>
                </div>
              )}

              {!txPriceConfigured && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    Product payment price has not been configured in the Admin Dashboard yet.
                  </span>
                </div>
              )}

              {/* USD Order Total & Proceed to Paystack */}
              <div className="pt-4 border-t border-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className="text-xs text-slate-400 uppercase tracking-wider font-semibold">
                      Order Total ({currency}){shippingCostUsd > 0 ? ' incl. shipping' : ''}
                    </span>
                    {discountPercent > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[9px] font-extrabold uppercase tracking-wider">
                        {discountPercent}% OFF
                      </span>
                    )}
                  </div>
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-2xl sm:text-3xl font-black text-white font-mono tabular-nums">
                      {displayPriceConfigured ? formatUsd(displayTotalUsd) : 'Price Pending'}
                    </span>
                    {displayPriceConfigured && originalSubtotalUsd > subtotalUsd && (
                      <span className="text-xs sm:text-sm text-slate-400 line-through decoration-slate-400 decoration-[1.5px] font-mono tabular-nums">
                        {formatUsd(originalSubtotalUsd)}
                      </span>
                    )}
                    {txPriceConfigured && txCurrency === 'NGN' && (
                      <span className="text-xs font-mono font-bold text-cyan-300">
                        (≈ {formatNgn(txTotal)} NGN)
                      </span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 mt-1">
                    <ShieldCheck className="w-3 h-3 text-emerald-400" />
                    Secured by Paystack{paystackConfig.testMode ? ' (Test Mode)' : ''} · Order created after verification
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={
                    isBusy ||
                    !txPriceConfigured ||
                    !displayPriceConfigured ||
                    variantOutOfStock ||
                    exceedsVariantStock
                  }
                  className="w-full sm:w-auto px-6 sm:px-9 py-3.5 sm:py-4 bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-white font-black text-sm rounded-xl shadow-xl shadow-cyan-600/40 flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                >
                  {paymentPhase === 'initializing' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>STARTING PAYSTACK...</span>
                    </>
                  ) : variantOutOfStock ? (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>OUT OF STOCK</span>
                    </>
                  ) : !displayPriceConfigured || !txPriceConfigured ? (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>PRICE PENDING</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>BUY NOW · {formatUsd(displayTotalUsd)}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        ) : step === 'paystack' && paystackSession ? (
          <div className="py-4 sm:py-6 text-center space-y-5">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-cyan-500/10 border border-cyan-500/35 flex items-center justify-center text-cyan-400">
              {paymentPhase === 'verifying' ? (
                <Loader2 className="w-7 h-7 animate-spin" />
              ) : (
                <Lock className="w-7 h-7" />
              )}
            </div>

            <div>
              <span className="text-[10px] text-cyan-400 font-mono font-bold uppercase tracking-wider block mb-1">
                Paystack Secure Payment{paystackConfig.testMode ? ' · Test Mode' : ''}
              </span>
              <h2 className="text-xl sm:text-2xl font-black text-white">
                Complete Your Payment
              </h2>
              <p className="text-xs sm:text-sm text-slate-300 mt-1.5 max-w-md mx-auto">
                {paymentPhase === 'verifying'
                  ? 'Verifying your Paystack transaction with the server...'
                  : 'Complete your payment in the Paystack payment window to confirm your order.'}
              </p>
            </div>

            <div className="bg-slate-900 border border-cyan-500/35 rounded-2xl p-5 max-w-md mx-auto space-y-2">
              <div className="text-xl sm:text-2xl font-black text-white font-mono">
                Total Payment:{' '}
                {paystackSession.currency === 'NGN'
                  ? `${formatNgn(paystackSession.amount)} NGN`
                  : formatUsd(paystackSession.amount)}
              </div>
              <div className="text-xs text-slate-400 font-mono">
                Ref: <span className="text-slate-200">{paystackSession.reference}</span>
              </div>
              <div className="text-xs text-slate-400">
                Customer: <span className="text-slate-200">{formData.email}</span>
              </div>
            </div>

            {errorMsg && (
              <div className="max-w-md mx-auto p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 text-rose-300 text-xs text-left flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <div className="space-y-1">
                  <p className="font-bold text-rose-200">Payment Verification Error</p>
                  <p>{errorMsg}</p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {errorMsg ? (
                <button
                  type="button"
                  disabled={paymentPhase === 'verifying'}
                  onClick={() => verifyPaymentOnBackend(paystackSession.reference, false)}
                  className="px-6 py-3 bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-white font-bold text-xs rounded-xl shadow-lg inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{paymentPhase === 'verifying' ? 'Verifying...' : 'Retry Verification'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={paymentPhase === 'verifying'}
                  onClick={() =>
                    launchPaystackGateway(paystackSession.accessCode, paystackSession.reference)
                  }
                  className="px-6 py-3 bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-white font-bold text-xs rounded-xl shadow-lg inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <Lock className="w-4 h-4" />
                  <span>Open Paystack Payment</span>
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
                className="px-5 py-3 bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-300 hover:text-white font-bold text-xs rounded-xl disabled:opacity-50"
              >
                Back to Details
              </button>
            </div>
          </div>
        ) : (
          <div className="text-center py-6">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <span className="px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-300 font-mono text-xs font-bold border border-emerald-500/30 mb-3 inline-block">
              Payment Verified & Order Confirmed {confirmedMode === 'test' ? '(Test Mode)' : ''}
            </span>

            <h2 className="text-2xl font-black text-white mb-2">
              Thank You, {formData.fullName}!
            </h2>
            <p className="text-slate-300 text-xs sm:text-sm max-w-sm mx-auto mb-6">
              Your payment for {quantity}x {activeVariant?.variantKey || 'Standard'} ({product.name}) has been verified.{' '}
              {emailConfirmationSent
                ? `Confirmation updates have been sent to ${formData.email}.`
                : 'Save your Order Reference below to track live order status anytime.'}
            </p>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 max-w-xs mx-auto mb-6 text-left text-xs space-y-2 font-mono">
              <div className="flex justify-between text-slate-400">
                <span>Order Ref:</span>
                <span className="font-bold text-cyan-400">{orderRef}</span>
              </div>
              {paymentReference && (
                <div className="flex justify-between text-slate-400 gap-2">
                  <span>Payment Ref:</span>
                  <span className="text-slate-200 truncate max-w-[165px]">
                    {paymentReference}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-slate-400">
                <span>Paid Total:</span>
                <span className="text-emerald-300 font-bold">
                  {confirmedCurrency === 'NGN'
                    ? `${formatNgn(confirmedTotalNgn)} NGN`
                    : formatMoney(confirmedTotalNgn, pricing, confirmedCurrency)}
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Shipping:</span>
                <span className="text-white truncate max-w-[160px]">
                  {selectedShipping?.carrierName || 'Standard'}
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Country:</span>
                <span className="text-white">{formData.country}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  const ref = orderRef;
                  handleClose();
                  onTrackOrder(ref);
                }}
                className="px-6 py-3 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs rounded-xl shadow-lg inline-flex items-center gap-2 transition-all"
              >
                <PackageSearch className="w-4 h-4" />
                <span>Track My Order</span>
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="px-6 py-3 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl transition-all"
              >
                Return to Homepage
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
