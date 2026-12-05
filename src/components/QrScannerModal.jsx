import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, QrCode, X } from 'lucide-react';
import { CURRENCIES } from '../data/destinations';

/**
 * Parses real UPI QRs, custom BorderPay QRs, or plain currency strings.
 * Returns { merchant, upiId, amount (null if static QR), currency, category, acceptsUPI, acceptsCard }
 */
export function parseQrPayload(rawText, fallbackCurrency = 'AED') {
  const text = (rawText || '').trim();
  if (!text) return null;

  // 1. Custom BorderPay format: BORDERPAY|Merchant|Amount|Currency|Category
  if (text.startsWith('BORDERPAY|')) {
    const [, merchant, amt, cu, cat] = text.split('|');
    return {
      merchant: merchant || 'Scanned QR Merchant',
      amount: Number(amt) > 0 ? Number(amt) : null,
      currency: (cu || fallbackCurrency).toUpperCase(),
      category: cat || 'Other',
      acceptsUPI: true,
      acceptsCard: true,
      rawUri: text,
    };
  }

  // 2. Real UPI QR format: upi://pay?pa=...&pn=...&am=...&cu=...
  if (text.toLowerCase().startsWith('upi://pay')) {
    try {
      const queryPart = text.split('?')[1] || '';
      const params = new URLSearchParams(queryPart);
      const pa = params.get('pa') || '';
      const pn = params.get('pn') || pa.split('@')[0] || 'UPI Merchant';
      const rawAm = params.get('am');
      const amount = rawAm && Number(rawAm) > 0 ? Number(rawAm) : null;
      const currency = (params.get('cu') || fallbackCurrency).toUpperCase();

      return {
        merchant: decodeURIComponent(pn.replace(/\+/g, ' ')),
        upiId: pa,
        amount,
        currency,
        category: 'Food',
        acceptsUPI: true,
        acceptsCard: true,
        rawUri: text,
      };
    } catch {
      return null;
    }
  }

  // 3. Explicit currency + amount text like "AED 120" or "50 EUR"
  const match = text.match(/^([A-Z]{3})\s*(\d+(?:\.\d+)?)$|^(\d+(?:\.\d+)?)\s*([A-Z]{3})$/i);
  if (match) {
    const currency = (match[1] || match[4] || fallbackCurrency).toUpperCase();
    const amount = Number(match[2] || match[3]);
    if (amount > 0) {
      return {
        merchant: 'Scanned QR Merchant',
        amount,
        currency,
        category: 'Other',
        acceptsUPI: true,
        acceptsCard: true,
      };
    }
  }

  return null;
}

export default function QrScannerModal({ fallbackCurrency, onDetected, onClose }) {
  const videoRef = useRef(null);
  const [camError, setCamError] = useState('');
  const [rawInput, setRawInput] = useState('');

  // Holds scanned QR details when the QR has no embedded amount (e.g., standard UPI QR)
  const [pendingQr, setPendingQr] = useState(null);
  const [enteredAmount, setEnteredAmount] = useState('');
  const [selectedCurrency, setSelectedCurrency] = useState(fallbackCurrency);

  const handleParsed = (parsed) => {
    if (!parsed) return;
    if (parsed.amount && parsed.amount > 0) {
      onDetected(parsed);
    } else {
      // Static QR detected: ask user for the amount & currency
      setPendingQr(parsed);
      setSelectedCurrency(
        CURRENCIES[parsed.currency] ? parsed.currency : fallbackCurrency
      );
    }
  };

  useEffect(() => {
    if (pendingQr) return; // Pause camera once a QR is captured
    let stream = null;
    let timer = null;
    let active = true;

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamError('Camera access not supported in this browser. Paste a QR string below.');
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (!active) return;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        if ('BarcodeDetector' in window) {
          const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          timer = setInterval(async () => {
            if (!videoRef.current || videoRef.current.readyState < 2) return;
            try {
              const codes = await detector.detect(videoRef.current);
              if (codes.length > 0 && codes[0].rawValue) {
                const parsed = parseQrPayload(codes[0].rawValue, fallbackCurrency);
                if (parsed) {
                  clearInterval(timer);
                  handleParsed(parsed);
                }
              }
            } catch {
              // Ignore single-frame detection errors
            }
          }, 400);
        } else {
          setCamError('Live QR auto-detect requires Chrome/Edge. Paste a QR string below to test.');
        }
      } catch {
        setCamError('Camera permission denied or unavailable. Paste a QR payload below to test.');
      }
    }

    startCamera();
    return () => {
      active = false;
      if (timer) clearInterval(timer);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [fallbackCurrency, pendingQr]);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <Camera className="w-4 h-4 text-emerald-600" />
            {pendingQr ? 'Enter Amount for Scanned QR' : 'Scan Merchant QR'}
          </h3>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        {pendingQr ? (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs space-y-1">
              <p className="font-bold text-emerald-900 dark:text-emerald-200">
                {pendingQr.merchant}
              </p>
              {pendingQr.upiId && (
                <p className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                  UPI ID: {pendingQr.upiId}
                </p>
              )}
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Static QR detected (no preset amount). Enter the bill amount below:
              </p>
            </div>

            <div className="flex gap-2">
              <select
                value={selectedCurrency}
                onChange={(e) => setSelectedCurrency(e.target.value)}
                className="px-2.5 py-2 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent"
              >
                {Object.keys(CURRENCIES).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="number"
                autoFocus
                placeholder="Enter amount"
                value={enteredAmount}
                onChange={(e) => setEnteredAmount(e.target.value)}
                className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent"
              />
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => setPendingQr(null)}
                className="w-1/3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold"
              >
                Rescan
              </button>
              <button
                onClick={() => {
                  if (!enteredAmount || Number(enteredAmount) <= 0) return;
                  onDetected({
                    ...pendingQr,
                    amount: Number(enteredAmount),
                    currency: selectedCurrency,
                  });
                }}
                className="w-2/3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Check className="w-4 h-4" /> Lock FX Rate
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-video flex items-center justify-center">
              <video ref={videoRef} muted playsInline className="w-full h-full object-cover" />
              <div className="absolute inset-6 border-2 border-emerald-400/80 rounded-xl pointer-events-none" />
            </div>

            {camError && <p className="text-[11px] text-amber-600 dark:text-amber-400">{camError}</p>}

            <div className="space-y-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
              <label className="text-[11px] font-semibold text-slate-500 block">
                Or test with a raw QR payload:
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder={`e.g. ${fallbackCurrency} 85 or upi://pay?pa=shop@upi&pn=Cafe`}
                  value={rawInput}
                  onChange={(e) => setRawInput(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent"
                />
                <button
                  onClick={() => handleParsed(parseQrPayload(rawInput, fallbackCurrency))}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1"
                >
                  <QrCode className="w-3.5 h-3.5" /> Parse
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}