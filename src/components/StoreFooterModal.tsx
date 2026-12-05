import React, { useState } from 'react';
import { X, Mail, ShieldCheck, Truck, RotateCcw, FileText, PackageSearch } from 'lucide-react';
import { PublicStoreInfo } from '../types';

export type FooterPolicyTopic =
  | 'support'
  | 'shipping'
  | 'refunds'
  | 'privacy'
  | 'terms';

interface StoreFooterProps {
  storeInfo: PublicStoreInfo | null;
  onNavigateTrackOrder: () => void;
}

export const StoreFooter: React.FC<StoreFooterProps> = ({
  storeInfo,
  onNavigateTrackOrder,
}) => {
  const [activeTopic, setActiveTopic] = useState<FooterPolicyTopic | null>(null);
  const supportEmail = storeInfo?.supportEmail || null;

  return (
    <>
      <footer className="bg-[#020617] border-t border-slate-900 text-slate-400">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-white font-black tracking-widest text-xs sm:text-sm">
                  AUGGIE TECH
                </span>
                <span className="text-[10px] text-cyan-400 font-mono font-semibold uppercase tracking-wider">
                  FD-308 Wireless Charging Station
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Verified checkout powered by Paystack
                {storeInfo?.paystackTestMode ? ' (Test Mode)' : ''} · Live order tracking included
              </p>
            </div>

            <nav
              aria-label="Storefront policies and support"
              className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium"
            >
              <button
                type="button"
                onClick={onNavigateTrackOrder}
                className="text-cyan-400 hover:text-cyan-300 transition-colors inline-flex items-center gap-1"
              >
                <PackageSearch className="w-3.5 h-3.5" />
                <span>Track Order</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTopic('support')}
                className="hover:text-white transition-colors"
              >
                Customer Support
              </button>
              <button
                type="button"
                onClick={() => setActiveTopic('shipping')}
                className="hover:text-white transition-colors"
              >
                Shipping Policy
              </button>
              <button
                type="button"
                onClick={() => setActiveTopic('refunds')}
                className="hover:text-white transition-colors"
              >
                Refund &amp; Return Policy
              </button>
              <button
                type="button"
                onClick={() => setActiveTopic('privacy')}
                className="hover:text-white transition-colors"
              >
                Privacy Policy
              </button>
              <button
                type="button"
                onClick={() => setActiveTopic('terms')}
                className="hover:text-white transition-colors"
              >
                Terms &amp; Conditions
              </button>
            </nav>
          </div>
        </div>
      </footer>

      {activeTopic && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md"
          onClick={() => setActiveTopic(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="store-policy-modal-title"
            className="bg-slate-900 border border-cyan-500/35 rounded-3xl max-w-lg w-full p-6 sm:p-7 text-white shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                {activeTopic === 'support' && <Mail className="w-5 h-5 text-cyan-400" />}
                {activeTopic === 'shipping' && <Truck className="w-5 h-5 text-cyan-400" />}
                {activeTopic === 'refunds' && <RotateCcw className="w-5 h-5 text-cyan-400" />}
                {activeTopic === 'privacy' && <ShieldCheck className="w-5 h-5 text-cyan-400" />}
                {activeTopic === 'terms' && <FileText className="w-5 h-5 text-cyan-400" />}
                <h2 id="store-policy-modal-title" className="text-lg font-black text-white">
                  {activeTopic === 'support' && 'Customer Support'}
                  {activeTopic === 'shipping' && 'Shipping & Delivery Information'}
                  {activeTopic === 'refunds' && 'Refund & Return Policy'}
                  {activeTopic === 'privacy' && 'Privacy Policy'}
                  {activeTopic === 'terms' && 'Terms & Conditions'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTopic(null)}
                aria-label="Close policy dialog"
                className="p-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeTopic === 'support' && (
              <div className="space-y-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
                {supportEmail ? (
                  <p>
                    Need help with an order, delivery update, or payment reference? Reach Auggie Tech
                    support directly at{' '}
                    <a
                      href={`mailto:${supportEmail}`}
                      className="text-cyan-400 hover:underline font-mono font-semibold"
                    >
                      {supportEmail}
                    </a>
                    .
                  </p>
                ) : (
                  <p>
                    Direct merchant support email, business address, and phone details are pending
                    final merchant configuration. You can check your verified payment and live
                    shipment status anytime using your Order Reference and checkout email in the{' '}
                    <strong className="text-white">Track Order</strong> portal.
                  </p>
                )}
                <p className="text-xs text-slate-400">
                  For fastest assistance, include your <span className="font-mono text-cyan-300">AUG-...</span>{' '}
                  order reference number.
                </p>
              </div>
            )}

            {activeTopic === 'shipping' && (
              <div className="space-y-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
                <p>
                  Available shipping couriers, shipping rates, and estimated transit timeframes are
                  calculated dynamically at checkout for Nigeria and international destinations before
                  you confirm payment.
                </p>
                <p>
                  Orders are queued for dispatch after Paystack verifies payment. Once your parcel
                  is handed off to a carrier, your tracking number and carrier scan history appear in
                  the <strong className="text-white">Track Order</strong> page.
                </p>
              </div>
            )}

            {activeTopic === 'refunds' && (
              <div className="space-y-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
                <p>
                  Cancelled or uncompleted Paystack checkouts do not create an order or deduct a
                  confirmed charge. If a verified payment requires review or cancellation before
                  dispatch, contact support with your Order Reference and Paystack transaction
                  reference.
                </p>
                <p className="text-xs text-slate-400">
                  Note: Specific post-delivery return window duration, warranty coverage, and return
                  warehouse instructions must be confirmed directly with the merchant prior to
                  public commercial guarantees.
                </p>
              </div>
            )}

            {activeTopic === 'privacy' && (
              <div className="space-y-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
                <p>
                  Checkout contact details and shipping addresses are collected solely to verify
                  Paystack transactions, coordinate delivery logistics, and authenticate your order
                  lookup via the Track Order page.
                </p>
                <p>
                  Card and bank payment credentials are processed directly by Paystack and are never
                  stored on Auggie Tech servers. Order tracking lookup requires both your Order
                  Reference and matching checkout email address.
                </p>
              </div>
            )}

            {activeTopic === 'terms' && (
              <div className="space-y-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
                <p>
                  Storefront product prices are shown in USD, while Paystack checkout transactions are
                  settled in the configured checkout currency displayed prior to payment
                  authorization.
                </p>
                <p>
                  An order is confirmed only after server-side Paystack transaction verification.
                  {storeInfo?.paystackTestMode
                    ? ' Checkout is currently operating in Paystack Test Mode for verification; no live funds are charged.'
                    : ''}
                </p>
              </div>
            )}

            <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
              {activeTopic === 'support' && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTopic(null);
                    onNavigateTrackOrder();
                  }}
                  className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5"
                >
                  <PackageSearch className="w-3.5 h-3.5" />
                  <span>Open Track Order</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveTopic(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
