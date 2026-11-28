import React from 'react';
import { LogOut } from 'lucide-react';
import { CultureCafeLogo, MandalaPatternBand } from './MandalaPattern';
import { PWAInstallButton } from './PWAInstallPrompt';
import type { ActiveSession } from '../lib/api';

interface HeaderProps {
  session: ActiveSession | null;
  pageTitle: string;
  onLogout: () => void;
}

/**
 * Header on every screen:
 * Terracotta (#B5532A) background, small logo (~40px), role-specific title in Bebas Neue,
 * signed-in identity + Sign Out control (strict single-login separation — no cross-role switcher),
 * PWA install button, and mandala pattern band underneath.
 */
export const Header: React.FC<HeaderProps> = ({ session, pageTitle, onLogout }) => {
  const roleLabel =
    session?.role === 'owner'
      ? 'Owner'
      : session?.role === 'cashier'
      ? 'Cashier'
      : session?.role === 'customer'
      ? 'Member'
      : '';

  return (
    <header className="sticky top-0 z-40 w-full bg-[#B5532A] text-white shadow-sm overflow-x-hidden">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
        {/* Zone 1: Brand Logo (40px) + Page Title in Bebas Neue */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <CultureCafeLogo size="sm" />
          <div className="min-w-0">
            <span className="hidden sm:block font-display-bebas text-2xl tracking-wider text-white leading-none whitespace-nowrap truncate">
              {pageTitle}
            </span>
            <span className="sm:hidden font-display-bebas text-lg tracking-wide text-white leading-none whitespace-nowrap block truncate">
              Culture Cafe
            </span>
            {session && (
              <span className="block text-[11px] text-[#FBF3E6]/90 leading-tight truncate">
                {session.name} · {roleLabel}
              </span>
            )}
          </div>
        </div>

        {/* Zone 2: Actions (PWA Install + Sign Out when logged in) */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />

          {session && (
            <button
              type="button"
              onClick={onLogout}
              data-testid="header-sign-out"
              aria-label="Sign out of current session"
              className="min-h-[38px] px-3 sm:px-3.5 py-1.5 rounded-xl bg-[#7B3519] hover:bg-[#3A1F10] active:bg-[#3A1F10] border border-[#E6C9A0]/40 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>Sign Out</span>
            </button>
          )}
        </div>
      </div>

      {/* Thin repeating Mandala Pattern Band under the header */}
      <MandalaPatternBand height={10} variant="header" />
    </header>
  );
};
