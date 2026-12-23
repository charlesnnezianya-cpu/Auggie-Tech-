import React from 'react';
import {
  Crosshair,
  SunMedium,
  Users,
  Check,
  ArrowLeft,
  ArrowRight,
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

const FALLBACK_GALLERY = [
  '/src/assets/images/cjyd_feature_main.jpg',
  '/src/assets/images/cjyd_feature_arcade.jpg',
  '/src/assets/images/cjyd_feature_kit.jpg',
  '/src/assets/images/cjyd_feature_colors.jpeg',
  '/src/assets/images/cjyd_feature_alt.jpg',
];

export const FeaturesPage: React.FC<FeaturesPageProps> = ({
  product,
  cjProduct,
  selectedVariantIdx,
  onSelectVariant,
  pricing,
  currency: _currency,
  onBackToHome,
  onOrderNow,
}) => {
  const unitDisplayUsd = getDisplayPriceUsd(pricing);
  const unitOriginalUsd = getOriginalDisplayPriceUsd(pricing);
  const unitNgnAmount = getNgnPaymentAmount(pricing);
  const discountPercent = computeDiscountPercent(unitDisplayUsd, unitOriginalUsd);
  const priceConfigured = unitDisplayUsd > 0;
  const displayPrice = priceConfigured ? formatUsd(unitDisplayUsd) : 'Price pending';
  const originalPrice = formatUsd(unitOriginalUsd);
  const activeVariant = cjProduct?.variants?.[selectedVariantIdx] || cjProduct?.variants?.[0];
  const variantOutOfStock = Boolean(
    cjProduct && activeVariant && (!activeVariant.inStock || activeVariant.stock <= 0)
  );

  const galleryImages =
    cjProduct && cjProduct.images.length > 0 ? cjProduct.images : FALLBACK_GALLERY;

  const mergedSpecs = [
    ...(cjProduct?.specs || []).filter((s) => !/sku|cj/i.test(s.label)),
    ...product.specs.filter(
      (s) => !(cjProduct?.specs || []).some((c) => c.label.toLowerCase() === s.label.toLowerCase())
    ),
  ];

  return (
    <div className="min-h-screen pt-24 pb-20 bg-[#0b1424] bg-[radial-gradient(ellipse_75%_40%_at_50%_0%,rgba(56,189,248,0.12),transparent_70%)] text-slate-100 overflow-x-hidden">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Back Link */}
        <button
          type="button"
          onClick={onBackToHome}
          className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white text-sm font-medium mb-8 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to home</span>
        </button>

        {/* Open Editorial Header */}
        <header className="max-w-3xl mb-10 sm:mb-12">
          <h1 className="text-3xl sm:text-5xl font-extrabold text-white tracking-tight leading-[1.1] mb-4">
            {cjProduct?.name || product.name}
          </h1>
          <p className="text-slate-300 text-base leading-relaxed max-w-2xl">
            {cjProduct?.description || product.description}
          </p>

          {/* Clean Unboxed Price & Availability Row */}
          <div className="mt-6 flex flex-wrap items-baseline gap-x-4 gap-y-2">
            <span className="text-2xl sm:text-3xl font-bold text-white tabular-nums">
              {displayPrice}
            </span>
            {priceConfigured && unitOriginalUsd > unitDisplayUsd && (
              <span className="text-base text-slate-400 line-through tabular-nums">
                {originalPrice}
              </span>
            )}
            {discountPercent > 0 && (
              <span className="text-sm font-medium text-emerald-300 tabular-nums">
                Save {discountPercent}%
              </span>
            )}
            <span aria-hidden="true" className="text-slate-600 hidden sm:inline">·</span>
            {cjProduct && (
              <span className="text-sm text-slate-300 tabular-nums">
                {cjProduct.totalStock > 0
                  ? `${cjProduct.totalStock.toLocaleString()} in stock`
                  : 'Currently restocking'}
              </span>
            )}
            <span aria-hidden="true" className="text-slate-600 hidden sm:inline">·</span>
            <span
              className={`text-sm tabular-nums ${
                unitNgnAmount > 0 ? 'text-sky-300' : 'text-amber-300'
              }`}
            >
              {unitNgnAmount > 0
                ? `Paystack: ${formatNgn(unitNgnAmount)} NGN`
                : 'NGN checkout rate pending confirmation'}
            </span>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-4">
            <button
              type="button"
              disabled={!priceConfigured || variantOutOfStock}
              onClick={onOrderNow}
              className="min-h-[44px] px-7 py-2.5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-semibold text-sm rounded-lg transition-all active:scale-[0.98] inline-flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span>
                {variantOutOfStock
                  ? 'Out of stock'
                  : priceConfigured
                    ? 'Order now'
                    : 'Price pending'}
              </span>
              {priceConfigured && !variantOutOfStock && <ArrowRight className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Bright Showcase Stage — Genuine Colors Pop on Clean White Surface */}
        <figure className="mb-14 sm:mb-16">
          <div className="aspect-[16/10] w-full overflow-hidden bg-white rounded-2xl flex items-center justify-center p-3 sm:p-6">
            <img
              src="/src/assets/images/cjyd_feature_main.jpg"
              alt="Auggie Tech Children's Laser Battle Gun & Projection Toy Set Overview"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain object-center"
            />
          </div>
          <figcaption className="mt-3 text-xs sm:text-sm text-slate-400">
            Dual RX-05 blasters in Red &amp; Blue, CSTAG projection arcade base, and interchangeable target slides.
          </figcaption>
        </figure>

        {/* Variant Selection — Clean Hairline Rows (No Heavy Outer Card) */}
        {cjProduct && cjProduct.variants.length > 0 && (
          <section className="mb-14 sm:mb-16 pb-10 border-b border-white/10">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-5">
              <h2 className="text-lg font-semibold text-white">Select option</h2>
              <span className="text-xs text-slate-400">
                Selected: <span className="text-slate-200 font-medium">{activeVariant?.variantKey}</span>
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
                    className={`flex items-center gap-3 p-2.5 rounded-xl border text-left transition-colors ${
                      selected
                        ? 'bg-sky-500/12 border-sky-400/70 text-white'
                        : 'bg-white/[0.03] border-white/10 hover:border-white/25 text-slate-200'
                    }`}
                  >
                    {variant.image && (
                      <img
                        src={variant.image}
                        alt={variant.variantKey}
                        onError={(e) => {
                          const fallback = '/src/assets/images/cjyd_feature_main.jpg';
                          if (e.currentTarget.getAttribute('src') !== fallback) {
                            e.currentTarget.src = fallback;
                          }
                        }}
                        className="w-12 h-12 rounded-lg object-cover bg-white shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{variant.variantKey}</p>
                      <p className="text-xs text-slate-400 tabular-nums">
                        {variant.inStock
                          ? `${variant.stock.toLocaleString()} in stock`
                          : 'Out of stock'}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Core Product Highlights — Flat Open Columns with Top Hairlines */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-8 lg:gap-10 mb-16">
          <div className="border-t border-white/15 pt-5">
            <Crosshair className="w-5 h-5 text-sky-400 mb-3" />
            <h3 className="text-lg font-semibold text-white mb-2">Dual RX-05 laser blasters</h3>
            <p className="text-slate-300 text-sm leading-relaxed mb-3">
              Includes Red and Blue simulated infrared blasters with 6-shot capacity, team selector, and realistic digital sound effects for active multiplayer play.
            </p>
            <p className="text-xs text-slate-400">Safe infrared sensing technology</p>
          </div>

          <div className="border-t border-white/15 pt-5">
            <SunMedium className="w-5 h-5 text-sky-400 mb-3" />
            <h3 className="text-lg font-semibold text-white mb-2">Projection game arcade</h3>
            <p className="text-slate-300 text-sm leading-relaxed mb-3">
              The rotating white and orange base unit projects targets onto indoor walls using 4 interchangeable image slides with an integrated LED score display.
            </p>
            <p className="text-xs text-slate-400">4 interchangeable target slides</p>
          </div>

          <div className="border-t border-white/15 pt-5">
            <Users className="w-5 h-5 text-sky-400 mb-3" />
            <h3 className="text-lg font-semibold text-white mb-2">Skill-building play</h3>
            <p className="text-slate-300 text-sm leading-relaxed mb-3">
              Designed for kids and teens aged 7–14 to sharpen hand-eye coordination, visual perception, and logical thinking in solo, head-to-head, or co-op modes.
            </p>
            <p className="text-xs text-slate-400">Ages 7–14 years</p>
          </div>
        </section>

        {/* Product Image Gallery — Clean Bright White Tiles */}
        {galleryImages.length > 0 && (
          <section className="mb-16 pt-12 border-t border-white/10">
            <div className="mb-6">
              <h2 className="text-2xl font-bold text-white mb-1">Product gallery</h2>
              <p className="text-slate-400 text-sm">
                Authentic supplier views in original product colors.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 sm:gap-4">
              {galleryImages.slice(0, 8).map((imgUrl, i) => (
                <div
                  key={`${imgUrl}-${i}`}
                  className="bg-white rounded-xl overflow-hidden aspect-square p-2.5 flex items-center justify-center group"
                >
                  <img
                    src={imgUrl}
                    alt={`${cjProduct?.name || product.name} View ${i + 1}`}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      const parent = e.currentTarget.parentElement;
                      if (parent) parent.style.display = 'none';
                    }}
                    className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Projection Arcade Feature Spotlight — Open Split Layout */}
        <section className="mb-16 pt-12 border-t border-white/10 grid grid-cols-1 md:grid-cols-2 gap-8 lg:gap-12 items-center">
          <div>
            <p className="text-xs font-medium text-sky-300 mb-2">Interactive projection mode</p>
            <h2 className="text-2xl sm:text-3xl font-bold text-white mb-3 leading-tight">
              4 ways to play with clear lens focus
            </h2>
            <p className="text-slate-300 text-sm sm:text-base leading-relaxed mb-5">
              Rotate the front projection lens left or right until the target image sharpens on the wall, pick from Shark, Dinosaur, Astronaut Duck, or Robot slides, and challenge friends or train solo.
            </p>
            <ul className="space-y-2.5 text-sm text-slate-200">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                <span>Simulated infrared targeting with no visible laser beam</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                <span>4 interchangeable target slides with sound effects</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                <span>Digital LED score counter on the projection base</span>
              </li>
            </ul>
          </div>
          <div className="bg-white rounded-2xl overflow-hidden p-3 flex items-center justify-center aspect-[4/3]">
            <img
              src="/src/assets/images/cjyd_feature_arcade.jpg"
              alt="Laser Tag Projecting Game Arcade Features & Modes"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
        </section>

        {/* Play Modes & Box Contents — Open Columns */}
        <section className="mb-16 pt-12 border-t border-white/10">
          <div className="mb-8">
            <h2 className="text-2xl sm:text-3xl font-bold text-white mb-1.5">
              Play modes &amp; box contents
            </h2>
            <p className="text-slate-400 text-sm">
              Everything included in the Red &amp; Blue set for solo target practice and 2-player battles.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {product.compatibility.map((group, idx) => (
              <div key={idx}>
                <h3 className="text-base font-semibold text-white pb-2.5 mb-3 border-b border-white/12">
                  {group.category}
                </h3>
                <ul className="space-y-2.5">
                  {group.items.map((item, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm text-slate-300 leading-relaxed">
                      <Check className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        {/* Technical Specifications — Pure Hairline Table */}
        <section className="mb-16 pt-12 border-t border-white/10">
          <div className="mb-6">
            <h2 className="text-2xl sm:text-3xl font-bold text-white mb-1.5">
              Product specifications
            </h2>
            <p className="text-slate-400 text-sm">
              Verified dimensions, materials, and supplier product attributes.
            </p>
          </div>

          <dl className="divide-y divide-white/10 border-y border-white/10">
            {mergedSpecs.map((spec, idx) => (
              <div
                key={idx}
                className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 py-3.5"
              >
                <dt className="text-slate-400 text-sm">{spec.label}</dt>
                <dd className="text-slate-100 text-sm font-medium sm:text-right tabular-nums">
                  {spec.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Bottom Call to Action — Clean Open Section */}
        <section className="pt-8 pb-4 text-center max-w-2xl mx-auto">
          <h2 className="text-2xl sm:text-4xl font-bold text-white mb-3">
            Ready to level up game night?
          </h2>
          <p className="text-slate-300 text-sm sm:text-base mb-5">
            {priceConfigured
              ? "Order the Auggie Tech Children's Laser Battle Gun & Projection Toy Set today."
              : 'Selling price will appear once configured in the store admin dashboard.'}
          </p>
          {priceConfigured && (
            <div className="flex items-baseline justify-center gap-3 mb-6">
              <span className="text-3xl font-bold text-white tabular-nums">{displayPrice}</span>
              {unitOriginalUsd > unitDisplayUsd && (
                <span className="text-base text-slate-400 line-through tabular-nums">
                  {originalPrice}
                </span>
              )}
              {discountPercent > 0 && (
                <span className="text-sm font-medium text-emerald-300 tabular-nums">
                  {discountPercent}% off
                </span>
              )}
            </div>
          )}
          <button
            type="button"
            disabled={!priceConfigured || variantOutOfStock}
            onClick={onOrderNow}
            className="w-full sm:w-auto min-h-[46px] px-9 py-3 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-semibold text-sm rounded-lg inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>
              {variantOutOfStock
                ? 'Out of stock'
                : priceConfigured
                  ? 'Order now'
                  : 'Price pending'}
            </span>
            {priceConfigured && !variantOutOfStock && <ArrowRight className="w-4 h-4" />}
          </button>
        </section>
      </div>
    </div>
  );
};
