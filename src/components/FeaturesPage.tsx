import React from 'react';
import { Smartphone, Watch, Headphones, Minimize2, CheckCircle2, Zap, ArrowLeft } from 'lucide-react';
import { Product } from '../types';

interface FeaturesPageProps {
  product: Product;
  onBackToHome: () => void;
  onOrderNow: () => void;
  editablePrice: number;
}

export const FeaturesPage: React.FC<FeaturesPageProps> = ({
  product,
  onBackToHome,
  onOrderNow,
  editablePrice,
}) => {
  return (
    <div className="min-h-screen pt-24 pb-20 bg-slate-950 text-white overflow-x-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        
        {/* Back Link */}
        <button
          onClick={onBackToHome}
          className="inline-flex items-center gap-2 text-cyan-400 hover:text-cyan-300 text-xs font-bold uppercase tracking-wider mb-8 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Homepage</span>
        </button>

        {/* Header */}
        <div className="text-center max-w-3xl mx-auto mb-16">
          <h1 className="text-3xl sm:text-5xl font-black text-white tracking-tight mb-4">
            {product.name}
          </h1>
          <p className="text-slate-300 text-base leading-relaxed">
            {product.description}
          </p>
        </div>

        {/* Featured Image Showcase 1: Trio Overview */}
        <div className="relative rounded-3xl overflow-hidden bg-slate-900 border border-cyan-500/40 mb-16 shadow-2xl max-w-5xl mx-auto p-4 sm:p-6">
          <div className="aspect-[16/10] w-full overflow-hidden bg-slate-950 rounded-2xl flex items-center justify-center">
            <img
              src="/src/assets/images/auggie_station_trio_1796205961018.jpg"
              alt="Auggie Tech 3-in-1 Charging Station Trio View"
              className="w-full h-full object-contain object-center"
            />
          </div>
          <div className="mt-4 text-center">
            <span className="text-xs font-bold text-cyan-400 uppercase tracking-widest">Simultaneous Triple-Device Power Delivery</span>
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
            <span className="text-xs text-cyan-400 font-mono font-bold pt-4 border-t border-slate-800">15W Fast Wireless Output</span>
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
            <span className="text-xs text-blue-400 font-mono font-bold pt-4 border-t border-slate-800">3W Secure Charging Puck</span>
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
            <span className="text-xs text-indigo-400 font-mono font-bold pt-4 border-t border-slate-800">5W Qi Acoustic Pad</span>
          </div>
        </div>

        {/* Featured Image Showcase 2: Close-up Phone Charging */}
        <div className="relative rounded-3xl overflow-hidden bg-slate-900 border border-cyan-500/40 mb-16 shadow-2xl max-w-5xl mx-auto p-4 sm:p-6">
          <div className="aspect-[16/10] w-full overflow-hidden bg-slate-950 rounded-2xl flex items-center justify-center">
            <img
              src="/src/assets/images/auggie_station_phone_close_1796205960784.jpg"
              alt="Close-up Smartphone Charging"
              className="w-full h-full object-contain object-center"
            />
          </div>
          <div className="mt-4 text-center">
            <span className="text-xs font-bold text-cyan-400 uppercase tracking-widest">Precision Magnetic Alignment & 15W Qi2 Fast Charge</span>
          </div>
        </div>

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
              Constructed with aerospace titanium dual hinges, the station collapses completely flat into a slim 22mm pocket profile. Effortlessly pack it into your backpack or briefcase when traveling.
            </p>
            <ul className="space-y-3 text-sm text-slate-300">
              <li className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-cyan-400" /> Ultra-slim 22mm folded thickness</li>
              <li className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-cyan-400" /> Tested for over 50,000 folding cycles</li>
              <li className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-cyan-400" /> Secure magnetic travel lock</li>
            </ul>
          </div>
          <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden p-3 flex items-center justify-center aspect-[4/3]">
            <img
              src="/src/assets/images/auggie_station_angle_1796205961298.jpg"
              alt="Side Angle Dual Hinges"
              className="w-full h-full object-contain rounded-xl"
            />
          </div>
        </div>

        {/* Featured Image Showcase 3: Lifestyle Desk Setup */}
        <div className="relative rounded-3xl overflow-hidden bg-slate-900 border border-cyan-500/40 mb-16 shadow-2xl max-w-5xl mx-auto p-4 sm:p-6">
          <div className="aspect-[16/10] w-full overflow-hidden bg-slate-950 rounded-2xl flex items-center justify-center">
            <img
              src="/src/assets/images/auggie_station_lifestyle_1796205961124.jpg"
              alt="Modern Minimalist Executive Desk Setup"
              className="w-full h-full object-contain object-center"
            />
          </div>
          <div className="mt-4 text-center">
            <span className="text-xs font-bold text-cyan-400 uppercase tracking-widest">Designed for Modern Executive Workspaces</span>
          </div>
        </div>

        {/* Compatibility Section */}
        <div className="mb-16 max-w-5xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <h2 className="text-2xl sm:text-4xl font-black text-white mb-3">Device Compatibility</h2>
            <p className="text-slate-300 text-sm">Engineered to support all major Qi2 and MagSafe devices.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {product.compatibility.map((group, idx) => (
              <div key={idx} className="bg-slate-900 border border-cyan-500/30 rounded-3xl p-6 shadow-xl flex flex-col justify-between">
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
            <h2 className="text-2xl sm:text-4xl font-black text-white mb-3">Technical Specifications</h2>
            <p className="text-slate-300 text-sm">Verified hardware parameters and electrical outputs.</p>
          </div>

          <div className="bg-slate-900 border border-cyan-500/30 rounded-3xl overflow-hidden shadow-2xl">
            <div className="divide-y divide-slate-800">
              {product.specs.map((spec, idx) => (
                <div key={idx} className="flex flex-col sm:flex-row justify-between px-6 py-4">
                  <span className="text-slate-400 text-sm font-medium">{spec.label}</span>
                  <span className="text-white text-sm font-mono font-semibold sm:text-right">{spec.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Call to Action */}
        <div className="max-w-4xl mx-auto bg-gradient-to-r from-cyan-950 via-slate-900 to-indigo-950 border border-cyan-500/40 rounded-3xl p-8 sm:p-12 text-center shadow-2xl">
          <h2 className="text-2xl sm:text-4xl font-black text-white mb-3">Ready to Upgrade Your Workspace?</h2>
          <p className="text-slate-300 text-sm mb-6 max-w-md mx-auto">
            Get the Auggie Tech 3-in-1 Magnetic Wireless Charging Station today for ${editablePrice.toFixed(2)}.
          </p>
          <button
            onClick={onOrderNow}
            className="px-12 py-4 bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-slate-950 sm:text-white font-black text-base rounded-2xl shadow-xl shadow-cyan-600/40 inline-flex items-center gap-3 transition-all active:scale-95"
          >
            <Zap className="w-5 h-5 fill-current" />
            <span>ORDER NOW</span>
          </button>
        </div>

      </div>
    </div>
  );
};
