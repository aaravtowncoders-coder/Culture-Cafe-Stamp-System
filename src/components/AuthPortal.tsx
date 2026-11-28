import React, { useState } from 'react';
import {
  UserCheck,
  QrCode,
  ShieldCheck,
  AlertCircle,
  Eye,
  EyeOff,
  Lock,
  UserPlus,
} from 'lucide-react';
import { CultureCafeLogo, MandalaPatternBand } from './MandalaPattern';
import { GoogleSignInButton } from './GoogleSignInButton';
import type { AuthStatusPayload, SessionRole } from '../lib/api';

interface AuthPortalProps {
  authStatus: AuthStatusPayload;
  initialRole?: SessionRole;
  onCustomerLogin: (phone: string, pin: string) => Promise<{ ok: boolean; error?: string }>;
  onCustomerSignup: (
    name: string,
    phone: string,
    pin: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onCashierLogin: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  onOwnerLogin: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  onBootstrapOwners: (payload: {
    owner1Name: string;
    owner1Email: string;
    owner1Password: string;
    owner2Name?: string;
    owner2Email?: string;
    owner2Password?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onGoogleAuth: (
    idToken: string,
    role: SessionRole,
    mode: 'login' | 'signup' | 'bootstrap'
  ) => Promise<{ ok: boolean; error?: string }>;
}

/**
 * Dedicated Login Portal for Culture Cafe with strict single-role sign-in:
 * - Customer Login / Sign Up (+1 Welcome Stamp)
 * - Cashier Login (Email + Password)
 * - Owner Login (Email + Password, or First-Run 1-or-2 Owner Setup on fresh cafe)
 */
export const AuthPortal: React.FC<AuthPortalProps> = ({
  authStatus,
  initialRole = 'customer',
  onCustomerLogin,
  onCustomerSignup,
  onCashierLogin,
  onOwnerLogin,
  onBootstrapOwners,
  onGoogleAuth,
}) => {
  const [selectedRole, setSelectedRole] = useState<SessionRole>(initialRole);
  const [customerMode, setCustomerMode] = useState<'login' | 'signup'>('login');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Customer fields
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custPin, setCustPin] = useState('');
  const [showPin, setShowPin] = useState(false);

  // Cashier fields
  const [cashierEmail, setCashierEmail] = useState('');
  const [cashierPassword, setCashierPassword] = useState('');
  const [showCashierPass, setShowCashierPass] = useState(false);

  // Owner login fields
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [showOwnerPass, setShowOwnerPass] = useState(false);

  // First-Run Owner Setup fields (supports 1 or 2 Owners right away)
  const [owner1Name, setOwner1Name] = useState('');
  const [owner1Email, setOwner1Email] = useState('');
  const [owner1Password, setOwner1Password] = useState('');
  const [includeOwner2, setIncludeOwner2] = useState(true);
  const [owner2Name, setOwner2Name] = useState('');
  const [owner2Email, setOwner2Email] = useState('');
  const [owner2Password, setOwner2Password] = useState('');

  const switchRole = (role: SessionRole) => {
    setSelectedRole(role);
    setErrorMsg(null);
  };

  const handleCustomerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSubmitting(true);
    const res =
      customerMode === 'login'
        ? await onCustomerLogin(custPhone, custPin)
        : await onCustomerSignup(custName, custPhone, custPin);
    setIsSubmitting(false);
    if (!res.ok) setErrorMsg(res.error ?? 'Unable to sign in.');
  };

  const handleCashierSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSubmitting(true);
    const res = await onCashierLogin(cashierEmail, cashierPassword);
    setIsSubmitting(false);
    if (!res.ok) setErrorMsg(res.error ?? 'Cashier login failed.');
  };

  const handleOwnerLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSubmitting(true);
    const res = await onOwnerLogin(ownerEmail, ownerPassword);
    setIsSubmitting(false);
    if (!res.ok) setErrorMsg(res.error ?? 'Owner login failed.');
  };

  const handleOwnerBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSubmitting(true);
    const res = await onBootstrapOwners({
      owner1Name,
      owner1Email,
      owner1Password,
      ...(includeOwner2 && (owner2Name.trim() || owner2Email.trim() || owner2Password)
        ? {
            owner2Name,
            owner2Email,
            owner2Password,
          }
        : {}),
    });
    setIsSubmitting(false);
    if (!res.ok) setErrorMsg(res.error ?? 'Owner setup failed.');
  };

  const handleGoogleCredential = async (
    idToken: string,
    role: SessionRole,
    mode: 'login' | 'signup' | 'bootstrap'
  ) => {
    setErrorMsg(null);
    setIsSubmitting(true);
    const res = await onGoogleAuth(idToken, role, mode);
    setIsSubmitting(false);
    if (!res.ok) setErrorMsg(res.error ?? 'Google sign-in failed.');
  };

  return (
    <div className="min-h-[calc(100vh-4.5rem)] bg-[#B5532A] text-white flex flex-col justify-between">
      <div className="max-w-md w-full mx-auto px-4 pt-6 pb-8 flex-1 flex flex-col items-center">
        {/* Large centered Culture Cafe Logo with clear space equal to height of "C" */}
        <div className="my-2 flex flex-col items-center text-center">
          <CultureCafeLogo size="lg" />
          <h1 className="mt-3 font-display-bebas text-4xl sm:text-5xl tracking-wider text-[#141010] leading-none">
            Culture Cafe
          </h1>
          <p className="mt-1.5 text-sm text-white/95 font-medium">
            Digital Stamp Card · 5 Valid Stamps Unlock a Reward
          </p>
        </div>

        {/* Cream Auth Portal Card */}
        <div className="w-full mt-4 rounded-2xl bg-[#FBF3E6] border-2 border-[#7B3519] text-[#3A1F10] shadow-lg overflow-hidden">
          <MandalaPatternBand height={10} variant="header" />

          <div className="p-5 sm:p-6">
            {/* Role Login Selector (Dedicated Login Screen per Role) */}
            <div
              role="tablist"
              aria-label="Choose Login Screen"
              className="grid grid-cols-3 gap-1.5 p-1 bg-[#E6C9A0]/65 rounded-xl border border-[#7B3519]/25 mb-5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={selectedRole === 'customer'}
                data-testid="login-tab-customer"
                onClick={() => switchRole('customer')}
                className={`min-h-[44px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  selectedRole === 'customer'
                    ? 'bg-[#B5532A] text-white shadow-xs'
                    : 'text-[#7B3519] hover:bg-[#E6C9A0]'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Customer</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={selectedRole === 'cashier'}
                data-testid="login-tab-cashier"
                onClick={() => switchRole('cashier')}
                className={`min-h-[44px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  selectedRole === 'cashier'
                    ? 'bg-[#B5532A] text-white shadow-xs'
                    : 'text-[#7B3519] hover:bg-[#E6C9A0]'
                }`}
              >
                <QrCode className="w-3.5 h-3.5 shrink-0" />
                <span>Cashier</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={selectedRole === 'owner'}
                data-testid="login-tab-owner"
                onClick={() => switchRole('owner')}
                className={`min-h-[44px] px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  selectedRole === 'owner'
                    ? 'bg-[#B5532A] text-white shadow-xs'
                    : 'text-[#7B3519] hover:bg-[#E6C9A0]'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Owner</span>
              </button>
            </div>

            {errorMsg && (
              <div
                role="alert"
                data-testid="auth-error-banner"
                className="mb-4 p-3.5 rounded-xl bg-[#B3261E] text-white text-xs sm:text-sm font-medium flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* ==============================================================
                1. CUSTOMER LOGIN / SIGN UP
               ============================================================== */}
            {selectedRole === 'customer' && (
              <div className="space-y-4">
                <div className="flex items-baseline justify-between gap-2 border-b border-[#E6C9A0] pb-2.5">
                  <h2 className="font-display-bebas text-2xl text-[#7B3519] tracking-wide">
                    {customerMode === 'login' ? 'Customer Login' : 'New Customer Sign Up'}
                  </h2>
                  <button
                    type="button"
                    data-testid="toggle-customer-auth-mode"
                    onClick={() => {
                      setCustomerMode((prev) => (prev === 'login' ? 'signup' : 'login'));
                      setErrorMsg(null);
                    }}
                    className="text-xs font-semibold text-[#B5532A] underline underline-offset-2 cursor-pointer"
                  >
                    {customerMode === 'login' ? 'New here? Sign Up' : 'Have an account? Login'}
                  </button>
                </div>

                <form onSubmit={handleCustomerSubmit} className="space-y-4">
                  {customerMode === 'signup' && (
                    <div>
                      <label
                        htmlFor="customer-name"
                        className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1.5"
                      >
                        Your Full Name
                      </label>
                      <input
                        id="customer-name"
                        type="text"
                        required
                        maxLength={80}
                        placeholder="e.g. Ananya Verma"
                        value={custName}
                        onChange={(e) => setCustName(e.target.value)}
                        className="w-full min-h-[48px] px-3.5 rounded-xl bg-white border border-[#7B3519] text-[#3A1F10] text-base focus:outline-none focus:ring-2 focus:ring-[#B5532A]"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="customer-phone"
                      className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1.5"
                    >
                      10-Digit Indian Mobile Number
                    </label>
                    <input
                      id="customer-phone"
                      type="tel"
                      inputMode="numeric"
                      required
                      maxLength={10}
                      placeholder="9876543210"
                      value={custPhone}
                      onChange={(e) => setCustPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      className="w-full min-h-[48px] px-3.5 rounded-xl bg-white border border-[#7B3519] text-[#3A1F10] text-base tabular-nums focus:outline-none focus:ring-2 focus:ring-[#B5532A]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="customer-pin"
                      className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1.5"
                    >
                      4-Digit Secret PIN
                    </label>
                    <div className="relative">
                      <input
                        id="customer-pin"
                        type={showPin ? 'text' : 'password'}
                        inputMode="numeric"
                        required
                        maxLength={4}
                        placeholder="••••"
                        value={custPin}
                        onChange={(e) => setCustPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                        className="w-full min-h-[48px] pl-3.5 pr-11 rounded-xl bg-white border border-[#7B3519] text-[#3A1F10] text-base tracking-widest tabular-nums focus:outline-none focus:ring-2 focus:ring-[#B5532A]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPin((p) => !p)}
                        aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-[#7B3519] cursor-pointer"
                      >
                        {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-[#7B3519]">
                      No SMS OTP needed. Account locks for 15 mins after 5 wrong PIN attempts.
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    data-testid="customer-auth-submit"
                    className="w-full min-h-[50px] rounded-xl bg-[#B5532A] hover:bg-[#7B3519] active:bg-[#7B3519] disabled:opacity-60 text-white font-semibold text-base transition-colors cursor-pointer shadow-xs"
                  >
                    {isSubmitting
                      ? 'Please wait...'
                      : customerMode === 'login'
                      ? 'Sign In to My Stamp Card'
                      : 'Sign Up & Claim 1 Welcome Stamp'}
                  </button>
                </form>

                <GoogleSignInButton
                  key={`google-customer-${customerMode}`}
                  clientId={authStatus.googleClientId}
                  label={
                    customerMode === 'signup'
                      ? 'Sign up with Google (+1 Welcome Stamp)'
                      : 'Continue with Google'
                  }
                  buttonText={customerMode === 'signup' ? 'signup_with' : 'continue_with'}
                  disabled={isSubmitting}
                  onCredential={(tok) => handleGoogleCredential(tok, 'customer', customerMode)}
                  onError={(msg) => setErrorMsg(msg)}
                  helperText={
                    customerMode === 'signup'
                      ? 'Instant Google sign-up also grants 1 Welcome Stamp automatically.'
                      : 'First-time Google users get a Stamp Card + 1 Welcome Stamp automatically.'
                  }
                />
              </div>
            )}

            {/* ==============================================================
                2. CASHIER COUNTER LOGIN
               ============================================================== */}
            {selectedRole === 'cashier' && (
              <div className="space-y-4">
                <div className="border-b border-[#E6C9A0] pb-2.5">
                  <h2 className="font-display-bebas text-2xl text-[#7B3519] tracking-wide">
                    Cashier Counter Login
                  </h2>
                  <p className="text-xs text-[#7B3519]">
                    Sign in with the staff email and password created by your cafe owner.
                  </p>
                </div>

                {authStatus.cashierCount === 0 && (
                  <div className="rounded-xl bg-[#E6C9A0]/50 border border-[#7B3519]/30 p-3 text-xs text-[#3A1F10]">
                    No cashier accounts have been created yet. An Owner must sign in and add a Cashier account first (up to {authStatus.maxCashiers} cashiers).
                  </div>
                )}

                <form onSubmit={handleCashierSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="cashier-email"
                      className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1.5"
                    >
                      Cashier Email Address
                    </label>
                    <input
                      id="cashier-email"
                      type="email"
                      required
                      placeholder="cashier@culturecafe.in"
                      value={cashierEmail}
                      onChange={(e) => setCashierEmail(e.target.value)}
                      className="w-full min-h-[48px] px-3.5 rounded-xl bg-white border border-[#7B3519] text-[#3A1F10] text-base focus:outline-none focus:ring-2 focus:ring-[#B5532A]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="cashier-password"
                      className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1.5"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="cashier-password"
                        type={showCashierPass ? 'text' : 'password'}
                        required
                        placeholder="Enter cashier password"
                        value={cashierPassword}
                        onChange={(e) => setCashierPassword(e.target.value)}
                        className="w-full min-h-[48px] pl-3.5 pr-11 rounded-xl bg-white border border-[#7B3519] text-[#3A1F10] text-base focus:outline-none focus:ring-2 focus:ring-[#B5532A]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCashierPass((p) => !p)}
                        aria-label={showCashierPass ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-[#7B3519] cursor-pointer"
                      >
                        {showCashierPass ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    data-testid="cashier-login-submit"
                    className="w-full min-h-[50px] rounded-xl bg-[#B5532A] hover:bg-[#7B3519] active:bg-[#7B3519] disabled:opacity-60 text-white font-semibold text-base transition-colors cursor-pointer shadow-xs"
                  >
                    {isSubmitting ? 'Signing In...' : 'Open Counter Scanner'}
                  </button>
                </form>

                <GoogleSignInButton
                  key="google-cashier-login"
                  clientId={authStatus.googleClientId}
                  label="Sign in with Google (Cashier)"
                  buttonText="signin_with"
                  disabled={isSubmitting}
                  onCredential={(tok) => handleGoogleCredential(tok, 'cashier', 'login')}
                  onError={(msg) => setErrorMsg(msg)}
                  helperText="Only Cashier Google emails added by a cafe owner can sign in."
                />
              </div>
            )}

            {/* ==============================================================
                3. OWNER LOGIN OR FIRST-RUN 2-OWNER SETUP
               ============================================================== */}
            {selectedRole === 'owner' && (
              <div className="space-y-4">
                {authStatus.ownerBootstrapRequired ? (
                  <>
                    <div className="border-b border-[#E6C9A0] pb-2.5">
                      <h2 className="font-display-bebas text-2xl text-[#7B3519] tracking-wide flex items-center gap-1.5">
                        <UserPlus className="w-5 h-5 text-[#B5532A]" />
                        <span>First-Time Owner Setup (Up to 2 Owners)</span>
                      </h2>
                      <p className="text-xs text-[#7B3519] mt-0.5">
                        Claim your Culture Cafe Owner accounts now. You can configure Primary Owner and Co-Owner right away, or add the second owner later from the dashboard.
                      </p>
                    </div>

                    <form onSubmit={handleOwnerBootstrapSubmit} className="space-y-4">
                      <div className="space-y-3 p-3.5 rounded-xl bg-white border border-[#7B3519]/30">
                        <p className="text-xs font-bold uppercase tracking-wider text-[#B5532A]">
                          Owner 1 (Primary Owner)
                        </p>
                        <div>
                          <label
                            htmlFor="bootstrap-owner1-name"
                            className="block text-xs font-semibold text-[#7B3519] mb-1"
                          >
                            Full Name
                          </label>
                          <input
                            id="bootstrap-owner1-name"
                            type="text"
                            required
                            maxLength={80}
                            placeholder="e.g. Aarav Sharma"
                            value={owner1Name}
                            onChange={(e) => setOwner1Name(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/50 text-sm"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="bootstrap-owner1-email"
                            className="block text-xs font-semibold text-[#7B3519] mb-1"
                          >
                            Email Address
                          </label>
                          <input
                            id="bootstrap-owner1-email"
                            type="email"
                            required
                            placeholder="owner1@culturecafe.in"
                            value={owner1Email}
                            onChange={(e) => setOwner1Email(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/50 text-sm"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="bootstrap-owner1-password"
                            className="block text-xs font-semibold text-[#7B3519] mb-1"
                          >
                            Password (min 6 characters)
                          </label>
                          <input
                            id="bootstrap-owner1-password"
                            type="password"
                            required
                            minLength={6}
                            placeholder="Choose a strong password"
                            value={owner1Password}
                            onChange={(e) => setOwner1Password(e.target.value)}
                            className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/50 text-sm"
                          />
                        </div>
                      </div>

                      <div className="space-y-3 p-3.5 rounded-xl bg-white border border-[#7B3519]/30">
                        <label className="flex items-center justify-between gap-2 cursor-pointer">
                          <span className="text-xs font-bold uppercase tracking-wider text-[#7B3519]">
                            Owner 2 (Co-Owner · Optional Now)
                          </span>
                          <input
                            type="checkbox"
                            checked={includeOwner2}
                            onChange={(e) => setIncludeOwner2(e.target.checked)}
                            className="w-4 h-4 accent-[#B5532A]"
                          />
                        </label>

                        {includeOwner2 && (
                          <div className="space-y-3 pt-1">
                            <div>
                              <label
                                htmlFor="bootstrap-owner2-name"
                                className="block text-xs font-semibold text-[#7B3519] mb-1"
                              >
                                Co-Owner Name
                              </label>
                              <input
                                id="bootstrap-owner2-name"
                                type="text"
                                required={includeOwner2}
                                maxLength={80}
                                placeholder="e.g. Meera Kapoor"
                                value={owner2Name}
                                onChange={(e) => setOwner2Name(e.target.value)}
                                className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/50 text-sm"
                              />
                            </div>
                            <div>
                              <label
                                htmlFor="bootstrap-owner2-email"
                                className="block text-xs font-semibold text-[#7B3519] mb-1"
                              >
                                Co-Owner Email
                              </label>
                              <input
                                id="bootstrap-owner2-email"
                                type="email"
                                required={includeOwner2}
                                placeholder="owner2@culturecafe.in"
                                value={owner2Email}
                                onChange={(e) => setOwner2Email(e.target.value)}
                                className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/50 text-sm"
                              />
                            </div>
                            <div>
                              <label
                                htmlFor="bootstrap-owner2-password"
                                className="block text-xs font-semibold text-[#7B3519] mb-1"
                              >
                                Co-Owner Password (min 6 characters)
                              </label>
                              <input
                                id="bootstrap-owner2-password"
                                type="password"
                                required={includeOwner2}
                                minLength={6}
                                placeholder="Choose a strong password"
                                value={owner2Password}
                                onChange={(e) => setOwner2Password(e.target.value)}
                                className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/50 text-sm"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      <button
                        type="submit"
                        disabled={isSubmitting}
                        data-testid="owner-bootstrap-submit"
                        className="w-full min-h-[50px] rounded-xl bg-[#B5532A] hover:bg-[#7B3519] active:bg-[#7B3519] disabled:opacity-60 text-white font-semibold text-base transition-colors cursor-pointer shadow-xs"
                      >
                        {isSubmitting
                          ? 'Setting Up Owners...'
                          : includeOwner2
                          ? 'Save Both Owners & Enter Dashboard'
                          : 'Save Primary Owner & Enter Dashboard'}
                      </button>
                    </form>

                    <GoogleSignInButton
                      key="google-owner-bootstrap"
                      clientId={authStatus.googleClientId}
                      label="Claim Primary Owner with Google"
                      buttonText="continue_with"
                      disabled={isSubmitting}
                      onCredential={(tok) => handleGoogleCredential(tok, 'owner', 'bootstrap')}
                      onError={(msg) => setErrorMsg(msg)}
                      helperText="Claims Primary Owner using your Google email (you can add a Co-Owner inside the dashboard)."
                    />
                  </>
                ) : (
                  <>
                    <div className="border-b border-[#E6C9A0] pb-2.5">
                      <h2 className="font-display-bebas text-2xl text-[#7B3519] tracking-wide">
                        Owner Dashboard Login
                      </h2>
                      <p className="text-xs text-[#7B3519]">
                        Sign in with either Primary Owner or Co-Owner credentials ({authStatus.ownerCount} of {authStatus.maxOwners} owners configured).
                      </p>
                    </div>

                    <form onSubmit={handleOwnerLoginSubmit} className="space-y-4">
                      <div>
                        <label
                          htmlFor="owner-email"
                          className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1.5"
                        >
                          Owner Email Address
                        </label>
                        <input
                          id="owner-email"
                          type="email"
                          required
                          placeholder="owner@culturecafe.in"
                          value={ownerEmail}
                          onChange={(e) => setOwnerEmail(e.target.value)}
                          className="w-full min-h-[48px] px-3.5 rounded-xl bg-white border border-[#7B3519] text-[#3A1F10] text-base focus:outline-none focus:ring-2 focus:ring-[#B5532A]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="owner-password"
                          className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1.5"
                        >
                          Password
                        </label>
                        <div className="relative">
                          <input
                            id="owner-password"
                            type={showOwnerPass ? 'text' : 'password'}
                            required
                            placeholder="Enter owner password"
                            value={ownerPassword}
                            onChange={(e) => setOwnerPassword(e.target.value)}
                            className="w-full min-h-[48px] pl-3.5 pr-11 rounded-xl bg-white border border-[#7B3519] text-[#3A1F10] text-base focus:outline-none focus:ring-2 focus:ring-[#B5532A]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowOwnerPass((p) => !p)}
                            aria-label={showOwnerPass ? 'Hide password' : 'Show password'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-[#7B3519] cursor-pointer"
                          >
                            {showOwnerPass ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={isSubmitting}
                        data-testid="owner-login-submit"
                        className="w-full min-h-[50px] rounded-xl bg-[#B5532A] hover:bg-[#7B3519] active:bg-[#7B3519] disabled:opacity-60 text-white font-semibold text-base transition-colors cursor-pointer shadow-xs"
                      >
                        {isSubmitting ? 'Signing In...' : 'Sign In to Owner Dashboard'}
                      </button>
                    </form>

                    <GoogleSignInButton
                      key="google-owner-login"
                      clientId={authStatus.googleClientId}
                      label="Sign in with Google (Owner)"
                      buttonText="signin_with"
                      disabled={isSubmitting}
                      onCredential={(tok) => handleGoogleCredential(tok, 'owner', 'login')}
                      onError={(msg) => setErrorMsg(msg)}
                      helperText="Only authorized Owner Google emails can access Owner Dashboard."
                    />
                  </>
                )}
              </div>
            )}

            {/* Single-Session Policy Notice */}
            <div className="mt-5 pt-3.5 border-t border-[#E6C9A0] flex items-start gap-2 text-xs text-[#7B3519]">
              <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#B5532A]" />
              <span>
                One active login is allowed at a time (Customer, Cashier, or Owner). Sign out before switching accounts.
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Footer with Mandala Pattern & Serif Italic Tagline */}
      <footer className="w-full bg-[#7B3519] text-white text-center">
        <MandalaPatternBand height={10} variant="card" />
        <div className="py-4 px-4">
          <p className="font-accent-playfair text-base sm:text-lg tracking-widest text-[#FBF3E6]">
            EAT • SIP • GATHER
          </p>
        </div>
      </footer>
    </div>
  );
};
