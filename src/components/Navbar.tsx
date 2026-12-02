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
    <header className="fixed top-0 left-0 right-0 z-50 bg-slate-950/70 backdrop-blur-sm border-b border-cyan-500/20 py-3.5 sm:py-4 transition-all">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2">
        {/* Brand */}
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex items-center gap-2.5 sm:gap-3 text-left group focus:outline-none shrink-0"
        >
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-cyan-600 via-blue-600 to-indigo-500 p-0.5 shadow-lg shadow-cyan-500/30">
            <div className="w-full h-full bg-slate-950 rounded-[10px] flex items-center justify-center">
              <span className="text-cyan-400 font-black text-base sm:text-lg tracking-tighter">A</span>
            </div>
          </div>
          <div>
            <span className="text-white font-black tracking-widest text-sm sm:text-lg block leading-none">
              AUGGIE TECH
            </span>
            <span className="text-[8px] sm:text-[10px] text-cyan-400 font-medium tracking-[0.2em] block mt-0.5">
              SMARTER . SIMPLER . BETTER
            </span>
          </div>
        </button>

        {/* Public Storefront Navigation & Currency Selector */}
        <div className="flex items-center gap-3 sm:gap-6">
          {currentPage === 'features' ? (
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="text-xs sm:text-sm font-semibold text-cyan-400 hover:text-cyan-300 transition-colors whitespace-nowrap"
            >
              ← Home
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('features')}
              className="text-xs sm:text-sm font-semibold text-slate-200 hover:text-cyan-400 transition-colors whitespace-nowrap"
            >
              Features
            </button>
          )}

          <button
            type="button"
            onClick={() => onNavigate(currentPage === 'track' ? 'home' : 'track')}
            className={`text-xs sm:text-sm font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              currentPage === 'track'
                ? 'text-cyan-400'
                : 'text-slate-200 hover:text-cyan-400'
            }`}
          >
            <PackageSearch className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span>Track Order</span>
          </button>

          {/* Customer Currency Selector (NGN + International) */}
          <select
            value={currency}
            onChange={(e) => onChangeCurrency(e.target.value as SupportedCurrency)}
            aria-label="Select currency"
            className="bg-slate-900/90 border border-cyan-500/30 rounded-xl px-2.5 py-1.5 sm:px-3 sm:py-2 text-xs font-bold text-cyan-300 focus:outline-none focus:border-cyan-400 cursor-pointer"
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
