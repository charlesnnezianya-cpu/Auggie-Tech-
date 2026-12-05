import React from 'react';
import {
  Smartphone,
  Watch,
  Headphones,
  Minimize2,
  CheckCircle2,
  Zap,
  ArrowLeft,
  PackageCheck,
} from 'lucide-react';
import {
  Product,
  CJProductPublic,
  PublicPricingConfig,
  SupportedCurrency,
} from '../types';
import {
  computeDiscountPercent,
  formatNgn,
  formatUsd,
  getDisplayPriceUsd,
  getNgnPaymentAmount,
  getOriginalDisplayPriceUsd,
} from '../lib/currency';

interface FeaturesPageProps {
  product: Product;
  cjProduct: CJProductPublic | null;
  selectedVariantIdx: number;
  onSelectVariant: (idx: number) => void;
  pricing: PublicPricingConfig;
  currency: SupportedCurrency;
  onBackToHome: () => void;
  onOrderNow: () => void;
}

export const FeaturesPage: React.FC<FeaturesPageProps> = ({
  product,
  cjProduct,
  selectedVariantIdx,
  onSelectVariant,
  pricing,
  currency,
  onBackToHome,
  onOrderNow,
}) => {
  const unitDisplayUsd = getDisplayPriceUsd(pricing);
  const unitOriginalUsd = getOriginalDisplayPriceUsd(pricing);
  const unitNgnAmount = getNgnPaymentAmount(pricing);
  const discountPercent = computeDiscountPercent(unitDisplayUsd, unitOriginalUsd);
  const priceConfigured = unitDisplayUsd > 0;
  const displayPrice = priceConfigured ? formatUsd(unitDisplayUsd) : 'Price Pending';
  const originalPrice = formatUsd(unitOriginalUsd);
  const activeVariant = cjProduct?.variants?.[selectedVariantIdx] || cjProduct?.variants?.[0];
  const variantOutOfStock = Boolean(
    cjProduct && activeVariant && (!activeVariant.inStock || activeVariant.stock <= 0)
  );

  const mergedSpecs = [
    ...(cjProduct?.specs || []).filter((s) => !/sku|cj/i.test(s.label)),
    ...product.specs.filter(
      (s) => !(cjProduct?.specs || []).some((c) => c.label.toLowerCase() === s.label.toLowerCase())
    ),
  ];

  return (
    <div className="min-h-screen pt-24 pb-20 bg-slate-950 text-white overflow-x-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Back Link */}
        <button
          type="button"
          onClick={onBackToHome}
          className="inline-flex items-center gap-2 text-cyan-400 hover:text-cyan-300 text-xs font-bold uppercase tracking-wider mb-8 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Homepage</span>
        </button>

        {/* Header */}
        <div className="text-center max-w-3xl mx-auto mb-10 sm:mb-12">
          <h1 className="text-2xl sm:text-5xl font-black text-white tracking-tight mb-4">
            {cjProduct?.name || product.name}
          </h1>
          <p className="text-slate-300 text-sm sm:text-base leading-relaxed">
            {cjProduct?.description || product.description}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs">
            {cjProduct && (
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-mono font-bold">
                <PackageCheck className="w-4 h-4" />
                <span>
                  {cjProduct.totalStock > 0
                    ? `In Stock · ${cjProduct.totalStock.toLocaleString()} Available`
                    : 'Currently Restocking'}
                </span>
              </span>
            )}
            <div className="inline-flex items-center gap-2.5 px-4 py-1.5 rounded-xl bg-slate-900 border border-cyan-500/30">
              <span className="text-base sm:text-lg font-black text-white font-mono tabular-nums">
                {displayPrice}
              </span>
              {priceConfigured && unitOriginalUsd > unitDisplayUsd && (
                <span className="text-xs sm:text-sm text-slate-400 line-through decoration-slate-400 decoration-[1.5px] font-mono tabular-nums">
                  {originalPrice}
                </span>
              )}
              {unitNgnAmount > 0 && (
                <span className="text-[11px] text-cyan-300 font-mono font-semibold">
                  · ≈ {formatNgn(unitNgnAmount)} NGN
                </span>
              )}
              {discountPercent > 0 && (
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[10px] font-extrabold tracking-wider uppercase">
                  {discountPercent}% OFF
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Product Variants Selector */}
        {cjProduct && cjProduct.variants.length > 0 && (
          <div className="max-w-5xl mx-auto mb-12 bg-slate-900 border border-cyan-500/30 rounded-3xl p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <h2 className="text-sm font-bold uppercase tracking-wider text-cyan-400">
                Available Product Options
              </h2>
              <span className="text-xs text-slate-400 font-medium">
                Selected: <strong className="text-white">{activeVariant?.variantKey}</strong>
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {cjProduct.variants.map((variant, idx) => {
                const selected = idx === selectedVariantIdx;
                return (
                  <button
                    key={variant.optionId}
                    type="button"
                    onClick={() => onSelectVariant(idx)}
                    className={`flex items-center gap-3 p-3 rounded-2xl border text-left transition-all ${
                      selected
                        ? 'bg-cyan-500/10 border-cyan-400 shadow-lg shadow-cyan-500/10'
                        : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {variant.image && (
                      <img
                        src={variant.image}
                        alt={variant.variantKey}
                        onError={(e) => {
                          const fallback = '/src/assets/images/fd308_front_hardware_1796218535443.jpg';
                          if (e.currentTarget.getAttribute('src') !== fallback) {
                            e.currentTarget.src = fallback;
                          }
                        }}
                        className="w-12 h-12 rounded-xl object-cover border border-slate-800 shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">{variant.variantKey}</p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {variant.inStock
                          ? `${variant.stock.toLocaleString()} units in stock`
                          : 'Out of stock'}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Featured Image Showcase 1: Trio Overview */}
        <div className="relative rounded-3xl overflow-hidden bg-slate-900 border border-cyan-500/40 mb-16 shadow-2xl max-w-5xl mx-auto p-4 sm:p-6">
          <div className="aspect-[16/10] w-full overflow-hidden bg-slate-950 rounded-2xl flex items-center justify-center">
            <img
              src="/src/assets/images/fd308_unfolded_trio_1796218535155.jpg"
              alt="Auggie Tech FD-308 3-in-1 Charging Station Trio View"
              className="w-full h-full object-contain object-center"
            />
          </div>
          <div className="mt-4 text-center">
            <span className="text-xs font-bold text-cyan-400 uppercase tracking-widest">
              Simultaneous Triple-Device Power Delivery
            </span>
          </div>
        </div>

        {/* Core Charging Zones */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-16">
          <div className="bg-slate-900 border border-cyan-500/30 rounded-3xl p-8 shadow-xl flex flex-col justify-between">
            <div>
              <div className="w-12 h-12 rounded-2xl bg-slate-950 border border-cyan-500/40 flex items-center justify-center text-cyan-400 mb-6">
                <Smartphone className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-white mb-3">Smartphone Stand</h3>
              <p className="text-slate-300 text-sm leading-relaxed mb-4">
                N52 neodymium rare-earth magnets align your phone instantly in portrait or landscape while delivering up to 15W of rapid Qi2 wireless power.
              </p>
            </div>
            <span className="text-xs text-cyan-400 font-mono font-bold pt-4 border-t border-slate-800">
              15W Fast Wireless Output
            </span>
          </div>

          <div className="bg-slate-900 border border-cyan-500/30 rounded-3xl p-8 shadow-xl flex flex-col justify-between">
            <div>
              <div className="w-12 h-12 rounded-2xl bg-slate-950 border border-blue-500/40 flex items-center justify-center text-blue-400 mb-6">
                <Watch className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-white mb-3">Smartwatch Cradle</h3>
              <p className="text-slate-300 text-sm leading-relaxed mb-4">
                Dedicated magnetic watch charging module securely holds your smartwatch at optimal nightstand viewing angles for bedside alarms.
              </p>
            </div>
            <span className="text-xs text-blue-400 font-mono font-bold pt-4 border-t border-slate-800">
              3W Secure Charging Puck
            </span>
          </div>

          <div className="bg-slate-900 border border-cyan-500/30 rounded-3xl p-8 shadow-xl flex flex-col justify-between">
            <div>
              <div className="w-12 h-12 rounded-2xl bg-slate-950 border border-indigo-500/40 flex items-center justify-center text-indigo-400 mb-6">
                <Headphones className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold text-white mb-3">Wireless Earbuds Pad</h3>
              <p className="text-slate-300 text-sm leading-relaxed mb-4">
                Optimized recessed acoustic charging zone with non-slip silicone padding keeps your wireless earbud cases securely anchored.
              </p>
            </div>
            <span className="text-xs text-indigo-400 font-mono font-bold pt-4 border-t border-slate-800">
              5W Qi Acoustic Pad
            </span>
          </div>
        </div>

        {/* Product Image Gallery */}
        {cjProduct && cjProduct.images.length > 0 && (
          <div className="max-w-5xl mx-auto mb-16">
            <div className="text-center max-w-2xl mx-auto mb-8">
              <h2 className="text-2xl sm:text-3xl font-black text-white mb-2">
                Product Gallery
              </h2>
              <p className="text-slate-400 text-xs sm:text-sm">
                Detailed views of the FD-308 3-in-1 Wireless Charging Station
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {cjProduct.images.slice(0, 8).map((imgUrl, i) => (
                <div
                  key={imgUrl}
                  className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden aspect-square p-2 flex items-center justify-center"
                >
                  <img
                    src={imgUrl}
                    alt={`${cjProduct.name} View ${i + 1}`}
                    loading="lazy"
                    onError={(e) => {
                      const parent = e.currentTarget.parentElement;
                      if (parent) parent.style.display = 'none';
                    }}
                    className="w-full h-full object-contain rounded-xl"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Foldable Design Section */}
        <div className="bg-slate-900/80 border border-cyan-500/30 rounded-3xl p-8 sm:p-12 mb-16 shadow-2xl max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-400 text-xs font-bold uppercase mb-4">
              <Minimize2 className="w-3.5 h-3.5" /> Portability Engineering
            </div>
            <h3 className="text-2xl sm:text-3xl font-black text-white mb-4">
              Foldable Design for Travel
            </h3>
            <p className="text-slate-300 text-sm sm:text-base leading-relaxed mb-6">
              Constructed with dual hinges, the station folds compactly into a travel-ready square profile. Effortlessly pack it into your backpack or briefcase when traveling.
            </p>
            <ul className="space-y-3 text-sm text-slate-300">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-cyan-400" /> Tri-fold compact travel form
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-cyan-400" /> Convertible upright magnetic stand mode
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-cyan-400" /> Simultaneous 3-device charging layout
              </li>
            </ul>
          </div>
          <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden p-3 flex items-center justify-center aspect-[4/3]">
            <img
              src="/src/assets/images/fd308_folded_travel_1796218536287.jpg"
              alt="FD-308 Folded 180° Compact Travel Form"
              className="w-full h-full object-contain rounded-xl"
            />
          </div>
        </div>

        {/* Compatibility Section */}
        <div className="mb-16 max-w-5xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <h2 className="text-2xl sm:text-4xl font-black text-white mb-3">Device Compatibility</h2>
            <p className="text-slate-300 text-sm">
              Supports Qi-enabled smartphones, compatible smartwatches, and wireless earbuds.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {product.compatibility.map((group, idx) => (
              <div
                key={idx}
                className="bg-slate-900 border border-cyan-500/30 rounded-3xl p-6 shadow-xl flex flex-col justify-between"
              >
                <div>
                  <h3 className="text-lg font-bold text-cyan-400 mb-4 pb-2 border-b border-slate-800">
                    {group.category}
                  </h3>
                  <ul className="space-y-2.5">
                    {group.items.map((item, i) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-slate-300">
                        <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Technical Specifications */}
        <div className="mb-16 max-w-5xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <h2 className="text-2xl sm:text-4xl font-black text-white mb-3">
              Technical Specifications
            </h2>
            <p className="text-slate-300 text-sm">
              Verified product attributes and electrical parameters.
            </p>
          </div>

          <div className="bg-slate-900 border border-cyan-500/30 rounded-3xl overflow-hidden shadow-2xl">
            <div className="divide-y divide-slate-800">
              {mergedSpecs.map((spec, idx) => (
                <div key={idx} className="flex flex-col sm:flex-row justify-between px-6 py-4">
                  <span className="text-slate-400 text-sm font-medium">{spec.label}</span>
                  <span className="text-white text-sm font-mono font-semibold sm:text-right">
                    {spec.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Call to Action */}
        <div className="max-w-4xl mx-auto bg-gradient-to-r from-cyan-950 via-slate-900 to-indigo-950 border border-cyan-500/40 rounded-3xl p-6 sm:p-12 text-center shadow-2xl">
          <h2 className="text-xl sm:text-4xl font-black text-white mb-3">
            Ready to Upgrade Your Workspace?
          </h2>
          <p className="text-slate-300 text-sm mb-4 max-w-md mx-auto">
            {priceConfigured
              ? 'Order the Auggie Tech FD-308 3-in-1 Magnetic Wireless Charging Station today.'
              : 'Selling price will appear once configured in the store admin dashboard.'}
          </p>
          {priceConfigured && (
            <div className="flex items-center justify-center gap-3 mb-6">
              <span className="text-2xl sm:text-3xl font-black text-white font-mono tabular-nums">
                {displayPrice}
              </span>
              {unitOriginalUsd > unitDisplayUsd && (
                <span className="text-sm sm:text-base text-slate-400 line-through decoration-slate-400 decoration-[1.5px] font-mono tabular-nums">
                  {originalPrice}
                </span>
              )}
              {discountPercent > 0 && (
                <span className="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-xs font-extrabold tracking-wider uppercase">
                  {discountPercent}% OFF
                </span>
              )}
            </div>
          )}
          <button
            type="button"
            disabled={!priceConfigured || variantOutOfStock}
            onClick={onOrderNow}
            className="w-full sm:w-auto px-8 sm:px-12 py-4 bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-white font-black text-sm sm:text-base rounded-2xl shadow-xl shadow-cyan-600/40 inline-flex items-center justify-center gap-3 transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Zap className="w-5 h-5 fill-current" />
            <span>
              {variantOutOfStock
                ? 'OUT OF STOCK'
                : priceConfigured
                  ? 'ORDER NOW'
                  : 'PRICE PENDING'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
