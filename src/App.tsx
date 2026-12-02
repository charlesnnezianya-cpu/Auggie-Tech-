import React, { useState } from 'react';
import { Navbar } from './components/Navbar';
import { HomePage } from './components/HomePage';
import { FeaturesPage } from './components/FeaturesPage';
import { CheckoutModal } from './components/CheckoutModal';
import { auggieProduct } from './data/productData';

export default function App() {
  const [currentPage, setCurrentPage] = useState<'home' | 'features'>('home');
  const [editablePrice, setEditablePrice] = useState<number>(auggieProduct.basePrice);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [orderQuantity, setOrderQuantity] = useState(1);

  const handleOrderNow = (quantity: number) => {
    setOrderQuantity(quantity);
    setCheckoutOpen(true);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-white font-sans">
      {/* Navigation */}
      <Navbar
        currentPage={currentPage}
        onNavigate={(page) => {
          setCurrentPage(page);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        editablePrice={editablePrice}
        onUpdatePrice={setEditablePrice}
      />

      {/* Page Content */}
      <main>
        {currentPage === 'home' ? (
          <HomePage
            product={auggieProduct}
            editablePrice={editablePrice}
            onOrderNow={handleOrderNow}
            onNavigateToFeatures={() => {
              setCurrentPage('features');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        ) : (
          <FeaturesPage
            product={auggieProduct}
            editablePrice={editablePrice}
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
      </main>

      {/* Checkout Modal */}
      <CheckoutModal
        isOpen={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        product={auggieProduct}
        quantity={orderQuantity}
        editablePrice={editablePrice}
      />
    </div>
  );
}
