import React, { useState } from 'react';
import { Sliders, X } from 'lucide-react';

interface NavbarProps {
  currentPage: 'home' | 'features';
  onNavigate: (page: 'home' | 'features') => void;
  editablePrice: number;
  onUpdatePrice: (newPrice: number) => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentPage,
  onNavigate,
  editablePrice,
  onUpdatePrice,
}) => {
  const [showPriceEditor, setShowPriceEditor] = useState(false);
  const [tempPrice, setTempPrice] = useState(editablePrice.toString());

  const handlePriceSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(tempPrice);
    if (!isNaN(val) && val > 0) {
      onUpdatePrice(val);
      setShowPriceEditor(false);
    }
  };

  return (
    <header className="fixed top-0 left-0 right-0 z-50 bg-slate-950/90 backdrop-blur-md border-b border-cyan-500/20 py-4 transition-all">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between">
        {/* Brand */}
        <button
          onClick={() => onNavigate('home')}
          className="flex items-center gap-3 text-left group focus:outline-none"
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-cyan-600 via-blue-600 to-indigo-500 p-0.5 shadow-lg shadow-cyan-500/30">
            <div className="w-full h-full bg-slate-950 rounded-[10px] flex items-center justify-center">
              <span className="text-cyan-400 font-black text-lg tracking-tighter">A</span>
            </div>
          </div>
          <div>
            <span className="text-white font-black tracking-widest text-base sm:text-lg block leading-none">
              AUGGIE TECH
            </span>
            <span className="text-[9px] sm:text-[10px] text-cyan-400 font-medium tracking-[0.2em] block mt-0.5">
              SMARTER . SIMPLER . BETTER
            </span>
          </div>
        </button>

        {/* Navigation & Price Config */}
        <div className="flex items-center gap-4 sm:gap-8">
          {currentPage === 'home' ? (
            <button
              onClick={() => onNavigate('features')}
              className="text-sm font-semibold text-slate-300 hover:text-cyan-400 transition-colors"
            >
              Features
            </button>
          ) : (
            <button
              onClick={() => onNavigate('home')}
              className="text-sm font-semibold text-cyan-400 hover:text-cyan-300 transition-colors flex items-center gap-1.5"
            >
              ← Back to Homepage
            </button>
          )}

          {/* Price Config */}
          <div className="relative">
            <button
              onClick={() => setShowPriceEditor(!showPriceEditor)}
              className="flex items-center gap-1.5 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl bg-slate-900 border border-cyan-500/30 text-xs font-semibold text-cyan-300 hover:bg-slate-800 transition-colors shadow-inner"
              title="Click to configure price"
            >
              <Sliders className="w-3.5 h-3.5 text-cyan-400" />
              <span>Price: ${editablePrice.toFixed(2)}</span>
            </button>

            {showPriceEditor && (
              <div className="absolute right-0 mt-2 w-72 bg-slate-900 border border-cyan-500/40 rounded-2xl p-4 shadow-2xl z-50">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-bold text-white uppercase tracking-wider">
                    Configure Price
                  </span>
                  <button
                    onClick={() => setShowPriceEditor(false)}
                    className="text-slate-400 hover:text-white p-1"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <form onSubmit={handlePriceSubmit} className="flex gap-2">
                  <div className="relative flex-1">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-cyan-400 text-xs font-bold">
                      $
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      value={tempPrice}
                      onChange={(e) => setTempPrice(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-8 pr-3 py-2 text-white text-xs focus:outline-none focus:border-cyan-400 font-mono"
                      autoFocus
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-xl text-xs transition-colors"
                  >
                    Set
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
