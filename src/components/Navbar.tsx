import React from 'react';
import { PackageSearch } from 'lucide-react';
import { PublicPricingConfig, SupportedCurrency } from '../types';

interface NavbarProps {
  currentPage: 'home' | 'features' | 'track';
  onNavigate: (page: 'home' | 'features' | 'track') => void;
  pricing: PublicPricingConfig;
  currency: SupportedCurrency;
  onChangeCurrency: (currency: SupportedCurrency) => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentPage,
  onNavigate,
  pricing,
  currency,
  onChangeCurrency,
}) => {
  return (
    <header className="fixed top-0 left-0 right-0 z-50 w-full max-w-full bg-slate-950/75 backdrop-blur-sm border-b border-cyan-500/20 py-2.5 sm:py-4 transition-all">
      <div className="max-w-7xl mx-auto px-2 min-[375px]:px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-1 min-[375px]:gap-2 sm:gap-4 w-full min-w-0">
        {/* Brand */}
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex items-center gap-1 min-[375px]:gap-1.5 sm:gap-3 text-left group focus:outline-none shrink-0"
        >
          <div className="w-5 h-5 min-[375px]:w-7 min-[375px]:h-7 sm:w-10 sm:h-10 rounded-md min-[375px]:rounded-lg sm:rounded-xl bg-gradient-to-tr from-cyan-600 via-blue-600 to-indigo-500 p-0.5 shadow-lg shadow-cyan-500/30 shrink-0">
            <div className="w-full h-full bg-slate-950 rounded-[4px] min-[375px]:rounded-[6px] sm:rounded-[10px] flex items-center justify-center">
              <span className="text-cyan-400 font-black text-[11px] min-[375px]:text-sm sm:text-lg tracking-tighter">A</span>
            </div>
          </div>
          <div>
            <span className="text-white font-black tracking-normal min-[375px]:tracking-wide sm:tracking-widest text-[9.5px] min-[375px]:text-[11px] sm:text-lg block leading-none whitespace-nowrap">
              AUGGIE TECH
            </span>
            <span className="text-[5px] min-[375px]:text-[6px] sm:text-[10px] text-cyan-400 font-medium tracking-[0.01em] min-[375px]:tracking-[0.06em] sm:tracking-[0.2em] block mt-0.5 whitespace-nowrap">
              SMARTER . SIMPLER . BETTER
            </span>
          </div>
        </button>

        {/* Public Storefront Navigation & Currency Selector */}
        <div className="flex items-center gap-1.5 min-[375px]:gap-2 sm:gap-6 shrink-0 min-w-0">
          {currentPage === 'features' ? (
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="text-[9.5px] min-[375px]:text-[11px] sm:text-sm font-semibold text-cyan-400 hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0 py-1"
            >
              ← Home
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('features')}
              className="text-[9.5px] min-[375px]:text-[11px] sm:text-sm font-semibold text-slate-200 hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0 py-1"
            >
              Features
            </button>
          )}

          <button
            type="button"
            onClick={() => onNavigate(currentPage === 'track' ? 'home' : 'track')}
            className={`text-[9.5px] min-[375px]:text-[11px] sm:text-sm font-semibold transition-colors flex items-center gap-0.5 min-[375px]:gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 py-1 ${
              currentPage === 'track'
                ? 'text-cyan-400'
                : 'text-slate-200 hover:text-cyan-400'
            }`}
          >
            <PackageSearch className="w-2.5 h-2.5 min-[375px]:w-3 min-[375px]:h-3 sm:w-4 sm:h-4 shrink-0" />
            <span>Track Order</span>
          </button>

          {/* Customer Currency Selector (NGN + International) */}
          <select
            value={currency}
            onChange={(e) => onChangeCurrency(e.target.value as SupportedCurrency)}
            aria-label="Select currency"
            className="w-[66px] min-[375px]:w-[74px] sm:w-auto bg-slate-900/90 border border-cyan-500/30 rounded-lg sm:rounded-xl px-1 py-1 min-[375px]:px-1.5 min-[375px]:py-1.5 sm:px-3 sm:py-2 text-[9.5px] min-[375px]:text-[10.5px] sm:text-xs font-bold text-cyan-300 focus:outline-none focus:border-cyan-400 cursor-pointer shrink-0 truncate"
          >
            {pricing.currencies.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} ({c.symbol})
              </option>
            ))}
          </select>
        </div>
      </div>
    </header>
  );
};
