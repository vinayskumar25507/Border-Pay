import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Camera,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  Fingerprint,
  Globe,
  HeartHandshake,
  Landmark,
  Lock,
  Moon,
  Plane,
  QrCode,
  RefreshCw,
  Shield,
  Sun,
  Unlock,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import QrScannerModal from './components/QrScannerModal';
import { CURRENCIES, DESTINATIONS, formatMoney } from './data/destinations';
import {
  buildLockedQuote,
  fetchMidMarketRate,
  selectPaymentMethod,
} from './services/fxService';
import {
  confirmServerPayment,
  ensureBackendSession,
  fetchBackendWallet,
  lockServerQuote,
  syncServerVouchers,
  updateServerControls,
} from './services/apiClient';
import {
  createInitialState,
  generateSignedVoucher,
  getDestination,
  getTodaySpend,
  getTripStats,
  loadState,
  saveState,
  validatePayment,
} from './services/ledgerService';

const CATEGORIES = ['Food', 'Transport', 'Shopping', 'Activities', 'Other'];

export default function App() {
  const [state, setState] = useState(() => loadState());
  const [activeTab, setActiveTab] = useState('pay'); // 'pay' | 'trip' | 'safety' | 'receipts'
  const [toast, setToast] = useState(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);

  // Payment & 60s Rate-Lock Checkout State
  const [customMerchant, setCustomMerchant] = useState('');
  const [customAmount, setCustomAmount] = useState('');
  const [customCategory, setCustomCategory] = useState('Food');
  const [customAcceptsUPI, setCustomAcceptsUPI] = useState(true);
  const [customAcceptsCard, setCustomAcceptsCard] = useState(true);

  const [checkoutMerchant, setCheckoutMerchant] = useState(null);
  const [activeQuote, setActiveQuote] = useState(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [pinInput, setPinInput] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [atmNotice, setAtmNotice] = useState(null);
  const [offlineTopUpAmt, setOfflineTopUpAmt] = useState('');

  // Bootstrap backend session & hydrate wallet/transactions from SQLite if available
  useEffect(() => {
    let active = true;
    async function initBackend() {
      const session = await ensureBackendSession(state.homeCurrency);
      if (!active || !session) return;
      setBackendOnline(true);

      const remote = await fetchBackendWallet();
      if (!active || !remote?.wallet) return;

      setState((prev) => {
        const mappedTxs = Array.isArray(remote.transactions)
          ? remote.transactions.map((row) => ({
              id: row.id,
              type: row.type,
              merchant: row.merchant,
              category: row.category,
              merchantAmount: row.merchant_amount,
              merchantCurrency: row.merchant_currency,
              totalHomeDebit: row.total_home_debit,
              homeCurrency: row.home_currency,
              midMarketRate: row.mid_market_rate,
              feeHome: row.fee_home,
              savedVsBank: row.saved_vs_bank,
              methodLabel: row.method_label,
              providerRef: row.provider_ref,
              voucher: row.voucher_id
                ? { voucherId: row.voucher_id, status: row.voucher_status || 'SYNCED' }
                : null,
              timestamp: row.created_at,
            }))
          : prev.transactions;

        return {
          ...prev,
          homeCurrency: remote.user?.home_currency || prev.homeCurrency,
          balance: typeof remote.wallet.balance === 'number' ? remote.wallet.balance : prev.balance,
          isFrozen: Boolean(remote.wallet.is_frozen),
          intlActivated: Boolean(remote.wallet.intl_enabled),
          cardLast4: remote.wallet.card_last4 || prev.cardLast4,
          limits: {
            ...prev.limits,
            dailyLimit: remote.wallet.daily_limit ?? prev.limits.dailyLimit,
            perTxLimit: remote.wallet.per_tx_limit ?? prev.limits.perTxLimit,
          },
          trip: {
            ...prev.trip,
            budget: remote.wallet.trip_budget ?? prev.trip.budget,
          },
          transactions: mappedTxs.length > 0 ? mappedTxs : prev.transactions,
        };
      });
    }
    initBackend();
    return () => {
      active = false;
    };
  }, []);

  // Persist state & sync dark class on <html>
  useEffect(() => {
    saveState(state);
    const root = document.documentElement;
    if (state.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state]);

  // Auto-dismiss toast
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // 60-second quote countdown timer
  useEffect(() => {
    if (!activeQuote) return;
    const updateTimer = () => {
      const rem = Math.max(0, Math.ceil((activeQuote.expiresAt - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    updateTimer();
    const interval = setInterval(updateTimer, 500);
    return () => clearInterval(interval);
  }, [activeQuote]);

  const destination = useMemo(() => getDestination(state), [state]);
  const tripStats = useMemo(() => getTripStats(state), [state]);
  const todaySpend = useMemo(() => getTodaySpend(state.transactions), [state.transactions]);

  const categoryBreakdown = useMemo(() => {
    const totals = {};
    let totalSpent = 0;

    for (const tx of state.transactions) {
      if (tx.type !== 'PAYMENT') continue;
      const cat = tx.category || 'Other';
      const amt = Number(tx.totalHomeDebit) || 0;
      totals[cat] = (totals[cat] || 0) + amt;
      totalSpent += amt;
    }

    return Object.entries(totals)
      .map(([category, amount]) => ({
        category,
        amount,
        percent: totalSpent > 0 ? Math.round((amount / totalSpent) * 100) : 0,
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [state.transactions]);

  const showToast = (msg, type = 'success') => setToast({ msg, type });

  const buildUpiIntentUrl = (item, quote) => {
    if (!item?.upiId) return null;
    const amt = quote ? quote.merchantAmount : item.amount;
    const params = new URLSearchParams({
      pa: item.upiId,
      pn: item.merchant || 'Merchant',
      am: String(amt),
      cu: quote?.merchantCurrency || item.currency || 'INR',
    });
    return `upi://pay?${params.toString()}`;
  };

  // Start a payment quote (from sample QR, camera/parsed QR, or custom bill)
  const initiatePayment = async (item) => {
    setCheckoutError('');
    setPinInput('');
    setAtmNotice(null);

    const routing = selectPaymentMethod({
      homeCurrency: state.homeCurrency,
      acceptsUPI: item.acceptsUPI,
      acceptsCard: item.acceptsCard,
      isOffline: state.isOfflineMode,
    });

    if (!routing.canPayDirectly) {
      setAtmNotice({
        merchant: item.merchant,
        amount: item.amount,
        currency: item.currency,
        reason: routing.reason,
      });
      return;
    }

    setCheckoutMerchant(item);
    setQuoteLoading(true);

    // Try server-locked 60s quote first
    if (!state.isOfflineMode) {
      const serverRes = await lockServerQuote({
        merchantName: item.merchant,
        merchantAmount: Number(item.amount),
        merchantCurrency: item.currency,
        acceptsUPI: item.acceptsUPI,
        acceptsCard: item.acceptsCard,
      });

      if (serverRes?.quote && !serverRes.error) {
        const q = serverRes.quote;
        setBackendOnline(true);
        setActiveQuote({
          id: q.id,
          merchantAmount: q.merchant_amount,
          merchantCurrency: q.merchant_currency,
          homeCurrency: q.home_currency,
          midMarketRate: q.mid_market_rate,
          feePercent: q.fee_percent,
          feeHome: q.fee_home,
          totalHomeDebit: q.total_home_debit,
          savedVsBank: q.saved_vs_bank,
          expiresAt: q.expires_at,
          serverBacked: true,
          routing: {
            ...routing,
            method: q.method,
            label: q.method_label,
          },
        });
        setQuoteLoading(false);
        return;
      }
    }

    // Fallback to client-side rate fetch + lock
    const fx = await fetchMidMarketRate(
      item.currency,
      state.homeCurrency,
      state.isOfflineMode
    );

    const quote = buildLockedQuote({
      merchantAmount: Number(item.amount),
      merchantCurrency: item.currency,
      homeCurrency: state.homeCurrency,
      midMarketRate: fx.rate,
      rateSource: fx.source,
      routing,
    });

    setActiveQuote({ ...quote, serverBacked: false });
    setQuoteLoading(false);
  };

  const handleConfirmPayment = async (useBiometric = false) => {
    if (!activeQuote || !checkoutMerchant) return;

    const needsAuth =
      useBiometric || activeQuote.totalHomeDebit >= state.limits.biometricThreshold;

    if (!useBiometric && needsAuth && pinInput !== state.pin) {
      setCheckoutError(`Enter PIN (${state.pin}) or tap Biometric Approve.`);
      return;
    }

    const check = validatePayment(state, activeQuote);
    if (!check.ok) {
      setCheckoutError(check.error);
      return;
    }

    const isOfflineTx = state.isOfflineMode;
    let providerRef = null;

    if (!isOfflineTx && activeQuote.serverBacked && activeQuote.id) {
      const serverPay = await confirmServerPayment({
        quoteId: activeQuote.id,
        pin: pinInput || state.pin,
        biometricApproved: useBiometric || !needsAuth,
        category: checkoutMerchant.category || 'Other',
      });
      if (serverPay?.error) {
        setCheckoutError(serverPay.error);
        return;
      }
      if (serverPay?.settlement?.providerRef) {
        providerRef = serverPay.settlement.providerRef;
      }
    }

    const voucher = isOfflineTx
      ? generateSignedVoucher(activeQuote, checkoutMerchant.merchant)
      : null;

    const newTx = {
      id: `TX-${Date.now().toString(36).toUpperCase()}`,
      type: 'PAYMENT',
      merchant: checkoutMerchant.merchant,
      upiId: checkoutMerchant.upiId || null,
      category: checkoutMerchant.category || 'Other',
      merchantAmount: activeQuote.merchantAmount,
      merchantCurrency: activeQuote.merchantCurrency,
      totalHomeDebit: activeQuote.totalHomeDebit,
      homeCurrency: activeQuote.homeCurrency,
      midMarketRate: activeQuote.midMarketRate,
      feeHome: activeQuote.feeHome,
      savedVsBank: activeQuote.savedVsBank,
      methodLabel: activeQuote.routing.label,
      providerRef,
      isOffline: isOfflineTx,
      voucher,
      timestamp: Date.now(),
    };

    setState((prev) => ({
      ...prev,
      balance: isOfflineTx ? prev.balance : prev.balance - activeQuote.totalHomeDebit,
      offlineWallet: isOfflineTx
        ? {
            ...prev.offlineWallet,
            lockedBalance: prev.offlineWallet.lockedBalance - activeQuote.totalHomeDebit,
            pendingVouchers: [voucher, ...prev.offlineWallet.pendingVouchers],
          }
        : prev.offlineWallet,
      transactions: [newTx, ...prev.transactions],
    }));

    setActiveQuote(null);
    setCheckoutMerchant(null);
    showToast(
      isOfflineTx
        ? `Paid offline via signed voucher (${voucher.voucherId})`
        : `Paid ${formatMoney(newTx.merchantAmount, newTx.merchantCurrency)} (${formatMoney(newTx.totalHomeDebit, newTx.homeCurrency)})`
    );
  };

  const handleHomeCurrencyChange = async (newCurrency) => {
    const fresh = createInitialState(newCurrency, state.trip.destinationId);
    setState((prev) => ({
      ...fresh,
      theme: prev.theme,
    }));
    setActiveQuote(null);
    setCheckoutMerchant(null);
    await updateServerControls({ homeCurrency: newCurrency });
    showToast(`Switched home currency to ${newCurrency}`);
  };

  const handleDestinationChange = (destId) => {
    setState((prev) => ({
      ...prev,
      trip: { ...prev.trip, destinationId: destId },
    }));
    setActiveQuote(null);
    setCheckoutMerchant(null);
    setAtmNotice(null);
  };

  const handlePreAuthOffline = () => {
    const amt = Number(offlineTopUpAmt);
    if (!amt || amt <= 0) return showToast('Enter a valid amount to pre-authorize.', 'error');
    if (state.isOfflineMode) return showToast('Go online first to load offline wallet.', 'error');
    if (amt > state.balance) return showToast('Exceeds available wallet balance.', 'error');
    if (state.offlineWallet.lockedBalance + amt > state.offlineWallet.maxCap) {
      return showToast(
        `Offline wallet cap is ${formatMoney(state.offlineWallet.maxCap, state.homeCurrency)}.`,
        'error'
      );
    }

    setState((prev) => ({
      ...prev,
      balance: prev.balance - amt,
      offlineWallet: {
        ...prev.offlineWallet,
        lockedBalance: prev.offlineWallet.lockedBalance + amt,
      },
    }));
    setOfflineTopUpAmt('');
    showToast(`Pre-authorized ${formatMoney(amt, state.homeCurrency)} for offline use.`);
  };

  const handleToggleOffline = async () => {
    const goingOffline = !state.isOfflineMode;
    if (!goingOffline && state.offlineWallet.pendingVouchers.length > 0) {
      const pending = state.offlineWallet.pendingVouchers;
      const count = pending.length;
      await syncServerVouchers(pending);
      setState((prev) => ({
        ...prev,
        isOfflineMode: false,
        offlineWallet: {
          ...prev.offlineWallet,
          pendingVouchers: [],
        },
        transactions: prev.transactions.map((tx) =>
          tx.voucher ? { ...tx, voucher: { ...tx.voucher, status: 'SYNCED' } } : tx
        ),
      }));
      showToast(`Back online! Synced ${count} offline voucher(s) to ledger.`);
    } else {
      setState((prev) => ({ ...prev, isOfflineMode: goingOffline }));
      showToast(
        goingOffline
          ? 'Offline / Airplane Mode enabled. Using pre-auth wallet.'
          : 'Back online. Live FX rates active.'
      );
    }
  };

  const handleFamilyTopUp = () => {
    const bonus = Math.round(state.trip.budget * 0.25);
    setState((prev) => ({
      ...prev,
      balance: prev.balance + bonus,
      transactions: [
        {
          id: `TOP-${Date.now().toString(36).toUpperCase()}`,
          type: 'TOPUP',
          merchant: 'Family Emergency Transfer',
          category: 'Top-Up',
          merchantAmount: bonus,
          merchantCurrency: prev.homeCurrency,
          totalHomeDebit: bonus,
          homeCurrency: prev.homeCurrency,
          timestamp: Date.now(),
        },
        ...prev.transactions,
      ],
    }));
    showToast(`Received emergency top-up of ${formatMoney(bonus, state.homeCurrency)}!`);
  };

  const handleReissueCard = async () => {
    const newLast4 = Math.floor(1000 + Math.random() * 9000).toString();
    setState((prev) => ({
      ...prev,
      isFrozen: false,
      cardLast4: newLast4,
    }));
    await updateServerControls({ isFrozen: false, cardLast4: newLast4 });
    showToast(`Old card terminated. New virtual card •••• ${newLast4} active.`);
  };

  const handleExportSummary = () => {
    const lines = [
      `BORDER PAY — TRIP EXPENSE SUMMARY`,
      `Destination: ${destination.city}, ${destination.country} (${destination.currency})`,
      `Home Currency: ${state.homeCurrency}`,
      `Trip Budget: ${formatMoney(state.trip.budget, state.homeCurrency)}`,
      `Total Spent: ${formatMoney(tripStats.totalSpentHome, state.homeCurrency)} (${formatMoney(tripStats.totalSpentLocal, destination.currency)})`,
      `Remaining Budget: ${formatMoney(tripStats.remainingBudget, state.homeCurrency)}`,
      `--------------------------------------------------`,
      ...state.transactions.map(
        (tx) =>
          `${new Date(tx.timestamp).toLocaleString()} | ${tx.type} | ${tx.merchant} (${tx.category}) | ${formatMoney(tx.merchantAmount, tx.merchantCurrency)} -> ${formatMoney(tx.totalHomeDebit, tx.homeCurrency)}`
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BorderPay_${destination.city}_Summary.txt`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Trip expense summary downloaded.');
  };

  const upiIntentHref = buildUpiIntentUrl(checkoutMerchant, activeQuote);

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex justify-center">
      {/* Mobile-first single-screen container */}
      <div className="w-full max-w-md min-h-screen bg-white dark:bg-slate-900 shadow-xl flex flex-col justify-between border-x border-slate-200 dark:border-slate-800">
        {/* TOP HEADER */}
        <div>
          <header className="px-4 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold shadow-sm">
                <Globe className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <h1 className="font-bold text-base tracking-tight">Border Pay</h1>
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    {backendOnline ? 'SQLITE SYNC' : 'PROTOTYPE'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {destination.city}, {destination.country} • Day {state.trip.currentDay}/{state.trip.days}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {/* Home Currency Selector */}
              <select
                aria-label="Home Currency"
                value={state.homeCurrency}
                onChange={(e) => handleHomeCurrencyChange(e.target.value)}
                className="text-xs font-semibold px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                {Object.keys(CURRENCIES).map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>

              {/* Offline Mode Toggle */}
              <button
                onClick={handleToggleOffline}
                title="Toggle Offline / Airplane Mode"
                className={`p-2 rounded-lg border text-xs font-medium flex items-center gap-1 ${
                  state.isOfflineMode
                    ? 'bg-amber-100 border-amber-300 text-amber-800 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-300'
                    : 'bg-slate-50 border-slate-200 text-slate-600 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                {state.isOfflineMode ? <WifiOff className="w-4 h-4" /> : <Wifi className="w-4 h-4" />}
              </button>

              {/* Light / Dark Theme Toggle */}
              <button
                onClick={() =>
                  setState((prev) => ({
                    ...prev,
                    theme: prev.theme === 'dark' ? 'light' : 'dark',
                  }))
                }
                aria-label="Toggle Theme"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
              >
                {state.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </header>

          {/* TOAST BANNER */}
          {toast && (
            <div
              className={`mx-4 mt-3 px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-between ${
                toast.type === 'error'
                  ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200'
                  : 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200'
              }`}
            >
              <span>{toast.msg}</span>
              <button onClick={() => setToast(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* BALANCE & DUAL-CURRENCY BUDGET CARD */}
          <div className="p-4">
            <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950 text-white p-4 shadow-md">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs text-slate-300">Available Home Balance</p>
                  <p className="text-2xl font-bold tracking-tight mt-0.5">
                    {formatMoney(state.balance, state.homeCurrency)}
                  </p>
                </div>
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                    state.isFrozen
                      ? 'bg-rose-500/20 text-rose-200 border border-rose-400/40'
                      : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                  }`}
                >
                  {state.isFrozen ? 'WALLET FROZEN' : `Card •••• ${state.cardLast4}`}
                </span>
              </div>

              {/* Dual-Currency Trip Budget Progress */}
              <div className="mt-4 pt-3 border-t border-white/10">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-300">
                    Spent: <strong>{formatMoney(tripStats.totalSpentHome, state.homeCurrency)}</strong>{' '}
                    ({formatMoney(tripStats.totalSpentLocal, destination.currency)})
                  </span>
                  <span className="text-emerald-300 font-medium">
                    Left: {formatMoney(tripStats.remainingBudget, state.homeCurrency)}
                  </span>
                </div>

                <div className="w-full h-2 bg-white/15 rounded-full overflow-hidden mt-2">
                  <div
                    className={`h-full transition-all ${
                      tripStats.isOverspending ? 'bg-amber-400' : 'bg-emerald-400'
                    }`}
                    style={{ width: `${tripStats.budgetUsedPercent}%` }}
                  />
                </div>

                {tripStats.isOverspending ? (
                  <p className="text-[11px] text-amber-300 mt-1.5 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    Spending {tripStats.paceDiffPercent}% faster than planned for Day {state.trip.currentDay}.
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-300 mt-1.5">
                    Trip Budget: {formatMoney(state.trip.budget, state.homeCurrency)} • On track
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* MAIN TAB CONTENT */}
          <main className="px-4 pb-24 space-y-4">
            {/* ==================== TAB 1: SCAN & PAY ==================== */}
            {activeTab === 'pay' && (
              <>
                {/* Offline Status Strip */}
                {state.isOfflineMode && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs space-y-1">
                    <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                      <WifiOff className="w-4 h-4" /> Offline / Airplane Mode Active
                    </div>
                    <p className="text-amber-800 dark:text-amber-300">
                      Offline Pre-Auth Balance:{' '}
                      <strong>{formatMoney(state.offlineWallet.lockedBalance, state.homeCurrency)}</strong>{' '}
                      • Pending Sync: {state.offlineWallet.pendingVouchers.length} voucher(s)
                    </p>
                  </div>
                )}

                {/* Active 60-Second Locked Quote Checkout Sheet */}
                {activeQuote && checkoutMerchant ? (
                  <div className="rounded-2xl border-2 border-emerald-500 bg-emerald-50/40 dark:bg-slate-800 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                          {activeQuote.routing.label}
                        </span>
                        <h2 className="font-bold text-base">{checkoutMerchant.merchant}</h2>
                        {checkoutMerchant.upiId && (
                          <p className="text-[11px] font-mono text-slate-500">
                            UPI ID: {checkoutMerchant.upiId}
                          </p>
                        )}
                      </div>
                      <button
                        onClick={() => {
                          setActiveQuote(null);
                          setCheckoutMerchant(null);
                        }}
                        className="p-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {/* 60-Second Rate Lock Countdown */}
                    <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">
                      <span className="flex items-center gap-1.5 font-medium">
                        <Clock className="w-4 h-4 text-emerald-600" />
                        {secondsLeft > 0 ? (
                          <>Rate locked for <strong>{secondsLeft}s</strong></>
                        ) : (
                          <span className="text-rose-600 font-semibold">Rate lock expired</span>
                        )}
                      </span>
                      <button
                        onClick={() => initiatePayment(checkoutMerchant)}
                        className="text-emerald-600 font-semibold flex items-center gap-1"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> Refresh
                      </button>
                    </div>

                    {/* Full Cost Transparency Breakdown */}
                    <div className="rounded-xl bg-white dark:bg-slate-900 p-3 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Merchant Price</span>
                        <span className="font-semibold">
                          {formatMoney(activeQuote.merchantAmount, activeQuote.merchantCurrency)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Real Mid-Market Rate</span>
                        <span className="font-mono">
                          1 {activeQuote.merchantCurrency} = {activeQuote.midMarketRate.toFixed(4)}{' '}
                          {activeQuote.homeCurrency}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">
                          Transparent Fee ({activeQuote.feePercent.toFixed(1)}%)
                        </span>
                        <span>+{formatMoney(activeQuote.feeHome, activeQuote.homeCurrency)}</span>
                      </div>
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-between text-sm font-bold">
                        <span>Exact Amount Deducted</span>
                        <span className="text-emerald-600 dark:text-emerald-400">
                          {formatMoney(activeQuote.totalHomeDebit, activeQuote.homeCurrency)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 p-2 rounded-lg">
                        You are paying{' '}
                        <strong>{formatMoney(activeQuote.feeHome, activeQuote.homeCurrency)}</strong>{' '}
                        more than the real mid-market rate (saving ~
                        <strong>{formatMoney(activeQuote.savedVsBank, activeQuote.homeCurrency)}</strong>{' '}
                        vs. a typical 3.5% bank forex markup).
                      </p>
                    </div>

                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activeQuote.routing.reason}
                    </p>

                    {/* PIN / Biometric Approval */}
                    {activeQuote.totalHomeDebit >= state.limits.biometricThreshold && (
                      <div className="flex items-center gap-2">
                        <input
                          type="password"
                          maxLength={4}
                          placeholder={`PIN (default ${state.pin})`}
                          value={pinInput}
                          onChange={(e) => setPinInput(e.target.value)}
                          className="w-1/2 px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                        <button
                          onClick={() => handleConfirmPayment(true)}
                          className="w-1/2 py-2 px-3 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                        >
                          <Fingerprint className="w-4 h-4 text-emerald-400" /> Biometric Approve
                        </button>
                      </div>
                    )}

                    {checkoutError && (
                      <p className="text-xs text-rose-600 font-medium">{checkoutError}</p>
                    )}

                    <button
                      disabled={secondsLeft === 0}
                      onClick={() => handleConfirmPayment(false)}
                      className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-semibold text-sm flex items-center justify-center gap-1.5 shadow-sm"
                    >
                      <CheckCircle2 className="w-4 h-4" /> Confirm & Log{' '}
                      {formatMoney(activeQuote.totalHomeDebit, activeQuote.homeCurrency)}
                    </button>

                    {upiIntentHref && (
                      <a
                        href={upiIntentHref}
                        className="w-full py-2 rounded-xl border border-emerald-600 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Launch UPI App on Phone (GPay / PhonePe)
                      </a>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Camera QR Scanner Trigger */}
                    <button
                      onClick={() => setScannerOpen(true)}
                      className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-2 shadow-sm transition"
                    >
                      <Camera className="w-4 h-4" /> Scan Camera QR or Paste Payload
                    </button>

                    {/* Cash-Only ATM Fallback Notice */}
                    {atmNotice && (
                      <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 space-y-2 text-xs">
                        <div className="flex items-center justify-between font-bold text-amber-900 dark:text-amber-200">
                          <span className="flex items-center gap-1.5">
                            <Landmark className="w-4 h-4" /> Smart Routing: Cash ATM Suggested
                          </span>
                          <button onClick={() => setAtmNotice(null)}>
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                        <p className="text-amber-800 dark:text-amber-300">{atmNotice.reason}</p>
                        <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/60">
                          <p className="font-semibold">Nearest Zero-Markup Partner ATM</p>
                          <p className="text-slate-500 mt-0.5">
                            {destination.city} Central Station ATM • 180m away • Withdraw{' '}
                            {formatMoney(atmNotice.amount, atmNotice.currency)} in local cash.
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Sample Merchant QRs in Destination */}
                    <section className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                          Tap a Sample {destination.city} QR
                        </h2>
                        {quoteLoading && (
                          <span className="text-xs text-emerald-600 font-medium">Locking FX rate...</span>
                        )}
                      </div>

                      <div className="space-y-2">
                        {destination.sampleQRs.map((qr, idx) => (
                          <button
                            key={idx}
                            onClick={() => initiatePayment(qr)}
                            className="w-full text-left p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-emerald-500 dark:hover:border-emerald-500 bg-slate-50/60 dark:bg-slate-800/60 flex items-center justify-between transition"
                          >
                            <div className="flex items-center gap-3">
                              <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
                                <QrCode className="w-5 h-5" />
                              </div>
                              <div>
                                <p className="text-sm font-semibold">{qr.merchant}</p>
                                <p className="text-[11px] text-slate-500">
                                  {qr.category} •{' '}
                                  {qr.acceptsUPI
                                    ? 'UPI QR + Card'
                                    : qr.acceptsCard
                                    ? 'Card / Contactless'
                                    : 'Cash Only'}
                                </p>
                              </div>
                            </div>
                            <div className="text-right">
                              <p className="text-sm font-bold">
                                {formatMoney(qr.amount, qr.currency)}
                              </p>
                              <span className="text-[11px] text-emerald-600 font-medium inline-flex items-center">
                                Lock Rate <ArrowUpRight className="w-3 h-3" />
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>

                    {/* Custom Foreign Bill / QR Simulator */}
                    <section className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Custom Foreign Payment ({destination.currency})
                      </h3>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          placeholder="Merchant name"
                          value={customMerchant}
                          onChange={(e) => setCustomMerchant(e.target.value)}
                          className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent"
                        />
                        <input
                          type="number"
                          placeholder={`Amount (${destination.currency})`}
                          value={customAmount}
                          onChange={(e) => setCustomAmount(e.target.value)}
                          className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent"
                        />
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <select
                          value={customCategory}
                          onChange={(e) => setCustomCategory(e.target.value)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                        >
                          {CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        <label className="flex items-center gap-1">
                          <input
                            type="checkbox"
                            checked={customAcceptsUPI}
                            onChange={(e) => setCustomAcceptsUPI(e.target.checked)}
                          />
                          UPI
                        </label>
                        <label className="flex items-center gap-1">
                          <input
                            type="checkbox"
                            checked={customAcceptsCard}
                            onChange={(e) => setCustomAcceptsCard(e.target.checked)}
                          />
                          Card
                        </label>
                      </div>
                      <button
                        onClick={() => {
                          if (!customAmount || Number(customAmount) <= 0) {
                            return showToast('Enter a valid foreign amount.', 'error');
                          }
                          initiatePayment({
                            merchant: customMerchant.trim() || `${destination.city} Merchant`,
                            amount: Number(customAmount),
                            currency: destination.currency,
                            category: customCategory,
                            acceptsUPI: customAcceptsUPI,
                            acceptsCard: customAcceptsCard,
                          });
                        }}
                        className="w-full py-2 rounded-xl bg-slate-900 dark:bg-emerald-600 text-white text-xs font-semibold"
                      >
                        Get 60s Rate-Locked Quote
                      </button>
                    </section>
                  </>
                )}
              </>
            )}

            {/* ==================== TAB 2: TRIP SETUP & ADVISORIES ==================== */}
            {activeTab === 'trip' && (
              <div className="space-y-4">
                <section className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
                  <h2 className="text-sm font-bold flex items-center gap-1.5">
                    <Plane className="w-4 h-4 text-emerald-600" /> Pre-Departure Trip Setup
                  </h2>

                  <div>
                    <label className="text-xs text-slate-500 block mb-1">Destination</label>
                    <select
                      value={state.trip.destinationId}
                      onChange={(e) => handleDestinationChange(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent"
                    >
                      {DESTINATIONS.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.city}, {d.country} ({d.currency})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="text-[11px] text-slate-500 block mb-1">Trip Days</label>
                      <input
                        type="number"
                        min={1}
                        max={60}
                        value={state.trip.days}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            trip: { ...prev.trip, days: Math.max(1, Number(e.target.value)) },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-500 block mb-1">Current Day</label>
                      <input
                        type="number"
                        min={1}
                        max={state.trip.days}
                        value={state.trip.currentDay}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            trip: { ...prev.trip, currentDay: Math.max(1, Number(e.target.value)) },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-500 block mb-1">
                        Budget ({state.homeCurrency})
                      </label>
                      <input
                        type="number"
                        value={state.trip.budget}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            trip: { ...prev.trip, budget: Math.max(1, Number(e.target.value)) },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                    </div>
                  </div>

                  {/* Pre-activate International Payments */}
                  <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div>
                      <p className="text-xs font-semibold">International Payments Pre-Activated</p>
                      <p className="text-[11px] text-slate-500">Prevents bank blocks abroad</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={state.intlActivated}
                      onChange={async (e) => {
                        const checked = e.target.checked;
                        setState((prev) => ({ ...prev, intlActivated: checked }));
                        await updateServerControls({ intlEnabled: checked });
                      }}
                      className="w-4 h-4 accent-emerald-600"
                    />
                  </div>
                </section>

                {/* Country Intelligence & Advisories */}
                <section className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                  <h3 className="font-bold text-sm">
                    {destination.city} Payment & Safety Brief
                  </h3>

                  {state.homeCurrency === 'INR' && (
                    <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                      <span className="font-semibold">UPI International Status: </span>
                      {destination.upiSupported ? (
                        <span className="text-emerald-600 font-semibold">
                          Supported at select merchants
                        </span>
                      ) : (
                        <span className="text-amber-600 font-semibold">
                          Not supported — Virtual Card auto-selected
                        </span>
                      )}
                    </div>
                  )}

                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                    <p className="font-semibold text-slate-700 dark:text-slate-200">
                      Cash & Card Acceptance
                    </p>
                    <p className="text-slate-500 mt-0.5">{destination.cashWarning}</p>
                  </div>

                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70">
                    <p className="font-semibold text-amber-900 dark:text-amber-200">
                      Local Fee & Scam Advisory
                    </p>
                    <p className="text-amber-800 dark:text-amber-300 mt-0.5">
                      {destination.scamWarning}
                    </p>
                  </div>
                </section>
              </div>
            )}

            {/* ==================== TAB 3: SAFETY, LIMITS & OFFLINE WALLET ==================== */}
            {activeTab === 'safety' && (
              <div className="space-y-4">
                {/* Instant Freeze & Reissue */}
                <section className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
                  <h2 className="text-sm font-bold flex items-center gap-1.5">
                    <Shield className="w-4 h-4 text-emerald-600" /> Theft & Emergency Controls
                  </h2>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={async () => {
                        const nextFrozen = !state.isFrozen;
                        setState((prev) => ({ ...prev, isFrozen: nextFrozen }));
                        await updateServerControls({ isFrozen: nextFrozen });
                      }}
                      className={`py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 ${
                        state.isFrozen
                          ? 'bg-emerald-600 text-white'
                          : 'bg-rose-600 text-white'
                      }`}
                    >
                      {state.isFrozen ? (
                        <>
                          <Unlock className="w-4 h-4" /> Unfreeze Wallet
                        </>
                      ) : (
                        <>
                          <Lock className="w-4 h-4" /> Instant Freeze
                        </>
                      )}
                    </button>

                    <button
                      onClick={handleReissueCard}
                      className="py-2.5 px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <CreditCard className="w-4 h-4" /> Card Lost / Reissue
                    </button>
                  </div>

                  <button
                    onClick={handleFamilyTopUp}
                    className="w-full py-2 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <HeartHandshake className="w-4 h-4 text-emerald-600" /> Simulate Family Emergency Top-Up
                  </button>
                </section>

                {/* Spend Guardrails */}
                <section className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                  <div className="flex justify-between items-center">
                    <h3 className="font-bold text-sm">Travel Wallet Limits</h3>
                    <span className="text-slate-500">
                      Spent today: {formatMoney(todaySpend, state.homeCurrency)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-slate-500 block mb-1">
                        Daily Limit ({state.homeCurrency})
                      </label>
                      <input
                        type="number"
                        value={state.limits.dailyLimit}
                        onChange={async (e) => {
                          const val = Math.max(0, Number(e.target.value));
                          setState((prev) => ({
                            ...prev,
                            limits: { ...prev.limits, dailyLimit: val },
                          }));
                          await updateServerControls({ dailyLimit: val });
                        }}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-500 block mb-1">
                        Per-Txn Limit ({state.homeCurrency})
                      </label>
                      <input
                        type="number"
                        value={state.limits.perTxLimit}
                        onChange={async (e) => {
                          const val = Math.max(0, Number(e.target.value));
                          setState((prev) => ({
                            ...prev,
                            limits: { ...prev.limits, perTxLimit: val },
                          }));
                          await updateServerControls({ perTxLimit: val });
                        }}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                    </div>
                  </div>
                </section>

                {/* Offline Pre-Auth Wallet */}
                <section className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-sm flex items-center gap-1.5">
                      <WifiOff className="w-4 h-4 text-amber-500" /> Offline Pre-Auth Wallet
                    </h3>
                    <span className="font-semibold text-emerald-600">
                      {formatMoney(state.offlineWallet.lockedBalance, state.homeCurrency)} /{' '}
                      {formatMoney(state.offlineWallet.maxCap, state.homeCurrency)}
                    </span>
                  </div>
                  <p className="text-slate-500">
                    Lock a small capped amount while online to pay via signed vouchers on flights or weak networks.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      placeholder={`Amount (${state.homeCurrency})`}
                      value={offlineTopUpAmt}
                      onChange={(e) => setOfflineTopUpAmt(e.target.value)}
                      className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent"
                    />
                    <button
                      onClick={handlePreAuthOffline}
                      className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-emerald-600 text-white font-semibold"
                    >
                      Pre-Lock
                    </button>
                  </div>
                </section>
              </div>
            )}

            {/* ==================== TAB 4: RECEIPTS & EXPORT ==================== */}
            {activeTab === 'receipts' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold">Instant Receipts & Records</h2>
                  <button
                    onClick={handleExportSummary}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" /> Export Trip
                  </button>
                </div>

                {state.homeCurrency === 'INR' && (
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300">
                    <strong>RBI LRS / TCS Tracker:</strong>{' '}
                    {formatMoney(tripStats.totalSpentHome, 'INR')} used toward ₹7,00,000 annual LRS threshold.
                  </div>
                )}

                {categoryBreakdown.length > 0 && (
                  <div className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <h3 className="font-bold text-xs uppercase tracking-wider text-slate-500">
                      Spending by Category
                    </h3>
                    <div className="space-y-2">
                      {categoryBreakdown.map((item) => (
                        <div key={item.category} className="space-y-1">
                          <div className="flex justify-between font-medium">
                            <span>{item.category}</span>
                            <span>
                              {formatMoney(item.amount, state.homeCurrency)} ({item.percent}%)
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 rounded-full"
                              style={{ width: `${item.percent}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {state.transactions.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">
                    No receipts yet. Tap a sample QR in the Pay tab to test a transaction.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {state.transactions.map((tx) => (
                      <div
                        key={tx.id}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-start justify-between text-xs"
                      >
                        <div className="space-y-0.5">
                          <p className="font-semibold">{tx.merchant}</p>
                          <p className="text-[11px] text-slate-500">
                            {tx.category} • {tx.methodLabel || 'Transfer'} •{' '}
                            {new Date(tx.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                          {tx.providerRef && (
                            <p className="text-[10px] font-mono text-slate-400">
                              Ref: {tx.providerRef}
                            </p>
                          )}
                          {tx.voucher && (
                            <span
                              className={`inline-block text-[10px] font-mono px-1.5 py-0.5 rounded ${
                                tx.voucher.status === 'SYNCED'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                              }`}
                            >
                              {tx.voucher.voucherId} ({tx.voucher.status})
                            </span>
                          )}
                        </div>
                        <div className="text-right">
                          <p className="font-bold">
                            {tx.type === 'TOPUP' ? '+' : '-'}
                            {formatMoney(tx.totalHomeDebit, tx.homeCurrency)}
                          </p>
                          {tx.merchantCurrency !== tx.homeCurrency && (
                            <p className="text-[11px] text-slate-500">
                              {formatMoney(tx.merchantAmount, tx.merchantCurrency)}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </main>
        </div>

        {/* CAMERA QR SCANNER MODAL */}
        {scannerOpen && (
          <QrScannerModal
            fallbackCurrency={destination.currency}
            onDetected={(item) => {
              setScannerOpen(false);
              initiatePayment(item);
            }}
            onClose={() => setScannerOpen(false)}
          />
        )}

        {/* BOTTOM NAVIGATION BAR */}
        <nav className="sticky bottom-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 py-2 px-2">
          {[
            { id: 'pay', label: 'Pay', icon: QrCode },
            { id: 'trip', label: 'Trip', icon: Plane },
            { id: 'safety', label: 'Safety', icon: Shield },
            { id: 'receipts', label: 'Receipts', icon: Wallet },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex flex-col items-center gap-1 py-1 rounded-xl text-[11px] font-semibold transition ${
                  active
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}