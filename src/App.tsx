import React, { useState, useEffect, Suspense, lazy } from 'react';
import { Navbar } from './components/Navbar';
import { HomePage } from './components/HomePage';
import { FeaturesPage } from './components/FeaturesPage';
import { TrackOrderPage } from './components/TrackOrderPage';
import { CheckoutModal } from './components/CheckoutModal';
import { auggieProduct } from './data/productData';
import { DEFAULT_PUBLIC_PRICING } from './lib/currency';
import { CJProductPublic, PublicPricingConfig, SupportedCurrency } from './types';

const AdminConsolePage = lazy(() =>
  import('./components/AdminConsolePage').then((m) => ({ default: m.AdminConsolePage }))
);

export default function App() {
  const [isPrivateAdminRoute, setIsPrivateAdminRoute] = useState<boolean>(
    () => window.location.pathname === '/admin'
  );
  const [currentPage, setCurrentPage] = useState<'home' | 'features' | 'track'>('home');
  const [pricing, setPricing] = useState<PublicPricingConfig>(DEFAULT_PUBLIC_PRICING);
  const [currency, setCurrency] = useState<SupportedCurrency>(DEFAULT_PUBLIC_PRICING.defaultCurrency);
  const [cjProduct, setCjProduct] = useState<CJProductPublic | null>(null);
  const [selectedVariantIdx, setSelectedVariantIdx] = useState(0);

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [orderQuantity, setOrderQuantity] = useState(1);
  const [trackOrderPrefill, setTrackOrderPrefill] = useState('');
  const [paymentBanner, setPaymentBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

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

      fetch('/api/payments/paystack/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference: paystackRef.trim() }),
      })
        .then((res) => res.json())
        .then((data) => {
          if (data?.verified && data?.orderRef) {
            setTrackOrderPrefill(data.orderRef);
            setCurrentPage('track');
            setPaymentBanner({
              type: 'success',
              text: `Payment verified (${data.orderRef}). Enter your checkout email below to view full order & tracking details.`,
            });
          } else {
            setPaymentBanner({
              type: 'error',
              text:
                data?.message ||
                'Payment was not completed. No order was created.',
            });
          }
        })
        .catch(() => {
          setPaymentBanner({
            type: 'error',
            text: 'Unable to verify Paystack transaction automatically. Please retry checkout.',
          });
        });
    }
  }, [isPrivateAdminRoute]);

  // Load customer-safe storefront product details & public pricing settings
  const refreshPublicStorefront = async () => {
    try {
      const [prodRes, priceRes] = await Promise.all([
        fetch('/api/store/product'),
        fetch('/api/pricing/public'),
      ]);

      if (prodRes.ok) {
        const prodData = await prodRes.json();
        if (prodData?.product) {
          setCjProduct(prodData.product);
        }
      }

      if (priceRes.ok) {
        const priceData = await priceRes.json();
        if (priceData?.pricing) {
          setPricing(priceData.pricing);
          if (priceData.pricing.defaultCurrency) {
            setCurrency(priceData.pricing.defaultCurrency);
          }
        }
      }
    } catch (err) {
      console.warn('Storefront sync notice:', err);
    }
  };

  useEffect(() => {
    if (!isPrivateAdminRoute) {
      refreshPublicStorefront();
    }
  }, [isPrivateAdminRoute]);

  if (isPrivateAdminRoute) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#020617] text-slate-300 flex items-center justify-center text-sm">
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
    );
  }

  const handleOrderNow = (quantity: number) => {
    setOrderQuantity(quantity);
    setCheckoutOpen(true);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-white font-sans overflow-x-clip w-full max-w-full">
      <Navbar
        currentPage={currentPage}
        onNavigate={(page) => {
          setCurrentPage(page);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        pricing={pricing}
        currency={currency}
        onChangeCurrency={setCurrency}
      />

      {paymentBanner && (
        <div className="fixed top-20 inset-x-4 z-40 max-w-xl mx-auto">
          <div
            className={`px-4 py-3 rounded-2xl border shadow-2xl text-xs font-medium flex items-center justify-between gap-3 backdrop-blur-md ${
              paymentBanner.type === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-950/90 border-rose-500/40 text-rose-200'
            }`}
          >
            <span>{paymentBanner.text}</span>
            <button
              type="button"
              onClick={() => setPaymentBanner(null)}
              className="px-2 py-1 rounded-lg bg-black/25 hover:bg-black/40 text-[11px] font-bold shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <main>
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
  );
}
