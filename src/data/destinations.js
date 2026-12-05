export const CURRENCIES = {
  INR: { code: 'INR', symbol: '₹', name: 'Indian Rupee', locale: 'en-IN', defaultBalance: 100000, defaultBudget: 60000 },
  USD: { code: 'USD', symbol: '$', name: 'US Dollar', locale: 'en-US', defaultBalance: 2500, defaultBudget: 1500 },
  EUR: { code: 'EUR', symbol: '€', name: 'Euro', locale: 'de-DE', defaultBalance: 2200, defaultBudget: 1300 },
  GBP: { code: 'GBP', symbol: '£', name: 'British Pound', locale: 'en-GB', defaultBalance: 2000, defaultBudget: 1200 },
  AED: { code: 'AED', symbol: 'AED ', name: 'UAE Dirham', locale: 'en-AE', defaultBalance: 9000, defaultBudget: 5000 },
  SGD: { code: 'SGD', symbol: 'S$', name: 'Singapore Dollar', locale: 'en-SG', defaultBalance: 3200, defaultBudget: 1800 },
  JPY: { code: 'JPY', symbol: '¥', name: 'Japanese Yen', locale: 'ja-JP', defaultBalance: 350000, defaultBudget: 200000 },
  AUD: { code: 'AUD', symbol: 'A$', name: 'Australian Dollar', locale: 'en-AU', defaultBalance: 3500, defaultBudget: 2000 },
};

export const DESTINATIONS = [
  {
    id: 'dubai',
    city: 'Dubai',
    country: 'UAE',
    currency: 'AED',
    upiSupported: true,
    cashWarning: 'Cards & QR accepted almost everywhere; carry small AED notes for souks and tips.',
    scamWarning: 'Always choose local currency (AED) on POS machines—decline Dynamic Currency Conversion (DCC).',
    sampleQRs: [
      { merchant: 'Arabian Tea House', amount: 120, currency: 'AED', category: 'Food', acceptsUPI: true, acceptsCard: true },
      { merchant: 'Dubai Metro Nol Top-Up', amount: 45, currency: 'AED', category: 'Transport', acceptsUPI: false, acceptsCard: true },
      { merchant: 'Gold Souk Craft Stall', amount: 280, currency: 'AED', category: 'Shopping', acceptsUPI: false, acceptsCard: false },
    ],
  },
  {
    id: 'paris',
    city: 'Paris',
    country: 'France',
    currency: 'EUR',
    upiSupported: true,
    cashWarning: 'Contactless cards dominate; some small boulangeries have a €5–€10 card minimum.',
    scamWarning: 'Watch for inflated tourist-area ATM markups—stick to major bank ATMs.',
    sampleQRs: [
      { merchant: 'Bistro Le Marais', amount: 50, currency: 'EUR', category: 'Food', acceptsUPI: false, acceptsCard: true },
      { merchant: 'Eiffel Tower Tickets', amount: 32, currency: 'EUR', category: 'Activities', acceptsUPI: true, acceptsCard: true },
      { merchant: 'Seine Book Stall', amount: 18, currency: 'EUR', category: 'Shopping', acceptsUPI: false, acceptsCard: false },
    ],
  },
  {
    id: 'singapore',
    city: 'Singapore',
    country: 'Singapore',
    currency: 'SGD',
    upiSupported: true,
    cashWarning: 'PayNow / UPI QR works widely; hawker centers often prefer QR or small cash.',
    scamWarning: 'Verify QR merchant name before confirming in crowded hawker stalls.',
    sampleQRs: [
      { merchant: 'Maxwell Hainanese Rice', amount: 14, currency: 'SGD', category: 'Food', acceptsUPI: true, acceptsCard: false },
      { merchant: 'Grab Airport Ride', amount: 38, currency: 'SGD', category: 'Transport', acceptsUPI: false, acceptsCard: true },
      { merchant: 'Gardens by the Bay', amount: 55, currency: 'SGD', category: 'Activities', acceptsUPI: true, acceptsCard: true },
    ],
  },
  {
    id: 'tokyo',
    city: 'Tokyo',
    country: 'Japan',
    currency: 'JPY',
    upiSupported: false,
    cashWarning: 'Many ramen shops, temples, and rural spots are cash-only. 7-Bank ATMs have low fees.',
    scamWarning: 'Avoid unbranded currency booths at airports; withdraw directly in JPY.',
    sampleQRs: [
      { merchant: 'Ichiran Ramen Shibuya', amount: 2400, currency: 'JPY', category: 'Food', acceptsUPI: false, acceptsCard: true },
      { merchant: 'Suica Transit Load', amount: 3000, currency: 'JPY', category: 'Transport', acceptsUPI: false, acceptsCard: true },
      { merchant: 'Asakusa Shrine Market', amount: 1500, currency: 'JPY', category: 'Shopping', acceptsUPI: false, acceptsCard: false },
    ],
  },
  {
    id: 'london',
    city: 'London',
    country: 'UK',
    currency: 'GBP',
    upiSupported: false,
    cashWarning: 'Nearly 100% contactless (Tube, buses, cafes). Cash is rarely needed.',
    scamWarning: 'Always tap in and out with the same virtual card on TfL to get daily fare capping.',
    sampleQRs: [
      { merchant: 'Dishoom Shoreditch', amount: 42, currency: 'GBP', category: 'Food', acceptsUPI: false, acceptsCard: true },
      { merchant: 'TfL Underground Pass', amount: 15, currency: 'GBP', category: 'Transport', acceptsUPI: false, acceptsCard: true },
      { merchant: 'Borough Market Bakery', amount: 12, currency: 'GBP', category: 'Food', acceptsUPI: false, acceptsCard: true },
    ],
  },
];

export function formatMoney(amount, currencyCode = 'INR') {
  const meta = CURRENCIES[currencyCode] || CURRENCIES.INR;
  const maxFrac = currencyCode === 'JPY' ? 0 : 2;
  try {
    return new Intl.NumberFormat(meta.locale, {
      style: 'currency',
      currency: currencyCode,
      minimumFractionDigits: maxFrac === 0 ? 0 : 2,
      maximumFractionDigits: maxFrac,
    }).format(amount);
  } catch {
    return `${meta.symbol}${Number(amount).toFixed(maxFrac)}`;
  }
}