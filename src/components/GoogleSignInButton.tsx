import React, { useEffect, useRef, useState } from 'react';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
            auto_select?: boolean;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              width?: number;
              logo_alignment?: 'left' | 'center';
            }
          ) => void;
        };
      };
    };
  }
}

let gsiLoadPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window unavailable'));
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (gsiLoadPromise) {
    return gsiLoadPromise;
  }

  gsiLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script.')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gsiLoadPromise = null;
      reject(new Error('Unable to load Google Sign-In. Check your internet connection or ad-blocker.'));
    };
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

interface GoogleSignInButtonProps {
  clientId: string | null;
  label: string;
  buttonText?: 'signin_with' | 'signup_with' | 'continue_with';
  showDivider?: boolean;
  disabled?: boolean;
  onCredential: (idToken: string) => Promise<void>;
  onError: (message: string) => void;
  helperText?: string;
}

function GoogleGlyph() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.15 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.02c-.25-.73-.39-1.52-.39-2.32s.14-1.59.39-2.32V6.24H1.03C.37 7.55 0 9.03 0 11.7s.37 4.15 1.03 5.46l4-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.85 1.03 6.24l4 3.14c.98-2.94 3.73-5.13 6.97-5.13Z"
      />
    </svg>
  );
}

export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  clientId,
  label,
  buttonText = 'continue_with',
  showDivider = true,
  disabled = false,
  onCredential,
  onError,
  helperText,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const credentialHandlerRef = useRef(onCredential);
  const errorHandlerRef = useRef(onError);
  const [sdkReady, setSdkReady] = useState(false);

  credentialHandlerRef.current = onCredential;
  errorHandlerRef.current = onError;

  useEffect(() => {
    if (!clientId) {
      setSdkReady(false);
      return;
    }

    let cancelled = false;
    loadGoogleIdentityScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.google?.accounts?.id) return;
        const container = containerRef.current;
        container.innerHTML = '';
        const width = Math.max(220, Math.min(380, container.clientWidth || 320));
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (resp) => {
            if (!resp?.credential) {
              errorHandlerRef.current('Google sign-in was cancelled or returned no credential.');
              return;
            }
            void credentialHandlerRef.current(resp.credential);
          },
        });
        window.google.accounts.id.renderButton(container, {
          theme: 'outline',
          size: 'large',
          shape: 'rectangular',
          text: buttonText,
          width,
          logo_alignment: 'left',
        });
        setSdkReady(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSdkReady(false);
          if (err instanceof Error) errorHandlerRef.current(err.message);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [clientId, buttonText]);

  return (
    <div className="space-y-2.5">
      {showDivider && (
        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-[#E6C9A0]" />
          <span className="mx-3 shrink-0 text-[11px] font-semibold uppercase tracking-wider text-[#7B3519]">
            Or
          </span>
          <div className="flex-grow border-t border-[#E6C9A0]" />
        </div>
      )}

      {clientId ? (
        <div className={disabled ? 'opacity-60 pointer-events-none' : ''}>
          <div
            ref={containerRef}
            data-testid="google-signin-container"
            className="w-full min-h-[44px] flex items-center justify-center"
          />
          {!sdkReady && (
            <div className="text-center text-xs text-[#7B3519] py-1">
              Loading Google Sign-In...
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          data-testid="google-signin-fallback"
          onClick={() =>
            onError(
              'Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID in Railway / server environment variables.'
            )
          }
          className="w-full min-h-[46px] px-4 rounded-xl bg-white hover:bg-[#FBF3E6] border border-[#7B3519]/50 text-[#3A1F10] font-semibold text-sm flex items-center justify-center gap-2.5 transition-colors cursor-pointer shadow-2xs"
        >
          <GoogleGlyph />
          <span>{label}</span>
        </button>
      )}

      {helperText && <p className="text-[11px] text-[#7B3519] text-center">{helperText}</p>}
    </div>
  );
};
