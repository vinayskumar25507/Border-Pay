import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = new Database(path.join(__dirname, 'borderpay.db'));

db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    pin_hash TEXT NOT NULL,
    home_currency TEXT DEFAULT 'INR',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS wallets (
    user_id TEXT PRIMARY KEY,
    balance REAL NOT NULL,
    offline_locked REAL DEFAULT 0,
    is_frozen INTEGER DEFAULT 0,
    intl_enabled INTEGER DEFAULT 1,
    card_last4 TEXT DEFAULT '4829',
    daily_limit REAL DEFAULT 25000,
    per_tx_limit REAL DEFAULT 15000,
    trip_city TEXT DEFAULT 'Dubai',
    trip_country TEXT DEFAULT 'UAE',
    trip_currency TEXT DEFAULT 'AED',
    trip_days INTEGER DEFAULT 7,
    trip_day_current INTEGER DEFAULT 2,
    trip_budget REAL DEFAULT 60000,
    FOREIGN KEY(user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS fx_quotes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    merchant_name TEXT NOT NULL,
    merchant_amount REAL NOT NULL,
    merchant_currency TEXT NOT NULL,
    home_currency TEXT NOT NULL,
    mid_market_rate REAL NOT NULL,
    fee_percent REAL NOT NULL,
    fee_home REAL NOT NULL,
    total_home_debit REAL NOT NULL,
    saved_vs_bank REAL NOT NULL,
    method TEXT NOT NULL,
    method_label TEXT NOT NULL,
    status TEXT DEFAULT 'LOCKED',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ledger_entries (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    quote_id TEXT,
    type TEXT NOT NULL,
    merchant TEXT NOT NULL,
    category TEXT NOT NULL,
    merchant_amount REAL NOT NULL,
    merchant_currency TEXT NOT NULL,
    total_home_debit REAL NOT NULL,
    home_currency TEXT NOT NULL,
    mid_market_rate REAL DEFAULT 1,
    fee_home REAL DEFAULT 0,
    saved_vs_bank REAL DEFAULT 0,
    method_label TEXT NOT NULL,
    settlement_provider TEXT NOT NULL,
    provider_ref TEXT NOT NULL,
    voucher_id TEXT,
    voucher_status TEXT,
    created_at INTEGER NOT NULL
  );
`);

export default db;