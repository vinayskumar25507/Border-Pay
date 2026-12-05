# Border Pay — Transparent Cross-Border Travel Payment Prototype

**Border Pay** is a mobile-first travel payment Progressive Web App (PWA) designed to let travelers pay abroad directly from their home currency balance (`INR`, `USD`, `EUR`, `GBP`, `AED`, `SGD`, `JPY`, `AUD`) with upfront cost transparency, 60-second FX rate locking, smart payment rail routing, dual-currency budget pacing, and an offline pre-authorized wallet.

## Key Features
- **Multi-Home-Currency Support:** Switch between INR, USD, EUR, GBP, AED, SGD, JPY, or AUD with localized currency formatting (`Intl.NumberFormat`).
- **Full Cost Transparency:** Displays local merchant amount, live mid-market rate (via Frankfurter API with offline fallback), exact transparent fee, total home-currency debit, and savings vs. a typical 3.5% bank forex markup.
- **60-Second Rate Lock:** Freezes the quoted exchange rate for 60 seconds during checkout to prevent last-second rate fluctuations.
- **Smart Payment Method Selection:** Automatically routes payments to **UPI International QR** (for INR users at supported merchants), **Border Pay Virtual Card**, or **Nearby Low-Fee ATM Cash Fallback** for cash-only stalls.
- **Dual-Currency Budget & Pace Alerts:** Tracks spending in both home and local destination currencies and alerts travelers when spending faster than their daily trip plan.
- **Safety Guardrails & Emergency Controls:** Includes per-day and per-transaction limits, PIN/biometric threshold checks, instant wallet freeze, virtual card reissue, and simulated family emergency top-ups.
- **Offline / Weak-Network Pre-Auth Wallet:** Pre-locks a capped amount while online, generates signed offline payment vouchers while disconnected, and syncs them back to the main ledger upon reconnection.
- **Instant Receipts & Compliance Tracking:** Auto-categorizes receipts, exports downloadable trip summaries, and tracks RBI LRS/TCS thresholds when using INR.

## Architecture & Scope Note
- **Frontend:** React + Vite + Tailwind CSS + Lucide Icons
- **FX Engine (`src/services/fxService.js`):** Live mid-market rates from `api.frankfurter.dev` with fallback rates and 60s quote-lock calculations.
- **Simulated Ledger (`src/services/ledgerService.js`):** LocalStorage-backed mock ledger cleanly separated from UI components so a backend API (Node.js/FastAPI + PostgreSQL) can be swapped in without rewriting screens.
- **Regulatory Disclaimer:** Cross-border money movement is simulated for academic/prototype demonstration. Production deployment requires licensed banking/payment partners and compliance with applicable regulations (e.g., RBI FEMA, LRS, TCS, and KYC norms in India).

## Local Setup
```bash
npm install
npm run dev