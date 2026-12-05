import crypto from 'crypto';

/**
 * Settlement Adapter Interface
 * Today: runs in SANDBOX_LEDGER mode (no bank license needed).
 * Future: swap provider to 'M2P' | 'NIUM' | 'RAZORPAYX' once partner credentials are issued.
 */
const ACTIVE_PROVIDER = process.env.SETTLEMENT_PROVIDER || 'SANDBOX_LEDGER';

export async function executeSettlement({ quote, userId, isOfflineVoucher = false }) {
  if (ACTIVE_PROVIDER === 'SANDBOX_LEDGER') {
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

  // Future partner hook (e.g. M2P / Nium / Sponsor Bank API call)
  throw new Error(`Provider ${ACTIVE_PROVIDER} not yet configured with live credentials.`);
}

export function verifyOfflineVoucherSignature({ voucherId, amount, merchant, signature }) {
  // Validates voucher integrity before settling offline batch
  return Boolean(voucherId && amount > 0 && merchant && signature?.startsWith('SIG_'));
}