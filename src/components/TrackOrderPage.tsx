import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Search,
  Check,
  Truck,
  ExternalLink,
  AlertCircle,
  Loader2,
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
  { key: 'placed', label: 'Order placed' },
  { key: 'paid', label: 'Payment confirmed' },
  { key: 'processing', label: 'Preparing shipment' },
  { key: 'shipped', label: 'In transit' },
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
    <div className="min-h-screen pt-24 pb-20 bg-[#0b1424] bg-[radial-gradient(ellipse_75%_35%_at_50%_0%,rgba(56,189,248,0.1),transparent_70%)] text-slate-100 overflow-x-hidden">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={onBackToHome}
          className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white text-sm font-medium mb-8 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to home</span>
        </button>

        <header className="mb-8">
          <h1 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight mb-2.5">
            Track your order
          </h1>
          <p className="text-slate-300 text-sm sm:text-base max-w-2xl leading-relaxed">
            Enter your order reference and checkout email address to view payment verification, dispatch progress, and shipment tracking.
          </p>
        </header>

        {/* Flat Open Lookup Form */}
        <form onSubmit={handleLookup} className="pb-8 border-b border-white/10 mb-8 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="track-order-ref"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Order reference
              </label>
              <input
                id="track-order-ref"
                type="text"
                required
                placeholder="AUG-123456"
                value={orderRef}
                onChange={(e) => setOrderRef(e.target.value.toUpperCase())}
                className="w-full min-h-[42px] bg-white/[0.045] border border-white/15 rounded-lg px-3.5 py-2 text-white text-sm font-mono placeholder:text-slate-500 focus:outline-none focus:border-sky-400 focus:bg-white/[0.07] transition-colors"
              />
            </div>
            <div>
              <label
                htmlFor="track-email"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Checkout email address
              </label>
              <input
                id="track-email"
                type="email"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-[42px] bg-white/[0.045] border border-white/15 rounded-lg px-3.5 py-2 text-white text-sm placeholder:text-slate-500 focus:outline-none focus:border-sky-400 focus:bg-white/[0.07] transition-colors"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="py-2.5 px-3.5 rounded-lg bg-rose-500/10 border border-rose-400/25 text-rose-200 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-300" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
              <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
              Verified against both order reference and email for privacy.
            </span>
            <button
              type="submit"
              disabled={loading}
              className="min-h-[42px] px-6 py-2 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-semibold text-sm rounded-lg flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-50 shrink-0"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Checking...</span>
                </>
              ) : (
                <>
                  <Search className="w-4 h-4" />
                  <span>Check order status</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Flat Order Result */}
        {trackedOrder && (
          <div className="space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-sky-300 mb-1">Verified order</p>
                <h2 className="text-2xl sm:text-3xl font-bold text-white font-mono tabular-nums">
                  {trackedOrder.orderRef}
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Placed {new Date(trackedOrder.createdAt).toLocaleString()}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                <span
                  className={
                    trackedOrder.paymentStatus === 'paid'
                      ? 'text-emerald-300 font-medium'
                      : 'text-amber-300 font-medium'
                  }
                >
                  Payment:{' '}
                  {trackedOrder.paymentStatus === 'paid'
                    ? trackedOrder.paymentMode === 'test'
                      ? 'Confirmed (Test mode)'
                      : 'Confirmed'
                    : 'Pending'}
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="text-slate-200 font-medium capitalize">
                  {trackedOrder.status.replace(/_/g, ' ')}
                </span>
                <button
                  type="button"
                  onClick={() => performLookup(orderRef, email)}
                  disabled={loading}
                  className="ml-1 inline-flex items-center gap-1.5 text-sky-300 hover:text-sky-200 font-medium transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {/* Clean Progress Timeline */}
            <div>
              <h3 className="text-sm font-medium text-slate-300 mb-5">Fulfillment timeline</h3>
              <ol className="grid grid-cols-1 sm:grid-cols-5 gap-4 sm:gap-2">
                {ORDER_STAGES.map((stage, idx) => {
                  const completed = idx <= activeStage;
                  return (
                    <li key={stage.key} className="flex sm:flex-col items-center sm:items-start gap-3 sm:gap-2">
                      <div className="flex items-center gap-2 sm:w-full">
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 transition-colors ${
                            completed
                              ? 'bg-sky-500 text-white'
                              : 'bg-white/[0.08] text-slate-400'
                          }`}
                        >
                          {completed ? <Check className="w-3.5 h-3.5" /> : idx + 1}
                        </span>
                        {idx < ORDER_STAGES.length - 1 && (
                          <span
                            aria-hidden="true"
                            className={`hidden sm:block h-[2px] flex-1 rounded-full ${
                              idx < activeStage ? 'bg-sky-500' : 'bg-white/10'
                            }`}
                          />
                        )}
                      </div>
                      <span
                        className={`text-xs font-medium leading-snug ${
                          completed ? 'text-white' : 'text-slate-500'
                        }`}
                      >
                        {stage.label}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>

            {/* Hairline Status Strip */}
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-y-4 gap-x-6 py-5 border-y border-white/10 text-sm">
              <div>
                <dt className="text-xs text-slate-400 mb-1">Processing</dt>
                <dd className="text-white font-medium">
                  {trackedOrder.processingStatus || trackedOrder.status}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-400 mb-1">Fulfillment</dt>
                <dd className="text-sky-300 font-medium">
                  {trackedOrder.fulfilmentStatus || 'Processing'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-400 mb-1">Shipping</dt>
                <dd className="text-white font-medium">
                  {trackedOrder.shippingStatus ||
                    (trackedOrder.trackingNumber ? 'Shipped' : 'Not shipped yet')}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-400 mb-1">Delivery</dt>
                <dd
                  className={`font-medium ${
                    trackedOrder.status === 'delivered' ? 'text-emerald-300' : 'text-slate-100'
                  }`}
                >
                  {trackedOrder.deliveryStatus ||
                    (trackedOrder.status === 'delivered' ? 'Delivered' : 'Pending')}
                </dd>
              </div>
            </dl>

            {/* Carrier Tracking Details */}
            <div className="pb-6 border-b border-white/10">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <Truck className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs text-slate-400 mb-0.5">Carrier &amp; tracking</p>
                    {trackedOrder.trackingNumber ? (
                      <>
                        <p className="text-sm font-semibold text-white">
                          {trackedOrder.carrierName || 'Express Courier'} ·{' '}
                          <span className="font-mono text-sky-300">
                            {trackedOrder.trackingNumber}
                          </span>
                        </p>
                        <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                          {trackedOrder.status === 'delivered'
                            ? 'Carrier has confirmed delivery of your shipment.'
                            : 'Shipment confirmed by carrier. Use the link to view full transit details.'}
                        </p>
                      </>
                    ) : trackedOrder.paymentStatus !== 'paid' ? (
                      <>
                        <p className="text-sm font-semibold text-white">
                          {trackedOrder.carrierName || 'Standard Shipping'}
                        </p>
                        <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                          Order received and awaiting payment confirmation. Dispatch begins once payment is confirmed.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-sm font-semibold text-white">
                          {trackedOrder.carrierName || 'Standard Shipping'}
                        </p>
                        <p className="text-xs text-slate-400 mt-1 leading-relaxed max-w-xl">
                          Your order is currently processing for shipment. Tracking information will appear here as soon as the carrier dispatches your package.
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
                      className="min-h-[40px] px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
                    >
                      <span>Track package</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
              </div>

              {trackedOrder.trackingEvents.length > 0 && (
                <div className="mt-6 pt-5 border-t border-white/10 space-y-3">
                  <p className="text-xs font-medium text-slate-300">Carrier scans</p>
                  {trackedOrder.trackingEvents.map((ev, i) => (
                    <div key={i} className="flex items-start justify-between gap-4 text-xs">
                      <div>
                        <span className="text-sky-300 font-medium">{ev.status}</span>
                        {ev.desc && <p className="text-slate-300 mt-0.5">{ev.desc}</p>}
                      </div>
                      <span className="text-slate-400 font-mono shrink-0 tabular-nums">{ev.time}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Flat Two-Column Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 text-sm">
              <div className="space-y-1.5">
                <h3 className="text-xs font-medium text-slate-400 mb-2">Item summary</h3>
                <p className="text-white font-semibold">{trackedOrder.productName}</p>
                <p className="text-slate-300 text-xs">
                  {trackedOrder.variantName} · Qty{' '}
                  <span className="tabular-nums">{trackedOrder.quantity}</span>
                </p>
                <p className="text-slate-300 text-xs">
                  Total:{' '}
                  <span className="text-white font-semibold tabular-nums">
                    {formatMoney(trackedOrder.totalAmount, pricing, trackedOrder.currency)}
                  </span>{' '}
                  ({trackedOrder.currency})
                </p>
                {trackedOrder.paymentReference && (
                  <p className="text-slate-400 text-xs">
                    Payment ref:{' '}
                    <span className="text-emerald-300 font-mono">{trackedOrder.paymentReference}</span>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <h3 className="text-xs font-medium text-slate-400 mb-2">Destination</h3>
                <p className="text-white font-semibold">
                  {trackedOrder.destination.city}, {trackedOrder.destination.country}
                </p>
                <p className="text-slate-400 text-xs">
                  Last updated {new Date(trackedOrder.updatedAt).toLocaleString()}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
