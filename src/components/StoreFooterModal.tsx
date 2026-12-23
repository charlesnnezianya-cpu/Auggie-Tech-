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
      <footer className="bg-[#0b1424] border-t border-white/10 text-slate-400">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                <span className="text-white font-bold tracking-[0.05em] text-sm">
                  Auggie Tech
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="text-xs text-slate-300">
                  Laser Battle &amp; Projection Toy Set
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Verified checkout powered by Paystack
                {storeInfo?.paystackTestMode ? ' (Test mode)' : ''} · Live order tracking included
              </p>
            </div>

            <nav
              aria-label="Storefront policies and support"
              className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium"
            >
              <button
                type="button"
                onClick={onNavigateTrackOrder}
                className="text-sky-300 hover:text-sky-200 transition-colors inline-flex items-center gap-1"
              >
                <PackageSearch className="w-3.5 h-3.5" />
                <span>Track Order</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTopic('support')}
                className="hover:text-white transition-colors"
              >
                Support
              </button>
              <button
                type="button"
                onClick={() => setActiveTopic('shipping')}
                className="hover:text-white transition-colors"
              >
                Shipping
              </button>
              <button
                type="button"
                onClick={() => setActiveTopic('refunds')}
                className="hover:text-white transition-colors"
              >
                Returns
              </button>
              <button
                type="button"
                onClick={() => setActiveTopic('privacy')}
                className="hover:text-white transition-colors"
              >
                Privacy
              </button>
              <button
                type="button"
                onClick={() => setActiveTopic('terms')}
                className="hover:text-white transition-colors"
              >
                Terms
              </button>
            </nav>
          </div>
        </div>
      </footer>

      {activeTopic && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050b16]/80 backdrop-blur-sm"
          onClick={() => setActiveTopic(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="store-policy-modal-title"
            className="bg-[#0e192d] border border-white/12 rounded-2xl max-w-lg w-full p-6 text-slate-100 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                {activeTopic === 'support' && <Mail className="w-5 h-5 text-sky-400" />}
                {activeTopic === 'shipping' && <Truck className="w-5 h-5 text-sky-400" />}
                {activeTopic === 'refunds' && <RotateCcw className="w-5 h-5 text-sky-400" />}
                {activeTopic === 'privacy' && <ShieldCheck className="w-5 h-5 text-sky-400" />}
                {activeTopic === 'terms' && <FileText className="w-5 h-5 text-sky-400" />}
                <h2 id="store-policy-modal-title" className="text-lg font-bold text-white">
                  {activeTopic === 'support' && 'Customer Support'}
                  {activeTopic === 'shipping' && 'Shipping & Delivery'}
                  {activeTopic === 'refunds' && 'Refund & Return Policy'}
                  {activeTopic === 'privacy' && 'Privacy Policy'}
                  {activeTopic === 'terms' && 'Terms & Conditions'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTopic(null)}
                aria-label="Close policy dialog"
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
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
                  className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 transition-colors"
                >
                  <PackageSearch className="w-3.5 h-3.5" />
                  <span>Open Track Order</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveTopic(null)}
                className="px-4 py-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-white font-medium text-xs transition-colors"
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
