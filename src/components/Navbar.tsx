import React from 'react';
import { PackageSearch } from 'lucide-react';

interface NavbarProps {
  currentPage: 'home' | 'features' | 'track';
  onNavigate: (page: 'home' | 'features' | 'track') => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentPage,
  onNavigate,
}) => {
  return (
    <header className="fixed top-0 left-0 right-0 z-50 w-full max-w-full bg-[#0b1424]/82 backdrop-blur-md border-b border-white/10 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 sm:gap-8 w-full min-w-0">
        {/* Zone 1: Brand wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex items-center gap-2.5 text-left group focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-md shrink-0 whitespace-nowrap"
        >
          <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shrink-0 text-white font-extrabold text-sm tracking-tight">
            A
          </span>
          <span className="text-white font-bold tracking-[0.06em] text-sm sm:text-base whitespace-nowrap">
            Auggie Tech
          </span>
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        <nav
          aria-label="Primary"
          className="flex items-center gap-4 sm:gap-7 shrink-0 min-w-0"
        >
          <button
            type="button"
            onClick={() => onNavigate(currentPage === 'features' ? 'home' : 'features')}
            className={`relative py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:text-sky-300 ${
              currentPage === 'features'
                ? 'text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {currentPage === 'features' ? 'Home' : 'Features'}
            {currentPage === 'features' && (
              <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-sky-400" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onNavigate(currentPage === 'track' ? 'home' : 'track')}
            className={`relative py-2 text-xs sm:text-sm font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 focus:outline-none focus-visible:text-sky-300 ${
              currentPage === 'track'
                ? 'text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <PackageSearch className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 text-sky-400" />
            <span>Track Order</span>
            {currentPage === 'track' && (
              <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-sky-400" />
            )}
          </button>

          {/* Zone 3: Quiet currency indicator */}
          <span
            aria-label="Storefront currency USD"
            className="hidden min-[400px]:inline-flex items-center text-xs font-medium text-slate-300 pl-3 border-l border-white/12 whitespace-nowrap shrink-0 tabular-nums"
          >
            USD
          </span>
        </nav>
      </div>
    </header>
  );
};
