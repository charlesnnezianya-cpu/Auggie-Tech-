import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Lock,
  DollarSign,
  TrendingUp,
  Package,
  RefreshCw,
  CheckCircle2,
  Send,
  AlertCircle,
  AlertTriangle,
  Loader2,
  Mail,
  Truck,
  ArrowLeft,
  LogOut,
  CreditCard,
  Bell,
  Eye,
  X,
  Check,
  Receipt,
  Volume2,
  ExternalLink,
  Activity,
} from 'lucide-react';
import { PublicPricingConfig } from '../types';
import {
  calculateOrderProfitBreakdown,
  computeDiscountPercent,
  formatNgn,
  formatUsd,
  REFERENCE_USD_TO_NGN_RATE,
  roundNgnCustomerPrice,
} from '../lib/currency';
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

interface OrderKpiStats {
  totalOrders: number;
  newOrders: number;
  paidOrders: number;
  failedPayments: number;
  awaitingSupplierPayment: number;
  supplierProcessing: number;
  shipped: number;
  delivered: number;
  failedFulfilment: number;
}

interface AdminNotificationItem {
  id: string;
  notification_key: string;
  event_type: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  order_ref?: string | null;
  title: string;
  message: string;
  is_read: boolean;
  read_at?: string | null;
  created_at: string;
}

interface PaymentTransactionItem {
  payment_reference: string;
  order_ref?: string | null;
  email: string;
  amount_kobo: number;
  currency: string;
  payment_mode: string;
  payment_status: string;
  channel?: string | null;
  gateway_response?: string | null;
  paid_at?: string | null;
  updated_at: string;
}

interface AdminConsolePageProps {
  onExitAdmin: () => void;
}

const SUPPLIER_PAYMENT_LABELS: Record<
  string,
  { label: string; className: string }
> = {
  not_dispatched: {
    label: 'Not Dispatched',
    className: 'bg-slate-900 border-slate-700 text-slate-400',
  },
  awaiting_supplier_payment: {
    label: 'Awaiting Supplier Payment',
    className: 'bg-amber-500/15 border-amber-400/40 text-amber-300',
  },
  supplier_payment_processing: {
    label: 'Supplier Payment Processing',
    className: 'bg-blue-500/15 border-blue-400/40 text-blue-300',
  },
  supplier_payment_confirmed: {
    label: 'Supplier Payment Confirmed',
    className: 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300',
  },
  supplier_payment_failed: {
    label: 'Supplier Payment Failed',
    className: 'bg-rose-500/15 border-rose-400/40 text-rose-300',
  },
  supplier_order_processing: {
    label: 'Supplier Order Processing',
    className: 'bg-cyan-500/15 border-cyan-400/40 text-cyan-300',
  },
};

function getSupplierStatusMeta(ord: any) {
  const key =
    ord.cj_payment_status ||
    (ord.cj_order_status === 'PAID'
      ? 'supplier_payment_confirmed'
      : ord.cj_order_id
        ? 'awaiting_supplier_payment'
        : 'not_dispatched');
  return SUPPLIER_PAYMENT_LABELS[key] || SUPPLIER_PAYMENT_LABELS.not_dispatched;
}

function getOrderSupplierDueUsd(ord: any): number {
  const unit = Number(ord.supplier_cost_usd || 22.92);
  const qty = Math.max(1, Number(ord.quantity) || 1);
  const ship = Number(ord.supplier_shipping_cost_usd || 0);
  return Number((unit * qty + ship).toFixed(2));
}

function playAdminAlertChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.06, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };
    playTone(880, now, 0.12);
    playTone(1174.66, now + 0.13, 0.18);
  } catch {
    // Ignore browser autoplay restrictions
  }
}

export const AdminConsolePage: React.FC<AdminConsolePageProps> = ({ onExitAdmin }) => {
  // Keep admin Bearer token exclusively in React memory (never localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState<string>('');
  const [authMode, setAuthMode] = useState<'env' | 'claimed' | 'needs_claim'>('env');
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<
    'orders' | 'pricing' | 'product' | 'payments' | 'alerts' | 'automation'
  >('orders');
  const [orderFilter, setOrderFilter] = useState<
    'all' | 'paid' | 'awaiting_supplier' | 'processing' | 'shipped' | 'delivered' | 'issues'
  >('all');
  const [loadingDash, setLoadingDash] = useState(false);
  const [savingPricing, setSavingPricing] = useState(false);
  const [confirmingNgn, setConfirmingNgn] = useState(false);
  const [verifyingDb, setVerifyingDb] = useState(false);
  const [refreshingFx, setRefreshingFx] = useState(false);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const [paymentSearchQuery, setPaymentSearchQuery] = useState('');
  const [ordersVisibleCount, setOrdersVisibleCount] = useState(25);
  const [paymentsVisibleCount, setPaymentsVisibleCount] = useState(25);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [pricingDraft, setPricingDraft] = useState<AdminPricingConfig | null>(null);
  const [cjProduct, setCjProduct] = useState<AdminCJProduct | null>(null);
  const [cjNigeriaFreight, setCjNigeriaFreight] = useState<AdminCJFreight[]>([]);
  const [cjIntlFreight, setCjIntlFreight] = useState<AdminCJFreight[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [orderStats, setOrderStats] = useState<OrderKpiStats | null>(null);
  const [paymentTransactions, setPaymentTransactions] = useState<PaymentTransactionItem[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [adminNotifications, setAdminNotifications] = useState<AdminNotificationItem[]>([]);
  const [unreadAlertsCount, setUnreadAlertsCount] = useState<number>(0);
  const [integrations, setIntegrations] = useState<any>(null);
  const [cjBalance, setCjBalance] = useState<{ amount?: number; currency?: string } | null>(null);

  const [profitRegion, setProfitRegion] = useState<'NG' | 'INTL'>('NG');
  const [selectedCourierIdx, setSelectedCourierIdx] = useState(0);
  const [actionBusyRef, setActionBusyRef] = useState<string | null>(null);
  const [reconcilingPayRef, setReconcilingPayRef] = useState<string | null>(null);
  const [selectedOrderModal, setSelectedOrderModal] = useState<any | null>(null);
  const [statusDraftMap, setStatusDraftMap] = useState<Record<string, string>>({});
  const [modalStatusDraft, setModalStatusDraft] = useState<string>('confirmed');
  const [modalCourierInput, setModalCourierInput] = useState<string>('');
  const [modalTrackingInput, setModalTrackingInput] = useState<string>('');
  const [retryingEmailKey, setRetryingEmailKey] = useState<string | null>(null);
  const [automationStats, setAutomationStats] = useState<any | null>(null);
  const [loadingAutomation, setLoadingAutomation] = useState(false);
  const [retryingTaskId, setRetryingTaskId] = useState<string | null>(null);
  const [runningCjVerify, setRunningCjVerify] = useState(false);
  const [cjVerifyReport, setCjVerifyReport] = useState<any | null>(null);
  const [browserAlertPerm, setBrowserAlertPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  const prevUnreadCountRef = useRef<number | null>(null);

  const fetchAuthStatus = useCallback(async () => {
    try {
      const { ok, data } = await safeFetchJson<any>('/api/admin/auth/status');
      if (ok && data?.mode) setAuthMode(data.mode);
    } catch {
      // ignore
    }
  }, []);

  const loadDashboard = useCallback(async (token: string, silent = false) => {
    if (!token) return;
    if (!silent) {
      setLoadingDash(true);
      setFeedbackMsg(null);
    }
    try {
      const result = await safeFetchJson<any>(
        `/api/admin/dashboard${silent ? '' : '?refresh=1'}`,
        {
          cache: 'no-store',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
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
      setOrderStats(data.orderStats || null);
      setPaymentTransactions(data.paymentTransactions || []);
      setNotifications(data.notifications || []);
      setAdminNotifications(data.adminNotifications || []);
      const nextUnread = Number(data.unreadAdminAlertsCount || 0);
      setUnreadAlertsCount(nextUnread);
      prevUnreadCountRef.current = nextUnread;
      setIntegrations(data.integrations || null);
    } catch (err: any) {
      if (!silent) {
        setFeedbackMsg({ type: 'error', text: err.message || 'Failed loading dashboard data.' });
      }
    } finally {
      if (!silent) setLoadingDash(false);
    }
  }, []);

  const loadAutomationStats = useCallback(async (token: string, silent = false) => {
    if (!token) return;
    if (!silent) setLoadingAutomation(true);
    try {
      const result = await safeFetchJson<any>('/api/admin/automation/stats', {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (result.status === 401) {
        setAdminToken('');
        return;
      }
      if (result.ok && result.data) {
        setAutomationStats(result.data);
      }
    } catch {
      // silent
    } finally {
      if (!silent) setLoadingAutomation(false);
    }
  }, []);

  const handleRetryAutomationTask = async (taskId: string) => {
    if (!adminToken) return;
    setRetryingTaskId(taskId);
    setFeedbackMsg(null);
    try {
      const result = await safeFetchJson<any>(
        `/api/admin/automation/tasks/${encodeURIComponent(taskId)}/retry`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        }
      );
      if (result.status === 401) {
        setAdminToken('');
        return;
      }
      if (!result.ok) {
        throw new Error(result.error || 'Failed retrying email task.');
      }
      setFeedbackMsg({
        type: result.data?.success ? 'success' : 'error',
        text:
          result.data?.status === 'sent'
            ? `Email task ${taskId} delivered via SMTP.`
            : result.data?.status === 'simulated'
              ? `Task ${taskId} saved in simulated dev mailbox (SMTP not configured — no real email delivered).`
              : result.data?.error || `Task ${taskId} retry completed with status: ${result.data?.status || 'unknown'}.`,
      });
      await loadAutomationStats(adminToken, true);
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Unable to retry email task.' });
    } finally {
      setRetryingTaskId(null);
    }
  };

  useEffect(() => {
    if (!adminToken) {
      fetchAuthStatus();
    } else {
      loadDashboard(adminToken);
      loadAutomationStats(adminToken, true);
    }
  }, [adminToken, fetchAuthStatus, loadDashboard, loadAutomationStats]);

  // Live polling for persistent admin alerts & new paid orders (every 12s)
  useEffect(() => {
    if (!adminToken) return;
    const interval = setInterval(async () => {
      try {
        const res = await safeFetchJson<any>('/api/admin/notifications', {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        if (res.status === 401) {
          setAdminToken('');
          return;
        }
        if (res.ok && res.data) {
          const nextList: AdminNotificationItem[] = res.data.notifications || [];
          const nextUnread = Number(res.data.unreadCount || 0);
          setAdminNotifications(nextList);
          setUnreadAlertsCount(nextUnread);

          if (prevUnreadCountRef.current !== null && nextUnread > prevUnreadCountRef.current) {
            playAdminAlertChime();
            const newestUnread = nextList.find((n) => !n.is_read);
            if (
              newestUnread &&
              typeof Notification !== 'undefined' &&
              Notification.permission === 'granted'
            ) {
              try {
                new Notification(newestUnread.title, { body: newestUnread.message });
              } catch {
                // ignore
              }
            }
            loadDashboard(adminToken, true);
          }
          prevUnreadCountRef.current = nextUnread;
        }
      } catch {
        // silent poll failure
      }
    }, 12000);

    return () => clearInterval(interval);
  }, [adminToken, loadDashboard]);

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
      const savedPricing = result.data.pricing;
      setPricingDraft(savedPricing);
      setFeedbackMsg({
        type: 'success',
        text:
          savedPricing.ngnChargeConfirmed && savedPricing.ngnPaymentAmount > 0
            ? `Pricing saved — Paystack NGN checkout is active at ${formatNgn(savedPricing.ngnPaymentAmount)} NGN.`
            : 'Pricing saved. NGN settlement amount is not yet confirmed for live checkout.',
      });
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Failed saving pricing.' });
    } finally {
      setSavingPricing(false);
    }
  };

  const handleConfirmNgnPrice = async () => {
    if (!pricingDraft || !adminToken) return;
    const amount = Math.round(Number(pricingDraft.ngnPaymentAmount || 0));
    if (!Number.isFinite(amount) || amount <= 0) {
      setFeedbackMsg({
        type: 'error',
        text: 'Enter a valid fixed NGN payment amount greater than zero before confirming.',
      });
      return;
    }
    setConfirmingNgn(true);
    setFeedbackMsg(null);
    try {
      const result = await safeFetchJson<any>('/api/admin/pricing/confirm-ngn', {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ ngnPaymentAmount: amount, confirm: true }),
      });
      if (!result.ok || !result.data?.pricing) {
        throw new Error(result.error || 'Failed confirming NGN payment amount.');
      }
      setPricingDraft(result.data.pricing);
      setFeedbackMsg({
        type: 'success',
        text: `Confirmed! Paystack checkout is now active at ${formatNgn(result.data.ngnPaymentAmount)} NGN.`,
      });
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Failed confirming NGN amount.' });
    } finally {
      setConfirmingNgn(false);
    }
  };

  const handleVerifySupabase = async () => {
    if (!adminToken) return;
    setVerifyingDb(true);
    setFeedbackMsg(null);
    try {
      const result = await safeFetchJson<any>('/api/admin/supabase/health', {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (result.status === 401) {
        setAdminToken('');
        return;
      }
      if (!result.ok || !result.data) {
        throw new Error(result.error || 'Failed verifying Supabase database.');
      }
      const h = result.data;
      setIntegrations((prev: any) => ({
        ...(prev || {}),
        supabaseAdminConfigured: h.configured,
        supabaseStorageMode: h.storageMode,
        supabaseDiagnosis: h.diagnosis,
        supabaseUrlEnvVar: h.urlEnvVar,
        supabaseKeyEnvVar: h.keyEnvVar,
        supabaseKeyFormat: h.keyFormat,
        supabaseProjectRef: h.projectRef,
        supabaseProjectHost: h.projectHost,
        supabaseSchemaReady: h.schemaReady,
        supabaseSchemaCacheStale: h.schemaCacheStale,
        supabaseAuthError: h.authError,
        supabaseMissingTables: h.missingTables || [],
        supabasePermissionDeniedTables: h.permissionDeniedTables || [],
        supabasePendingColumns: h.pendingColumns || [],
        supabaseVerifiedTablesCount: h.verifiedTablesCount ?? 0,
        supabaseTotalRequiredTables: h.totalRequiredTables ?? 8,
        supabaseTableStatuses: h.tableStatuses || [],
        supabaseCheckedAt: h.checkedAt,
        supabaseError: h.error,
      }));
      if (h.configured && h.schemaReady) {
        setFeedbackMsg({
          type: 'success',
          text: `Supabase verified: ${h.verifiedTablesCount}/${h.totalRequiredTables} tables and all required columns ready${h.projectRef ? ` (project ${h.projectRef})` : ''}.`,
        });
      } else {
        setFeedbackMsg({
          type: 'error',
          text: h.error || 'Supabase verification reported pending issues.',
        });
      }
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Unable to verify database status.' });
    } finally {
      setVerifyingDb(false);
    }
  };

  const handleRefreshLiveFx = async (syncNgnPrice: boolean) => {
    if (!adminToken) return;
    setRefreshingFx(true);
    setFeedbackMsg(null);
    try {
      const result = await safeFetchJson<any>('/api/admin/pricing/refresh-fx', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ syncNgnPrice }),
      });
      if (!result.ok || !result.data?.pricing) {
        throw new Error(result.error || 'Failed refreshing live Google FX rates.');
      }
      setPricingDraft(result.data.pricing);
      const ngnRateLive =
        result.data.pricing.currencies?.find((c: any) => c.code === 'NGN')?.exchangeRateFromUsd ||
        REFERENCE_USD_TO_NGN_RATE;
      setFeedbackMsg({
        type: 'success',
        text: `Live FX synced (${result.data.pricing.fxSource || 'live'}: $1 = ₦${Number(ngnRateLive).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})${syncNgnPrice ? ` — NGN checkout updated to ${formatNgn(result.data.pricing.ngnPaymentAmount)}` : ''}.`,
      });
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Unable to sync exchange rates.' });
    } finally {
      setRefreshingFx(false);
    }
  };

  const handleReconcilePayment = async (reference: string) => {
    if (!adminToken || !reference) return;
    setReconcilingPayRef(reference);
    setFeedbackMsg(null);
    try {
      const res = await safeFetchJson<any>('/api/admin/payments/reconcile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ reference }),
      });
      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Failed reconciling Paystack payment.');
      }
      setFeedbackMsg({
        type: res.data.verified ? 'success' : 'error',
        text: res.data.verified
          ? `Payment ${reference} verified and synced to order ${res.data.order?.order_ref || ''}.`
          : res.data.message || `Paystack status for ${reference}: ${res.data.paymentStatus}.`,
      });
      await loadDashboard(adminToken, true);
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Reconciliation request failed.' });
    } finally {
      setReconcilingPayRef(null);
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
        await loadDashboard(adminToken, true);
        throw new Error(result.error || 'Action failed');
      }
      const data = result.data;

      setFeedbackMsg({
        type: 'success',
        text:
          action === 'sync_tracking'
            ? `Tracking synced for ${orderRef}.`
            : action === 'dispatch_cj'
              ? `Order ${orderRef} dispatched to CJdropshipping (CJ Order ID: ${data.cjOrderId || 'Created'}).`
              : action === 'pay_cj_balance'
                ? data.alreadyPaid
                  ? `Order ${orderRef} supplier payment was already confirmed.`
                  : `Order ${orderRef} supplier payment completed via CJ Wallet!`
                : `Order ${orderRef} confirmed${action === 'confirm_dispatch' ? ' and dispatched to CJ' : ''}.`,
      });
      await loadDashboard(adminToken, true);
      if (data.order?.order_ref && data.order?.status) {
        setStatusDraftMap((prev) => ({
          ...prev,
          [data.order.order_ref]: String(data.order.status),
        }));
      }
      if (selectedOrderModal?.order_ref === orderRef && data.order) {
        openOrderModal(data.order);
      }
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Order action failed' });
    } finally {
      setActionBusyRef(null);
    }
  };

  const handleMarkNotificationsRead = async (id?: string, all = false) => {
    if (!adminToken) return;
    try {
      const res = await safeFetchJson<any>('/api/admin/notifications/read', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ id, all }),
      });
      if (res.ok && res.data) {
        setAdminNotifications(res.data.notifications || []);
        const nextUnread = Number(res.data.unreadCount || 0);
        setUnreadAlertsCount(nextUnread);
        prevUnreadCountRef.current = nextUnread;
      }
    } catch {
      // ignore
    }
  };

  const handleSendTestAdminEmail = async () => {
    if (!adminToken) return;
    setSendingTestEmail(true);
    setFeedbackMsg(null);
    try {
      const res = await safeFetchJson<any>('/api/admin/email/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
      });
      if (!res.ok || !res.data?.sent) {
        throw new Error(res.error || 'Failed to send test email.');
      }
      setFeedbackMsg({
        type: 'success',
        text: `Test email sent to verified Resend account email (${res.data.to}) using ${res.data.from}.`,
      });
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Unable to send test email.' });
    } finally {
      setSendingTestEmail(false);
    }
  };

  const handleRunSafeCjVerify = async () => {
    if (!adminToken) return;
    setRunningCjVerify(true);
    setFeedbackMsg(null);
    try {
      const res = await safeFetchJson<any>('/api/admin/cj/verify', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Failed running safe CJ verification.');
      }
      setCjVerifyReport(res.data);
      const checks = res.data.checks;
      const allOk =
        checks?.authentication?.ok &&
        checks?.productLookup?.ok &&
        checks?.freightNigeria?.ok &&
        checks?.walletReadOnly?.ok &&
        checks?.orderSubmissionDryRun?.ok;
      setFeedbackMsg({
        type: allOk ? 'success' : 'error',
        text: allOk
          ? 'Safe non-purchasing CJ verification passed (zero orders placed, zero balance spent).'
          : 'CJ verification completed with warnings — check the diagnostics details below.',
      });
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Unable to run CJ verification.' });
    } finally {
      setRunningCjVerify(false);
    }
  };

  const openOrderModal = (ord: any) => {
    setSelectedOrderModal(ord);
    setModalStatusDraft(String(ord.status || 'confirmed').toLowerCase());
    setModalCourierInput(ord.logistic_name || '');
    setModalTrackingInput(ord.tracking_number || '');
  };

  const getOrderMilestoneEmails = (ord: any) => {
    const refUpper = String(ord?.order_ref || '').toUpperCase();
    const milestones: Array<{
      eventType: 'order_confirmed' | 'order_processing' | 'order_shipped' | 'order_delivered';
      label: string;
      shortLabel: string;
      tsField: string;
      eligible: boolean;
    }> = [
      {
        eventType: 'order_confirmed',
        label: 'Order Confirmation',
        shortLabel: 'Confirmed',
        tsField: 'notified_order_confirmed_at',
        eligible: ord.payment_status === 'paid',
      },
      {
        eventType: 'order_processing',
        label: 'Order Processing',
        shortLabel: 'Processing',
        tsField: 'notified_processing_at',
        eligible:
          ord.payment_status === 'paid' &&
          ['processing', 'shipped', 'delivered'].includes(String(ord.status || '').toLowerCase()),
      },
      {
        eventType: 'order_shipped',
        label: 'Order Shipped',
        shortLabel: 'Shipped',
        tsField: 'notified_shipped_at',
        eligible:
          ord.payment_status === 'paid' &&
          ['shipped', 'delivered'].includes(String(ord.status || '').toLowerCase()),
      },
      {
        eventType: 'order_delivered',
        label: 'Order Delivered',
        shortLabel: 'Delivered',
        tsField: 'notified_delivered_at',
        eligible:
          ord.payment_status === 'paid' && String(ord.status || '').toLowerCase() === 'delivered',
      },
    ];

    return milestones.map((m) => {
      const log = notifications.find(
        (n) => String(n.order_ref || '').toUpperCase() === refUpper && n.event_type === m.eventType
      );
      const sentAt = ord[m.tsField] || (log?.status === 'sent' ? log.sent_at : null);
      const status: 'sent' | 'failed' | 'skipped_not_configured' | 'pending' = sentAt
        ? 'sent'
        : log?.status === 'failed'
          ? 'failed'
          : log?.status === 'skipped_not_configured'
            ? 'skipped_not_configured'
            : 'pending';
      return {
        ...m,
        status,
        sentAt: sentAt || log?.sent_at || null,
        errorMessage: log?.error_message || null,
      };
    });
  };

  const formatEmailOutcomeText = (prefix: string, emailRes: any): { type: 'success' | 'error'; text: string } => {
    if (!emailRes) {
      return { type: 'success', text: prefix };
    }
    if (emailRes.sent) {
      const idNote = emailRes.messageId ? ` (ID: ${emailRes.messageId})` : '';
      return { type: 'success', text: `${prefix} Customer email sent via ${emailRes.provider}${idNote}.` };
    }
    if (emailRes.deduplicated) {
      return {
        type: 'success',
        text: `${prefix} Customer email was already sent earlier (duplicate skipped).`,
      };
    }
    if (emailRes.skippedNotConfigured) {
      return {
        type: 'error',
        text: `${prefix} Email paused: ${emailRes.error || 'Verify custom EMAIL_FROM domain in Resend, then click Retry.'}`,
      };
    }
    return {
      type: 'error',
      text: `${prefix} Customer email failed: ${emailRes.error || 'Unknown error.'} (You can safely click Retry Email.)`,
    };
  };

  const handleUpdateOrderStatus = async (
    orderRef: string,
    nextStatus: string,
    trackingNumber?: string,
    courierName?: string
  ) => {
    if (!adminToken) return;
    setActionBusyRef(orderRef);
    setFeedbackMsg(null);
    try {
      const payload: Record<string, unknown> = { status: nextStatus };
      if (trackingNumber !== undefined) payload.trackingNumber = trackingNumber;
      if (courierName !== undefined) payload.courierName = courierName;

      const result = await safeFetchJson<any>(
        `/api/admin/orders/${encodeURIComponent(orderRef)}/status`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify(payload),
        }
      );

      if (!result.ok || !result.data?.success) {
        throw new Error(result.error || result.data?.error || 'Failed updating order status.');
      }

      setStatusDraftMap((prev) => ({
        ...prev,
        [orderRef]: String(result.data?.order?.status || nextStatus),
      }));

      const outcome = formatEmailOutcomeText(
        `Order ${orderRef} saved as "${nextStatus.toUpperCase()}".`,
        result.data.emailResult
      );
      setFeedbackMsg(outcome);

      await loadDashboard(adminToken, true);
      if (selectedOrderModal?.order_ref === orderRef && result.data.order) {
        openOrderModal(result.data.order);
      }
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Failed updating order status.' });
    } finally {
      setActionBusyRef(null);
    }
  };

  const handleRetryOrderEmail = async (orderRef: string, eventType: string) => {
    if (!adminToken) return;
    const key = `${orderRef}:${eventType}`;
    setRetryingEmailKey(key);
    setFeedbackMsg(null);
    try {
      const result = await safeFetchJson<any>(
        `/api/admin/orders/${encodeURIComponent(orderRef)}/notifications/retry`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ eventType }),
        }
      );

      if (!result.ok || !result.data?.success) {
        throw new Error(result.error || result.data?.error || 'Failed retrying customer email.');
      }

      setFeedbackMsg(
        formatEmailOutcomeText(`Retry (${eventType}) for ${orderRef}:`, result.data.emailResult)
      );
      await loadDashboard(adminToken, true);
      if (selectedOrderModal?.order_ref === orderRef && result.data.order) {
        setSelectedOrderModal(result.data.order);
      }
    } catch (err: any) {
      setFeedbackMsg({ type: 'error', text: err.message || 'Retry request failed.' });
    } finally {
      setRetryingEmailKey(null);
    }
  };

  const handleEnableBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const perm = await Notification.requestPermission();
      setBrowserAlertPerm(perm);
      if (perm === 'granted') {
        playAdminAlertChime();
      }
    } catch {
      // ignore
    }
  };

  const supplierProductCost = cjProduct?.supplierBasePriceUsd || 0;
  const freightPool = profitRegion === 'NG' ? cjNigeriaFreight : cjIntlFreight;
  const activeCourier = freightPool[selectedCourierIdx] || freightPool[0];
  const supplierShippingCost = activeCourier?.logisticPriceUsd || 0;

  const ngnEntry = pricingDraft?.currencies.find((c) => c.code === 'NGN');
  const ngnRate = ngnEntry?.exchangeRateFromUsd || REFERENCE_USD_TO_NGN_RATE;
  const sellingNgn =
    pricingDraft?.ngnPaymentAmount && pricingDraft.ngnPaymentAmount > 0
      ? pricingDraft.ngnPaymentAmount
      : ngnEntry?.customSellingPrice && ngnEntry.customSellingPrice > 0
        ? ngnEntry.customSellingPrice
        : 0;

  const displayUsd = pricingDraft?.displayPriceUsd ?? 89.0;
  const originalDisplayUsd = pricingDraft?.originalDisplayPriceUsd ?? 133.86;
  const displayDiscountPct = computeDiscountPercent(displayUsd, originalDisplayUsd);

  const profitBreakdown = pricingDraft
    ? calculateOrderProfitBreakdown({
        pricing: pricingDraft,
        region: profitRegion,
        cjProductCostUsd: supplierProductCost,
        cjShippingCostUsd: supplierShippingCost,
      })
    : null;

  const sellingUsd = profitBreakdown?.sellingUsdEquivalent ?? 0;
  const customerShippingUsd = profitBreakdown?.customerShippingUsd ?? 0;
  const grossRevenueUsd = profitBreakdown?.grossRevenueUsd ?? 0;
  const paystackFeeNgn = profitBreakdown?.paystackFeeNgn ?? 0;
  const paystackFeeUsd = profitBreakdown?.paystackFeeUsd ?? 0;
  const fxConversionCostUsd = profitBreakdown?.fxConversionCostUsd ?? 0;
  const otherExpenseUsd = profitBreakdown?.otherBusinessExpenseUsd ?? 0;
  const netProfitUsd = profitBreakdown?.netProfitUsd ?? 0;
  const netProfitNgn = profitBreakdown?.netProfitNgn ?? 0;
  const marginPct = profitBreakdown?.netMarginPct ?? 0;

  const normalizedOrderSearch = orderSearchQuery.trim().toLowerCase();
  const filteredOrders = orders.filter((ord) => {
    const matchesSearch =
      !normalizedOrderSearch ||
      String(ord.order_ref || '').toLowerCase().includes(normalizedOrderSearch) ||
      String(ord.customer_name || '').toLowerCase().includes(normalizedOrderSearch) ||
      String(ord.email || '').toLowerCase().includes(normalizedOrderSearch) ||
      String(ord.payment_reference || '').toLowerCase().includes(normalizedOrderSearch) ||
      String(ord.cj_order_id || '').toLowerCase().includes(normalizedOrderSearch) ||
      String(ord.tracking_number || '').toLowerCase().includes(normalizedOrderSearch) ||
      String(ord.city || '').toLowerCase().includes(normalizedOrderSearch) ||
      String(ord.country || '').toLowerCase().includes(normalizedOrderSearch);
    if (!matchesSearch) return false;

    if (orderFilter === 'all') return true;
    if (orderFilter === 'paid') return ord.payment_status === 'paid';
    if (orderFilter === 'awaiting_supplier') {
      return (
        ord.payment_status === 'paid' &&
        (ord.cj_payment_status === 'awaiting_supplier_payment' ||
          (Boolean(ord.cj_order_id) &&
            ord.cj_payment_status !== 'supplier_payment_confirmed' &&
            ord.cj_payment_status !== 'supplier_order_processing'))
      );
    }
    if (orderFilter === 'processing') {
      return (
        ord.status === 'processing' ||
        ord.cj_payment_status === 'supplier_payment_processing' ||
        ord.cj_payment_status === 'supplier_order_processing'
      );
    }
    if (orderFilter === 'shipped') return ord.status === 'shipped';
    if (orderFilter === 'delivered') return ord.status === 'delivered';
    if (orderFilter === 'issues') {
      return (
        Boolean(ord.cj_dispatch_error && !ord.cj_order_id) ||
        ord.cj_payment_status === 'supplier_payment_failed' ||
        ord.status === 'cancelled'
      );
    }
    return true;
  });

  const normalizedPaymentSearch = paymentSearchQuery.trim().toLowerCase();
  const filteredPayments = paymentTransactions.filter((tx) => {
    if (!normalizedPaymentSearch) return true;
    return (
      String(tx.payment_reference || '').toLowerCase().includes(normalizedPaymentSearch) ||
      String(tx.order_ref || '').toLowerCase().includes(normalizedPaymentSearch) ||
      String(tx.email || '').toLowerCase().includes(normalizedPaymentSearch) ||
      String(tx.payment_status || '').toLowerCase().includes(normalizedPaymentSearch) ||
      String(tx.gateway_response || '').toLowerCase().includes(normalizedPaymentSearch)
    );
  });

  const unreadAlerts = adminNotifications.filter((n) => !n.is_read);

  return (
    <div className="min-h-screen bg-[#0b1424] text-slate-100 py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-white/10 mb-6">
          <div>
            <span className="text-xs font-medium text-sky-300 block mb-0.5">
              Private store administration
            </span>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Auggie Tech Control Center
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {adminToken && browserAlertPerm === 'default' && (
              <button
                type="button"
                onClick={handleEnableBrowserNotifications}
                className="px-3.5 py-2 rounded-lg bg-white/[0.05] border border-white/15 text-xs font-medium text-sky-200 hover:bg-white/[0.09] inline-flex items-center gap-1.5 transition-colors"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Enable sound alerts</span>
              </button>
            )}
            {adminToken && (
              <button
                type="button"
                onClick={() => setAdminToken('')}
                className="px-3.5 py-2 rounded-lg bg-white/[0.05] border border-white/12 text-xs font-medium text-slate-300 hover:text-white inline-flex items-center gap-1.5 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Lock session</span>
              </button>
            )}
            <button
              type="button"
              onClick={onExitAdmin}
              className="px-3.5 py-2 rounded-lg bg-white/[0.05] border border-white/15 text-xs font-medium text-sky-300 hover:bg-white/[0.09] inline-flex items-center gap-1.5 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Storefront</span>
            </button>
          </div>
        </div>

        {!adminToken ? (
          <form
            onSubmit={handleAuthSubmit}
            className="max-w-sm mx-auto bg-[#0e192d] border border-white/12 rounded-2xl p-6 sm:p-7 space-y-5 mt-14"
          >
            <div className="w-11 h-11 mx-auto rounded-full bg-sky-500/15 flex items-center justify-center text-sky-400">
              <Lock className="w-5 h-5" />
            </div>
            <div className="text-center">
              <h2 className="text-lg font-bold text-white">
                {authMode === 'needs_claim'
                  ? 'Set initial admin password'
                  : 'Administrator sign in'}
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
            {/* Unread Live Admin Alerts Banner */}
            {unreadAlerts.length > 0 && (
              <div className="bg-cyan-950/40 border border-cyan-400/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center text-cyan-300 shrink-0">
                    <Bell className="w-4 h-4" />
                  </div>
                  <div className="text-xs">
                    <p className="font-bold text-white">
                      {unreadAlerts.length} Unread Store Alert{unreadAlerts.length > 1 ? 's' : ''}:{' '}
                      <span className="text-cyan-300">{unreadAlerts[0].title}</span>
                    </p>
                    <p className="text-slate-300 mt-0.5">{unreadAlerts[0].message}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveTab('alerts')}
                    className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs"
                  >
                    View Alerts ({unreadAlerts.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMarkNotificationsRead(undefined, true)}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold"
                  >
                    Mark All Read
                  </button>
                </div>
              </div>
            )}

            {/* 9 KPI Summary Counters */}
            {orderStats && (
              <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2.5 text-xs">
                {[
                  { label: 'Total Orders', value: orderStats.totalOrders, color: 'text-white' },
                  { label: 'New Orders', value: orderStats.newOrders, color: 'text-cyan-300' },
                  { label: 'Paid Orders', value: orderStats.paidOrders, color: 'text-emerald-400' },
                  { label: 'Failed Pays', value: orderStats.failedPayments, color: 'text-rose-400' },
                  { label: 'Awaiting Supplier', value: orderStats.awaitingSupplierPayment, color: 'text-amber-300' },
                  { label: 'Processing', value: orderStats.supplierProcessing, color: 'text-blue-300' },
                  { label: 'Shipped', value: orderStats.shipped, color: 'text-indigo-300' },
                  { label: 'Delivered', value: orderStats.delivered, color: 'text-emerald-300' },
                  { label: 'Failed Fulfilment', value: orderStats.failedFulfilment, color: 'text-rose-300' },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col justify-between"
                  >
                    <span className="text-[10px] text-slate-400 font-medium leading-tight">
                      {stat.label}
                    </span>
                    <span className={`text-lg font-black font-mono mt-1 ${stat.color}`}>
                      {stat.value}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Navigation Tabs + Refresh */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {[
                  { id: 'orders', label: `Orders (${orders.length})`, icon: Package },
                  { id: 'payments', label: `Payments (${paymentTransactions.length})`, icon: Receipt },
                  {
                    id: 'alerts',
                    label: `Alerts & Emails${unreadAlertsCount > 0 ? ` (${unreadAlertsCount})` : ''}`,
                    icon: Bell,
                    badge: unreadAlertsCount,
                  },
                  {
                    id: 'automation',
                    label: `Automation${automationStats?.failed > 0 ? ` (${automationStats.failed})` : ''}`,
                    icon: Activity,
                  },
                  { id: 'pricing', label: 'Pricing & Profit', icon: DollarSign },
                  { id: 'product', label: 'CJ Product & Stock', icon: Truck },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id as any)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-colors ${
                        active
                          ? 'bg-cyan-500/15 border-cyan-400 text-cyan-300'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{tab.label}</span>
                      {typeof (tab as any).badge === 'number' && (tab as any).badge > 0 && (
                        <span className="px-1.5 py-0.5 rounded-md bg-cyan-500 text-slate-950 text-[10px] font-black font-mono">
                          {(tab as any).badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  loadDashboard(adminToken);
                  loadAutomationStats(adminToken, true);
                }}
                disabled={loadingDash || loadingAutomation}
                className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingDash || loadingAutomation ? 'animate-spin' : ''}`} />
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

            {/* System Integration Strip */}
            {integrations && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between">
                  <span className="text-slate-400">Paystack Gateway</span>
                  <span className={integrations.paystackConfigured ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                    {integrations.paystackConfigured
                      ? integrations.paystackMode === 'live'
                        ? 'Live Mode (NGN)'
                        : 'Test Mode (NGN)'
                      : integrations.paystackMode === 'mismatch'
                        ? 'Key Mismatch'
                        : 'Set PAYSTACK Keys'}
                  </span>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2">
                  <span className="text-slate-400">CJdropshipping API</span>
                  <span
                    className={
                      !integrations.cjConfigured
                        ? 'text-amber-400 font-bold'
                        : integrations.cjAuthenticated
                          ? 'text-emerald-400 font-bold'
                          : 'text-rose-400 font-bold'
                    }
                    title={integrations.cjAuthError || undefined}
                  >
                    {!integrations.cjConfigured
                      ? 'Missing CJ_API_KEY'
                      : integrations.cjAuthenticated
                        ? `Connected (payType ${integrations.cjPayType || 3})`
                        : 'Auth Failed'}
                  </span>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2">
                  <span className="text-slate-400">CJ Wallet Balance</span>
                  <span
                    className={
                      cjBalance && typeof cjBalance.amount === 'number'
                        ? 'text-emerald-400 font-bold font-mono'
                        : integrations.cjConfigured
                          ? 'text-amber-400 font-bold'
                          : 'text-slate-400'
                    }
                    title={integrations.cjBalanceError || undefined}
                  >
                    {cjBalance && typeof cjBalance.amount === 'number'
                      ? `$${cjBalance.amount.toFixed(2)} USD`
                      : integrations.cjConfigured
                        ? 'Unavailable'
                        : 'Missing Key'}
                  </span>
                </div>
                <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Supabase Database</span>
                    <button
                      type="button"
                      disabled={verifyingDb}
                      onClick={handleVerifySupabase}
                      className="text-[11px] font-medium text-sky-300 hover:text-sky-200 disabled:opacity-50 inline-flex items-center gap-1"
                    >
                      <RefreshCw className={`w-3 h-3 ${verifyingDb ? 'animate-spin' : ''}`} />
                      <span>{verifyingDb ? 'Checking...' : 'Verify DB'}</span>
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={
                        integrations.supabaseAuthError ||
                        integrations.supabaseDiagnosis === 'project_mismatch' ||
                        integrations.supabaseDiagnosis === 'permission_denied' ||
                        integrations.supabaseDiagnosis === 'network_error'
                          ? 'text-rose-400 font-semibold'
                          : integrations.supabaseAdminConfigured && integrations.supabaseSchemaReady
                            ? 'text-emerald-400 font-semibold'
                            : 'text-amber-400 font-semibold'
                      }
                      title={integrations.supabaseError || undefined}
                    >
                      {!integrations.supabaseAdminConfigured
                        ? 'Local Fallback Active'
                        : integrations.supabaseDiagnosis === 'project_mismatch'
                          ? 'Project Mismatch'
                          : integrations.supabaseAuthError ||
                              integrations.supabaseDiagnosis === 'auth_error'
                            ? 'Invalid API Key'
                            : integrations.supabaseDiagnosis === 'permission_denied'
                              ? 'Permission Denied'
                              : integrations.supabaseDiagnosis === 'network_error'
                                ? 'Unreachable'
                                : integrations.supabaseSchemaReady
                                  ? `Connected (${integrations.supabaseVerifiedTablesCount ?? 8}/${integrations.supabaseTotalRequiredTables ?? 8})`
                                  : integrations.supabaseSchemaCacheStale ||
                                      integrations.supabaseDiagnosis === 'schema_cache_stale'
                                    ? 'Reload Schema Cache'
                                    : `Tables Missing (${integrations.supabaseVerifiedTablesCount ?? 0}/${integrations.supabaseTotalRequiredTables ?? 8})`}
                    </span>
                    {integrations.supabaseProjectRef && (
                      <span
                        className="text-[10px] font-mono text-slate-500 truncate max-w-[110px]"
                        title={integrations.supabaseProjectHost || integrations.supabaseProjectRef}
                      >
                        {integrations.supabaseProjectRef}
                      </span>
                    )}
                  </div>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-2">
                  <span className="text-slate-400">Email Provider</span>
                  <span
                    className={
                      integrations.emailProvider === 'resend' &&
                      integrations.resendKeyConfigured &&
                      integrations.resendConnected === false
                        ? 'text-rose-400 font-bold'
                        : integrations.emailReadyForCustomers
                          ? 'text-emerald-400 font-bold'
                          : 'text-amber-400 font-bold'
                    }
                    title={integrations.emailDomainWarning || integrations.resendError || undefined}
                  >
                    {!integrations.emailConfigured
                      ? 'Set EMAIL_FROM / RESEND Key'
                      : integrations.emailProvider === 'resend' && integrations.resendConnected === false
                        ? integrations.resendDomainState === 'auth_failed'
                          ? 'RESEND (Auth Failed)'
                          : 'RESEND (API Unreachable)'
                        : integrations.emailTestingMode
                          ? 'RESEND (Testing Only)'
                          : integrations.emailProvider === 'resend'
                            ? integrations.resendDomainVerified
                              ? 'RESEND (Customer Ready)'
                              : integrations.resendDomainState === 'pending'
                                ? 'RESEND (Pending DNS)'
                                : integrations.resendDomainState === 'not_added'
                                  ? 'RESEND (Domain Not Added)'
                                  : integrations.resendDomainState === 'restricted_key'
                                    ? 'RESEND (Domain Unverified)'
                                    : 'RESEND (Verify Domain)'
                            : integrations.emailReadyForCustomers
                              ? `${integrations.emailProvider.toUpperCase()} (Customer Ready)`
                              : `${integrations.emailProvider.toUpperCase()} (Verify Domain)`}
                  </span>
                </div>
              </div>
            )}

            {integrations && (!integrations.supabaseAdminConfigured || !integrations.supabaseSchemaReady) && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex flex-col gap-3 ${
                  integrations.supabaseAuthError ||
                  integrations.supabaseDiagnosis === 'project_mismatch' ||
                  integrations.supabaseDiagnosis === 'permission_denied' ||
                  integrations.supabaseDiagnosis === 'network_error'
                    ? 'bg-rose-500/10 border-rose-500/35 text-rose-200'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertCircle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        integrations.supabaseAuthError ||
                        integrations.supabaseDiagnosis === 'project_mismatch' ||
                        integrations.supabaseDiagnosis === 'permission_denied' ||
                        integrations.supabaseDiagnosis === 'network_error'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }`}
                    />
                    <div className="space-y-1.5 min-w-0">
                      <p className="font-semibold">
                        {!integrations.supabaseAdminConfigured
                          ? 'Supabase Not Configured on This Server'
                          : integrations.supabaseDiagnosis === 'project_mismatch'
                            ? 'Supabase Project Ref Mismatch'
                            : integrations.supabaseAuthError ||
                                integrations.supabaseDiagnosis === 'auth_error'
                              ? 'Supabase API Key Authentication Error'
                              : integrations.supabaseDiagnosis === 'permission_denied'
                                ? 'Supabase Permission Denied (42501) for service_role'
                                : integrations.supabaseDiagnosis === 'network_error'
                                  ? 'Supabase Host Unreachable'
                                  : integrations.supabaseSchemaCacheStale ||
                                      integrations.supabaseDiagnosis === 'schema_cache_stale'
                                    ? 'Supabase Schema Cache Needs Refresh (PGRST205)'
                                    : 'Supabase Schema Verification Issues'}
                      </p>
                      <p
                        className={`leading-relaxed ${
                          integrations.supabaseAuthError ||
                          integrations.supabaseDiagnosis === 'project_mismatch' ||
                          integrations.supabaseDiagnosis === 'permission_denied' ||
                          integrations.supabaseDiagnosis === 'network_error'
                            ? 'text-rose-200/85'
                            : 'text-amber-200/85'
                        }`}
                      >
                        {integrations.supabaseError}
                      </p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono opacity-85">
                        {(integrations.supabaseProjectRef || integrations.supabaseProjectHost) && (
                          <span>
                            Project: {integrations.supabaseProjectRef || integrations.supabaseProjectHost}
                          </span>
                        )}
                        {integrations.supabaseProjectHost && (
                          <span>Host: {integrations.supabaseProjectHost}</span>
                        )}
                        {integrations.supabaseUrlEnvVar && (
                          <span>URL env: {integrations.supabaseUrlEnvVar}</span>
                        )}
                        {integrations.supabaseKeyEnvVar && (
                          <span>
                            Key env: {integrations.supabaseKeyEnvVar}
                            {integrations.supabaseKeyFormat ? ` (${integrations.supabaseKeyFormat})` : ''}
                          </span>
                        )}
                      </div>
                      {Array.isArray(integrations.supabasePermissionDeniedTables) &&
                        integrations.supabasePermissionDeniedTables.length > 0 && (
                          <p className="font-mono text-[11px] text-rose-100/90 break-words">
                            Permission denied (42501): {integrations.supabasePermissionDeniedTables.join(', ')}
                          </p>
                        )}
                      {Array.isArray(integrations.supabaseMissingTables) &&
                        integrations.supabaseMissingTables.length > 0 && (
                          <p className="font-mono text-[11px] text-amber-100/90 break-words">
                            Missing tables: {integrations.supabaseMissingTables.join(', ')}
                          </p>
                        )}
                      {Array.isArray(integrations.supabasePendingColumns) &&
                        integrations.supabasePendingColumns.length > 0 && (
                          <p className="font-mono text-[11px] text-amber-100/90 break-words">
                            Missing columns: {integrations.supabasePendingColumns.join(', ')}
                          </p>
                        )}
                    </div>
                  </div>
                  {integrations.supabaseAdminConfigured && (
                    <button
                      type="button"
                      disabled={verifyingDb}
                      onClick={handleVerifySupabase}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${verifyingDb ? 'animate-spin' : ''}`} />
                      <span>{verifyingDb ? 'Verifying...' : 'Re-Verify DB'}</span>
                    </button>
                  )}
                </div>

                {Array.isArray(integrations.supabaseTableStatuses) &&
                  integrations.supabaseTableStatuses.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-2 border-t border-white/10">
                      {integrations.supabaseTableStatuses.map((t: any) => {
                        const ok = t.exists && (!t.missingColumns || t.missingColumns.length === 0);
                        return (
                          <div
                            key={t.table}
                            className={`rounded-lg px-2.5 py-2 border text-[11px] font-mono ${
                              ok
                                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                                : 'bg-slate-950/60 border-white/10 text-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-semibold">{t.table}</span>
                              <span
                                className={`shrink-0 ${
                                  ok ? 'text-emerald-400' : 'text-rose-300'
                                }`}
                              >
                                {ok ? 'OK' : t.errorCode || t.errorKind || 'ERR'}
                              </span>
                            </div>
                            {!ok && (
                              <p
                                className="mt-1 text-[10px] font-sans text-slate-300/85 line-clamp-2"
                                title={t.error || undefined}
                              >
                                {t.missingColumns?.length
                                  ? `Missing cols: ${t.missingColumns.join(', ')}`
                                  : t.error || 'Table check failed'}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
              </div>
            )}

            {/* ORDERS TAB */}
            {activeTab === 'orders' && (
              <div className="space-y-5">
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <h3 className="text-sm font-bold text-white">Customer Orders & Supplier Settlement</h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="search"
                        value={orderSearchQuery}
                        onChange={(e) => {
                          setOrderSearchQuery(e.target.value);
                          setOrdersVisibleCount(25);
                        }}
                        placeholder="Search ref, customer, email, tracking..."
                        className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 w-full sm:w-64"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {[
                      { id: 'all', label: 'All' },
                      { id: 'paid', label: 'Paid' },
                      { id: 'awaiting_supplier', label: 'Awaiting Supplier Pay' },
                      { id: 'processing', label: 'Processing' },
                      { id: 'shipped', label: 'Shipped' },
                      { id: 'delivered', label: 'Delivered' },
                      { id: 'issues', label: 'Issues' },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          setOrderFilter(f.id as any);
                          setOrdersVisibleCount(25);
                        }}
                        className={`px-2.5 py-1 rounded-lg border font-semibold transition-colors ${
                          orderFilter === f.id
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  {filteredOrders.length === 0 ? (
                    <p className="text-xs text-slate-400">No orders match your filter or search query.</p>
                  ) : (
                    <div className="space-y-3">
                      {filteredOrders.slice(0, ordersVisibleCount).map((ord) => {
                        const supMeta = getSupplierStatusMeta(ord);
                        const supDueUsd = getOrderSupplierDueUsd(ord);
                        return (
                          <div
                            key={ord.order_ref}
                            className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                          >
                            <div className="space-y-1.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-bold text-cyan-400 text-sm">{ord.order_ref}</span>
                                <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-200 uppercase text-[10px]">
                                  Order: {ord.status}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded border uppercase text-[10px] font-semibold ${
                                    ord.payment_status === 'paid'
                                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                      : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                                  }`}
                                >
                                  Pay: {ord.payment_status}
                                </span>
                                <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${supMeta.className}`}>
                                  {supMeta.label}
                                </span>
                                {ord.payment_mode === 'test' && (
                                  <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 uppercase text-[10px] font-bold">
                                    TEST MODE
                                  </span>
                                )}
                              </div>

                              <p className="text-white font-semibold">
                                {ord.customer_name} · <span className="text-slate-300 font-normal">{ord.email}</span> ·{' '}
                                <span className="text-slate-400 font-mono">{ord.phone}</span>
                              </p>

                              <p className="text-slate-400">
                                {ord.city}, {ord.state}, {ord.country} ({ord.country_code || 'NG'}) ·{' '}
                                <span className="text-slate-200">
                                  {ord.variant_name || ord.variant_sku || 'Standard'} × {ord.quantity}
                                </span>
                              </p>

                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-400 font-mono text-[11px]">
                                <span>
                                  Display:{' '}
                                  <strong className="text-white">
                                    ${((ord.usd_display_price || 89.0) * (ord.quantity || 1)).toFixed(2)} USD
                                  </strong>
                                </span>
                                <span>
                                  Paid:{' '}
                                  <strong className="text-emerald-300">
                                    {ord.currency} {Number(ord.total_amount).toLocaleString()}
                                  </strong>
                                </span>
                                <span>
                                  Supplier Due: <strong className="text-cyan-300">${supDueUsd.toFixed(2)} USD</strong>
                                  {typeof ord.supplier_shipping_cost_usd === 'number' && ord.supplier_shipping_cost_usd > 0
                                    ? ` (prod $${Number(ord.supplier_cost_usd || 0).toFixed(2)} + ship $${ord.supplier_shipping_cost_usd.toFixed(2)})`
                                    : ''}
                                </span>
                                {ord.payment_reference && (
                                  <span>Paystack Ref: <span className="text-slate-200">{ord.payment_reference}</span></span>
                                )}
                                {ord.tracking_number && (
                                  <span>
                                    Tracking:{' '}
                                    <span className="text-cyan-300">{ord.tracking_number}</span>
                                    {ord.logistic_name ? ` (${ord.logistic_name})` : ''}
                                  </span>
                                )}
                              </div>

                              {(ord.cj_dispatch_error || ord.cj_payment_error) && (
                                <p className="text-amber-300 text-[11px] font-mono mt-1 flex items-center gap-1.5">
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                                  <span>{ord.cj_payment_error || ord.cj_dispatch_error}</span>
                                </p>
                              )}

                              {/* Customer Transactional Email Milestone Strip */}
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mr-1">
                                  Emails:
                                </span>
                                {getOrderMilestoneEmails(ord).map((m) => {
                                  const isRetrying = retryingEmailKey === `${ord.order_ref}:${m.eventType}`;
                                  return (
                                    <span key={m.eventType} className="inline-flex items-center gap-1">
                                      <span
                                        title={m.errorMessage || (m.sentAt ? `Sent ${new Date(m.sentAt).toLocaleString()}` : 'Not yet triggered')}
                                        className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                                          m.status === 'sent'
                                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                            : m.status === 'failed'
                                              ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                                              : m.status === 'skipped_not_configured'
                                                ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                                                : 'bg-slate-900 border-slate-800 text-slate-500'
                                        }`}
                                      >
                                        {m.shortLabel}:{' '}
                                        {m.status === 'sent'
                                          ? 'Sent'
                                          : m.status === 'failed'
                                            ? 'Failed'
                                            : m.status === 'skipped_not_configured'
                                              ? 'Paused'
                                              : '—'}
                                      </span>
                                      {(m.status === 'failed' || m.status === 'skipped_not_configured') &&
                                        m.eligible && (
                                          <button
                                            type="button"
                                            disabled={isRetrying}
                                            onClick={() => handleRetryOrderEmail(ord.order_ref, m.eventType)}
                                            className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25 text-[10px] font-bold"
                                          >
                                            {isRetrying ? '...' : 'Retry'}
                                          </button>
                                        )}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => openOrderModal(ord)}
                                className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-cyan-500/40 text-slate-200 font-semibold flex items-center gap-1.5"
                              >
                                <Eye className="w-3.5 h-3.5 text-cyan-400" />
                                <span>Details</span>
                              </button>

                              {ord.payment_status === 'paid' && (
                                <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-lg p-1">
                                  <select
                                    value={statusDraftMap[ord.order_ref] ?? ord.status ?? 'confirmed'}
                                    onChange={(e) =>
                                      setStatusDraftMap((prev) => ({
                                        ...prev,
                                        [ord.order_ref]: e.target.value,
                                      }))
                                    }
                                    aria-label={`Order status for ${ord.order_ref}`}
                                    className="bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-white focus:outline-none focus:border-cyan-400"
                                  >
                                    <option value="confirmed">Confirmed</option>
                                    <option value="processing">Processing</option>
                                    <option value="shipped">Shipped</option>
                                    <option value="delivered">Delivered</option>
                                    <option value="cancelled">Issue / Cancelled</option>
                                  </select>
                                  <button
                                    type="button"
                                    disabled={actionBusyRef === ord.order_ref}
                                    onClick={() =>
                                      handleUpdateOrderStatus(
                                        ord.order_ref,
                                        statusDraftMap[ord.order_ref] ?? ord.status ?? 'confirmed'
                                      )
                                    }
                                    className="px-2.5 py-1 rounded bg-cyan-500/20 border border-cyan-500/40 hover:bg-cyan-500/30 text-cyan-200 font-bold text-[11px]"
                                  >
                                    {actionBusyRef === ord.order_ref ? '...' : 'Update & Notify'}
                                  </button>
                                </div>
                              )}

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
                                    Test Mode (Live CJ Blocked)
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={actionBusyRef === ord.order_ref}
                                    onClick={() => handleOrderAction(ord.order_ref, 'dispatch_cj')}
                                    className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold flex items-center gap-1.5 shadow-md shadow-cyan-500/20"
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
                                  <a
                                    href="https://cjdropshipping.com/buyer/order.html"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-3 py-1.5 rounded-lg bg-indigo-600/20 border border-indigo-500/40 text-indigo-300 hover:bg-indigo-600/30 font-semibold flex items-center gap-1.5"
                                    title="Open CJdropshipping Dropshipping Orders page to pay manually"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5 text-indigo-400" />
                                    <span>Open CJ to Pay</span>
                                  </a>
                                  {ord.cj_payment_status !== 'supplier_payment_confirmed' &&
                                    ord.cj_order_status !== 'PAID' &&
                                    ord.cj_order_status !== 'SHIPPED' &&
                                    ord.cj_order_status !== 'DELIVERED' && (
                                      <button
                                        type="button"
                                        disabled={actionBusyRef === ord.order_ref}
                                        onClick={() => handleOrderAction(ord.order_ref, 'sync_tracking')}
                                        className="px-3 py-1.5 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 font-semibold flex items-center gap-1.5"
                                        title="Check CJ to verify if manual payment has been processed"
                                      >
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                                        <span>Verify Manual Payment</span>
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
                        );
                      })}
                      {filteredOrders.length > ordersVisibleCount && (
                        <div className="pt-2 flex justify-center">
                          <button
                            type="button"
                            onClick={() => setOrdersVisibleCount((c) => c + 25)}
                            className="px-4 py-2 rounded-xl bg-slate-950 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-slate-200"
                          >
                            Load More Orders ({filteredOrders.length - ordersVisibleCount} remaining)
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
                  <h4 className="font-bold text-white flex items-center gap-2">
                    <Package className="w-4 h-4 text-cyan-400" />
                    <span>CJdropshipping Order Creation & Supplier Settlement Workflow</span>
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-slate-300">
                    <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800/80 space-y-1.5">
                      <p className="font-bold text-white">1. Paystack Verified Dispatch</p>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        Live Paystack orders automatically create orders in CJ with <span className="text-white font-mono">payType: 3</span>, valid CJ <span className="text-white font-mono">vid</span>, USD supplier cost, and <span className="text-white font-mono">countryCode</span>. Test Mode orders stay safely blocked from live supplier purchases.
                      </p>
                    </div>
                    <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800/80 space-y-1.5">
                      <p className="font-bold text-white">2. Option B Manual Supplier Payment</p>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        With <span className="text-white font-mono">payType: 3</span> active, Auggie Tech creates the unpaid CJ order without deducting your CJ Wallet. Pay manually via <span className="text-indigo-300 font-semibold">Open CJ to Pay</span> and click <span className="text-emerald-300 font-semibold">Verify Manual Payment</span> to sync status.
                      </p>
                    </div>
                    <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800/80 space-y-1.5">
                      <p className="font-bold text-white">3. Live Tracking & Alerts</p>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        CJ logistics webhooks push tracking numbers directly to <span className="text-white font-mono">/api/webhooks/cj</span>, triggering persistent Admin Alerts and tracking status updates without fabricated tracking numbers.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* PAYMENTS LEDGER TAB */}
            {activeTab === 'payments' && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Paystack Payment Transactions Ledger</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      All initialized, succeeded, failed, abandoned, and cancelled Paystack checkout attempts.
                    </p>
                  </div>
                  <input
                    type="search"
                    value={paymentSearchQuery}
                    onChange={(e) => {
                      setPaymentSearchQuery(e.target.value);
                      setPaymentsVisibleCount(25);
                    }}
                    placeholder="Search Paystack ref, order, email..."
                    className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 w-full sm:w-64"
                  />
                </div>

                {filteredPayments.length === 0 ? (
                  <p className="text-xs text-slate-400">No Paystack transactions match your filter.</p>
                ) : (
                  <div className="space-y-2.5">
                    {filteredPayments.slice(0, paymentsVisibleCount).map((tx) => (
                      <div
                        key={tx.payment_reference}
                        className="bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-cyan-400">{tx.payment_reference}</span>
                            {tx.order_ref && (
                              <span className="font-mono text-slate-300">Order: {tx.order_ref}</span>
                            )}
                            <span
                              className={`px-2 py-0.5 rounded border uppercase text-[10px] font-bold ${
                                tx.payment_status === 'paid'
                                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                  : tx.payment_status === 'failed'
                                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                                    : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                              }`}
                            >
                              {tx.payment_status}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-400 uppercase text-[10px]">
                              {tx.payment_mode}
                            </span>
                          </div>
                          <p className="text-slate-400">
                            {tx.email} {tx.channel ? `· ${tx.channel}` : ''}
                            {tx.gateway_response ? ` · ${tx.gateway_response}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          {tx.payment_status !== 'paid' && (
                            <button
                              type="button"
                              disabled={reconcilingPayRef === tx.payment_reference}
                              onClick={() => handleReconcilePayment(tx.payment_reference)}
                              className="px-2.5 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25 font-bold text-[11px]"
                            >
                              {reconcilingPayRef === tx.payment_reference ? 'Checking...' : 'Reconcile'}
                            </button>
                          )}
                          <div className="text-right font-mono">
                            <p className="text-white font-bold">
                              {tx.currency} {(Number(tx.amount_kobo || 0) / 100).toLocaleString()}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              {new Date(tx.paid_at || tx.updated_at).toLocaleString()}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))}
                    {filteredPayments.length > paymentsVisibleCount && (
                      <div className="pt-2 flex justify-center">
                        <button
                          type="button"
                          onClick={() => setPaymentsVisibleCount((c) => c + 25)}
                          className="px-4 py-2 rounded-xl bg-slate-950 border border-slate-700 hover:border-cyan-400 text-xs font-bold text-slate-200"
                        >
                          Load More Payments ({filteredPayments.length - paymentsVisibleCount} remaining)
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* ALERTS & EMAILS TAB */}
            {activeTab === 'alerts' && (
              <div className="space-y-5">
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-white">Persistent Store & Fulfillment Alerts</h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Real-time administrator alert feed for new paid orders, supplier balance needs, tracking updates, and errors.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={sendingTestEmail}
                        onClick={handleSendTestAdminEmail}
                        className="px-3.5 py-2 rounded-xl bg-cyan-500/15 border border-cyan-400/40 text-cyan-300 hover:bg-cyan-500/25 text-xs font-bold flex items-center gap-1.5"
                      >
                        {sendingTestEmail ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                        <span>Send Test Email to Admin</span>
                      </button>
                      {unreadAlertsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleMarkNotificationsRead(undefined, true)}
                          className="px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-slate-200 hover:text-white text-xs font-semibold flex items-center gap-1.5"
                        >
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Mark All Read</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {adminNotifications.length === 0 ? (
                    <p className="text-xs text-slate-400">No administrator alerts recorded yet.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {adminNotifications.map((alert) => (
                        <div
                          key={alert.id}
                          className={`rounded-xl p-3.5 border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            !alert.is_read
                              ? 'bg-cyan-950/25 border-cyan-500/40'
                              : 'bg-slate-950 border-slate-800 opacity-80'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              {!alert.is_read && (
                                <span className="px-1.5 py-0.5 rounded bg-cyan-500 text-slate-950 text-[10px] font-black uppercase">
                                  NEW
                                </span>
                              )}
                              <span
                                className={`font-bold ${
                                  alert.severity === 'error'
                                    ? 'text-rose-300'
                                    : alert.severity === 'warning'
                                      ? 'text-amber-300'
                                      : alert.severity === 'success'
                                        ? 'text-emerald-300'
                                        : 'text-white'
                                }`}
                              >
                                {alert.title}
                              </span>
                              <span className="text-[10px] text-slate-500 font-mono">
                                {new Date(alert.created_at).toLocaleString()}
                              </span>
                            </div>
                            <p className="text-slate-300">{alert.message}</p>
                          </div>
                          {!alert.is_read && (
                            <button
                              type="button"
                              onClick={() => handleMarkNotificationsRead(alert.id, false)}
                              className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-cyan-500/40 text-slate-300 hover:text-white font-semibold shrink-0"
                            >
                              Mark Read
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-white">Customer Email Notification Ledger</h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {integrations?.emailTestingMode
                          ? 'Resend testing sender (onboarding@resend.dev) is active: customer emails are safely paused & logged until your custom domain is verified.'
                          : 'Live customer email dispatch ledger across all order milestones.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      <span
                        className={`px-2.5 py-1 rounded-lg border ${
                          integrations?.emailConfigured && integrations?.emailFromAddress
                            ? integrations?.emailReadyForCustomers
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                              : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                            : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                        }`}
                      >
                        From: <strong>{integrations?.emailFromAddress || 'Not Set'}</strong>
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg border ${
                          integrations?.resendConnected === true
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                            : integrations?.resendKeyConfigured
                              ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                              : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                        }`}
                        title={integrations?.resendError || undefined}
                      >
                        Resend API:{' '}
                        {integrations?.resendConnected === true
                          ? 'Connected'
                          : integrations?.resendKeyConfigured
                            ? integrations?.resendDomainState === 'auth_failed'
                              ? 'Auth Failed'
                              : 'Connection Error'
                            : integrations?.emailProvider === 'smtp'
                              ? 'SMTP Active'
                              : 'Key Missing'}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg border ${
                          integrations?.resendDomainVerified
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                            : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                        }`}
                      >
                        Domain:{' '}
                        {integrations?.resendDomainVerified
                          ? `Verified (${integrations?.resendSenderDomain || 'Custom'})`
                          : integrations?.emailTestingMode
                            ? 'Testing Sender (onboarding@resend.dev)'
                            : integrations?.resendDomainState === 'pending'
                              ? `Pending DNS (${integrations?.resendDomainStatusRaw || 'pending'})`
                              : integrations?.resendDomainState === 'not_added'
                                ? 'Not Added in Resend'
                                : integrations?.resendDomainState === 'restricted_key'
                                  ? 'Send-Only Key (Verify in Resend)'
                                  : 'Unverified'}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg border ${
                          integrations?.supportEmailConfigured
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                            : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                        }`}
                      >
                        Support:{' '}
                        {integrations?.supportEmailConfigured
                          ? integrations.supportEmail
                          : integrations?.supportEmail
                            ? `${integrations.supportEmail} (Fallback — Set SUPPORT_EMAIL)`
                            : 'Set SUPPORT_EMAIL'}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg border ${
                          integrations?.emailTestRecipientConfigured
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                            : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                        }`}
                      >
                        Admin Alert Email:{' '}
                        {integrations?.emailTestRecipientConfigured
                          ? integrations.emailTestRecipient
                          : 'Set ADMIN_ALERT_EMAIL'}
                      </span>
                    </div>
                  </div>
                  {(integrations?.emailDomainWarning || integrations?.resendError) && (
                    <div
                      className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                        integrations?.resendConnected === false && integrations?.resendKeyConfigured
                          ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                          : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                      }`}
                    >
                      <AlertCircle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          integrations?.resendConnected === false && integrations?.resendKeyConfigured
                            ? 'text-rose-400'
                            : 'text-amber-400'
                        }`}
                      />
                      <span>{integrations.emailDomainWarning || integrations.resendError}</span>
                    </div>
                  )}
                  {notifications.length === 0 ? (
                    <p className="text-xs text-slate-400">No customer email events logged yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {notifications.slice(0, 30).map((n, idx) => (
                        <div
                          key={`${n.order_ref}-${n.event_type}-${idx}`}
                          className="flex flex-wrap items-center justify-between gap-2 bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="font-mono text-cyan-400 font-bold">{n.order_ref}</span>
                            <span className="text-white font-semibold">{n.event_type}</span>
                            <span className="text-slate-400">{n.recipient_email}</span>
                          </div>
                          <div className="flex items-center gap-3">
                            {n.error_message && (
                              <span className="text-[11px] text-slate-500 max-w-md truncate" title={n.error_message}>
                                {n.error_message}
                              </span>
                            )}
                            <span
                              className={`font-bold uppercase text-[10px] px-2 py-0.5 rounded border ${
                                n.status === 'sent'
                                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                  : n.status === 'failed'
                                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                                    : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                              }`}
                            >
                              {n.status}
                            </span>
                            {(n.status === 'failed' || n.status === 'skipped_not_configured') && (
                              <button
                                type="button"
                                disabled={retryingEmailKey === `${n.order_ref}:${n.event_type}`}
                                onClick={() => handleRetryOrderEmail(n.order_ref, n.event_type)}
                                className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25 font-bold text-[11px]"
                              >
                                {retryingEmailKey === `${n.order_ref}:${n.event_type}` ? 'Retrying...' : 'Retry'}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* AUTOMATION TAB */}
            {activeTab === 'automation' && (
              <div className="space-y-5">
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-white">Automation Engine &amp; Email Task Queue</h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {automationStats?.smtpConfigured
                          ? 'Live SMTP delivery is configured. Delivered emails are tracked separately from failed or retry-scheduled tasks.'
                          : 'SMTP is not configured on this server. Emails are captured in the simulated dev mailbox (NOT delivered to customers).'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loadingAutomation}
                      onClick={() => loadAutomationStats(adminToken)}
                      className="px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingAutomation ? 'animate-spin' : ''}`} />
                      <span>Refresh Automation</span>
                    </button>
                  </div>

                  {automationStats && (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                          <div className="text-slate-400 text-[11px]">Events Logged</div>
                          <div className="text-lg font-black text-white font-mono mt-0.5">{automationStats.totalEvents ?? 0}</div>
                        </div>
                        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                          <div className="text-slate-400 text-[11px]">Queued / Retry</div>
                          <div className="text-lg font-black text-sky-400 font-mono mt-0.5">{automationStats.totalQueued ?? 0}</div>
                        </div>
                        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                          <div className="text-slate-400 text-[11px]">SMTP Delivered</div>
                          <div className="text-lg font-black text-emerald-400 font-mono mt-0.5">{automationStats.successfullyDelivered ?? 0}</div>
                        </div>
                        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                          <div className="text-slate-400 text-[11px]">Simulated (Unsent)</div>
                          <div className="text-lg font-black text-amber-400 font-mono mt-0.5">{automationStats.simulatedTasks ?? 0}</div>
                        </div>
                        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                          <div className="text-slate-400 text-[11px]">Failed Tasks</div>
                          <div className="text-lg font-black text-rose-400 font-mono mt-0.5">{automationStats.failed ?? 0}</div>
                        </div>
                        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                          <div className="text-slate-400 text-[11px]">Storage Source</div>
                          <div className={`text-xs font-bold font-mono mt-2 ${automationStats.storageSource === 'supabase' ? 'text-emerald-400' : 'text-amber-400'}`}>
                            {automationStats.storageSource === 'supabase' ? 'Supabase' : 'Local Fallback'}
                          </div>
                        </div>
                      </div>

                      {automationStats.smtpSummary && (
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5 bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-[11px] font-mono text-slate-300">
                          <span>
                            Mode:{' '}
                            <strong className={automationStats.smtpConfigured ? 'text-emerald-400' : 'text-amber-400'}>
                              {automationStats.smtpConfigured ? 'SMTP Live' : 'Simulated (No Outbound Delivery)'}
                            </strong>
                          </span>
                          <span>Host: {automationStats.smtpSummary.host}</span>
                          <span>Port: {automationStats.smtpSummary.port}</span>
                          <span>From: {automationStats.smtpSummary.fromAddress}</span>
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                  <h3 className="text-sm font-bold text-white">Email Tasks ({automationStats?.recentTasks?.length ?? 0})</h3>
                  {!automationStats?.recentTasks?.length ? (
                    <p className="text-xs text-slate-400">No email tasks recorded yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {automationStats.recentTasks.map((task: any) => (
                        <div
                          key={task.id}
                          className="flex flex-wrap items-center justify-between gap-2 bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-cyan-400 font-bold">{task.order_ref || 'SYSTEM'}</span>
                              <span className="text-white font-semibold">{task.template_id}</span>
                              <span className="text-slate-400 truncate">{task.recipient}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              Attempts: {task.attempt_count}/{task.max_attempts}
                              {task.last_error ? ` · Error: ${task.last_error}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`font-bold uppercase text-[10px] px-2 py-0.5 rounded border ${
                                task.status === 'sent'
                                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                  : task.status === 'failed'
                                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                                    : task.status === 'simulated'
                                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                                      : 'bg-sky-500/10 border-sky-500/30 text-sky-300'
                              }`}
                            >
                              {task.status === 'simulated' ? 'simulated (not sent)' : task.status}
                            </span>
                            {task.status !== 'sent' && (
                              <button
                                type="button"
                                disabled={retryingTaskId === task.id}
                                onClick={() => handleRetryAutomationTask(task.id)}
                                className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25 font-bold text-[11px] disabled:opacity-50"
                              >
                                {retryingTaskId === task.id ? 'Retrying...' : 'Retry'}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                    <h3 className="text-sm font-bold text-white">Automation Activity Logs ({automationStats?.recentLogs?.length ?? 0})</h3>
                    {!automationStats?.recentLogs?.length ? (
                      <p className="text-xs text-slate-400">No automation activity logged yet.</p>
                    ) : (
                      <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                        {automationStats.recentLogs.map((log: any) => (
                          <div
                            key={log.id}
                            className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs space-y-0.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono font-bold text-slate-200">{log.event_type}</span>
                              <span
                                className={`text-[10px] font-bold uppercase ${
                                  log.status === 'error'
                                    ? 'text-rose-400'
                                    : log.status === 'warning'
                                      ? 'text-amber-400'
                                      : 'text-emerald-400'
                                }`}
                              >
                                {log.status}
                              </span>
                            </div>
                            <p className="text-slate-300 leading-relaxed">{log.description}</p>
                            <div className="text-[10px] text-slate-500 font-mono">
                              {log.order_ref ? `${log.order_ref} · ` : ''}
                              {new Date(log.created_at).toLocaleString()}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                    <h3 className="text-sm font-bold text-white">Dev Mailbox &amp; Sent Previews ({automationStats?.recentMailbox?.length ?? 0})</h3>
                    {!automationStats?.recentMailbox?.length ? (
                      <p className="text-xs text-slate-400">No mailbox records stored yet.</p>
                    ) : (
                      <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                        {automationStats.recentMailbox.map((mail: any) => (
                          <div
                            key={mail.id}
                            className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold text-white truncate">{mail.subject}</span>
                              <span
                                className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded border shrink-0 ${
                                  mail.status === 'smtp_sent'
                                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                    : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                                }`}
                              >
                                {mail.status === 'smtp_sent' ? 'SMTP Sent' : 'Simulated — Not Delivered'}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-slate-400">
                              To: {mail.recipient} {mail.order_ref ? `· ${mail.order_ref}` : ''}
                            </div>
                            {mail.text_content && (
                              <pre className="mt-1 p-2 rounded-lg bg-slate-900 text-[10px] text-slate-300 whitespace-pre-wrap max-h-28 overflow-y-auto font-mono">
                                {mail.text_content}
                              </pre>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* PRICING TAB */}
            {activeTab === 'pricing' && pricingDraft && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <form
                  onSubmit={handleSavePricing}
                  className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-white">Customer Selling Price, Live FX & Paystack Fees</h3>
                      <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                        Storefront display price is USD ($89.00). Paystack settles in NGN using the explicit fixed NGN amount confirmed below. Supplier cost updates never overwrite your selling price.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={refreshingFx}
                      onClick={() => handleRefreshLiveFx(true)}
                      className="px-3 py-2 rounded-xl bg-cyan-500/15 border border-cyan-400/40 text-cyan-300 hover:bg-cyan-500/25 text-xs font-bold flex items-center gap-1.5 shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshingFx ? 'animate-spin' : ''}`} />
                      <span>{refreshingFx ? 'Syncing FX...' : 'Sync Live FX'}</span>
                    </button>
                  </div>

                  {!pricingDraft.ngnChargeConfirmed && (
                    <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-xs leading-relaxed flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                        <div>
                          <p className="font-semibold text-amber-300">Confirmation Required: Final NGN Charge Amount</p>
                          <p className="mt-0.5 text-amber-200/90">
                            No NGN amount has been assumed automatically for the {formatUsd(displayUsd)} USD product. Enter your desired fixed NGN amount below, check &ldquo;Confirm NGN payment amount for live Paystack checkout&rdquo;, and save (or click Confirm NGN Checkout) to activate Paystack NGN checkout.
                          </p>
                        </div>
                      </div>
                      {pricingDraft.ngnPaymentAmount > 0 && (
                        <button
                          type="button"
                          disabled={confirmingNgn}
                          onClick={handleConfirmNgnPrice}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs shrink-0 inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {confirmingNgn ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5" />
                          )}
                          <span>Confirm {formatNgn(pricingDraft.ngnPaymentAmount)}</span>
                        </button>
                      )}
                    </div>
                  )}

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
                        placeholder="89.00"
                        value={pricingDraft.displayPriceUsd ?? ''}
                        onChange={(e) => {
                          const val = e.target.value === '' ? 0 : Number(e.target.value);
                          const autoNgn =
                            pricingDraft.autoSyncNgnFromFx && val > 0 && ngnRate > 0
                              ? roundNgnCustomerPrice(val * ngnRate)
                              : pricingDraft.ngnPaymentAmount;
                          const updatedCurrencies = pricingDraft.currencies.map((c) => {
                            if (c.code === 'USD') return { ...c, customSellingPrice: val > 0 ? val : null };
                            if (c.code === 'NGN' && pricingDraft.autoSyncNgnFromFx && val > 0) {
                              return { ...c, customSellingPrice: autoNgn };
                            }
                            return c;
                          });
                          const ngnChanged = Math.round(autoNgn) !== Math.round(pricingDraft.ngnPaymentAmount || 0);
                          setPricingDraft({
                            ...pricingDraft,
                            displayPriceUsd: val,
                            baseSellingPriceUsd: val > 0 ? val : null,
                            ngnPaymentAmount: autoNgn,
                            ngnChargeConfirmed: ngnChanged ? false : pricingDraft.ngnChargeConfirmed,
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
                        placeholder="133.86"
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
                        min="0"
                        placeholder="Enter fixed NGN"
                        value={pricingDraft.ngnPaymentAmount || ''}
                        onChange={(e) => {
                          const val = e.target.value === '' ? 0 : Number(e.target.value);
                          const updatedCurrencies = pricingDraft.currencies.map((c) =>
                            c.code === 'NGN' ? { ...c, customSellingPrice: val > 0 ? val : null } : c
                          );
                          setPricingDraft({
                            ...pricingDraft,
                            ngnPaymentAmount: val,
                            ngnChargeConfirmed: val > 0 ? Boolean(pricingDraft.ngnChargeConfirmed) : false,
                            currencies: updatedCurrencies,
                          });
                        }}
                        className="w-full bg-slate-950 border border-emerald-500/40 rounded-xl px-3.5 py-2.5 text-white text-sm font-mono focus:outline-none focus:border-emerald-400"
                      />
                      <label className="inline-flex items-start gap-1.5 mt-2 text-[11px] text-emerald-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(pricingDraft.ngnChargeConfirmed && pricingDraft.ngnPaymentAmount > 0)}
                          disabled={!pricingDraft.ngnPaymentAmount || pricingDraft.ngnPaymentAmount <= 0}
                          onChange={(e) =>
                            setPricingDraft({
                              ...pricingDraft,
                              ngnChargeConfirmed: e.target.checked,
                            })
                          }
                          className="accent-emerald-400 mt-0.5 shrink-0"
                        />
                        <span>Confirm NGN payment amount for live Paystack checkout</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 mt-1.5 text-[10px] text-slate-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(pricingDraft.autoSyncNgnFromFx)}
                          onChange={(e) =>
                            setPricingDraft({
                              ...pricingDraft,
                              autoSyncNgnFromFx: e.target.checked,
                            })
                          }
                          className="accent-cyan-400"
                        />
                        <span>Auto-round NGN from live FX rate</span>
                      </label>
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
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <p className="text-xs font-bold text-slate-300">
                        Exchange Rate Reference (for NGN-to-USD Profit Estimate & Shipping Conversion)
                      </p>
                      <span className="text-[10px] font-mono text-slate-400">
                        Source: <strong className="text-cyan-300">{pricingDraft.fxSource || 'fallback'}</strong>
                        {pricingDraft.fxLastSyncedAt
                          ? ` · ${new Date(pricingDraft.fxLastSyncedAt).toLocaleString()}`
                          : ''}
                      </span>
                    </div>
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
                                  ngnChargeConfirmed:
                                    cur.code === 'NGN'
                                      ? val !== null && val > 0
                                        ? Boolean(pricingDraft.ngnChargeConfirmed)
                                        : false
                                      : pricingDraft.ngnChargeConfirmed,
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

                  {/* Paystack Fees, FX Spread & Operating Expense */}
                  <div className="space-y-3 pt-3 border-t border-slate-800">
                    <p className="text-xs font-bold text-slate-300">
                      Paystack Processing Fees, Settlement Spread & Operating Expenses
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          NG Local Fee (%)
                        </label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={pricingDraft.paystackLocalFeePercent ?? 1.5}
                          onChange={(e) =>
                            setPricingDraft({
                              ...pricingDraft,
                              paystackLocalFeePercent: Number(e.target.value),
                              paymentFeePercent: Number(e.target.value),
                            })
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          NG Fixed Fee (₦)
                        </label>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={pricingDraft.paystackLocalFeeFixedNgn ?? 100}
                          onChange={(e) =>
                            setPricingDraft({
                              ...pricingDraft,
                              paystackLocalFeeFixedNgn: Number(e.target.value),
                            })
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          NG Fee Cap (₦)
                        </label>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={pricingDraft.paystackLocalFeeCapNgn ?? 2000}
                          onChange={(e) =>
                            setPricingDraft({
                              ...pricingDraft,
                              paystackLocalFeeCapNgn: Number(e.target.value),
                            })
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Waiver Under (₦)
                        </label>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={pricingDraft.paystackLocalFeeWaiverThresholdNgn ?? 2500}
                          onChange={(e) =>
                            setPricingDraft({
                              ...pricingDraft,
                              paystackLocalFeeWaiverThresholdNgn: Number(e.target.value),
                            })
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Intl Card Fee (%)
                        </label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={pricingDraft.paystackIntlFeePercent ?? 3.9}
                          onChange={(e) =>
                            setPricingDraft({
                              ...pricingDraft,
                              paystackIntlFeePercent: Number(e.target.value),
                            })
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Intl Fixed Fee (₦)
                        </label>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={pricingDraft.paystackIntlFeeFixedNgn ?? 100}
                          onChange={(e) =>
                            setPricingDraft({
                              ...pricingDraft,
                              paystackIntlFeeFixedNgn: Number(e.target.value),
                            })
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          FX Settlement Spread (%)
                        </label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={pricingDraft.fxConversionFeePercent ?? 0}
                          onChange={(e) =>
                            setPricingDraft({
                              ...pricingDraft,
                              fxConversionFeePercent: Number(e.target.value),
                            })
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Other Expense ($ USD)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={pricingDraft.otherBusinessExpenseUsd ?? 0}
                          onChange={(e) =>
                            setPricingDraft({
                              ...pricingDraft,
                              otherBusinessExpenseUsd: Number(e.target.value),
                            })
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Other Business Expense Label
                      </label>
                      <input
                        type="text"
                        maxLength={80}
                        value={pricingDraft.otherBusinessExpenseLabel ?? 'Ads, Packaging & Ops'}
                        onChange={(e) =>
                          setPricingDraft({
                            ...pricingDraft,
                            otherBusinessExpenseLabel: e.target.value,
                          })
                        }
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs"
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
                    <div className="flex justify-between text-slate-300 gap-2">
                      <span>Paystack Payment (NGN):</span>
                      <span
                        className={
                          sellingNgn > 0 && pricingDraft.ngnChargeConfirmed
                            ? 'text-emerald-300 font-semibold'
                            : 'text-amber-300 font-semibold'
                        }
                      >
                        {sellingNgn > 0
                          ? `${formatNgn(sellingNgn)} NGN ${pricingDraft.ngnChargeConfirmed ? '(Confirmed)' : '(Unconfirmed)'}`
                          : 'Not Set'}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-300">
                      <span>Paystack NGN (USD @ ₦{ngnRate.toLocaleString('en-US', { maximumFractionDigits: 2 })}):</span>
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
                    <div className="flex justify-between text-rose-300 gap-2">
                      <span className="truncate" title={profitBreakdown?.paystackFeeRuleLabel}>
                        − Paystack Fee ({profitBreakdown?.paystackFeeRuleLabel || 'NGN'}):
                      </span>
                      <span className="shrink-0">
                        ₦{paystackFeeNgn.toLocaleString()} (${paystackFeeUsd.toFixed(2)})
                      </span>
                    </div>
                    {fxConversionCostUsd > 0 && (
                      <div className="flex justify-between text-rose-300">
                        <span>− FX Settlement Spread ({pricingDraft.fxConversionFeePercent || 0}%):</span>
                        <span>${fxConversionCostUsd.toFixed(2)}</span>
                      </div>
                    )}
                    {otherExpenseUsd > 0 && (
                      <div className="flex justify-between text-rose-300">
                        <span>− {pricingDraft.otherBusinessExpenseLabel || 'Other Expenses'}:</span>
                        <span>${otherExpenseUsd.toFixed(2)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-black pt-3 border-t border-slate-800">
                      <span className="text-slate-200">Estimated Net Profit:</span>
                      <span className={netProfitUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        {grossRevenueUsd > 0
                          ? `$${netProfitUsd.toFixed(2)} (${formatNgn(netProfitNgn)} · ${marginPct.toFixed(1)}%)`
                          : 'Set Selling Price'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* PRODUCT TAB */}
            {activeTab === 'product' && (
              <div className="space-y-5">
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-white">Safe Non-Purchasing CJdropshipping Verification</h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Tests live <span className="font-mono text-slate-200">CJ_API_KEY</span> authentication, SKU{' '}
                        <span className="font-mono text-cyan-300">{integrations?.cjProductSku || 'CJYD379785801AZ'}</span>{' '}
                        lookup, stock, shipping quotes, wallet balance, and dry-run order payload without creating any order or spending funds.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={runningCjVerify}
                      onClick={handleRunSafeCjVerify}
                      className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-2 shrink-0"
                    >
                      {runningCjVerify ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>Run Safe CJ Verification</span>
                    </button>
                  </div>

                  {cjVerifyReport && (
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                        <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                          SKU: {cjVerifyReport.config?.cjProductSku} (
                          {cjVerifyReport.config?.matchesExpectedSku ? 'Matches CJYD379785801AZ' : 'Custom SKU'})
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-cyan-300">
                          payType: {cjVerifyReport.config?.cjPayType} (Option B Manual)
                        </span>
                        <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                          Orders Placed: 0 · Funds Spent: $0.00
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {[
                          { label: '1. CJ Authentication', item: cjVerifyReport.checks?.authentication },
                          { label: '2. Product & Variants', item: cjVerifyReport.checks?.productLookup },
                          { label: '3. Nigeria Shipping Quote', item: cjVerifyReport.checks?.freightNigeria },
                          { label: '4. Intl Shipping Quote', item: cjVerifyReport.checks?.freightInternational },
                          { label: '5. Wallet Read-Only', item: cjVerifyReport.checks?.walletReadOnly },
                          { label: '6. Order Payload Dry-Run', item: cjVerifyReport.checks?.orderSubmissionDryRun },
                        ].map((row) => (
                          <div
                            key={row.label}
                            className={`p-3 rounded-lg border ${
                              row.item?.ok
                                ? 'bg-emerald-500/5 border-emerald-500/30'
                                : 'bg-rose-500/5 border-rose-500/30'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="font-bold text-white">{row.label}</span>
                              <span
                                className={`text-[10px] font-mono font-bold uppercase ${
                                  row.item?.ok ? 'text-emerald-300' : 'text-rose-300'
                                }`}
                              >
                                {row.item?.ok ? 'PASS' : 'FAIL'}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-300 leading-snug">{row.item?.message}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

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
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    const img = e.currentTarget;
                                    if (!img.dataset.fallbackApplied) {
                                      img.dataset.fallbackApplied = '1';
                                      img.src = '/images/cjyd_main.jpg';
                                    }
                                  }}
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
              </div>
            )}
          </div>
        )}
      </div>

      {/* ORDER DETAIL MODAL */}
      {selectedOrderModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto flex items-start sm:items-center justify-center p-3 sm:p-6">
          <div
            className="fixed inset-0 bg-slate-950/85 backdrop-blur-sm"
            onClick={() => setSelectedOrderModal(null)}
          />
          <div className="relative bg-slate-900 border border-cyan-500/40 rounded-2xl sm:rounded-3xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-4 sm:p-6 shadow-2xl z-10 space-y-5 text-xs my-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div>
                <span className="text-[10px] font-mono text-cyan-400 font-bold uppercase tracking-wider">
                  Order Inspection
                </span>
                <h3 className="text-lg font-black text-white font-mono">
                  {selectedOrderModal.order_ref}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrderModal(null)}
                className="p-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-1.5">
                <p className="text-cyan-400 font-bold uppercase tracking-wider text-[10px]">
                  Customer & Shipping
                </p>
                <p className="text-white font-bold">{selectedOrderModal.customer_name}</p>
                <p className="text-slate-300">{selectedOrderModal.email}</p>
                <p className="text-slate-300 font-mono">{selectedOrderModal.phone}</p>
                <p className="text-slate-400 pt-1">
                  {selectedOrderModal.address}, {selectedOrderModal.city}, {selectedOrderModal.state},{' '}
                  {selectedOrderModal.country} ({selectedOrderModal.country_code || 'NG'}){' '}
                  {selectedOrderModal.postal_code}
                </p>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-1.5 font-mono">
                <p className="text-cyan-400 font-bold uppercase tracking-wider text-[10px]">
                  Payment & Pricing Split
                </p>
                <p className="text-slate-300">
                  USD Display:{' '}
                  <span className="text-white font-bold">
                    ${((selectedOrderModal.usd_display_price || 89.0) * (selectedOrderModal.quantity || 1)).toFixed(2)}
                  </span>{' '}
                  <span className="text-slate-500 line-through">
                    ${((selectedOrderModal.original_usd_price || 133.86) * (selectedOrderModal.quantity || 1)).toFixed(2)}
                  </span>
                </p>
                <p className="text-slate-300">
                  Paystack Total:{' '}
                  <span className="text-emerald-300 font-bold">
                    {selectedOrderModal.currency} {Number(selectedOrderModal.total_amount).toLocaleString()}
                  </span>
                </p>
                <p className="text-slate-400">Mode: {(selectedOrderModal.payment_mode || 'test').toUpperCase()}</p>
                <p className="text-slate-400">Ref: {selectedOrderModal.payment_reference || 'N/A'}</p>
                <p className="text-slate-400">
                  Paid At:{' '}
                  {selectedOrderModal.paid_at
                    ? new Date(selectedOrderModal.paid_at).toLocaleString()
                    : 'Not verified'}
                </p>
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-1.5 font-mono">
              <p className="text-cyan-400 font-bold uppercase tracking-wider text-[10px]">
                CJdropshipping Supplier Fulfilment & Settlement
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-300">
                <p>CJ Product ID: <span className="text-white">{selectedOrderModal.cj_product_id || 'Auto'}</span></p>
                <p>Variant VID: <span className="text-white">{selectedOrderModal.variant_id || 'Pending'}</span></p>
                <p>SKU: <span className="text-white">{selectedOrderModal.variant_sku || 'N/A'}</span></p>
                <p>CJ Order ID: <span className="text-cyan-300">{selectedOrderModal.cj_order_id || 'Not Dispatched'}</span></p>
                <p>Supplier Product Cost: <span className="text-white">${Number(selectedOrderModal.supplier_cost_usd || 0).toFixed(2)} USD × {selectedOrderModal.quantity}</span></p>
                <p>Supplier Shipping Cost: <span className="text-white">${Number(selectedOrderModal.supplier_shipping_cost_usd || 0).toFixed(2)} USD</span></p>
                <p>Total Supplier Due: <span className="text-amber-300 font-bold">${getOrderSupplierDueUsd(selectedOrderModal).toFixed(2)} USD</span></p>
                <p>Supplier Payment Status: <span className="text-white">{getSupplierStatusMeta(selectedOrderModal).label}</span></p>
                <p>Carrier: <span className="text-white">{selectedOrderModal.logistic_name || selectedOrderModal.shipping_method || 'N/A'}</span></p>
                <p>Tracking #: <span className="text-cyan-300">{selectedOrderModal.tracking_number || 'Not Assigned'}</span></p>
              </div>
              {(selectedOrderModal.cj_payment_error || selectedOrderModal.cj_dispatch_error) && (
                <p className="text-amber-300 pt-2">
                  Note: {selectedOrderModal.cj_payment_error || selectedOrderModal.cj_dispatch_error}
                </p>
              )}
            </div>

            {/* Order Status & Customer Email Controls */}
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-cyan-400 font-bold uppercase tracking-wider text-[10px]">
                  Order Status &amp; Customer Email Notifications
                </p>
                <span className="text-[11px] font-mono text-slate-400">
                  Current: <strong className="text-white uppercase">{selectedOrderModal.status}</strong>
                </span>
              </div>

              {selectedOrderModal.payment_status === 'paid' ? (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] text-slate-400 mb-1">New Order Status</label>
                    <select
                      value={modalStatusDraft}
                      onChange={(e) => setModalStatusDraft(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-cyan-400"
                    >
                      <option value="confirmed">Confirmed</option>
                      <option value="processing">Processing</option>
                      <option value="shipped">Shipped</option>
                      <option value="delivered">Delivered</option>
                      <option value="cancelled">Issue / Cancelled</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] text-slate-400 mb-1">Courier (Optional)</label>
                    <input
                      type="text"
                      value={modalCourierInput}
                      onChange={(e) => setModalCourierInput(e.target.value)}
                      placeholder="e.g. DHL Express"
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] text-slate-400 mb-1">Tracking # (Optional)</label>
                    <input
                      type="text"
                      value={modalTrackingInput}
                      onChange={(e) => setModalTrackingInput(e.target.value)}
                      placeholder="Real tracking code"
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <button
                      type="button"
                      disabled={actionBusyRef === selectedOrderModal.order_ref}
                      onClick={() =>
                        handleUpdateOrderStatus(
                          selectedOrderModal.order_ref,
                          modalStatusDraft,
                          modalTrackingInput,
                          modalCourierInput
                        )
                      }
                      className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-bold text-xs flex items-center justify-center gap-1.5"
                    >
                      {actionBusyRef === selectedOrderModal.order_ref ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Mail className="w-3.5 h-3.5" />
                      )}
                      <span>Save &amp; Notify</span>
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-amber-300">
                  Customer order lifecycle emails can only advance after Paystack payment verification succeeds.
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-800/80">
                {getOrderMilestoneEmails(selectedOrderModal).map((m) => {
                  const isRetrying =
                    retryingEmailKey === `${selectedOrderModal.order_ref}:${m.eventType}`;
                  return (
                    <div
                      key={m.eventType}
                      className="flex items-center justify-between gap-2 bg-slate-900/80 border border-slate-800 rounded-xl px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-white font-semibold truncate">{m.label}</p>
                        <p className="text-[10px] text-slate-400 truncate" title={m.errorMessage || undefined}>
                          {m.status === 'sent' && m.sentAt
                            ? `Sent ${new Date(m.sentAt).toLocaleString()}`
                            : m.errorMessage
                              ? m.errorMessage
                              : 'Not triggered yet'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                            m.status === 'sent'
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                              : m.status === 'failed'
                                ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                                : m.status === 'skipped_not_configured'
                                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                                  : 'bg-slate-950 border-slate-800 text-slate-500'
                          }`}
                        >
                          {m.status === 'skipped_not_configured' ? 'Paused' : m.status}
                        </span>
                        {(m.status === 'failed' || m.status === 'skipped_not_configured') &&
                          m.eligible && (
                            <button
                              type="button"
                              disabled={isRetrying}
                              onClick={() =>
                                handleRetryOrderEmail(selectedOrderModal.order_ref, m.eventType)
                              }
                              className="px-2 py-0.5 rounded bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/30 text-[10px] font-bold"
                            >
                              {isRetrying ? '...' : 'Retry'}
                            </button>
                          )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
