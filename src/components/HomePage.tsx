import React, { useState, useEffect } from 'react';
import { Plus, Minus, ArrowRight } from 'lucide-react';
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
import {
  VERIFIED_LOCAL_FALLBACKS,
  VERIFIED_PRODUCT_IMAGES,
  handleProductImageError,
} from '../data/productData';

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
  fallbackImage: string;
  motionClass: string;
  objectPos: string;
}

const CINEMATIC_FRAMES: CinematicFrame[] = [
  {
    subtitle: 'Two-player Red & Blue infrared laser battle blasters with projection arcade base',
    image: VERIFIED_PRODUCT_IMAGES.main,
    fallbackImage: VERIFIED_LOCAL_FALLBACKS.main,
    motionClass: 'fd308-motion-0',
    objectPos: 'object-[50%_50%]',
  },
  {
    subtitle: 'Interactive projection arcade featuring 4 interchangeable target slides & LED scoring',
    image: VERIFIED_PRODUCT_IMAGES.arcade,
    fallbackImage: VERIFIED_LOCAL_FALLBACKS.arcade,
    motionClass: 'fd308-motion-1',
    objectPos: 'object-[50%_50%]',
  },
  {
    subtitle: 'Simulated infrared laser blasters with 6-shot capacity and digital sound effects',
    image: VERIFIED_PRODUCT_IMAGES.blasters,
    fallbackImage: VERIFIED_LOCAL_FALLBACKS.blasters,
    motionClass: 'fd308-motion-2',
    objectPos: 'object-[50%_50%]',
  },
  {
    subtitle: 'Rotatable front projection lens engineered for sharp targets in indoor play',
    image: VERIFIED_PRODUCT_IMAGES.kit,
    fallbackImage: VERIFIED_LOCAL_FALLBACKS.kit,
    motionClass: 'fd308-motion-3',
    objectPos: 'object-[50%_50%]',
  },
  {
    subtitle: 'Builds hand-eye coordination, visual perception, and teamwork for ages 7–14',
    image: VERIFIED_PRODUCT_IMAGES.colors,
    fallbackImage: VERIFIED_LOCAL_FALLBACKS.colors,
    motionClass: 'fd308-motion-4',
    objectPos: 'object-[50%_50%]',
  },
];

export const HomePage: React.FC<HomePageProps> = ({
  cjProduct,
  selectedVariantIdx,
  onSelectVariant,
  pricing,
  currency: _currency,
  onOrderNow,
}) => {
  const [quantity, setQuantity] = useState(1);
  const [currentScene, setCurrentScene] = useState(0);

  // Automatic continuous scene progression without manual controls (paused when tab is hidden)
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setCurrentScene((prev) => (prev + 1) % CINEMATIC_FRAMES.length);
    }, 5500);
    return () => clearInterval(timer);
  }, []);

  // Preload only the next frame ahead for smooth low-RAM playback
  useEffect(() => {
    const nextIndex = (currentScene + 1) % CINEMATIC_FRAMES.length;
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.src = CINEMATIC_FRAMES[nextIndex].image;
  }, [currentScene]);

  const activeFrame = CINEMATIC_FRAMES[currentScene];
  const unitDisplayUsd = getDisplayPriceUsd(pricing);
  const unitOriginalUsd = getOriginalDisplayPriceUsd(pricing);
  const discountPercent = computeDiscountPercent(unitDisplayUsd, unitOriginalUsd);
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
    <section className="relative w-full min-h-[112svh] sm:min-h-[100dvh] bg-[#020617] flex flex-col justify-between gap-6 sm:gap-0 overflow-hidden">
      {/* Subtle Studio Blue Atmosphere */}
      <div
        className="absolute inset-0 pointer-events-none z-0 bg-[radial-gradient(ellipse_90%_55%_at_50%_50%,rgba(56,189,248,0.14),rgba(2,6,23,0)_72%)] studio-blue-sweep"
        aria-hidden="true"
      />

      {/* Full-Screen Edge-to-Edge Animated Product Hero Background */}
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
                alt="Auggie Tech Children's Laser Battle Gun and Projection Toy Set"
                loading={idx === 0 ? 'eager' : 'lazy'}
                decoding="async"
                referrerPolicy="no-referrer"
                onError={(e) => handleProductImageError(e, frame.fallbackImage)}
                className={`fd308-hero-img w-full h-full object-cover ${frame.objectPos} select-none ${
                  isActive ? frame.motionClass : ''
                }`}
              />
            </div>
          );
        })}
      </div>

      {/* Measured Edge-Only Legibility Scrims (Center Product Stays Unobscured and True-Color) */}
      <div className="absolute inset-0 pointer-events-none z-10 overflow-hidden" aria-hidden="true">
        <div className="absolute inset-x-0 top-0 h-[28%] bg-gradient-to-b from-[#0b1424]/78 via-[#0b1424]/25 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-[22%] bg-gradient-to-t from-[#0b1424]/88 via-[#0b1424]/26 to-transparent" />
        <div className="hidden md:block absolute inset-0 bg-[radial-gradient(ellipse_78%_70%_at_52%_54%,transparent_54%,rgba(2,6,23,0.4)_100%)]" />
      </div>

      {/* Top-Left Product Heading */}
      <div className="relative z-20 pt-[104px] sm:pt-[102px] lg:pt-[108px] px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto w-full text-left pointer-events-none">
        <div className="max-w-full sm:max-w-2xl">
          <p className="text-xs font-semibold text-sky-300 mb-1.5 [text-shadow:0_2px_12px_rgba(2,6,23,0.9)]">
            Auggie Tech
          </p>
          <h1 className="text-2xl min-[390px]:text-[1.75rem] sm:text-4xl lg:text-[2.85rem] font-extrabold text-white tracking-tight leading-[1.12] [text-shadow:0_2px_18px_rgba(2,6,23,0.9)]">
            Children&apos;s Laser Battle{' '}
            <span className="text-sky-300">Gun &amp; Projection Set</span>
          </h1>
          <p
            key={currentScene}
            className="caption-reveal text-slate-100 text-xs sm:text-sm lg:text-[15px] font-normal leading-relaxed mt-2 max-w-xl min-h-[1.25rem] [text-shadow:0_2px_14px_rgba(2,6,23,0.95)]"
          >
            {activeFrame.subtitle}
          </p>
        </div>
      </div>

      {/* Bottom Purchasing Strip — Clean, Flat, Translucent Navy */}
      <div className="relative z-20 pb-[calc(clamp(5.5rem,18svh,10rem)+env(safe-area-inset-bottom,0px))] sm:pb-6 lg:pb-8 px-4 sm:px-6 lg:px-8 max-w-5xl mx-auto w-full">
        <div className="bg-[#0e192d]/90 backdrop-blur-md rounded-2xl px-4 py-3.5 sm:px-6 sm:py-4 shadow-xl flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4 w-full max-w-full">
          {/* Price, Variant & Quantity */}
          <div className="flex flex-wrap items-center justify-between lg:justify-start gap-x-6 gap-y-3 min-w-0">
            <div className="shrink-0">
              <div className="flex items-center gap-2 text-xs text-slate-300 mb-0.5">
                <span>{quantity > 1 ? `Total (${quantity}x)` : 'Price'}</span>
                {discountPercent > 0 && (
                  <>
                    <span aria-hidden="true" className="text-slate-500">·</span>
                    <span className="text-emerald-300 font-medium tabular-nums">
                      {discountPercent}% off
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-baseline gap-2.5">
                <span className="text-2xl sm:text-[1.75rem] font-bold text-white tabular-nums tracking-tight">
                  {formatUsd(totalDisplayUsd)}
                </span>
                {totalOriginalUsd > totalDisplayUsd && (
                  <span className="text-xs sm:text-sm text-slate-400 line-through tabular-nums">
                    {formatUsd(totalOriginalUsd)}
                  </span>
                )}
              </div>
            </div>

            {cjProduct && cjProduct.variants.length > 0 && (
              <div className="flex flex-col min-w-0 flex-1 sm:flex-initial max-w-full lg:pl-6 lg:border-l lg:border-white/10">
                <label
                  htmlFor="hero-variant-select"
                  className="text-xs text-slate-300 mb-1 truncate"
                >
                  Option
                </label>
                <select
                  id="hero-variant-select"
                  value={selectedVariantIdx}
                  onChange={(e) => onSelectVariant(Number(e.target.value))}
                  className="bg-white/[0.06] border border-white/10 hover:border-white/20 rounded-lg px-2.5 py-2 text-xs font-medium text-white focus:outline-none focus:border-sky-400 w-full sm:w-auto max-w-full truncate transition-colors"
                >
                  {cjProduct.variants.map((v, idx) => (
                    <option key={v.optionId} value={idx} className="bg-[#0e192d] text-white">
                      {v.variantKey}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-2 shrink-0 lg:pl-6 lg:border-l lg:border-white/10">
              <span className="text-xs text-slate-300">Qty</span>
              <div className="flex items-center rounded-lg bg-white/[0.06] overflow-hidden">
                <button
                  type="button"
                  onClick={handleDecrease}
                  disabled={quantity <= 1}
                  className="w-9 h-9 hover:bg-white/[0.08] disabled:opacity-35 text-slate-200 hover:text-white flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-sky-400"
                  aria-label="Decrease quantity"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="text-white font-semibold text-sm w-8 text-center tabular-nums">
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={handleIncrease}
                  disabled={variantOutOfStock || quantity >= maxSelectableQty}
                  className="w-9 h-9 hover:bg-white/[0.08] disabled:opacity-35 text-slate-200 hover:text-white flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-sky-400"
                  aria-label="Increase quantity"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Primary Action */}
          <button
            type="button"
            disabled={variantOutOfStock}
            title={
              variantOutOfStock
                ? 'Selected option is currently out of stock.'
                : undefined
            }
            onClick={() => onOrderNow(quantity)}
            className="w-full lg:w-auto min-h-[44px] px-7 py-2.5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-semibold text-sm rounded-lg shadow-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>{variantOutOfStock ? 'Out of stock' : 'Order now'}</span>
            {!variantOutOfStock && <ArrowRight className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </section>
  );
};
