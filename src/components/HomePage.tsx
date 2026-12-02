import React, { useState, useEffect } from 'react';
import { Plus, Minus, Zap } from 'lucide-react';
import { Product } from '../types';

interface HomePageProps {
  product: Product;
  editablePrice: number;
  onOrderNow: (quantity: number) => void;
  onNavigateToFeatures: () => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  product,
  editablePrice,
  onOrderNow,
  onNavigateToFeatures,
}) => {
  const [quantity, setQuantity] = useState(1);
  const [currentScene, setCurrentScene] = useState(0);

  const cinematicFrames = [
    {
      title: '3-in-1 Magnetic Wireless Charging Station',
      subtitle: 'Simultaneous charging for smartphone, smartwatch, and wireless earbuds',
      image: '/src/assets/images/auggie_station_trio_1796205961018.jpg'
    },
    {
      title: '3-in-1 Magnetic Wireless Charging Station',
      subtitle: 'Precision N52 neodymium magnetic phone stand with 15W fast Qi2 power',
      image: '/src/assets/images/auggie_station_phone_close_1796205960784.jpg'
    },
    {
      title: '3-in-1 Magnetic Wireless Charging Station',
      subtitle: 'Dual titanium hinges and modular charging architecture',
      image: '/src/assets/images/auggie_station_angle_1796205961298.jpg'
    },
    {
      title: '3-in-1 Magnetic Wireless Charging Station',
      subtitle: 'Designed for modern minimalist executive desks',
      image: '/src/assets/images/auggie_station_lifestyle_1796205961124.jpg'
    }
  ];

  // Automatically transition between images without controls
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentScene((prev) => (prev + 1) % cinematicFrames.length);
    }, 6000);
    return () => clearInterval(timer);
  }, [cinematicFrames.length]);

  const handleDecrease = () => {
    if (quantity > 1) setQuantity(quantity - 1);
  };

  const handleIncrease = () => {
    setQuantity(quantity + 1);
  };

  const frame = cinematicFrames[currentScene];

  return (
    <div className="relative w-full h-screen overflow-hidden bg-slate-950 flex flex-col justify-between">
      
      {/* Full-Screen Edge-to-Edge Cinematic Image Background */}
      <div className="absolute inset-0 w-full h-full overflow-hidden">
        {cinematicFrames.map((f, idx) => (
          <div
            key={idx}
            className={`absolute inset-0 w-full h-full transition-opacity duration-1000 ease-in-out ${
              currentScene === idx ? 'opacity-100 scale-100' : 'opacity-0 scale-105 pointer-events-none'
            }`}
          >
            <img
              src={f.image}
              alt="Auggie Tech 3-in-1 Charging Station"
              className="w-full h-full object-cover object-center filter brightness-95 contrast-105"
            />
            {/* Cinematic Gradient Overlays for Readability */}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/30 to-slate-950/60"></div>
          </div>
        ))}
      </div>

      {/* Floating Header Space (Navbar sits on top) */}
      <div className="relative z-20 pt-20 px-4 sm:px-8 max-w-7xl mx-auto w-full flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="text-center sm:text-left drop-shadow-md">
          <h1 className="text-2xl sm:text-4xl font-black text-white tracking-tight leading-tight">
            3-in-1 Magnetic <span className="text-cyan-400">Wireless Charging Station</span>
          </h1>
          <p className="text-slate-200 text-xs sm:text-sm font-medium mt-1">
            {frame.subtitle}
          </p>
        </div>

        <button
          onClick={onNavigateToFeatures}
          className="hidden md:inline-flex items-center gap-2 px-4 py-2 rounded-xl backdrop-blur-md bg-slate-950/60 border border-cyan-500/30 text-cyan-400 hover:text-cyan-300 text-xs font-bold uppercase tracking-wider transition-all shadow-xl"
        >
          <span>View Specifications & Architecture →</span>
        </button>
      </div>

      {/* Floating Bottom Purchasing Dock (Quantity Selector + Order Now) */}
      <div className="relative z-20 pb-8 px-4 sm:px-8 max-w-4xl mx-auto w-full">
        <div className="bg-slate-950/80 backdrop-blur-2xl border border-cyan-500/40 rounded-3xl p-5 sm:p-6 shadow-2xl flex flex-col sm:flex-row items-center justify-between gap-5">
          
          {/* Price & Quantity Selector */}
          <div className="flex flex-col sm:flex-row items-center gap-5 w-full sm:w-auto text-center sm:text-left">
            <div>
              <span className="text-[11px] text-slate-400 block uppercase tracking-wider font-semibold">Total Price</span>
              <span className="text-3xl font-black text-white font-mono tracking-tight">
                ${(editablePrice * quantity).toFixed(2)}
              </span>
            </div>

            <div className="flex items-center gap-2.5 bg-slate-900/90 border border-cyan-500/30 rounded-2xl p-2">
              <span className="text-xs text-slate-300 px-2 font-medium">Qty:</span>
              <button
                onClick={handleDecrease}
                className="w-8 h-8 rounded-xl bg-slate-950 hover:bg-slate-800 text-slate-300 hover:text-white flex items-center justify-center transition-colors border border-slate-800 active:scale-95"
                aria-label="Decrease quantity"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="text-white font-bold text-base px-2 font-mono">{quantity}</span>
              <button
                onClick={handleIncrease}
                className="w-8 h-8 rounded-xl bg-slate-950 hover:bg-slate-800 text-slate-300 hover:text-white flex items-center justify-center transition-colors border border-slate-800 active:scale-95"
                aria-label="Increase quantity"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Order Now Button */}
          <div className="w-full sm:w-auto">
            <button
              onClick={() => onOrderNow(quantity)}
              className="w-full sm:w-auto px-10 py-4 bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-slate-950 sm:text-white font-black text-base rounded-2xl shadow-2xl shadow-cyan-600/50 flex items-center justify-center gap-3 transition-all active:scale-95"
            >
              <Zap className="w-5 h-5 fill-current" />
              <span>ORDER NOW</span>
            </button>
          </div>

        </div>

        {/* Mobile Features Link */}
        <div className="text-center mt-3 md:hidden">
          <button
            onClick={onNavigateToFeatures}
            className="text-xs text-cyan-400 hover:text-cyan-300 font-bold uppercase tracking-wider underline underline-offset-4 transition-colors"
          >
            View Specifications & Architecture →
          </button>
        </div>
      </div>

    </div>
  );
};
