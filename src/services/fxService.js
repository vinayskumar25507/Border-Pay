// Fallback mid-market rates relative to 1 USD (used if offline or if a currency like AED isn't in ECB feed)
const FALLBACK_USD_RATES = {
  USD: 1,
  INR: 84.6,
  EUR: 0.92,
  GBP: 0.79,
  AED: 3.6725,
  SGD: 1.34,
  JPY: 152.5,
  AUD: 1.54,
};

export function getFallbackRate(fromCurrency, toCurrency) {
  if (fromCurrency === toCurrency) return 1;
  const fromInUsd = FALLBACK_USD_RATES[fromCurrency] || 1;
  const toInUsd = FALLBACK_USD_RATES[toCurrency] || 1;
  return toInUsd / fromInUsd;
}

/**
 * Fetches live mid-market rate: 1 [merchantCurrency] = X [homeCurrency]
 * Uses Frankfurter public API (no API key required) with graceful fallback.
 */
export async function fetchMidMarketRate(merchantCurrency, homeCurrency, isOffline = false) {
  if (merchantCurrency === homeCurrency) {
    return { rate: 1, source: 'same-currency', timestamp: Date.now() };
  }

  if (isOffline) {
    return {
      rate: getFallbackRate(merchantCurrency, homeCurrency),
      source: 'cached-offline',
      timestamp: Date.now(),
    };
  }

  try {
    const res = await fetch(
      `https://api.frankfurter.dev/v1/latest?base=${merchantCurrency}&symbols=${homeCurrency}`
    );
    if (!res.ok) throw new Error('FX API unavailable');
    const data = await res.json();
    const liveRate = data?.rates?.[homeCurrency];
    if (!liveRate) throw new Error('Currency pair not in ECB feed');
    return { rate: liveRate, source: 'live-frankfurter', timestamp: Date.now() };
  } catch {
    return {
      rate: getFallbackRate(merchantCurrency, homeCurrency),
      source: 'fallback-mid-market',
      timestamp: Date.now(),
    };
  }
}

/**
 * Smart Payment Method Selection:
 * 1. UPI QR (only if homeCurrency === 'INR' AND merchant accepts UPI) -> lowest fee (0.4%)
 * 2. Border Pay Virtual Card (if merchant accepts card) -> transparent 0.8% fee
 * 3. Nearby Low-Fee ATM Cash fallback (if neither accepted)
 */
export function selectPaymentMethod({ homeCurrency, acceptsUPI, acceptsCard, isOffline }) {
  if (isOffline) {
    return {
      method: 'OFFLINE_VOUCHER',
      label: 'Offline Pre-Auth Wallet',
      feePercent: 0.005, // 0.5%
      reason: 'No internet detected — paying via signed offline pre-authorized token.',
      canPayDirectly: true,
    };
  }

  if (homeCurrency === 'INR' && acceptsUPI) {
    return {
      method: 'UPI_QR',
      label: 'UPI International QR',
      feePercent: 0.004, // 0.4%
      reason: 'Merchant supports UPI QR — lowest-cost instant rail selected.',
      canPayDirectly: true,
    };
  }

  if (acceptsCard) {
    return {
      method: 'VIRTUAL_CARD',
      label: 'Border Pay Virtual Card',
      feePercent: 0.008, // 0.8%
      reason: acceptsUPI
        ? 'Routed via Virtual Card for your home currency.'
        : 'UPI not accepted here — automatically switched to Virtual Card.',
      canPayDirectly: true,
    };
  }

  return {
    method: 'ATM_FALLBACK',
    label: 'Cash Needed (Low-Fee ATM)',
    feePercent: 0.015,
    reason: 'This merchant is cash-only. Use the nearest partner ATM to withdraw in local currency.',
    canPayDirectly: false,
  };
}

/**
 * Generates a 60-second locked quote with full cost transparency.
 */
export function buildLockedQuote({
  merchantAmount,
  merchantCurrency,
  homeCurrency,
  midMarketRate,
  rateSource,
  routing,
}) {
  const rawHomeAmount = merchantAmount * midMarketRate;
  const feeHome = rawHomeAmount * routing.feePercent;
  const totalHomeDebit = rawHomeAmount + feeHome;
  const effectiveRate = totalHomeDebit / merchantAmount;

  // Typical bank markup comparison (3.5% hidden forex markup)
  const typicalBankTotal = rawHomeAmount * 1.035;
  const savedVsBank = Math.max(0, typicalBankTotal - totalHomeDebit);

  return {
    id: `QT-${Date.now().toString(36).toUpperCase()}`,
    merchantAmount,
    merchantCurrency,
    homeCurrency,
    midMarketRate,
    effectiveRate,
    rateSource,
    rawHomeAmount,
    feeHome,
    feePercent: routing.feePercent * 100,
    totalHomeDebit,
    savedVsBank,
    routing,
    lockedAt: Date.now(),
    expiresAt: Date.now() + 60_000, // 60-second lock
  };
}