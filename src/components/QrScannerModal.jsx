import React, { useEffect, useRef, useState } from 'react';
import { Camera, QrCode, X } from 'lucide-react';

/**
 * Parses standard UPI/EMV/custom BorderPay QR payloads into a merchant checkout item.
 */
export function parseQrPayload(rawText, fallbackCurrency = 'AED') {
  const text = (rawText || '').trim();
  if (!text) return null;

  // 1. Custom BorderPay pipe format: BORDERPAY|Merchant|Amount|Currency|Category
  if (text.startsWith('BORDERPAY|')) {
    const [, merchant, amt, cu, cat] = text.split('|');
    if (Number(amt) > 0) {
      return {
        merchant: merchant || 'Scanned QR Merchant',
        amount: Number(amt),
        currency: (cu || fallbackCurrency).toUpperCase(),
        category: cat || 'Other',
        acceptsUPI: true,
        acceptsCard: true,
      };
    }
  }

  // 2. UPI / URL query parameter format: upi://pay?pn=...&am=...&cu=...
  try {
    const url = new URL(text);
    const amount = Number(url.searchParams.get('am') || url.searchParams.get('amount'));
    const merchant =
      url.searchParams.get('pn') ||
      url.searchParams.get('merchant') ||
      'Scanned QR Merchant';
    const currency = (url.searchParams.get('cu') || fallbackCurrency).toUpperCase();
    if (amount > 0) {
      return {
        merchant: decodeURIComponent(merchant),
        amount,
        currency,
        category: 'Food',
        acceptsUPI: text.startsWith('upi://'),
        acceptsCard: true,
      };
    }
  } catch {
    // Not a URL; fall through
  }

  // 3. Plain text like "AED 120" or "50 EUR"
  const match = text.match(/([A-Z]{3})\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*([A-Z]{3})/i);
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

  useEffect(() => {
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
                  onDetected(parsed);
                }
              }
            } catch {
              // Ignore single-frame detection errors
            }
          }, 400);
        } else {
          setCamError('Live QR auto-detect requires Chrome/Edge. You can still test with the QR string input below.');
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
  }, [fallbackCurrency, onDetected]);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm flex items-center gap-1.5">
            <Camera className="w-4 h-4 text-emerald-600" /> Scan Merchant QR
          </h3>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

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
              placeholder={`e.g. ${fallbackCurrency} 85 or upi://pay?pn=Cafe&am=60&cu=${fallbackCurrency}`}
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              className="flex-1 px-2.5 py-1.5 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent"
            />
            <button
              onClick={() => {
                const parsed = parseQrPayload(rawInput, fallbackCurrency);
                if (parsed) onDetected(parsed);
              }}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1"
            >
              <QrCode className="w-3.5 h-3.5" /> Parse
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}