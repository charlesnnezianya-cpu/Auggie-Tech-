import React, { useState, useEffect, Suspense, lazy } from 'react';
import { Navbar } from './components/Navbar';
import { HomePage } from './components/HomePage';
import { FeaturesPage } from './components/FeaturesPage';
import { TrackOrderPage } from './components/TrackOrderPage';
import { CheckoutModal } from './components/CheckoutModal';
import { StoreFooter } from './components/StoreFooterModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { auggieProduct } from './data/productData';
import { DEFAULT_PUBLIC_PRICING } from './lib/currency';
import { safeFetchJson } from './lib/safeFetch';
import {
  CJProductPublic,
  PublicPricingConfig,
  PublicStoreInfo,
  SupportedCurrency,
} from './types';

const AdminConsolePage = lazy(() =>
  import('./components/AdminConsolePage').then((m) => ({ default: m.AdminConsolePage }))
);

export default function App() {
  const [isPrivateAdminRoute, setIsPrivateAdminRoute] = useState<boolean>(
    () => window.location.pathname === '/admin'
  );
  const [currentPage, setCurrentPage] = useState<'home' | 'features' | 'track'>('home');
  const [pricing, setPricing] = useState<PublicPricingConfig>(DEFAULT_PUBLIC_PRICING);
  const [storeInfo, setStoreInfo] = useState<PublicStoreInfo | null>(null);
  const currency: SupportedCurrency = 'USD';
  const [cjProduct, setCjProduct] = useState<CJProductPublic | null>(null);
  const [selectedVariantIdx, setSelectedVariantIdx] = useState(0);
  const [storeSyncError, setStoreSyncError] = useState(false);

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [orderQuantity, setOrderQuantity] = useState(1);
  const [trackOrderPrefill, setTrackOrderPrefill] = useState('');
  const [paymentBanner, setPaymentBanner] = useState<{
    type: 'success' | 'error';
    text: string;
    retryRef?: string;
    retrying?: boolean;
  } | null>(null);

  const verifyRedirectPaymentRef = async (ref: string) => {
    const cleanRef = ref.trim();
    if (!cleanRef) return;
    setPaymentBanner({
      type: 'success',
      text: `Verifying your Paystack payment (${cleanRef})...`,
      retryRef: cleanRef,
      retrying: true,
    });
    const { ok, data, error } = await safeFetchJson<any>('/api/payments/paystack/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference: cleanRef }),
    });
    if (ok && data?.verified && data?.orderRef) {
      setTrackOrderPrefill(data.orderRef);
      setCurrentPage('track');
      setPaymentBanner({
        type: 'success',
        text: `Payment verified (${data.orderRef}). Enter your checkout email below to view full order & tracking details.`,
      });
    } else if (ok && data && !data.verified) {
      setPaymentBanner({
        type: 'error',
        text: data.message || 'Payment was not completed. No order was created.',
      });
    } else {
      setPaymentBanner({
        type: 'error',
        text: `${error || data?.error || 'Unable to verify payment right now.'} (Ref: ${cleanRef})`,
        retryRef: cleanRef,
        retrying: false,
      });
    }
  };

  // Sync browser back/forward history if visiting private /admin route
  useEffect(() => {
    const onPopState = () => {
      setIsPrivateAdminRoute(window.location.pathname === '/admin');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Handle ?track=AUG-... deep links and Paystack callback (?paystack_ref= / ?reference=)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const trackParam = params.get('track');
    if (trackParam) {
      setTrackOrderPrefill(trackParam.trim().toUpperCase());
      setCurrentPage('track');
    }

    const paystackRef =
      params.get('paystack_ref') || params.get('reference') || params.get('trxref');
    if (paystackRef && !isPrivateAdminRoute) {
      const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
      window.history.replaceState({}, '', cleanUrl);
      verifyRedirectPaymentRef(paystackRef);
    }
  }, [isPrivateAdminRoute]);

  // Load customer-safe storefront product details & public pricing settings
  const refreshPublicStorefront = async () => {
    try {
      setStoreSyncError(false);
      const [prodRes, priceRes] = await Promise.all([
        safeFetchJson<any>('/api/store/product'),
        safeFetchJson<any>('/api/pricing/public'),
      ]);

      if (prodRes.ok && prodRes.data?.product) {
        setCjProduct(prodRes.data.product);
      }

      if (priceRes.ok && priceRes.data?.pricing) {
        setPricing(priceRes.data.pricing);
      }

      if (priceRes.ok && priceRes.data?.storeInfo) {
        setStoreInfo(priceRes.data.storeInfo);
      }

      if (!prodRes.ok && !priceRes.ok) {
        setStoreSyncError(true);
      }
    } catch (err) {
      console.warn('Storefront sync notice:', err);
      setStoreSyncError(true);
    }
  };

  useEffect(() => {
    if (!isPrivateAdminRoute) {
      refreshPublicStorefront();
    }
  }, [isPrivateAdminRoute]);

  if (isPrivateAdminRoute) {
    return (
      <ErrorBoundary>
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#0b1424] text-slate-300 flex items-center justify-center text-sm">
              Loading...
            </div>
          }
        >
          <AdminConsolePage
            onExitAdmin={() => {
              window.history.pushState({}, '', '/');
              setIsPrivateAdminRoute(false);
              refreshPublicStorefront();
            }}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  const handleOrderNow = (quantity: number) => {
    setOrderQuantity(quantity);
    setCheckoutOpen(true);
  };

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-[#0b1424] text-slate-100 font-sans overflow-x-clip w-full max-w-full">
        <Navbar
          currentPage={currentPage}
          onNavigate={(page) => {
            setCurrentPage(page);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />

        {paymentBanner && (
          <div className="fixed top-20 inset-x-4 z-40 max-w-xl mx-auto">
            <div
              className={`px-4 py-3 rounded-xl border text-xs font-medium flex flex-wrap items-center justify-between gap-3 backdrop-blur-md shadow-lg ${
                paymentBanner.type === 'success'
                  ? 'bg-[#0c2726]/95 border-emerald-400/35 text-emerald-100'
                  : 'bg-[#2a121b]/95 border-rose-400/35 text-rose-100'
              }`}
            >
              <span className="flex-1 min-w-[200px] leading-relaxed">{paymentBanner.text}</span>
              <div className="flex items-center gap-2 shrink-0">
                {paymentBanner.retryRef && (
                  <button
                    type="button"
                    disabled={Boolean(paymentBanner.retrying)}
                    onClick={() => verifyRedirectPaymentRef(paymentBanner.retryRef!)}
                    className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {paymentBanner.retrying ? 'Verifying...' : 'Retry Verification'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPaymentBanner(null)}
                  className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium transition-colors"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        {storeSyncError && !paymentBanner && (
          <div className="fixed bottom-4 right-4 z-40 max-w-sm">
            <div className="px-4 py-2.5 rounded-xl bg-[#111d33]/95 border border-amber-400/30 text-amber-100 text-xs shadow-lg flex items-center gap-3 backdrop-blur-md">
              <span>Live catalog sync unavailable.</span>
              <button
                type="button"
                onClick={refreshPublicStorefront}
                className="px-2.5 py-1 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 text-amber-100 font-semibold transition-colors shrink-0"
              >
                Retry
              </button>
            </div>
          </div>
        )}

        <main className="flex-1">
          {currentPage === 'home' && (
            <HomePage
              product={auggieProduct}
              cjProduct={cjProduct}
              selectedVariantIdx={selectedVariantIdx}
              onSelectVariant={setSelectedVariantIdx}
              pricing={pricing}
              currency={currency}
              onOrderNow={handleOrderNow}
              onNavigateToFeatures={() => {
                setCurrentPage('features');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}

          {currentPage === 'features' && (
            <FeaturesPage
              product={auggieProduct}
              cjProduct={cjProduct}
              selectedVariantIdx={selectedVariantIdx}
              onSelectVariant={setSelectedVariantIdx}
              pricing={pricing}
              currency={currency}
              onBackToHome={() => {
                setCurrentPage('home');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onOrderNow={() => {
                setOrderQuantity(1);
                setCheckoutOpen(true);
              }}
            />
          )}

          {currentPage === 'track' && (
            <TrackOrderPage
              pricing={pricing}
              initialOrderRef={trackOrderPrefill}
              onBackToHome={() => {
                setCurrentPage('home');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}
        </main>

        <StoreFooter
          storeInfo={storeInfo}
          onNavigateTrackOrder={() => {
            setCurrentPage('track');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />

        <CheckoutModal
          isOpen={checkoutOpen}
          onClose={() => setCheckoutOpen(false)}
          product={auggieProduct}
          cjProduct={cjProduct}
          selectedVariantIdx={selectedVariantIdx}
          onSelectVariant={setSelectedVariantIdx}
          quantity={orderQuantity}
          pricing={pricing}
          currency={currency}
          onTrackOrder={(ref) => {
            setTrackOrderPrefill(ref);
            setCurrentPage('track');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      </div>
    </ErrorBoundary>
  );
}
