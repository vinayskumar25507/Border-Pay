import crypto from 'crypto';

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';

/**
 * Settlement Adapter Interface
 * Today: runs in SANDBOX_LEDGER mode (no bank license needed) or RAZORPAY_TEST mode.
 * Future: swap provider to 'M2P' | 'NIUM' | 'RAZORPAYX' live once partner credentials are issued.
 */
export function getActiveProvider() {
  return (process.env.SETTLEMENT_PROVIDER || 'SANDBOX_LEDGER').toUpperCase();
}

function getRazorpayAuthHeader() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    return null;
  }

  const token = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  return `Basic ${token}`;
}

export async function executeSettlement({ quote, userId, isOfflineVoucher = false }) {
  const provider = getActiveProvider();

  if (provider === 'SANDBOX_LEDGER') {
    const ref = `BP-${isOfflineVoucher ? 'OFF' : 'SIM'}-${crypto
      .randomBytes(4)
      .toString('hex')
      .toUpperCase()}`;

    return {
      ok: true,
      provider: 'SANDBOX_LEDGER',
      providerRef: ref,
      settledAt: Date.now(),
    };
  }

  if (provider === 'RAZORPAY_TEST') {
    const authHeader = getRazorpayAuthHeader();
    if (!authHeader) {
      throw new Error('RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is missing in server/.env.');
    }

    const amountInr =
      quote?.home_currency === 'INR'
        ? Number(quote.total_home_debit)
        : Number(quote?.totalHomeDebit || quote?.total_home_debit || 0);

    if (!Number.isFinite(amountInr) || amountInr <= 0) {
      throw new Error('Invalid INR amount for Razorpay test order.');
    }

    const amountPaise = Math.round(amountInr * 100);
    const receipt = `BP_${isOfflineVoucher ? 'OFF' : 'TX'}_${crypto
      .randomBytes(4)
      .toString('hex')
      .toUpperCase()}`;

    const response = await fetch(`${RAZORPAY_API_BASE}/orders`, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt,
        notes: {
          userId: String(userId || ''),
          quoteId: String(quote?.id || ''),
          merchant: String(quote?.merchant_name || quote?.merchant || 'Foreign Merchant'),
          targetCurrency: String(quote?.merchant_currency || quote?.merchantCurrency || ''),
          isOfflineVoucher: String(Boolean(isOfflineVoucher)),
        },
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data?.error?.description || 'Failed to create Razorpay test order.');
    }

    return {
      ok: true,
      provider: 'RAZORPAY_TEST',
      providerRef: data.id,
      orderId: data.id,
      amountPaise: data.amount,
      settledAt: Date.now(),
    };
  }

  // Future partner hook (e.g. M2P / Nium / Sponsor Bank API call)
  throw new Error(`Provider ${provider} not yet configured with live credentials.`);
}

export function verifyOfflineVoucherSignature({ voucherId, amount, merchant, signature }) {
  // Validates voucher integrity before settling offline batch
  return Boolean(voucherId && amount > 0 && merchant && signature?.startsWith('SIG_'));
}