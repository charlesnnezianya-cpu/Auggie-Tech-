import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Search,
  Package,
  CheckCircle2,
  Truck,
  MapPin,
  ExternalLink,
  AlertCircle,
  Loader2,
  Clock,
  ShieldCheck,
  RefreshCw,
} from 'lucide-react';
import { PublicPricingConfig, SupportedCurrency } from '../types';
import { formatMoney } from '../lib/currency';
import { safeFetchJson } from '../lib/safeFetch';

interface TrackOrderPageProps {
  onBackToHome: () => void;
  pricing: PublicPricingConfig;
  initialOrderRef?: string;
}

interface TrackedOrder {
  orderRef: string;
  status: string;
  paymentStatus: 'pending' | 'paid' | 'failed';
  paymentProvider?: string | null;
  paymentReference?: string | null;
  paymentMode?: 'test' | 'live' | null;
  paidAt?: string | null;
  processingStatus?: string;
  fulfilmentStatus?: string;
  shippingStatus?: string;
  deliveryStatus?: string;
  usdDisplayPrice?: number | null;
  ngnPaymentAmount?: number | null;
  productName: string;
  variantName: string;
  quantity: number;
  currency: SupportedCurrency;
  shippingCost: number;
  totalAmount: number;
  destination: {
    city: string;
    country: string;
  };
  carrierName: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  trackingEvents: Array<{ status: string; desc: string; time: string }>;
  createdAt: string;
  updatedAt: string;
}

const ORDER_STAGES = [
  { key: 'placed', label: 'Order Placed' },
  { key: 'paid', label: 'Payment Confirmed' },
  { key: 'processing', label: 'Preparing Shipment' },
  { key: 'shipped', label: 'In Transit' },
  { key: 'delivered', label: 'Delivered' },
];

function resolveStageIndex(order: TrackedOrder): number {
  if (order.status === 'delivered') return 4;
  if (order.status === 'shipped' && order.trackingNumber) return 3;
  if (order.status === 'processing' || order.status === 'confirmed') return 2;
  if (order.paymentStatus === 'paid') return 1;
  return 0;
}

export const TrackOrderPage: React.FC<TrackOrderPageProps> = ({
  onBackToHome,
  pricing,
  initialOrderRef = '',
}) => {
  const [orderRef, setOrderRef] = useState(initialOrderRef);
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [trackedOrder, setTrackedOrder] = useState<TrackedOrder | null>(null);

  useEffect(() => {
    if (initialOrderRef) {
      setOrderRef(initialOrderRef);
    }
  }, [initialOrderRef]);

  const performLookup = async (refToLookup: string, emailToLookup: string) => {
    if (loading) return;

    const cleanRef = refToLookup.trim().toUpperCase();
    const cleanEmail = emailToLookup.trim();
    if (!cleanRef || !cleanEmail) {
      setErrorMsg('Please enter both your Order Reference and Email address.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const result = await safeFetchJson<any>('/api/orders/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderRef: cleanRef, email: cleanEmail }),
      });
      if (!result.ok || !result.data?.order) {
        setTrackedOrder(null);
        setErrorMsg(
          result.error || 'No order found matching that Order Reference and email address.'
        );
        return;
      }
      setTrackedOrder(result.data.order);
    } catch {
      setErrorMsg('Unable to check order status right now. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    await performLookup(orderRef, email);
  };

  const activeStage = trackedOrder ? resolveStageIndex(trackedOrder) : 0;

  return (
    <div className="min-h-screen pt-24 pb-20 bg-[#020617] text-white overflow-x-hidden">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={onBackToHome}
          className="inline-flex items-center gap-2 text-cyan-400 hover:text-cyan-300 text-xs font-bold uppercase tracking-wider mb-8 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Homepage</span>
        </button>

        <div className="mb-8 sm:mb-10">
          <p className="text-[11px] sm:text-xs font-bold tracking-[0.22em] sm:tracking-[0.28em] text-cyan-400 uppercase mb-2">
            AUGGIE TECH ORDER TRACKING
          </p>
          <h1 className="text-2xl sm:text-4xl font-black text-white tracking-tight mb-3">
            Track Your Order
          </h1>
          <p className="text-slate-300 text-sm sm:text-base max-w-2xl">
            Enter your Order Reference and checkout email address to view verified payment status, dispatch progress, and live shipment tracking.
          </p>
        </div>

        {/* Lookup Form */}
        <form
          onSubmit={handleLookup}
          className="bg-slate-900/90 border border-cyan-500/30 rounded-3xl p-5 sm:p-7 shadow-2xl mb-8"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5 font-medium">
                Order Reference *
              </label>
              <input
                type="text"
                required
                placeholder="AUG-123456"
                value={orderRef}
                onChange={(e) => setOrderRef(e.target.value.toUpperCase())}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-white text-sm font-mono focus:outline-none focus:border-cyan-400"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1.5 font-medium">
                Checkout Email Address *
              </label>
              <input
                type="email"
                required
                placeholder="alex@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-cyan-400"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
              <ShieldCheck className="w-4 h-4 text-cyan-400" />
              Verified against Order Reference and Email to protect customer privacy.
            </span>
            <button
              type="submit"
              disabled={loading}
              className="px-7 py-3 bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-white font-bold text-sm rounded-xl shadow-lg shadow-cyan-600/25 flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Checking...</span>
                </>
              ) : (
                <>
                  <Search className="w-4 h-4" />
                  <span>Check Order Status</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Order Result */}
        {trackedOrder && (
          <div className="bg-slate-900 border border-cyan-500/35 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-800">
              <div>
                <span className="text-[11px] font-mono font-bold text-cyan-400 uppercase tracking-wider block mb-1">
                  Verified Order
                </span>
                <h2 className="text-2xl font-black text-white font-mono">
                  {trackedOrder.orderRef}
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Placed {new Date(trackedOrder.createdAt).toLocaleString()}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wide border ${
                    trackedOrder.paymentStatus === 'paid'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                  }`}
                >
                  Payment:{' '}
                  {trackedOrder.paymentStatus === 'paid'
                    ? trackedOrder.paymentMode === 'test'
                      ? 'Confirmed (Test Mode)'
                      : 'Confirmed'
                    : 'Pending'}
                </span>
                <span className="px-3.5 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wide bg-cyan-500/10 border border-cyan-500/30 text-cyan-300">
                  Status: {trackedOrder.status.replace('_', ' ')}
                </span>
                <button
                  type="button"
                  onClick={() => performLookup(orderRef, email)}
                  disabled={loading}
                  className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 hover:border-cyan-500/40 text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {/* 5-Stage Real Progress Stepper */}
            <div>
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-4">
                Fulfillment Timeline
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                {ORDER_STAGES.map((stage, idx) => {
                  const completed = idx <= activeStage;
                  return (
                    <div
                      key={stage.key}
                      className={`p-3.5 rounded-2xl border transition-colors ${
                        completed
                          ? 'bg-cyan-500/10 border-cyan-500/40 text-white'
                          : 'bg-slate-950/80 border-slate-800 text-slate-500'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-1.5">
                        {completed ? (
                          <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />
                        ) : (
                          <Clock className="w-4 h-4 text-slate-600 shrink-0" />
                        )}
                        <span className="text-[11px] font-mono font-bold">
                          0{idx + 1}
                        </span>
                      </div>
                      <p className="text-xs font-bold leading-snug">{stage.label}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Live Order & Fulfilment Status Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider block">
                  Processing Status
                </span>
                <span className="text-white font-bold mt-1 block">
                  {trackedOrder.processingStatus || trackedOrder.status}
                </span>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider block">
                  Fulfillment Status
                </span>
                <span className="text-cyan-300 font-bold mt-1 block">
                  {trackedOrder.fulfilmentStatus || 'Processing'}
                </span>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider block">
                  Shipping Status
                </span>
                <span className="text-white font-bold mt-1 block">
                  {trackedOrder.shippingStatus || (trackedOrder.trackingNumber ? 'Shipped' : 'Not Shipped Yet')}
                </span>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider block">
                  Delivery Status
                </span>
                <span
                  className={`font-bold mt-1 block ${
                    trackedOrder.status === 'delivered' ? 'text-emerald-400' : 'text-slate-200'
                  }`}
                >
                  {trackedOrder.deliveryStatus || (trackedOrder.status === 'delivered' ? 'Delivered' : 'Pending')}
                </span>
              </div>
            </div>

            {/* Carrier Logistics & Real Tracking Panel */}
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0">
                    <Truck className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-xs text-slate-400 font-medium">Carrier & Tracking</p>
                    {trackedOrder.trackingNumber ? (
                      <>
                        <p className="text-sm font-bold text-white mt-0.5">
                          {trackedOrder.carrierName || 'Express Courier'} ·{' '}
                          <span className="font-mono text-cyan-400">
                            {trackedOrder.trackingNumber}
                          </span>
                        </p>
                        <p className="text-xs text-slate-400 mt-1">
                          {trackedOrder.status === 'delivered'
                            ? 'Carrier has confirmed delivery of your shipment.'
                            : 'Shipment confirmed by carrier. Use the link to view full transit details.'}
                        </p>
                      </>
                    ) : trackedOrder.paymentStatus !== 'paid' ? (
                      <>
                        <p className="text-sm font-bold text-white mt-0.5">
                          {trackedOrder.carrierName || 'Standard Shipping'}
                        </p>
                        <p className="text-xs text-slate-400 mt-1">
                          Order received and awaiting payment confirmation. Dispatch begins once payment is confirmed.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-sm font-bold text-white mt-0.5">
                          {trackedOrder.carrierName || 'Standard Shipping'}
                        </p>
                        <p className="text-xs text-slate-400 mt-1">
                          Your order is currently processing for shipment. Tracking information is not yet available and will appear here as soon as the carrier dispatches your package.
                        </p>
                      </>
                    )}
                  </div>
                </div>

                {trackedOrder.trackingNumber &&
                  trackedOrder.trackingUrl &&
                  /^https:\/\//i.test(trackedOrder.trackingUrl) && (
                  <a
                    href={trackedOrder.trackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 transition-colors shrink-0"
                  >
                    <span>Track Package</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {trackedOrder.trackingEvents.length > 0 && (
                <div className="mt-5 pt-5 border-t border-slate-800 space-y-3">
                  <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                    Verified Carrier Scans
                  </p>
                  {trackedOrder.trackingEvents.map((ev, i) => (
                    <div key={i} className="flex items-start justify-between gap-4 text-xs">
                      <div>
                        <span className="text-cyan-400 font-semibold">{ev.status}</span>
                        {ev.desc && <p className="text-slate-300 mt-0.5">{ev.desc}</p>}
                      </div>
                      <span className="text-slate-500 font-mono shrink-0">{ev.time}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Order Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-cyan-400 font-bold uppercase tracking-wider mb-1">
                  <Package className="w-4 h-4" />
                  <span>Item Summary</span>
                </div>
                <p className="text-white font-semibold">{trackedOrder.productName}</p>
                <p className="text-slate-400">
                  Option: <span className="text-slate-200">{trackedOrder.variantName}</span> · Qty:{' '}
                  <span className="text-slate-200 font-mono">{trackedOrder.quantity}</span>
                </p>
                <p className="text-slate-400">
                  Total:{' '}
                  <span className="text-white font-bold font-mono">
                    {formatMoney(trackedOrder.totalAmount, pricing, trackedOrder.currency)}
                  </span>{' '}
                  ({trackedOrder.currency})
                </p>
                {trackedOrder.paymentReference && (
                  <p className="text-slate-400">
                    Payment Ref:{' '}
                    <span className="text-emerald-300 font-mono">{trackedOrder.paymentReference}</span>
                  </p>
                )}
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-cyan-400 font-bold uppercase tracking-wider mb-1">
                  <MapPin className="w-4 h-4" />
                  <span>Destination</span>
                </div>
                <p className="text-white font-semibold">
                  {trackedOrder.destination.city}, {trackedOrder.destination.country}
                </p>
                <p className="text-slate-400">
                  Last Updated: {new Date(trackedOrder.updatedAt).toLocaleString()}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
