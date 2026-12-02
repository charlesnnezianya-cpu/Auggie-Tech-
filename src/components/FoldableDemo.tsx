import React, { useState } from 'react';
import { Minimize2, Maximize2, Shield, Sparkles, CheckCircle2 } from 'lucide-react';

export const FoldableDemo: React.FC = () => {
  const [isFolded, setIsFolded] = useState(false);

  return (
    <section id="portability" className="py-20 bg-slate-900/50 relative overflow-hidden border-t border-slate-900">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
          <div>
            <div className="inline-flex items-center gap-2 px-4 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 text-xs font-bold tracking-widest uppercase mb-4">
              <Sparkles className="w-3.5 h-3.5" />
              Travel Companion
            </div>
            <h2 className="text-3xl sm:text-5xl font-black text-white tracking-tight mb-6">
              Foldable Design. Zero Bulk.
            </h2>
            <p className="text-slate-300 text-base leading-relaxed mb-8">
              Engineered with aerospace titanium dual hinges that collapse flat into a sleek, pocket-sized profile. Perfect for your desk at the office or your nightstand on the road.
            </p>

            <div className="space-y-4 mb-8">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-white font-bold text-sm">Ultra-Slim 22mm Profile</h4>
                  <p className="text-slate-400 text-xs">Slides effortlessly into any laptop sleeve, backpack, or briefcase.</p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-white font-bold text-sm">Adjustable Viewing Angles</h4>
                  <p className="text-slate-400 text-xs">Transform from desk charging stand to flat travel pad in one second.</p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-white font-bold text-sm">Reinforced Titanium Hinges</h4>
                  <p className="text-slate-400 text-xs">Tested for over 50,000 smooth folding cycles with zero wear.</p>
                </div>
              </div>
            </div>

            <button
              onClick={() => setIsFolded(!isFolded)}
              className="px-6 py-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-sm transition-all shadow-lg shadow-cyan-600/30 flex items-center gap-2"
            >
              {isFolded ? (
                <>
                  <Maximize2 className="w-4 h-4" />
                  <span>Expand to Desktop Mode</span>
                </>
              ) : (
                <>
                  <Minimize2 className="w-4 h-4" />
                  <span>Fold for Travel Mode</span>
                </>
              )}
            </button>
          </div>

          {/* Interactive Visual Toggle Box */}
          <div className="relative">
            <div className="absolute -inset-2 bg-gradient-to-r from-cyan-500 to-blue-600 rounded-3xl blur-xl opacity-20"></div>
            
            <div className="relative bg-slate-950 border border-cyan-500/40 rounded-3xl p-8 shadow-2xl flex flex-col items-center justify-center min-h-[380px] text-center">
              <div className="w-24 h-24 rounded-2xl bg-gradient-to-tr from-cyan-600 to-indigo-600 p-1 flex items-center justify-center mb-6 shadow-xl shadow-cyan-500/30">
                <div className="w-full h-full bg-slate-900 rounded-[14px] flex items-center justify-center text-cyan-400">
                  {isFolded ? <Minimize2 className="w-12 h-12" /> : <Maximize2 className="w-12 h-12" />}
                </div>
              </div>

              <span className="px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-300 font-mono text-xs font-bold border border-cyan-500/30 mb-2">
                {isFolded ? 'Mode: Travel Folded (22mm)' : 'Mode: Desktop Stand (120mm)'}
              </span>

              <h3 className="text-2xl font-black text-white mb-2">
                {isFolded ? 'Ready for Your Pocket' : 'Optimized for Desk Workflow'}
              </h3>
              
              <p className="text-slate-400 text-sm max-w-sm">
                {isFolded
                  ? 'Compact and protected with magnetic locking clasp so it never opens accidentally in your bag.'
                  : 'Displays your notifications and video calls at the ideal ergonomic 60-degree viewing angle.'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
