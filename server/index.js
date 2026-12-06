import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import db from './db.js';
import {
  executeSettlement,
  getActiveProvider,
  verifyOfflineVoucherSignature,
} from './settlementAdapter.js';

const app = express();
const PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || 'borderpay-dev-secret-change-in-prod';

app.use(cors());
app.use(express.json());

const CURRENCY_DEFAULTS = {
  INR: { balance: 100000, budget: 60000 },
  USD: { balance: 2500, budget: 1500 },
  EUR: { balance: 2200, budget: 1300 },
  GBP: { balance: 2000, budget: 1200 },
  AED: { balance: 9000, budget: 5000 },
  SGD: { balance: 3200, budget: 1800 },
  JPY: { balance: 350000, budget: 200000 },
  AUD: { balance: 3500, budget: 2000 },
};

const FALLBACK_USD = {
  USD: 1, INR: 84.6, EUR: 0.92, GBP: 0.79, AED: 3.6725, SGD: 1.34, JPY: 152.5, AUD: 1.54,
};

async function getLiveRate(from, to) {
  if (from === to) return 1;
  try {
    const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`);
    const data = await res.json();
    if (data?.rates?.[to]) return data.rates[to];
  } catch {
    // Use fallback if offline or pair unsupported by ECB
  }
  return (FALLBACK_USD[to] || 1) / (FALLBACK_USD[from] || 1);
}

function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing auth token' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// 1. Register or Quick-Demo Login
app.post('/api/auth/session', (req, res) => {
  const { email = 'demo@borderpay.app', name = 'Traveler', pin = '1234', homeCurrency = 'INR' } = req.body;
  let user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());

  if (!user) {
    const id = `USR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const pinHash = bcrypt.hashSync(String(pin), 8);
    const defaults = CURRENCY_DEFAULTS[homeCurrency] || CURRENCY_DEFAULTS.INR;

    db.prepare(
      'INSERT INTO users (id, email, name, pin_hash, home_currency, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, email.toLowerCase(), name, pinHash, homeCurrency, Date.now());

    db.prepare(
      `INSERT INTO wallets (user_id, balance, daily_limit, per_tx_limit, trip_budget)
       VALUES (?, ?, ?, ?, ?)`
    ).run(
      id,
      defaults.balance,
      Math.round(defaults.budget * 0.35),
      Math.round(defaults.budget * 0.2),
      defaults.budget
    );

    user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  }

  const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, user: { id: user.id, email: user.email, name: user.name, homeCurrency: user.home_currency } });
});

// 2. Get Wallet + Ledger State
app.get('/api/wallet', authMiddleware, (req, res) => {
  const user = db.prepare('SELECT id, email, name, home_currency FROM users WHERE id = ?').get(req.user.id);
  const wallet = db.prepare('SELECT * FROM wallets WHERE user_id = ?').get(req.user.id);
  const entries = db
    .prepare('SELECT * FROM ledger_entries WHERE user_id = ? ORDER BY created_at DESC LIMIT 100')
    .all(req.user.id);

  res.json({ user, wallet, transactions: entries });
});

// 3. Server-Side 60-Second Locked FX Quote
app.post('/api/quotes/lock', authMiddleware, async (req, res) => {
  const { merchantName, merchantAmount, merchantCurrency, acceptsUPI = false, acceptsCard = true } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const amount = Number(merchantAmount);

  if (!amount || amount <= 0) return res.status(400).json({ error: 'Invalid amount' });

  const midMarketRate = await getLiveRate(merchantCurrency, user.home_currency);
  const useUpi = user.home_currency === 'INR' && acceptsUPI;
  const method = useUpi ? 'UPI_QR' : acceptsCard ? 'VIRTUAL_CARD' : 'ATM_FALLBACK';
  const methodLabel = useUpi ? 'UPI International QR' : acceptsCard ? 'Border Pay Virtual Card' : 'ATM Cash Fallback';
  const feePercent = useUpi ? 0.004 : 0.008;

  const rawHome = amount * midMarketRate;
  const feeHome = rawHome * feePercent;
  const totalHomeDebit = rawHome + feeHome;
  const savedVsBank = Math.max(0, rawHome * 1.035 - totalHomeDebit);

  const now = Date.now();
  const quote = {
    id: `QT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    user_id: user.id,
    merchant_name: merchantName || 'Foreign Merchant',
    merchant_amount: amount,
    merchant_currency: merchantCurrency,
    home_currency: user.home_currency,
    mid_market_rate: midMarketRate,
    fee_percent: feePercent * 100,
    fee_home: feeHome,
    total_home_debit: totalHomeDebit,
    saved_vs_bank: savedVsBank,
    method,
    method_label: methodLabel,
    status: 'LOCKED',
    created_at: now,
    expires_at: now + 60_000,
  };

  db.prepare(
    `INSERT INTO fx_quotes (id, user_id, merchant_name, merchant_amount, merchant_currency, home_currency,
      mid_market_rate, fee_percent, fee_home, total_home_debit, saved_vs_bank, method, method_label, status, created_at, expires_at)
     VALUES (@id, @user_id, @merchant_name, @merchant_amount, @merchant_currency, @home_currency,
      @mid_market_rate, @fee_percent, @fee_home, @total_home_debit, @saved_vs_bank, @method, @method_label, @status, @created_at, @expires_at)`
  ).run(quote);

  res.json({ quote });
});

// 4. Execute Payment Against Server-Locked Quote
app.post('/api/payments/confirm', authMiddleware, async (req, res) => {
  const { quoteId, pin, biometricApproved = false, category = 'Other' } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const wallet = db.prepare('SELECT * FROM wallets WHERE user_id = ?').get(req.user.id);
  const quote = db.prepare('SELECT * FROM fx_quotes WHERE id = ? AND user_id = ?').get(quoteId, req.user.id);

  if (!quote) return res.status(404).json({ error: 'Quote not found' });
  if (quote.status !== 'LOCKED') return res.status(400).json({ error: 'Quote already used' });
  if (Date.now() > quote.expires_at) return res.status(400).json({ error: '60-second rate lock expired' });
  if (wallet.is_frozen) return res.status(403).json({ error: 'Wallet is frozen' });
  if (!wallet.intl_enabled) return res.status(403).json({ error: 'International payments disabled' });
  if (quote.total_home_debit > wallet.balance) return res.status(400).json({ error: 'Insufficient balance' });
  if (quote.total_home_debit > wallet.per_tx_limit) return res.status(400).json({ error: 'Exceeds per-transaction limit' });

  if (!biometricApproved && !bcrypt.compareSync(String(pin || ''), user.pin_hash)) {
    return res.status(401).json({ error: 'Invalid PIN' });
  }

  const settlement = await executeSettlement({ quote, userId: user.id });
  const txId = `TX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  const commitTx = db.transaction(() => {
    db.prepare('UPDATE wallets SET balance = balance - ? WHERE user_id = ?').run(quote.total_home_debit, user.id);
    db.prepare("UPDATE fx_quotes SET status = 'SETTLED' WHERE id = ?").run(quote.id);
    db.prepare(
      `INSERT INTO ledger_entries (id, user_id, quote_id, type, merchant, category, merchant_amount, merchant_currency,
        total_home_debit, home_currency, mid_market_rate, fee_home, saved_vs_bank, method_label, settlement_provider, provider_ref, created_at)
       VALUES (?, ?, ?, 'PAYMENT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      txId,
      user.id,
      quote.id,
      quote.merchant_name,
      category,
      quote.merchant_amount,
      quote.merchant_currency,
      quote.total_home_debit,
      quote.home_currency,
      quote.mid_market_rate,
      quote.fee_home,
      quote.saved_vs_bank,
      quote.method_label,
      settlement.provider,
      settlement.providerRef,
      settlement.settledAt
    );
  });

  commitTx();
  res.json({ ok: true, txId, settlement });
});

// 5. Sync Offline Signed Vouchers Batch
app.post('/api/offline/sync', authMiddleware, async (req, res) => {
  const { vouchers = [] } = req.body;
  const wallet = db.prepare('SELECT * FROM wallets WHERE user_id = ?').get(req.user.id);
  let syncedCount = 0;

  for (const v of vouchers) {
    if (!verifyOfflineVoucherSignature(v)) continue;
    const settlement = await executeSettlement({ quote: v, userId: req.user.id, isOfflineVoucher: true });
    db.prepare(
      `INSERT INTO ledger_entries (id, user_id, type, merchant, category, merchant_amount, merchant_currency,
        total_home_debit, home_currency, method_label, settlement_provider, provider_ref, voucher_id, voucher_status, created_at)
       VALUES (?, ?, 'PAYMENT', ?, ?, ?, ?, ?, ?, 'Offline Pre-Auth Wallet', ?, ?, ?, 'SYNCED', ?)`
    ).run(
      `TX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      req.user.id,
      v.merchant,
      v.category || 'Other',
      v.merchantAmount,
      v.merchantCurrency,
      v.totalHomeDebit,
      v.homeCurrency,
      settlement.provider,
      settlement.providerRef,
      v.voucherId,
      Date.now()
    );
    syncedCount++;
  }

  res.json({ ok: true, syncedCount, wallet });
});

// 6. Update Controls (Freeze, Limits, Trip Setup, Currency Switch)
app.patch('/api/wallet/controls', authMiddleware, (req, res) => {
  const { isFrozen, intlEnabled, dailyLimit, perTxLimit, cardLast4, homeCurrency } = req.body;
  if (homeCurrency && CURRENCY_DEFAULTS[homeCurrency]) {
    const def = CURRENCY_DEFAULTS[homeCurrency];
    db.prepare('UPDATE users SET home_currency = ? WHERE id = ?').run(homeCurrency, req.user.id);
    db.prepare('UPDATE wallets SET balance = ?, trip_budget = ?, daily_limit = ?, per_tx_limit = ? WHERE user_id = ?')
      .run(def.balance, def.budget, Math.round(def.budget * 0.35), Math.round(def.budget * 0.2), req.user.id);
  }
  if (typeof isFrozen === 'boolean') {
    db.prepare('UPDATE wallets SET is_frozen = ? WHERE user_id = ?').run(isFrozen ? 1 : 0, req.user.id);
  }
  if (typeof intlEnabled === 'boolean') {
    db.prepare('UPDATE wallets SET intl_enabled = ? WHERE user_id = ?').run(intlEnabled ? 1 : 0, req.user.id);
  }
  if (typeof dailyLimit === 'number') {
    db.prepare('UPDATE wallets SET daily_limit = ? WHERE user_id = ?').run(dailyLimit, req.user.id);
  }
  if (typeof perTxLimit === 'number') {
    db.prepare('UPDATE wallets SET per_tx_limit = ? WHERE user_id = ?').run(perTxLimit, req.user.id);
  }
  if (cardLast4) {
    db.prepare('UPDATE wallets SET card_last4 = ? WHERE user_id = ?').run(cardLast4, req.user.id);
  }
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Border Pay API running on http://localhost:${PORT} [provider: ${getActiveProvider()}]`);
});