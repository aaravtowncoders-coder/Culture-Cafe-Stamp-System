import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X, WifiOff } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(userAgent);
    setIsIOS(isIOSDevice);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (isInstallable) {
            void install();
          } else {
            setShowGuideModal(true);
          }
        }}
        aria-label="Add Culture Cafe to Home Screen"
        className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#7B3519] text-white text-xs font-medium flex items-center gap-1.5 hover:bg-[#3A1F10] active:bg-[#141010] transition-colors whitespace-nowrap shrink-0 cursor-pointer border border-[#E6C9A0]/40"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">Install App</span>
        <span className="sm:hidden">Install</span>
      </button>

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#141010]/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
        >
          <div className="w-full max-w-sm rounded-2xl bg-[#FBF3E6] border-2 border-[#7B3519] p-5 text-[#3A1F10] shadow-lg">
            <div className="flex items-center justify-between border-b border-[#E6C9A0] pb-3">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-[#B5532A]" />
                <h3 id="pwa-install-title" className="font-display-bebas text-2xl text-[#7B3519] tracking-wide">
                  Add to Home Screen
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="Close install guide"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[#7B3519] hover:bg-[#E6C9A0]/40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-sm leading-relaxed">
              <p>
                Install <strong>Culture Cafe</strong> on your phone for 1-tap access at the counter (no app store download needed):
              </p>
              <ol className="list-decimal list-inside space-y-2 bg-white p-3.5 rounded-xl border border-[#E6C9A0]">
                <li>
                  <strong>iPhone / Safari:</strong> Tap the <strong>Share</strong> icon at the bottom, then tap <strong>Add to Home Screen</strong>.
                </li>
                <li>
                  <strong>Android / Chrome:</strong> Tap the <strong>⋮ Menu</strong> in the top-right corner and select <strong>Install App</strong> or <strong>Add to Home Screen</strong>.
                </li>
              </ol>
            </div>
            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="mt-5 w-full min-h-[48px] rounded-xl bg-[#B5532A] active:bg-[#7B3519] text-white font-medium text-sm transition-colors cursor-pointer"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed top-16 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-xl bg-[#B7791F] px-4 py-2 text-xs font-medium text-white shadow-md border border-[#FBF3E6]"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>Offline Mode — Showing cached stamp card</span>
    </div>
  );
};
