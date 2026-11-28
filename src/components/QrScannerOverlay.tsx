import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  Camera,
  CheckCircle2,
  AlertCircle,
  X,
  QrCode,
  RefreshCw,
} from 'lucide-react';
import { MandalaPatternBand } from './MandalaPattern';

export interface QrScanFeedback {
  ok: boolean;
  message: string;
}

interface QrScannerOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  onScanQrToken: (token: string) => Promise<QrScanFeedback>;
}

/**
 * Full-screen Culture Cafe camera QR scanner overlay powered by html5-qrcode.
 * Hooks directly into handleScanQrToken with a scanning guide, live feedback,
 * and a manual CCQR token fallback for devices without camera access.
 */
export const QrScannerOverlay: React.FC<QrScannerOverlayProps> = ({
  isOpen,
  onClose,
  onScanQrToken,
}) => {
  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'unavailable'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanFeedback, setScanFeedback] = useState<QrScanFeedback | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [manualToken, setManualToken] = useState('');

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const isProcessingRef = useRef(false);
  const onScanRef = useRef(onScanQrToken);
  onScanRef.current = onScanQrToken;

  const stopCameraCleanly = async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (!instance) return;
    try {
      await instance.stop();
    } catch {
      // already stopped
    }
    try {
      instance.clear();
    } catch {
      // ignore cleanup errors
    }
  };

  useEffect(() => {
    if (!isOpen) {
      void stopCameraCleanly();
      setScanFeedback(null);
      setCameraError(null);
      setManualToken('');
      setIsVerifying(false);
      isProcessingRef.current = false;
      return;
    }

    let cancelled = false;
    setCameraState('starting');
    setCameraError(null);
    setScanFeedback(null);
    isProcessingRef.current = false;

    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const readerEl = document.getElementById('culture-cafe-qr-overlay-reader');
      if (!readerEl) return;

      const html5QrCode = new Html5Qrcode('culture-cafe-qr-overlay-reader');
      scannerRef.current = html5QrCode;

      html5QrCode
        .start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          async (decodedText) => {
            if (isProcessingRef.current) return;
            isProcessingRef.current = true;
            setIsVerifying(true);
            const result = await onScanRef.current(decodedText.trim());
            if (cancelled) return;
            setIsVerifying(false);
            setScanFeedback(result);

            if (result.ok) {
              await stopCameraCleanly();
              window.setTimeout(() => {
                if (!cancelled) onClose();
              }, 850);
            } else {
              // Allow cashier to scan again after a brief pause
              window.setTimeout(() => {
                isProcessingRef.current = false;
              }, 1500);
            }
          },
          () => {
            // Frame had no QR code; continue scanning silently
          }
        )
        .then(() => {
          if (!cancelled) {
            setCameraState('active');
          }
        })
        .catch(() => {
          if (!cancelled) {
            setCameraState('unavailable');
            setCameraError(
              'Camera access is unavailable or blocked in this browser. Grant camera permission over HTTPS, or paste the customer’s 60-second CCQR token below.'
            );
          }
        });
    }, 100);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      void stopCameraCleanly();
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualToken.trim();
    if (!cleaned || isVerifying) return;
    setIsVerifying(true);
    setScanFeedback(null);
    const result = await onScanQrToken(cleaned);
    setIsVerifying(false);
    setScanFeedback(result);
    if (result.ok) {
      setManualToken('');
      await stopCameraCleanly();
      window.setTimeout(() => {
        onClose();
      }, 650);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#141010]/85 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-scanner-overlay-title"
      data-testid="qr-scanner-overlay"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#FBF3E6] border-2 border-[#7B3519] shadow-xl overflow-hidden text-[#3A1F10]">
        <div className="bg-[#B5532A] text-white px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Camera className="w-5 h-5 shrink-0" />
            <h2
              id="qr-scanner-overlay-title"
              className="font-display-bebas text-2xl tracking-wider leading-none"
            >
              Scan Customer QR Code
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR scanner"
            className="min-h-[38px] min-w-[38px] rounded-xl bg-[#7B3519] hover:bg-[#141010]/40 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <MandalaPatternBand height={10} variant="header" />

        <div className="p-4 sm:p-5 space-y-4">
          {/* Live Feedback Banner */}
          {scanFeedback && (
            <div
              role="alert"
              data-testid="scanner-overlay-feedback"
              className={`rounded-xl p-3.5 text-white text-xs sm:text-sm font-medium flex items-start gap-2.5 ${
                scanFeedback.ok ? 'bg-[#2F7D4F]' : 'bg-[#B3261E]'
              }`}
            >
              {scanFeedback.ok ? (
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              )}
              <span>{scanFeedback.message}</span>
            </div>
          )}

          {/* Camera Viewport with Scanning Guide Frame */}
          <div className="relative rounded-2xl bg-[#141010] overflow-hidden min-h-[250px] flex flex-col items-center justify-center border-2 border-[#7B3519]">
            <div
              id="culture-cafe-qr-overlay-reader"
              className="w-full max-w-[320px] mx-auto"
            />

            {/* Terracotta Viewfinder Corner Brackets */}
            {cameraState === 'active' && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <div className="w-52 h-52 relative">
                  <span className="absolute top-0 left-0 w-7 h-7 border-t-4 border-l-4 border-[#E6C9A0] rounded-tl-lg" />
                  <span className="absolute top-0 right-0 w-7 h-7 border-t-4 border-r-4 border-[#E6C9A0] rounded-tr-lg" />
                  <span className="absolute bottom-0 left-0 w-7 h-7 border-b-4 border-l-4 border-[#E6C9A0] rounded-bl-lg" />
                  <span className="absolute bottom-0 right-0 w-7 h-7 border-b-4 border-r-4 border-[#E6C9A0] rounded-br-lg" />
                </div>
              </div>
            )}

            {cameraState === 'starting' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[#FBF3E6] bg-[#141010]/90 p-4 text-center">
                <RefreshCw className="w-6 h-6 animate-spin text-[#E6C9A0]" />
                <p className="text-xs font-medium">Starting rear camera scanner...</p>
              </div>
            )}

            {cameraState === 'unavailable' && (
              <div className="p-5 text-center space-y-2 text-[#FBF3E6]">
                <QrCode className="w-10 h-10 mx-auto text-[#E6C9A0]" />
                <p className="text-sm font-semibold">Camera Unavailable</p>
                <p className="text-xs text-[#E6C9A0] leading-relaxed">{cameraError}</p>
              </div>
            )}
          </div>

          <p className="text-xs text-center text-[#7B3519] font-medium">
            {isVerifying
              ? 'Verifying signed 60-second Culture Cafe QR token...'
              : 'Align the customer’s live rotating QR code inside the frame. Screenshots expire after 60 seconds.'}
          </p>

          {/* Manual Token Fallback for Desktop / Camera-Blocked Environments */}
          <form
            onSubmit={handleManualSubmit}
            className="pt-3 border-t border-[#E6C9A0] space-y-2.5"
          >
            <label
              htmlFor="overlay-manual-qr-token"
              className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519]"
            >
              Manual Token Fallback (If Camera Unavailable)
            </label>
            <div className="flex gap-2">
              <input
                id="overlay-manual-qr-token"
                type="text"
                placeholder="Paste live CCQR token..."
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                className="flex-1 min-h-[44px] px-3 rounded-xl bg-white border border-[#7B3519] text-xs text-[#3A1F10] focus:outline-none focus:ring-2 focus:ring-[#B5532A]"
              />
              <button
                type="submit"
                disabled={isVerifying || !manualToken.trim()}
                className="min-h-[44px] px-4 rounded-xl bg-[#B5532A] hover:bg-[#7B3519] disabled:bg-[#E6C9A0] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {isVerifying ? 'Checking...' : 'Verify'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
