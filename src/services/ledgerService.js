import { CURRENCIES, DESTINATIONS } from '../data/destinations';

const STORAGE_KEY = 'border_pay_state_v1';

export function createInitialState(homeCurrency = 'INR', destinationId = 'dubai') {
  const curr = CURRENCIES[homeCurrency] || CURRENCIES.INR;
  const dest = DESTINATIONS.find((d) => d.id === destinationId) || DESTINATIONS[0];
  const balance = curr.defaultBalance;
  const tripBudget = curr.defaultBudget;

  return {
    theme: 'light',
    homeCurrency,
    balance,
    isFrozen: false,
    intlActivated: true,
    isOfflineMode: false,
    pin: '1234',
    cardLast4: '4829',
    limits: {
      dailyLimit: Math.round(tripBudget * 0.35),
      perTxLimit: Math.round(tripBudget * 0.2),
      biometricThreshold: Math.round(tripBudget * 0.08),
    },
    trip: {
      destinationId: dest.id,
      days: 7,
      currentDay: 2,
      budget: tripBudget,
    },
    offlineWallet: {
      lockedBalance: 0,
      maxCap: Math.round(tripBudget * 0.1),
      pendingVouchers: [],
    },
    transactions: [],
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    return JSON.parse(raw);
  } catch {
    return createInitialState();
  }
}

export function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function getTodaySpend(transactions) {
  const todayStr = new Date().toDateString();
  return transactions
    .filter((tx) => new Date(tx.timestamp).toDateString() === todayStr && tx.type === 'PAYMENT')
    .reduce((sum, tx) => sum + tx.totalHomeDebit, 0);
}

export function getTripStats(state) {
  const totalSpentHome = state.transactions
    .filter((tx) => tx.type === 'PAYMENT')
    .reduce((sum, tx) => sum + tx.totalHomeDebit, 0);

  const totalSpentLocal = state.transactions
    .filter((tx) => tx.type === 'PAYMENT' && tx.merchantCurrency === getDestination(state).currency)
    .reduce((sum, tx) => sum + tx.merchantAmount, 0);

  const remainingBudget = Math.max(0, state.trip.budget - totalSpentHome);
  const expectedSpendByToday = (state.trip.budget / state.trip.days) * state.trip.currentDay;
  const paceDiffPercent =
    expectedSpendByToday > 0
      ? Math.round(((totalSpentHome - expectedSpendByToday) / expectedSpendByToday) * 100)
      : 0;

  return {
    totalSpentHome,
    totalSpentLocal,
    remainingBudget,
    budgetUsedPercent: Math.min(100, Math.round((totalSpentHome / state.trip.budget) * 100)),
    paceDiffPercent,
    isOverspending: paceDiffPercent > 15,
  };
}

export function getDestination(state) {
  return DESTINATIONS.find((d) => d.id === state.trip.destinationId) || DESTINATIONS[0];
}

export function validatePayment(state, quote) {
  if (state.isFrozen) return { ok: false, error: 'Wallet is frozen. Unfreeze it in Safety Controls to pay.' };
  if (!state.intlActivated) return { ok: false, error: 'International payments are turned off in Trip Setup.' };
  if (Date.now() > quote.expiresAt) return { ok: false, error: '60-second rate lock expired. Refresh quote to continue.' };
  if (!quote.routing.canPayDirectly) return { ok: false, error: 'Merchant is cash-only. Use the ATM finder option.' };

  if (state.isOfflineMode) {
    if (quote.totalHomeDebit > state.offlineWallet.lockedBalance) {
      return { ok: false, error: 'Insufficient Offline Pre-Auth balance. Go online to top up offline wallet.' };
    }
    return { ok: true };
  }

  if (quote.totalHomeDebit > state.balance) return { ok: false, error: 'Insufficient wallet balance.' };
  if (quote.totalHomeDebit > state.limits.perTxLimit) return { ok: false, error: 'Exceeds your per-transaction safety limit.' };

  const todaySpend = getTodaySpend(state.transactions);
  if (todaySpend + quote.totalHomeDebit > state.limits.dailyLimit) {
    return { ok: false, error: 'Exceeds your daily spending limit.' };
  }

  return { ok: true };
}

export function generateSignedVoucher(quote, merchantName) {
  const nonce = Math.random().toString(36).substring(2, 10).toUpperCase();
  const payload = `${quote.id}:${merchantName}:${quote.totalHomeDebit.toFixed(2)}:${nonce}`;
  // Lightweight deterministic mock signature for prototype demo
  let hash = 0;
  for (let i = 0; i < payload.length; i++) {
    hash = (hash << 5) - hash + payload.charCodeAt(i);
    hash |= 0;
  }
  return {
    voucherId: `OFF-${nonce}`,
    signature: `SIG_${Math.abs(hash).toString(16).toUpperCase().padStart(8, '0')}`,
    status: 'PENDING_SYNC',
  };
}