import React, { useState, useEffect, useCallback } from 'react';
import {
  Lock,
  DollarSign,
  TrendingUp,
  Package,
  RefreshCw,
  CheckCircle2,
  Send,
  AlertCircle,
  Loader2,
  Mail,
  Truck,
  ArrowLeft,
  LogOut,
  CreditCard,
} from 'lucide-react';
import { PublicPricingConfig } from '../types';
import { computeDiscountPercent, formatNgn, formatUsd } from '../lib/currency';
import { safeFetchJson } from '../lib/safeFetch';

interface AdminPricingConfig extends PublicPricingConfig {
  shippingMarkupUsd: number;
  paymentFeePercent: number;
  paymentFeeFixedUsd: number;
}

interface AdminCJVariant {
  vid: string;
  sku: string;
  name: string;
  variantKey: string;
  image: string;
  supplierPriceUsd: number;
  stock: number;
  inStock: boolean;
}

interface AdminCJProduct {
  pid: string;
  sku: string;
  name: string;
  images: string[];
  supplierBasePriceUsd: number;
  totalStock: number;
  variants: AdminCJVariant[];
  lastSyncedAt: string;
}

interface AdminCJFreight {
  logisticName: string;
  logisticPriceUsd: number;
  logisticAging: string;
}

interface AdminConsolePageProps {
  onExitAdmin: () => void;
}

export const AdminConsolePage: React.FC<AdminConsolePageProps> = ({ onExitAdmin }) => {
  // Keep admin Bearer token exclusively in React memory (never localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState<string>('');
  const [authMode, setAuthMode] = useState<'env' | 'claimed' | 'needs_claim'>('env');
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<'pricing' | 'product' | 'orders'>('pricing');
  const [loadingDash, setLoadingDash] = useState(false);
  const [savingPricing, setSavingPricing] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [pricingDraft, setPricingDraft] = useState<AdminPricingConfig | null>(null);
  const [cjProduct, setCjProduct] = useState<AdminCJProduct | null>(null);
  const [cjNigeriaFreight, setCjNigeriaFreight] = useState<AdminCJFreight[]>([]);
  const [cjIntlFreight, setCjIntlFreight] = useState<AdminCJFreight[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [integrations, setIntegrations] = useState<any>(null);
  const [cjBalance, setCjBalance] = useState<{ amount?: number; currency?: string } | null>(null);

  const [profitRegion, setProfitRegion] = useState<'NG' | 'INTL'>('NG');
  const [selectedCourierIdx, setSelectedCourierIdx] = useState(0);
  const [actionBusyRef, setActionBusyRef] = useState<string | null>(null);

  const fetchAuthStatus = useCallback(async () => {
    try {
      const { ok, data } = await safeFetchJson<any>('/api/admin/auth/status');
      if (ok && data?.mode) setAuthMode(data.mode);
    } catch {
      // ignore
    }
  }, []);

  const loadDashboard = useCallback(async (token: string) => {
    if (!token) return;
    setLoadingDash(true);
    setFeedbackMsg(null);
    try {
      const result = await safeFetchJson<any>('/api/admin/dashboard', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (result.status === 401) {
        setAdminToken('');
        return;
      }
      if (!result.ok || !result.data) {
        throw new Error(result.error || 'Failed loading dashboard data.');
      }
      const data = result.data;
      setPricingDraft(data.pricing);
      setCjProduct(data.cjProduct);
      setCjNigeriaFreight(data.cjNigeriaFreight || []);
      setCjIntlFreight(data.cjIntlFreight || []);
      setCjBalance(data.cjBalance || null);
      setOrders(data.orders || []);
      setNotifications(data.notifications || []);
      setIntegrations(data.integrations || null);
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Failed loading dashboard data.' });
    } finally {
      setLoadingDash(false);
    }
  }, []);

  useEffect(() => {
    if (!adminToken) {
      fetchAuthStatus();
    } else {
      loadDashboard(adminToken);
    }
  }, [adminToken, fetchAuthStatus, loadDashboard]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);
    try {
      const endpoint = authMode === 'needs_claim' ? '/api/admin/auth/claim' : '/api/admin/auth/login';
      const result = await safeFetchJson<any>(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput }),
      });
      if (!result.ok || !result.data?.token) {
        setAuthError(result.error || 'Authentication failed.');
        return;
      }
      setAdminToken(result.data.token);
      setPasswordInput('');
    } catch {
      setAuthError('Unable to reach server authentication endpoint.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pricingDraft || !adminToken) return;
    setSavingPricing(true);
    setFeedbackMsg(null);
    try {
      const result = await safeFetchJson<any>('/api/admin/pricing', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(pricingDraft),
      });
      if (!result.ok || !result.data?.pricing) {
        throw new Error(result.error || 'Failed updating pricing configuration');
      }
      setPricingDraft(result.data.pricing);
      setFeedbackMsg({
        type: 'success',
        text: 'Selling prices, currency rates, and shipping configuration saved.',
      });
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Failed saving pricing.' });
    } finally {
      setSavingPricing(false);
    }
  };

  const handleOrderAction = async (
    orderRef: string,
    action: 'confirm_only' | 'confirm_dispatch' | 'dispatch_cj' | 'pay_cj_balance' | 'sync_tracking'
  ) => {
    if (!adminToken) return;
    setActionBusyRef(orderRef);
    setFeedbackMsg(null);
    try {
      let url = `/api/admin/orders/${encodeURIComponent(orderRef)}/confirm-payment`;
      let body: any = { dispatchToCj: false, dryRun: false };

      if (action === 'sync_tracking') {
        url = `/api/admin/orders/${encodeURIComponent(orderRef)}/sync-tracking`;
        body = {};
      } else if (action === 'dispatch_cj') {
        url = `/api/admin/orders/${encodeURIComponent(orderRef)}/dispatch-cj`;
        body = {};
      } else if (action === 'pay_cj_balance') {
        url = `/api/admin/orders/${encodeURIComponent(orderRef)}/pay-cj-balance`;
        body = {};
      } else if (action === 'confirm_dispatch') {
        body = { dispatchToCj: true, dryRun: false };
      }

      const result = await safeFetchJson<any>(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(body),
      });
      if (!result.ok || !result.data) {
        throw new Error(result.error || 'Action failed');
      }
      const data = result.data;

      setFeedbackMsg({
        type: 'success',
        text:
          action === 'sync_tracking'
            ? `Tracking synced for ${orderRef}.`
            : action === 'dispatch_cj'
              ? `Order ${orderRef} successfully dispatched to CJdropshipping (CJ Order ID: ${data.cjOrderId || 'Created'}).`
              : action === 'pay_cj_balance'
                ? `Order ${orderRef} successfully paid with CJ Wallet balance!`
                : `Order ${orderRef} confirmed${action === 'confirm_dispatch' ? ' and dispatched to CJ' : ''}.`,
      });
      await loadDashboard(adminToken);
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Order action failed' });
    } finally {
      setActionBusyRef(null);
    }
  };

  const supplierProductCost = cjProduct?.supplierBasePriceUsd || 0;
  const freightPool = profitRegion === 'NG' ? cjNigeriaFreight : cjIntlFreight;
  const activeCourier = freightPool[selectedCourierIdx] || freightPool[0];
  const supplierShippingCost = activeCourier?.logisticPriceUsd || 0;

  const ngnEntry = pricingDraft?.currencies.find((c) => c.code === 'NGN');
  const ngnRate = ngnEntry?.exchangeRateFromUsd || 1600;
  const sellingNgn =
    pricingDraft?.ngnPaymentAmount && pricingDraft.ngnPaymentAmount > 0
      ? pricingDraft.ngnPaymentAmount
      : ngnEntry?.customSellingPrice && ngnEntry.customSellingPrice > 0
        ? ngnEntry.customSellingPrice
        : 0;

  const displayUsd = pricingDraft?.displayPriceUsd ?? 31.5;
  const originalDisplayUsd = pricingDraft?.originalDisplayPriceUsd ?? 50.0;
  const displayDiscountPct = computeDiscountPercent(displayUsd, originalDisplayUsd);

  const sellingUsd = sellingNgn > 0 && ngnRate > 0 ? sellingNgn / ngnRate : 0;
  const customerShippingUsd = pricingDraft
    ? pricingDraft.shippingPricingMode === 'cj_plus_markup'
      ? supplierShippingCost + pricingDraft.shippingMarkupUsd
      : profitRegion === 'NG'
      ? pricingDraft.nigeriaShippingFeeUsd
      : pricingDraft.internationalShippingFeeUsd
    : 0;
  const grossRevenueUsd = sellingUsd + customerShippingUsd;
  const paymentFeeUsd =
    pricingDraft && grossRevenueUsd > 0
      ? grossRevenueUsd * (pricingDraft.paymentFeePercent / 100) + pricingDraft.paymentFeeFixedUsd
      : 0;
  const totalCostUsd = supplierProductCost + supplierShippingCost + paymentFeeUsd;
  const netProfitUsd = grossRevenueUsd > 0 ? grossRevenueUsd - totalCostUsd : 0;
  const marginPct = grossRevenueUsd > 0 ? (netProfitUsd / grossRevenueUsd) * 100 : 0;

  return (
    <div className="min-h-screen bg-[#020617] text-white py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-slate-800 mb-8">
          <div>
            <span className="text-[11px] font-mono font-bold uppercase tracking-widest text-cyan-400 block">
              Private Store Administration
            </span>
            <h1 className="text-2xl sm:text-3xl font-black text-white">
              Auggie Tech Control Center
            </h1>
          </div>

          <div className="flex items-center gap-3">
            {adminToken && (
              <button
                type="button"
                onClick={() => setAdminToken('')}
                className="px-4 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Lock Session</span>
              </button>
            )}
            <button
              type="button"
              onClick={onExitAdmin}
              className="px-4 py-2 rounded-xl bg-slate-900 border border-cyan-500/30 text-xs font-semibold text-cyan-300 hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Storefront</span>
            </button>
          </div>
        </div>

        {!adminToken ? (
          <form
            onSubmit={handleAuthSubmit}
            className="max-w-md mx-auto bg-slate-900/90 border border-cyan-500/35 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5 mt-12"
          >
            <div className="w-14 h-14 mx-auto rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
              <Lock className="w-7 h-7" />
            </div>
            <div className="text-center">
              <h2 className="text-lg font-bold text-white">
                {authMode === 'needs_claim'
                  ? 'Set Initial Admin Password'
                  : 'Administrator Sign In'}
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                {authMode === 'needs_claim'
                  ? 'Create a server-verified password (min 8 characters) to manage pricing, supplier costs, and fulfillment.'
                  : 'Enter your administrator password to access store management.'}
              </p>
            </div>

            {authError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs text-slate-400 mb-1.5">
                {authMode === 'needs_claim' ? 'New Admin Password' : 'Admin Password'}
              </label>
              <input
                type="password"
                required
                minLength={authMode === 'needs_claim' ? 8 : 1}
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder="••••••••••••"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-cyan-400"
                autoFocus
              />
            </div>

            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-3 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold text-sm rounded-xl flex items-center justify-center gap-2"
            >
              {authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
              <span>{authMode === 'needs_claim' ? 'Save & Unlock Console' : 'Unlock Admin Console'}</span>
            </button>
          </form>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {[
                  { id: 'pricing', label: 'Pricing & Profit', icon: DollarSign },
                  { id: 'product', label: 'CJ Product & Stock', icon: Package },
                  { id: 'orders', label: `Orders & Emails (${orders.length})`, icon: Mail },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id as any)}
                      className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-colors ${
                        active
                          ? 'bg-cyan-500/15 border-cyan-400 text-cyan-300'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => loadDashboard(adminToken)}
                disabled={loadingDash}
                className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingDash ? 'animate-spin' : ''}`} />
                <span>Refresh Live Data</span>
              </button>
            </div>

            {feedbackMsg && (
              <div
                className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                  feedbackMsg.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
              >
                {feedbackMsg.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{feedbackMsg.text}</span>
              </div>
            )}

            {activeTab === 'pricing' && pricingDraft && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <form
                  onSubmit={handleSavePricing}
                  className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5"
                >
                  <div>
                    <h3 className="text-sm font-bold text-white">Customer Selling Price & Shipping</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Supplier cost updates never overwrite your selling price automatically.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs text-cyan-300 font-semibold mb-1">
                        Storefront Display Price ($ USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        placeholder="31.50"
                        value={pricingDraft.displayPriceUsd ?? ''}
                        onChange={(e) => {
                          const val = e.target.value === '' ? 0 : Number(e.target.value);
                          const updatedCurrencies = pricingDraft.currencies.map((c) =>
                            c.code === 'USD' ? { ...c, customSellingPrice: val > 0 ? val : null } : c
                          );
                          setPricingDraft({
                            ...pricingDraft,
                            displayPriceUsd: val,
                            baseSellingPriceUsd: val > 0 ? val : null,
                            currencies: updatedCurrencies,
                          });
                        }}
                        className="w-full bg-slate-950 border border-cyan-500/40 rounded-xl px-3.5 py-2.5 text-white text-sm font-mono focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-300 font-semibold mb-1">
                        Original Crossed-Out Price ($ USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        placeholder="50.00"
                        value={pricingDraft.originalDisplayPriceUsd ?? ''}
                        onChange={(e) =>
                          setPricingDraft({
                            ...pricingDraft,
                            originalDisplayPriceUsd:
                              e.target.value === '' ? 0 : Number(e.target.value),
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white text-sm font-mono focus:outline-none focus:border-cyan-400"
                      />
                      {displayDiscountPct > 0 && (
                        <span className="inline-block mt-1 text-[10px] font-mono font-bold text-emerald-400">
                          Badge preview: {displayDiscountPct}% OFF
                        </span>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs text-emerald-300 font-semibold mb-1">
                        Paystack Payment Amount (₦ NGN)
                      </label>
                      <input
                        type="number"
                        step="1"
                        min="100"
                        required
                        placeholder="44000"
                        value={pricingDraft.ngnPaymentAmount ?? ''}
                        onChange={(e) => {
                          const val = e.target.value === '' ? 0 : Number(e.target.value);
                          const updatedCurrencies = pricingDraft.currencies.map((c) =>
                            c.code === 'NGN' ? { ...c, customSellingPrice: val > 0 ? val : null } : c
                          );
                          setPricingDraft({
                            ...pricingDraft,
                            ngnPaymentAmount: val,
                            currencies: updatedCurrencies,
                          });
                        }}
                        className="w-full bg-slate-950 border border-emerald-500/40 rounded-xl px-3.5 py-2.5 text-white text-sm font-mono focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Shipping Mode</label>
                      <select
                        value={pricingDraft.shippingPricingMode}
                        onChange={(e) =>
                          setPricingDraft({
                            ...pricingDraft,
                            shippingPricingMode: e.target.value as 'flat' | 'cj_plus_markup',
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-white text-xs"
                      >
                        <option value="flat">Configurable Flat Rate</option>
                        <option value="cj_plus_markup">CJ Freight + Markup</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Nigeria Shipping (USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={pricingDraft.nigeriaShippingFeeUsd}
                        onChange={(e) =>
                          setPricingDraft({
                            ...pricingDraft,
                            nigeriaShippingFeeUsd: Number(e.target.value),
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-white text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {pricingDraft.shippingPricingMode === 'cj_plus_markup'
                          ? 'Shipping Markup (USD)'
                          : 'Intl Shipping (USD)'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={
                          pricingDraft.shippingPricingMode === 'cj_plus_markup'
                            ? pricingDraft.shippingMarkupUsd
                            : pricingDraft.internationalShippingFeeUsd
                        }
                        onChange={(e) =>
                          setPricingDraft(
                            pricingDraft.shippingPricingMode === 'cj_plus_markup'
                              ? { ...pricingDraft, shippingMarkupUsd: Number(e.target.value) }
                              : { ...pricingDraft, internationalShippingFeeUsd: Number(e.target.value) }
                          )
                        }
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-white text-xs font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-bold text-slate-300 mb-2">
                      Exchange Rate Reference (for NGN-to-USD Profit Estimate & Shipping Conversion)
                    </p>
                    <div className="space-y-2">
                      {pricingDraft.currencies.map((cur, idx) => (
                        <div
                          key={cur.code}
                          className="grid grid-cols-12 gap-2 items-center bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs"
                        >
                          <div className="col-span-3 font-bold text-white">
                            {cur.code} ({cur.symbol})
                          </div>
                          <div className="col-span-4">
                            <label className="block text-[10px] text-slate-500">Rate / $1 USD</label>
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              value={cur.exchangeRateFromUsd}
                              onChange={(e) => {
                                const updated = [...pricingDraft.currencies];
                                updated[idx] = {
                                  ...cur,
                                  exchangeRateFromUsd: Number(e.target.value),
                                };
                                setPricingDraft({ ...pricingDraft, currencies: updated });
                              }}
                              className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-white font-mono"
                            />
                          </div>
                          <div className="col-span-5">
                            <label className="block text-[10px] text-slate-500">
                              {cur.code === 'NGN'
                                ? 'Paystack Fixed Price (NGN)'
                                : cur.code === 'USD'
                                  ? 'Storefront Price (USD)'
                                  : 'Custom Override (Optional)'}
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="Auto from rate"
                              value={
                                cur.code === 'NGN'
                                  ? pricingDraft.ngnPaymentAmount
                                  : cur.code === 'USD'
                                    ? pricingDraft.displayPriceUsd
                                    : cur.customSellingPrice ?? ''
                              }
                              onChange={(e) => {
                                const val = e.target.value === '' ? null : Number(e.target.value);
                                const updated = [...pricingDraft.currencies];
                                updated[idx] = {
                                  ...cur,
                                  customSellingPrice: val,
                                };
                                setPricingDraft({
                                  ...pricingDraft,
                                  ngnPaymentAmount:
                                    cur.code === 'NGN' && val !== null ? val : pricingDraft.ngnPaymentAmount,
                                  displayPriceUsd:
                                    cur.code === 'USD' && val !== null ? val : pricingDraft.displayPriceUsd,
                                  currencies: updated,
                                });
                              }}
                              className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-white font-mono"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 pt-2 border-t border-slate-800">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Payment Processing Fee (%)
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={pricingDraft.paymentFeePercent}
                        onChange={(e) =>
                          setPricingDraft({
                            ...pricingDraft,
                            paymentFeePercent: Number(e.target.value),
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Payment Fixed Fee (USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={pricingDraft.paymentFeeFixedUsd}
                        onChange={(e) =>
                          setPricingDraft({
                            ...pricingDraft,
                            paymentFeeFixedUsd: Number(e.target.value),
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={savingPricing}
                    className="w-full py-3 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold text-sm rounded-xl flex items-center justify-center gap-2"
                  >
                    {savingPricing && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>Save Store Pricing Settings</span>
                  </button>
                </form>

                <div className="lg:col-span-5 bg-slate-900 border border-cyan-500/30 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-cyan-400">
                      <TrendingUp className="w-4 h-4" />
                      <h3 className="text-sm font-bold text-white">Estimated Unit Profit</h3>
                    </div>
                    <div className="flex gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          setProfitRegion('NG');
                          setSelectedCourierIdx(0);
                        }}
                        className={`px-2.5 py-1 rounded font-bold ${
                          profitRegion === 'NG' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'
                        }`}
                      >
                        Nigeria
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProfitRegion('INTL');
                          setSelectedCourierIdx(0);
                        }}
                        className={`px-2.5 py-1 rounded font-bold ${
                          profitRegion === 'INTL' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'
                        }`}
                      >
                        Intl (US)
                      </button>
                    </div>
                  </div>

                  {freightPool.length > 0 && (
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Live CJ Courier Quote ({profitRegion === 'NG' ? 'Nigeria' : 'International'})
                      </label>
                      <select
                        value={selectedCourierIdx}
                        onChange={(e) => setSelectedCourierIdx(Number(e.target.value))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs"
                      >
                        {freightPool.map((f, idx) => (
                          <option key={f.logisticName} value={idx}>
                            {f.logisticName} — ${f.logisticPriceUsd.toFixed(2)} ({f.logisticAging} days)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2.5 text-xs font-mono">
                    <div className="flex justify-between text-slate-300">
                      <span>Storefront Display (USD):</span>
                      <span className="text-white font-bold">
                        {formatUsd(displayUsd)}{' '}
                        {originalDisplayUsd > displayUsd && (
                          <span className="text-slate-400 line-through font-normal">
                            {formatUsd(originalDisplayUsd)}
                          </span>
                        )}
                        {displayDiscountPct > 0 && (
                          <span className="text-emerald-400 ml-1.5">({displayDiscountPct}% OFF)</span>
                        )}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-300">
                      <span>Paystack Payment (NGN):</span>
                      <span className="text-cyan-300 font-bold">
                        {sellingNgn > 0 ? `${formatNgn(sellingNgn)} NGN` : 'Not Set'}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-300">
                      <span>Paystack NGN (USD eq.):</span>
                      <span className="text-white">${sellingUsd.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-slate-300">
                      <span>Customer Shipping Fee:</span>
                      <span className="text-white">${customerShippingUsd.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-rose-300 pt-2 border-t border-slate-800">
                      <span>− CJ Supplier Cost:</span>
                      <span>${supplierProductCost.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-rose-300">
                      <span>− CJ Supplier Shipping:</span>
                      <span>${supplierShippingCost.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-rose-300">
                      <span>− Est. Payment Fee:</span>
                      <span>${paymentFeeUsd.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-sm font-black pt-3 border-t border-slate-800">
                      <span className="text-slate-200">Estimated Net Profit:</span>
                      <span className={netProfitUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {grossRevenueUsd > 0
                          ? `$${netProfitUsd.toFixed(2)} (${marginPct.toFixed(1)}%)`
                          : 'Set Selling Price'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'product' && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5">
                {cjProduct ? (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
                      <div>
                        <span className="text-[11px] font-mono text-cyan-400 font-bold">
                          CJ PID: {cjProduct.pid} · SKU: {cjProduct.sku}
                        </span>
                        <h3 className="text-base font-bold text-white mt-1">{cjProduct.name}</h3>
                      </div>
                      <span className="px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-mono font-bold shrink-0">
                        Total Stock: {cjProduct.totalStock.toLocaleString()}
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                        Synced CJ Variants & Supplier Costs
                      </p>
                      {cjProduct.variants.map((v) => (
                        <div
                          key={v.vid}
                          className="flex items-center justify-between gap-4 bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {v.image && (
                              <img
                                src={v.image}
                                alt={v.variantKey}
                                className="w-11 h-11 rounded-lg object-cover border border-slate-800 shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="text-white font-bold truncate">{v.variantKey}</p>
                              <p className="text-slate-400 font-mono truncate">
                                SKU: {v.sku} · VID: {v.vid}
                              </p>
                            </div>
                          </div>
                          <div className="text-right font-mono shrink-0">
                            <p className="text-cyan-400 font-bold">
                              Cost: ${v.supplierPriceUsd.toFixed(2)}
                            </p>
                            <p className="text-slate-300">Stock: {v.stock.toLocaleString()}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-slate-400">
                    Connect `CJ_API_KEY` on the server to sync live CJ product details.
                  </p>
                )}
              </div>
            )}

            {activeTab === 'orders' && (
              <div className="space-y-5">
                {integrations && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between">
                      <span className="text-slate-400">Paystack Gateway</span>
                      <span className={integrations.paystackConfigured ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                        {integrations.paystackConfigured
                          ? integrations.paystackMode === 'live'
                            ? 'Live Mode'
                            : 'Test Mode (NGN)'
                          : integrations.paystackMode === 'mismatch'
                            ? 'Key Mismatch'
                            : 'Set PAYSTACK Keys'}
                      </span>
                    </div>
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between">
                      <span className="text-slate-400">CJdropshipping API</span>
                      <span className={integrations.cjConfigured ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                        {integrations.cjConfigured ? 'Connected' : 'Missing CJ_API_KEY'}
                      </span>
                    </div>
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between">
                      <span className="text-slate-400">CJ Wallet Balance</span>
                      <span className={cjBalance && typeof cjBalance.amount === 'number' ? 'text-emerald-400 font-bold font-mono' : 'text-slate-400'}>
                        {cjBalance && typeof cjBalance.amount === 'number'
                          ? `$${cjBalance.amount.toFixed(2)} USD`
                          : integrations.cjConfigured
                            ? 'Connected'
                            : 'Missing Key'}
                      </span>
                    </div>
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2">
                      <span className="text-slate-400">Supabase Database</span>
                      <span
                        className={
                          integrations.supabaseAdminConfigured && integrations.supabaseSchemaReady
                            ? 'text-emerald-400 font-bold'
                            : 'text-amber-400 font-bold'
                        }
                        title={integrations.supabaseError || undefined}
                      >
                        {!integrations.supabaseAdminConfigured
                          ? 'Local Fallback Active'
                          : integrations.supabaseSchemaReady
                            ? 'Connected & Ready'
                            : 'Schema Setup Needed'}
                      </span>
                    </div>
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2">
                      <span className="text-slate-400">Email Provider</span>
                      <span
                        className={
                          integrations.emailConfigured && !integrations.emailDomainWarning
                            ? 'text-emerald-400 font-bold'
                            : 'text-amber-400 font-bold'
                        }
                        title={integrations.emailDomainWarning || undefined}
                      >
                        {!integrations.emailConfigured
                          ? 'Set EMAIL_FROM / RESEND Key'
                          : integrations.emailTestingMode
                            ? 'RESEND (Testing Only)'
                            : integrations.emailDomainWarning
                              ? `${integrations.emailProvider.toUpperCase()} (Verify Domain)`
                              : integrations.emailProvider.toUpperCase()}
                      </span>
                    </div>
                  </div>
                )}

                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                  <h3 className="text-sm font-bold text-white">Customer Orders & Fulfillment</h3>
                  {orders.length === 0 ? (
                    <p className="text-xs text-slate-400">No customer orders recorded yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {orders.map((ord) => (
                        <div
                          key={ord.order_ref}
                          className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-cyan-400">{ord.order_ref}</span>
                              <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-200 uppercase text-[10px]">
                                {ord.status}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-emerald-300 uppercase text-[10px]">
                                Pay: {ord.payment_status}
                              </span>
                              {ord.payment_mode === 'test' && (
                                <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 uppercase text-[10px] font-bold">
                                  TEST MODE
                                </span>
                              )}
                            </div>
                            <p className="text-white font-semibold">
                              {ord.customer_name} · {ord.city}, {ord.country}
                            </p>
                            <p className="text-slate-400">
                              {ord.variant_name || ord.variant_sku || 'Standard'} × {ord.quantity} ·{' '}
                              <span className="text-white font-mono">
                                {ord.currency} {Number(ord.total_amount).toLocaleString()}
                              </span>
                              {ord.payment_reference && (
                                <> · Ref: <span className="text-emerald-300 font-mono">{ord.payment_reference}</span></>
                              )}
                              {ord.tracking_number && (
                                <> · Track: <span className="text-cyan-300 font-mono">{ord.tracking_number}</span></>
                              )}
                            </p>
                            {ord.cj_dispatch_error && !ord.cj_order_id && (
                              <p className="text-rose-400 text-[11px] font-mono mt-1 flex items-center gap-1">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>CJ Error: {ord.cj_dispatch_error}</span>
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {ord.payment_status !== 'paid' && (
                              <>
                                <button
                                  type="button"
                                  disabled={actionBusyRef === ord.order_ref}
                                  onClick={() => handleOrderAction(ord.order_ref, 'confirm_only')}
                                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold flex items-center gap-1.5"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                                  <span>Confirm Payment</span>
                                </button>
                                {ord.payment_mode !== 'test' && (
                                  <button
                                    type="button"
                                    disabled={actionBusyRef === ord.order_ref}
                                    onClick={() => handleOrderAction(ord.order_ref, 'confirm_dispatch')}
                                    className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold flex items-center gap-1.5"
                                  >
                                    <Send className="w-3.5 h-3.5" />
                                    <span>Confirm + Send to CJ</span>
                                  </button>
                                )}
                              </>
                            )}

                            {ord.payment_status === 'paid' && !ord.cj_order_id && (
                              ord.payment_mode === 'test' ? (
                                <span className="px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-400 font-semibold text-xs flex items-center gap-1.5">
                                  Test Order (CJ Blocked)
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={actionBusyRef === ord.order_ref}
                                  onClick={() => handleOrderAction(ord.order_ref, 'dispatch_cj')}
                                  className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold flex items-center gap-1.5 transition-all shadow-md shadow-cyan-500/20"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  <span>Send to CJ</span>
                                </button>
                              )
                            )}

                            {ord.cj_order_id && (
                              <>
                                <span className="px-2.5 py-1 rounded-lg bg-blue-500/10 border border-blue-500/30 text-cyan-300 font-mono text-[11px] flex items-center gap-1">
                                  CJ: {ord.cj_order_id} ({ord.cj_order_status || 'CREATED'})
                                </span>
                                {ord.cj_order_status !== 'PAID' && ord.cj_order_status !== 'SHIPPED' && ord.cj_order_status !== 'DELIVERED' && (
                                  <button
                                    type="button"
                                    disabled={actionBusyRef === ord.order_ref}
                                    onClick={() => handleOrderAction(ord.order_ref, 'pay_cj_balance')}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 font-semibold flex items-center gap-1.5"
                                  >
                                    <CreditCard className="w-3.5 h-3.5 text-emerald-400" />
                                    <span>Pay with CJ Balance</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={actionBusyRef === ord.order_ref}
                                  onClick={() => handleOrderAction(ord.order_ref, 'sync_tracking')}
                                  className="px-3 py-1.5 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-300 hover:bg-blue-600/30 font-semibold flex items-center gap-1.5"
                                >
                                  <Truck className="w-3.5 h-3.5" />
                                  <span>Sync Tracking</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
                  <h4 className="font-bold text-white flex items-center gap-2">
                    <Package className="w-4 h-4 text-cyan-400" />
                    <span>CJdropshipping Fulfillment & Supplier Payment Workflow</span>
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-slate-300">
                    <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800/80 space-y-1.5">
                      <p className="font-bold text-white">1. Order Dispatch</p>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        Paystack Live Mode orders are automatically created in CJ upon verified customer payment. Test Mode orders are safely blocked. For unpaid or manual orders, use <span className="text-cyan-300 font-semibold">Send to CJ</span>.
                      </p>
                    </div>
                    <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800/80 space-y-1.5">
                      <p className="font-bold text-white">2. Supplier Payment</p>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        Orders are placed under CJ <span className="text-white font-mono">payType: 3</span> (safe unpaid layout). Fund your CJ Wallet in USD, then click <span className="text-emerald-300 font-semibold">Pay with CJ Balance</span> or complete payment in your CJdropshipping portal under <span className="text-white font-mono">Orders &gt; Dropshipping Orders</span>.
                      </p>
                    </div>
                    <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800/80 space-y-1.5">
                      <p className="font-bold text-white">3. Tracking & Updates</p>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        Once packaged, CJ pushes tracking numbers to <span className="text-white font-mono">/api/webhooks/cj</span> automatically, sending customer shipping emails. You can also click <span className="text-blue-300 font-semibold">Sync Tracking</span> anytime.
                      </p>
                    </div>
                  </div>
                </div>

                {notifications.length > 0 && (
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-2">
                    <h3 className="text-sm font-bold text-white mb-2">Email Notification Log</h3>
                    {notifications.slice(0, 10).map((n, idx) => (
                      <div
                        key={`${n.order_ref}-${n.event_type}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs"
                      >
                        <span className="font-mono text-cyan-400">{n.order_ref}</span>
                        <span className="text-slate-300">{n.event_type}</span>
                        <span className="text-slate-400">{n.recipient_email}</span>
                        <span
                          className={`font-bold ${
                            n.status === 'sent' ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {n.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
