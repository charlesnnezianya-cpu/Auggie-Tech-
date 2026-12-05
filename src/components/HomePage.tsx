import React, { useState, useEffect } from 'react';
import { Plus, Minus, Zap } from 'lucide-react';
import {
  Product,
  CJProductPublic,
  PublicPricingConfig,
  SupportedCurrency,
} from '../types';
import {
  computeDiscountPercent,
  formatUsd,
  getDisplayPriceUsd,
  getOriginalDisplayPriceUsd,
} from '../lib/currency';

interface HomePageProps {
  product: Product;
  cjProduct: CJProductPublic | null;
  selectedVariantIdx: number;
  onSelectVariant: (idx: number) => void;
  pricing: PublicPricingConfig;
  currency: SupportedCurrency;
  onOrderNow: (quantity: number) => void;
  onNavigateToFeatures?: () => void;
}

interface CinematicFrame {
  subtitle: string;
  image: string;
  motionClass: string;
  objectPos: string;
}

const CINEMATIC_FRAMES: CinematicFrame[] = [
  {
    subtitle: 'Simultaneous charging for smartphone, smartwatch, and wireless earbuds',
    image: '/src/assets/images/fd308_unfolded_trio_1796218535155.jpg',
    motionClass: 'fd308-motion-0',
    objectPos: 'object-[50%_54%]',
  },
  {
    subtitle: 'Three connected magnetic charging pads with flexible bridge hinges',
    image: '/src/assets/images/fd308_front_hardware_1796218535443.jpg',
    motionClass: 'fd308-motion-1',
    objectPos: 'object-[54%_52%]',
  },
  {
    subtitle: '180° foldable travel profile engineered for compact portability',
    image: '/src/assets/images/fd308_folded_travel_1796218536287.jpg',
    motionClass: 'fd308-motion-2',
    objectPos: 'object-[50%_52%]',
  },
  {
    subtitle: 'Convertible triangular stand mode for upright viewing while charging',
    image: '/src/assets/images/fd308_triangle_stand_1796218536883.jpg',
    motionClass: 'fd308-motion-3',
    objectPos: 'object-[48%_52%]',
  },
  {
    subtitle: 'Designed for clean, clutter-free modern workspaces',
    image: '/src/assets/images/fd308_lifestyle_desk_1796218537529.jpg',
    motionClass: 'fd308-motion-4',
    objectPos: 'object-[52%_58%]',
  },
];

export const HomePage: React.FC<HomePageProps> = ({
  cjProduct,
  selectedVariantIdx,
  onSelectVariant,
  pricing,
  currency,
  onOrderNow,
}) => {
  const [quantity, setQuantity] = useState(1);
  const [currentScene, setCurrentScene] = useState(0);

  // Automatic continuous scene progression without manual controls
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentScene((prev) => (prev + 1) % CINEMATIC_FRAMES.length);
    }, 5500);
    return () => clearInterval(timer);
  }, []);

  // Preload only the next frame ahead for smooth low-RAM playback
  useEffect(() => {
    const nextIndex = (currentScene + 1) % CINEMATIC_FRAMES.length;
    const img = new Image();
    img.decoding = 'async';
    img.src = CINEMATIC_FRAMES[nextIndex].image;
  }, [currentScene]);

  const activeFrame = CINEMATIC_FRAMES[currentScene];
  const unitDisplayUsd = getDisplayPriceUsd(pricing);
  const unitOriginalUsd = getOriginalDisplayPriceUsd(pricing);
  const discountPercent = computeDiscountPercent(unitDisplayUsd, unitOriginalUsd);
  const priceConfigured = unitDisplayUsd > 0;
  const totalDisplayUsd = Number((unitDisplayUsd * quantity).toFixed(2));
  const totalOriginalUsd = Number((unitOriginalUsd * quantity).toFixed(2));
  const activeVariant = cjProduct?.variants?.[selectedVariantIdx] || cjProduct?.variants?.[0];
  const variantOutOfStock = Boolean(
    cjProduct && activeVariant && (!activeVariant.inStock || activeVariant.stock <= 0)
  );
  const maxSelectableQty =
    activeVariant && activeVariant.stock > 0 ? Math.min(99, activeVariant.stock) : 99;

  useEffect(() => {
    if (quantity > maxSelectableQty) {
      setQuantity(Math.max(1, maxSelectableQty));
    }
  }, [maxSelectableQty, quantity]);

  const handleDecrease = () => {
    if (quantity > 1) setQuantity(quantity - 1);
  };

  const handleIncrease = () => {
    if (quantity < maxSelectableQty) setQuantity(quantity + 1);
  };

  return (
    <section className="relative w-full min-h-[100dvh] bg-[#020617] flex flex-col justify-between overflow-hidden">
      {/* Ambient Studio Blue Atmosphere */}
      <div
        className="absolute inset-0 pointer-events-none z-0 bg-[radial-gradient(ellipse_90%_55%_at_50%_50%,rgba(14,116,144,0.16),rgba(2,6,23,0)_72%)] studio-blue-sweep"
        aria-hidden="true"
      />

      {/* Full-Screen Edge-to-Edge Animated FD-308 Hero Background */}
      <div className="absolute inset-0 w-full h-full overflow-hidden z-0" aria-hidden="true">
        {CINEMATIC_FRAMES.map((frame, idx) => {
          const isActive = currentScene === idx;
          const isNext = (currentScene + 1) % CINEMATIC_FRAMES.length === idx;
          if (!isActive && !isNext && idx !== 0) {
            return null;
          }

          return (
            <div
              key={frame.image}
              className={`fd308-hero-stage absolute inset-0 w-full h-full flex items-center justify-center transition-opacity duration-[1500ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isActive ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
              }`}
              style={{ willChange: isActive ? 'opacity, transform' : 'auto' }}
            >
              <img
                src={frame.image}
                alt="Auggie Tech FD-308 3-in-1 Magnetic Foldable Wireless Charger"
                loading={idx === 0 ? 'eager' : 'lazy'}
                decoding="async"
                referrerPolicy="no-referrer"
                className={`fd308-hero-img w-full h-full object-cover ${frame.objectPos} select-none filter brightness-[1.12] contrast-[1.08] saturate-[1.05] ${
                  isActive ? frame.motionClass : ''
                }`}
              />
            </div>
          );
        })}
      </div>

      {/* Crisp Edge-Only Legibility Shading (Center Phone & Charger Stay Unobscured and Sharp) */}
      <div className="absolute inset-0 pointer-events-none z-10 overflow-hidden" aria-hidden="true">
        <div className="absolute inset-x-0 top-0 h-[25%] bg-gradient-to-b from-[#020617]/75 via-[#020617]/20 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-[20%] bg-gradient-to-t from-[#020617]/85 via-[#020617]/22 to-transparent" />
        <div className="hidden md:block absolute inset-0 bg-[radial-gradient(ellipse_78%_70%_at_52%_54%,transparent_54%,rgba(2,6,23,0.45)_100%)]" />
      </div>

      {/* Top-Left Product Heading Above the Full-Screen Animation */}
      <div className="relative z-20 pt-[70px] sm:pt-[96px] lg:pt-[104px] px-3.5 sm:px-6 lg:px-8 max-w-7xl mx-auto w-full text-left pointer-events-none">
        <div className="max-w-full sm:max-w-2xl lg:max-w-3xl">
          <p className="text-[10px] sm:text-xs font-bold tracking-[0.24em] sm:tracking-[0.3em] text-cyan-400 uppercase mb-1 sm:mb-1.5 [text-shadow:0_2px_12px_rgba(2,6,23,0.95)]">
            AUGGIE TECH
          </p>
          <h1 className="text-[1.4rem] min-[390px]:text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-black text-white tracking-tight leading-[1.1] sm:leading-[1.08] [text-shadow:0_3px_20px_rgba(2,6,23,0.98)]">
            3-in-1 Magnetic <span className="text-cyan-400">Wireless Charging Station</span>
          </h1>
          <p
            key={currentScene}
            className="caption-reveal text-slate-100 text-xs sm:text-sm lg:text-base font-medium mt-1.5 sm:mt-2 max-w-xl min-h-[1.25rem] [text-shadow:0_2px_14px_rgba(2,6,23,0.98)]"
          >
            {activeFrame.subtitle}
          </p>
        </div>
      </div>

      {/* Bottom Purchasing Bar (Clean Dark Surface, Variant + Quantity Stepper + ORDER NOW) */}
      <div className="relative z-20 pb-3 sm:pb-6 lg:pb-8 px-3 sm:px-6 lg:px-8 max-w-5xl mx-auto w-full">
        <div className="bg-[#091224]/92 border border-cyan-500/35 rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 shadow-2xl flex flex-col lg:flex-row items-center justify-between gap-3 sm:gap-5 w-full max-w-full">
          {/* Price, Variant & Quantity Selector */}
          <div className="flex flex-wrap items-center justify-between lg:justify-start gap-3 sm:gap-6 w-full lg:w-auto min-w-0">
            <div className="shrink-0">
              <div className="flex items-center gap-2 mb-0.5">
                <span className="text-[10px] sm:text-[11px] text-slate-400 uppercase tracking-wider font-semibold">
                  {quantity > 1 ? `Total (${quantity}x)` : 'Price'}
                </span>
                {discountPercent > 0 && (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[9px] sm:text-[10px] font-extrabold tracking-wider uppercase">
                    {discountPercent}% OFF
                  </span>
                )}
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-xl min-[375px]:text-2xl sm:text-3xl font-black text-white font-mono tabular-nums tracking-tight">
                  {priceConfigured ? formatUsd(totalDisplayUsd) : 'Price Pending'}
                </span>
                {priceConfigured && totalOriginalUsd > totalDisplayUsd && (
                  <span className="text-xs sm:text-sm text-slate-400 line-through decoration-slate-400 decoration-[1.5px] font-mono tabular-nums">
                    {formatUsd(totalOriginalUsd)}
                  </span>
                )}
              </div>
            </div>

            {cjProduct && cjProduct.variants.length > 0 && (
              <div className="flex flex-col min-w-0 flex-1 sm:flex-initial max-w-full">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold mb-1 truncate">
                  Option {activeVariant?.inStock ? '· In Stock' : '· Out of stock'}
                </span>
                <select
                  value={selectedVariantIdx}
                  onChange={(e) => onSelectVariant(Number(e.target.value))}
                  aria-label="Select product option"
                  className="bg-[#020617] border border-cyan-500/30 rounded-xl px-2.5 py-2 text-xs font-semibold text-white focus:outline-none focus:border-cyan-400 w-full sm:w-auto max-w-full truncate"
                >
                  {cjProduct.variants.map((v, idx) => (
                    <option key={v.optionId} value={idx}>
                      {v.variantKey}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-1.5 sm:gap-2 bg-[#020617] border border-cyan-500/30 rounded-xl p-1 sm:p-1.5 shrink-0">
              <span className="text-xs text-slate-300 px-1.5 sm:px-2 font-medium">Qty:</span>
              <button
                type="button"
                onClick={handleDecrease}
                disabled={quantity <= 1}
                className="w-9 h-9 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-slate-200 hover:text-white flex items-center justify-center transition-colors border border-slate-800 active:scale-95 focus-visible:outline-2 focus-visible:outline-cyan-400"
                aria-label="Decrease quantity"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="text-white font-bold text-sm sm:text-base px-2 font-mono tabular-nums">
                {quantity}
              </span>
              <button
                type="button"
                onClick={handleIncrease}
                disabled={variantOutOfStock || quantity >= maxSelectableQty}
                className="w-9 h-9 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-slate-200 hover:text-white flex items-center justify-center transition-colors border border-slate-800 active:scale-95 focus-visible:outline-2 focus-visible:outline-cyan-400"
                aria-label="Increase quantity"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Primary Order Action */}
          <div className="w-full lg:w-auto">
            <button
              type="button"
              disabled={!priceConfigured || variantOutOfStock}
              title={
                variantOutOfStock
                  ? 'Selected option is currently out of stock.'
                  : !priceConfigured
                    ? 'Selling price has not been set in the store admin yet.'
                    : undefined
              }
              onClick={() => onOrderNow(quantity)}
              className="w-full lg:w-auto min-h-[46px] sm:min-h-[48px] px-6 sm:px-10 py-3 sm:py-3.5 bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-white font-black text-sm sm:text-base rounded-xl shadow-xl shadow-cyan-600/30 flex items-center justify-center gap-2.5 transition-all active:scale-95 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400 disabled:opacity-50 disabled:cursor-not-allowed"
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
    </section>
  );
};
