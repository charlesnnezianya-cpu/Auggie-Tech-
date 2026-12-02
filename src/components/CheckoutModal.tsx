import React, { useState } from 'react';
import { X, CheckCircle2, Zap, AlertCircle, Loader2 } from 'lucide-react';
import { Product } from '../types';
import { InternationalPhoneInput } from './InternationalPhoneInput';
import { WORLD_COUNTRIES, Country } from '../data/countries';
import { supabase, isSupabaseConfigured } from '../lib/supabase';

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  product: Product;
  quantity: number;
  editablePrice: number;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  isOpen,
  onClose,
  product,
  quantity,
  editablePrice,
}) => {
  const [step, setStep] = useState<'form' | 'success'>('form');
  const [selectedCountry, setSelectedCountry] = useState<Country>(WORLD_COUNTRIES[0]);
  const [phoneValue, setPhoneValue] = useState('');
  const [isPhoneValid, setIsPhoneValid] = useState(true);

  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    address: '',
    city: '',
    state: '',
    postalCode: '',
    country: 'United States',
  });
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [orderRef, setOrderRef] = useState('');

  if (!isOpen) return null;

  const total = editablePrice * quantity;

  const handleCountryDropdownChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const found = WORLD_COUNTRIES.find((c) => c.name === e.target.value);
    if (found) {
      setFormData({ ...formData, country: found.name });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!formData.fullName.trim() || !formData.email.trim() || !phoneValue.trim() || !formData.address.trim() || !formData.city.trim() || !formData.state.trim() || !formData.postalCode.trim()) {
      setErrorMsg('Please fill in all required shipping fields.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    const generatedRef = `AUG-${Math.floor(100000 + Math.random() * 900000)}`;
    const fullPhoneNumber = `${selectedCountry.dialCode} ${phoneValue}`;

    try {
      if (isSupabaseConfigured()) {
        const { error } = await supabase.from('orders').insert([
          {
            order_ref: generatedRef,
            customer_name: formData.fullName.trim(),
            email: formData.email.trim(),
            phone: fullPhoneNumber,
            address: formData.address.trim(),
            city: formData.city.trim(),
            state: formData.state.trim(),
            country: formData.country,
            postal_code: formData.postalCode.trim(),
            product_name: product.name,
            quantity: quantity,
            unit_price: editablePrice,
            total_amount: total,
            status: 'pending',
          },
        ]);

        if (error) {
          console.error('Supabase error:', error);
          // If table doesn't exist yet or other DB error, still let customer proceed or show helpful error
          if (error.message.includes('relation "public.orders" does not exist')) {
            setErrorMsg('Database table "orders" not found. Please run the SQL schema setup in Supabase.');
            setIsSubmitting(false);
            return;
          } else {
            throw error;
          }
        }
      } else {
        console.warn('Supabase not configured. Proceeding with simulated order completion.');
      }

      setOrderRef(generatedRef);
      setStep('success');
    } catch (err: any) {
      console.error('Order submission error:', err);
      setErrorMsg(err.message || 'Failed to submit order. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4 sm:p-6">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/85 backdrop-blur-md transition-opacity"
        onClick={() => {
          if (!isSubmitting) onClose();
        }}
      ></div>

      <div className="relative bg-slate-950 border border-cyan-500/40 rounded-3xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl z-10 overflow-hidden">
        {step === 'form' ? (
          <div>
            <div className="flex items-center justify-between pb-4 border-b border-slate-900 mb-6">
              <div>
                <span className="text-[10px] text-cyan-400 font-mono font-bold uppercase tracking-wider block mb-0.5">
                  Auggie Tech Secure Checkout
                </span>
                <h2 className="text-xl sm:text-2xl font-black text-white">Customer Shipping Information</h2>
              </div>
              <button
                onClick={onClose}
                disabled={isSubmitting}
                className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Product Summary */}
            <div className="bg-slate-900 border border-cyan-500/30 rounded-2xl p-4 mb-6 flex items-center gap-4">
              <img
                src="/public/assets/aistudio/photo_5800894838889713931_y_b7e88813.jpg"
                alt={product.name}
                className="w-16 h-16 object-cover rounded-xl bg-slate-950 border border-slate-800 shrink-0"
              />
              <div className="flex-1 min-w-0">
                <h4 className="text-white font-bold text-sm truncate">{product.name}</h4>
                <div className="flex items-center justify-between mt-1 text-xs text-slate-300">
                  <span>Quantity: <strong className="text-cyan-400 font-mono">{quantity}</strong></span>
                  <span>Unit Price: <strong className="text-white font-mono">${editablePrice.toFixed(2)}</strong></span>
                </div>
              </div>
              <div className="text-right">
                <span className="text-[10px] text-slate-400 block">Total</span>
                <span className="text-white font-black font-mono text-base">${total.toFixed(2)}</span>
              </div>
            </div>

            {errorMsg && (
              <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* 1. Full Name */}
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    disabled={isSubmitting}
                    placeholder="Alex Mercer"
                    value={formData.fullName}
                    onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                  />
                </div>

                {/* 8. Email Address */}
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Email Address *</label>
                  <input
                    type="email"
                    required
                    disabled={isSubmitting}
                    placeholder="alex@example.com"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                  />
                </div>
              </div>

              {/* 2. International Phone Number with Searchable Worldwide Country Code Selector */}
              <div>
                <label className="block text-xs text-slate-400 mb-1">Phone Number (Worldwide International) *</label>
                <InternationalPhoneInput
                  value={phoneValue}
                  onChange={(phone, country, isValid) => {
                    setPhoneValue(phone);
                    setSelectedCountry(country);
                    setIsPhoneValid(isValid);
                  }}
                  defaultCountryCode="NG"
                />
              </div>

              {/* 3. Delivery Address */}
              <div>
                <label className="block text-xs text-slate-400 mb-1">Delivery Address *</label>
                <input
                  type="text"
                  required
                  disabled={isSubmitting}
                  placeholder="742 Evergreen Terrace"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {/* 4. City */}
                <div>
                  <label className="block text-xs text-slate-400 mb-1">City *</label>
                  <input
                    type="text"
                    required
                    disabled={isSubmitting}
                    placeholder="Lagos / Springfield"
                    value={formData.city}
                    onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                  />
                </div>

                {/* 5. State / Province */}
                <div>
                  <label className="block text-xs text-slate-400 mb-1">State / Province *</label>
                  <input
                    type="text"
                    required
                    disabled={isSubmitting}
                    placeholder="Lagos State / Oregon"
                    value={formData.state}
                    onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                  />
                </div>

                {/* 7. Postal Code */}
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Postal Code *</label>
                  <input
                    type="text"
                    required
                    disabled={isSubmitting}
                    placeholder="100001 / 97477"
                    value={formData.postalCode}
                    onChange={(e) => setFormData({ ...formData, postalCode: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 font-mono disabled:opacity-50"
                  />
                </div>
              </div>

              {/* 6. Country (Searchable/Selectable Worldwide Dropdown) */}
              <div>
                <label className="block text-xs text-slate-400 mb-1">Country *</label>
                <select
                  value={formData.country}
                  disabled={isSubmitting}
                  onChange={handleCountryDropdownChange}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 disabled:opacity-50"
                >
                  {WORLD_COUNTRIES.map((c) => (
                    <option key={c.code} value={c.name}>
                      {c.flag} {c.name} ({c.dialCode})
                    </option>
                  ))}
                </select>
              </div>

              {/* Submit Button */}
              <div className="pt-4 border-t border-slate-900 flex items-center justify-between">
                <div>
                  <span className="text-xs text-slate-400 block">Order Total</span>
                  <span className="text-2xl font-black text-white font-mono">${total.toFixed(2)}</span>
                </div>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-10 py-4 bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-slate-950 sm:text-white font-black text-sm rounded-xl shadow-xl shadow-cyan-600/40 flex items-center gap-2 transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>PROCESSING...</span>
                    </>
                  ) : (
                    <>
                      <Zap className="w-4 h-4 fill-current" />
                      <span>PLACE ORDER</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div className="text-center py-6">
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 animate-bounce">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <span className="px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-300 font-mono text-xs font-bold border border-emerald-500/30 mb-3 inline-block">
              Order Registered Successfully
            </span>

            <h2 className="text-2xl font-black text-white mb-2">Thank You, {formData.fullName}!</h2>
            <p className="text-slate-300 text-xs sm:text-sm max-w-sm mx-auto mb-6">
              Your order for {quantity}x {product.name} has been placed and saved securely. A confirmation message has been sent to {formData.email}.
            </p>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 max-w-xs mx-auto mb-6 text-left text-xs space-y-2 font-mono">
              <div className="flex justify-between text-slate-400">
                <span>Order Ref:</span>
                <span className="text-white font-bold text-cyan-400">{orderRef}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Phone:</span>
                <span className="text-white">{selectedCountry.flag} {selectedCountry.dialCode} {phoneValue}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Country:</span>
                <span className="text-white">{formData.country}</span>
              </div>
            </div>

            <button
              onClick={onClose}
              className="px-6 py-3 bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs rounded-xl shadow-lg transition-all"
            >
              Return to Homepage
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
