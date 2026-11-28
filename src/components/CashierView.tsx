import React, { useState, useCallback } from 'react';
import {
  Camera,
  CheckCircle2,
  AlertCircle,
  IndianRupee,
  Gift,
  History,
  User,
  Clock,
  X,
  QrCode,
  Sparkles,
} from 'lucide-react';
import {
  Stamp,
  CustomerReward,
  CafeSettings,
  AuditLog,
  formatIstShortDate,
  formatIstDateTime,
} from '../utils/loyaltyRules';
import type {
  CashierAddStampPayload,
  CashierClaimRewardPayload,
  CashierRedeemPayload,
  CashierScanPayload,
  CashierUseStampPayload,
  PublicCustomer,
  PublicStaffMember,
} from '../lib/api';
import { MandalaPatternBand, MandalaPatternFrame } from './MandalaPattern';
import { QrScannerOverlay, type QrScanFeedback } from './QrScannerOverlay';

interface CashierViewProps {
  staff: PublicStaffMember;
  settings: CafeSettings;
  recentAuditLog: AuditLog[];
  onScanQrToken: (
    qrToken: string
  ) => Promise<{ ok: boolean; data?: CashierScanPayload; error?: string }>;
  onAddStamp: (
    customerId: string,
    billAmount: number
  ) => Promise<{ ok: boolean; data?: CashierAddStampPayload; error?: string }>;
  onUseStamp: (
    stampId: string,
    reason?: string
  ) => Promise<{ ok: boolean; data?: CashierUseStampPayload; error?: string }>;
  onClaimRewardFromStamps: (
    customerId: string
  ) => Promise<{ ok: boolean; data?: CashierClaimRewardPayload; error?: string }>;
  onRedeemReward: (
    rewardId: string
  ) => Promise<{ ok: boolean; data?: CashierRedeemPayload; error?: string }>;
}

export const CashierView: React.FC<CashierViewProps> = ({
  staff,
  settings,
  recentAuditLog,
  onScanQrToken,
  onAddStamp,
  onUseStamp,
  onClaimRewardFromStamps,
  onRedeemReward,
}) => {
  const [scannedCustomer, setScannedCustomer] = useState<PublicCustomer | null>(null);
  const [activeCustomerStamps, setActiveCustomerStamps] = useState<Stamp[]>([]);
  const [usedCustomerStamps, setUsedCustomerStamps] = useState<Stamp[]>([]);
  const [unlockedCustomerRewards, setUnlockedCustomerRewards] = useState<CustomerReward[]>([]);
  const [billAmountInput, setBillAmountInput] = useState<string>('250');
  const [manualTokenInput, setManualTokenInput] = useState('');
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [banner, setBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const handleScanQrToken = useCallback(
    async (qrToken: string): Promise<QrScanFeedback> => {
      const res = await onScanQrToken(qrToken);
      if (res.ok && res.data) {
        setScannedCustomer(res.data.customer);
        setActiveCustomerStamps(res.data.activeStamps);
        setUsedCustomerStamps(res.data.usedStamps ?? []);
        setUnlockedCustomerRewards(res.data.unlockedRewards);
        const identity = res.data.customer.phone
          ? `+91 ${res.data.customer.phone}`
          : (res.data.customer.email || 'Google Account');
        const msg = `Verified live QR for ${res.data.customer.name} (${identity}) · ${res.data.activeStamps.length}/${settings.stampsNeeded} active stamps.`;
        setBanner({ type: 'success', message: msg });
        return { ok: true, message: msg };
      }

      const errMsg = res.error ?? 'Invalid or expired QR code.';
      setBanner({ type: 'error', message: errMsg });
      return { ok: false, message: errMsg };
    },
    [onScanQrToken, settings.stampsNeeded]
  );

  const handleManualVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualTokenInput.trim();
    if (!cleaned || isSubmitting) return;
    setIsSubmitting(true);
    const res = await handleScanQrToken(cleaned);
    setIsSubmitting(false);
    if (res.ok) {
      setManualTokenInput('');
    }
  };

  const handleAddStampSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scannedCustomer || isSubmitting) {
      setBanner({
        type: 'error',
        message: 'Please scan a customer QR code first.',
      });
      return;
    }

    const amount = Number(billAmountInput);
    setIsSubmitting(true);
    const res = await onAddStamp(scannedCustomer.id, amount);
    setIsSubmitting(false);

    if (!res.ok || !res.data) {
      setBanner({
        type: 'error',
        message: res.error ?? 'Could not add stamp.',
      });
      return;
    }

    setScannedCustomer(res.data.customer);
    setActiveCustomerStamps(res.data.activeStamps);
    setUsedCustomerStamps(res.data.usedStamps ?? []);
    setUnlockedCustomerRewards(res.data.unlockedRewards);

    if (res.data.newlyUnlockedReward) {
      setBanner({
        type: 'success',
        message: `${settings.stampsNeeded} stamps used & removed! Reward Unlocked for ${res.data.customer.name}: "${res.data.newlyUnlockedReward.rewardName}".`,
      });
    } else {
      setBanner({
        type: 'success',
        message: `Stamp added for ${res.data.customer.name} (Bill ₹${amount}).`,
      });
    }
  };

  const handleUseSingleStamp = async (stamp: Stamp) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    const res = await onUseStamp(stamp.id, 'Used & removed at counter');
    setIsSubmitting(false);

    if (!res.ok || !res.data) {
      setBanner({
        type: 'error',
        message: res.error ?? 'Could not use stamp.',
      });
      return;
    }

    setScannedCustomer(res.data.customer);
    setActiveCustomerStamps(res.data.activeStamps);
    setUsedCustomerStamps(res.data.usedStamps ?? []);
    setUnlockedCustomerRewards(res.data.unlockedRewards);
    setBanner({
      type: 'success',
      message: `Stamp used & permanently removed from ${res.data.customer.name}'s card (${res.data.activeStamps.length} of ${settings.stampsNeeded} active remaining). It cannot be used again.`,
    });
  };

  const handleClaimRewardFromStamps = async () => {
    if (!scannedCustomer || isSubmitting) return;
    setIsSubmitting(true);
    const res = await onClaimRewardFromStamps(scannedCustomer.id);
    setIsSubmitting(false);

    if (!res.ok || !res.data) {
      setBanner({
        type: 'error',
        message: res.error ?? 'Could not consume stamps for reward.',
      });
      return;
    }

    setScannedCustomer(res.data.customer);
    setActiveCustomerStamps(res.data.activeStamps);
    setUsedCustomerStamps(res.data.usedStamps ?? []);
    setUnlockedCustomerRewards(res.data.unlockedRewards);
    setBanner({
      type: 'success',
      message: `${settings.stampsNeeded} stamps used & removed! Unlocked "${res.data.newlyUnlockedReward.rewardName}" for ${res.data.customer.name}.`,
    });
  };

  const handleRedeemClick = async (reward: CustomerReward) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    const res = await onRedeemReward(reward.id);
    setIsSubmitting(false);

    if (!res.ok || !res.data) {
      setBanner({
        type: 'error',
        message: res.error ?? 'Failed to redeem reward.',
      });
      return;
    }

    setUnlockedCustomerRewards(res.data.unlockedRewards);
    setBanner({
      type: 'success',
      message: `Redeemed "${reward.rewardName}" for ${scannedCustomer?.name ?? 'customer'}!`,
    });
  };

  const nextExpiringStamp = activeCustomerStamps[0] ?? null;

  return (
    <div className="min-h-[calc(100vh-4.5rem)] pb-12 bg-[#FBF3E6] text-[#3A1F10]">
      <div className="max-w-xl mx-auto px-4 pt-4 space-y-5">
        {/* Logged-in Staff Bar */}
        <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-3.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7B3519] block">
              Active Counter Operator
            </span>
            <span className="font-semibold text-sm text-[#3A1F10]">
              {staff.name} ({staff.role.toUpperCase()})
            </span>
          </div>
          <span className="text-xs text-[#7B3519] tabular-nums">{staff.email}</span>
        </div>

        {/* Semantic Success / Error Banner (#2F7D4F or #B3261E) */}
        {banner && (
          <div
            role="alert"
            data-testid="cashier-status-banner"
            className={`rounded-2xl p-4 text-white shadow-sm flex items-start justify-between gap-3 ${
              banner.type === 'success' ? 'bg-[#2F7D4F]' : 'bg-[#B3261E]'
            }`}
          >
            <div className="flex items-start gap-2.5 text-sm font-medium">
              {banner.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              )}
              <span>{banner.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss message"
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-black/15 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* 1. Large "Scan customer QR" Button (Opens QrScannerOverlay) */}
        <section
          aria-label="QR Scanner Controls"
          className="rounded-2xl bg-white border-2 border-[#7B3519] overflow-hidden shadow-xs"
        >
          <MandalaPatternBand height={10} variant="card" />
          <div className="p-4 sm:p-5 space-y-4">
            <button
              type="button"
              data-testid="open-qr-scanner-button"
              onClick={() => setIsScannerOpen(true)}
              className="w-full min-h-[56px] rounded-xl bg-[#B5532A] active:bg-[#7B3519] hover:bg-[#7B3519] text-white font-display-bebas text-2xl tracking-wider flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer"
            >
              <Camera className="w-6 h-6" />
              <span>Scan customer QR</span>
            </button>

            <form
              onSubmit={handleManualVerifySubmit}
              className="pt-3 border-t border-[#E6C9A0] space-y-2"
            >
              <label
                htmlFor="cashier-manual-qr-input"
                className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519]"
              >
                Or Verify Pasted 60s Customer QR Token
              </label>
              <div className="flex gap-2">
                <input
                  id="cashier-manual-qr-input"
                  type="text"
                  placeholder="Paste live CCQR token..."
                  value={manualTokenInput}
                  onChange={(e) => setManualTokenInput(e.target.value)}
                  className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-xs text-[#3A1F10]"
                />
                <button
                  type="submit"
                  disabled={isSubmitting || !manualTokenInput.trim()}
                  data-testid="cashier-verify-token-button"
                  className="min-h-[44px] px-4 rounded-xl bg-[#7B3519] hover:bg-[#3A1F10] disabled:bg-[#E6C9A0] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Verify Token
                </button>
              </div>
            </form>
          </div>
        </section>

        {/* 2. Scanned Customer Details + Redeem Reward + Bill Amount Input + Add Stamp */}
        {scannedCustomer ? (
          <section
            aria-label="Scanned Customer Stamp Action"
            className="rounded-2xl bg-[#FBF3E6] border-2 border-[#7B3519] p-5 space-y-5 shadow-xs"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#E6C9A0] pb-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-[#B5532A] text-white font-display-bebas text-2xl flex items-center justify-center shrink-0">
                  <User className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7B3519]">
                    Scanned Customer
                  </span>
                  <h2 className="font-display-bebas text-3xl text-[#141010] leading-none">
                    {scannedCustomer.name}
                  </h2>
                  <p className="text-xs text-[#7B3519] tabular-nums mt-0.5">
                    {scannedCustomer.phone ? `+91 ${scannedCustomer.phone}` : (scannedCustomer.email || 'Google Account')}
                  </p>
                </div>
              </div>

              <div className="text-right">
                <span className="text-xs font-semibold text-[#7B3519] block">Active Stamps</span>
                <span
                  data-testid="cashier-customer-stamps"
                  className="font-display-bebas text-3xl text-[#B5532A] tabular-nums"
                >
                  {activeCustomerStamps.length} of {settings.stampsNeeded}
                </span>
                {nextExpiringStamp && (
                  <span className="text-[11px] text-[#7B3519] block tabular-nums">
                    Next exp: {formatIstShortDate(nextExpiringStamp.expiresAt)}
                  </span>
                )}
              </div>
            </div>

            {/* Separate "Redeem reward" button if customer has unlocked reward */}
            {unlockedCustomerRewards.length > 0 && (
              <MandalaPatternFrame>
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#2F7D4F]">
                    <Sparkles className="w-4 h-4" />
                    <span>Unlocked Reward Available to Redeem</span>
                  </div>
                  {unlockedCustomerRewards.map((rew) => (
                    <div
                      key={rew.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1"
                    >
                      <div>
                        <h3 className="font-display-bebas text-2xl text-[#141010]">
                          {rew.rewardName}
                        </h3>
                        <p className="text-xs text-[#7B3519] tabular-nums">
                          Expires {formatIstShortDate(rew.expiresAt)} (23:59 IST)
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => void handleRedeemClick(rew)}
                        aria-label={`Redeem reward ${rew.rewardName}`}
                        className="min-h-[48px] px-5 rounded-xl bg-[#2F7D4F] hover:bg-[#7B3519] active:bg-[#7B3519] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer shrink-0"
                      >
                        <Gift className="w-4 h-4 shrink-0" />
                        <span>Redeem Reward</span>
                      </button>
                    </div>
                  ))}
                </div>
              </MandalaPatternFrame>
            )}

            {/* Bill Amount Input & Add Stamp Button */}
            <form onSubmit={handleAddStampSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="cashier-bill-amount"
                  className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1.5"
                >
                  Enter Bill Amount in INR (Minimum ₹{settings.minimumSpend} for Stamp)
                </label>
                <div className="relative">
                  <IndianRupee className="w-5 h-5 text-[#7B3519] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="cashier-bill-amount"
                    type="number"
                    inputMode="numeric"
                    step="1"
                    required
                    value={billAmountInput}
                    onChange={(e) => setBillAmountInput(e.target.value)}
                    placeholder="e.g. 250"
                    className="w-full min-h-[52px] pl-11 pr-4 rounded-xl bg-white border-2 border-[#7B3519] text-xl font-bold text-[#141010] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#B5532A]"
                  />
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[120, 250, 450, 600].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setBillAmountInput(String(amt))}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border tabular-nums cursor-pointer ${
                        Number(billAmountInput) === amt
                          ? 'bg-[#7B3519] text-white border-[#7B3519]'
                          : 'bg-white text-[#7B3519] border-[#7B3519]/30 hover:bg-[#E6C9A0]/40'
                      }`}
                    >
                      ₹{amt}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                data-testid="cashier-add-stamp-button"
                className="w-full min-h-[54px] rounded-xl bg-[#B5532A] active:bg-[#7B3519] hover:bg-[#7B3519] disabled:opacity-60 text-white font-display-bebas text-2xl tracking-wider flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
              >
                <QrCode className="w-5 h-5" />
                <span>{isSubmitting ? 'Adding Stamp...' : 'Add stamp'}</span>
              </button>
            </form>

            {/* Active Stamps Management for Scanned Customer (Use & Remove Permanently) */}
            <div className="pt-4 border-t border-[#E6C9A0] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display-bebas text-xl text-[#7B3519] leading-none">
                    Active Stamps on Card ({activeCustomerStamps.length})
                  </h3>
                  <p className="text-[11px] text-[#7B3519]">
                    Once used, a stamp is permanently removed and cannot be used again.
                  </p>
                </div>
                {activeCustomerStamps.length >= settings.stampsNeeded && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleClaimRewardFromStamps()}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#2F7D4F] hover:bg-[#7B3519] text-white text-xs font-semibold cursor-pointer"
                  >
                    Use {settings.stampsNeeded} Stamps → Unlock Reward
                  </button>
                )}
              </div>

              {activeCustomerStamps.length === 0 ? (
                <p className="text-xs text-[#7B3519] bg-white rounded-xl border border-[#E6C9A0] p-3">
                  No active stamps remaining on this card.
                </p>
              ) : (
                <div className="space-y-2" data-testid="cashier-active-stamps-list">
                  {activeCustomerStamps.map((st, idx) => (
                    <div
                      key={st.id}
                      className="rounded-xl bg-white border border-[#7B3519]/30 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-[#3A1F10] block">
                          Stamp #{idx + 1} · {st.isWelcome ? 'Welcome Bonus' : `Bill ₹${st.billAmount}`}
                        </span>
                        <span className="text-[11px] text-[#7B3519] tabular-nums">
                          Earned {formatIstShortDate(st.earnedAt)} · Exp {formatIstShortDate(st.expiresAt)}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={isSubmitting}
                        data-testid={`cashier-use-stamp-${st.id}`}
                        onClick={() => void handleUseSingleStamp(st)}
                        className="min-h-[38px] px-3 rounded-lg bg-[#7B3519] hover:bg-[#B3261E] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer shrink-0"
                      >
                        Use & Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {usedCustomerStamps.length > 0 && (
                <div className="pt-2 space-y-1.5" data-testid="cashier-used-stamps-list">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7B3519] block">
                    Recently Used & Removed ({usedCustomerStamps.length} · Locked)
                  </span>
                  <div className="divide-y divide-[#E6C9A0]/60 rounded-xl bg-white/75 border border-[#E6C9A0] px-3">
                    {usedCustomerStamps.slice(0, 5).map((st) => (
                      <div
                        key={st.id}
                        className="py-2 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="text-[#3A1F10]">
                          {st.isWelcome ? 'Welcome' : `₹${st.billAmount}`} ·{' '}
                          {st.usedReason || 'Used'}
                        </span>
                        <span className="font-bold uppercase text-[#7B3519]/75 shrink-0">
                          Used · Locked
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        ) : (
          <div className="rounded-2xl bg-white border border-dashed border-[#7B3519]/50 p-7 text-center space-y-2">
            <QrCode className="w-9 h-9 mx-auto text-[#B5532A]" />
            <p className="font-display-bebas text-2xl text-[#7B3519]">
              Ready to Scan Next Guest
            </p>
            <p className="text-xs text-[#3A1F10] max-w-xs mx-auto">
              Tap <strong>Scan customer QR</strong> above to read a customer’s rotating Culture
              Cafe QR code with your camera.
            </p>
          </div>
        )}

        {/* Last 10 Actions Log */}
        <section
          aria-label="Last 10 Cashier Actions"
          className="rounded-2xl bg-white border border-[#7B3519]/40 p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between border-b border-[#E6C9A0] pb-2.5">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#B5532A]" />
              <h3 className="font-display-bebas text-2xl text-[#7B3519]">Last 10 Actions</h3>
            </div>
            <span className="text-xs text-[#7B3519] tabular-nums">IST Audit Log</span>
          </div>

          {recentAuditLog.length === 0 ? (
            <p className="text-xs text-[#7B3519] py-2">No counter actions recorded yet.</p>
          ) : (
            <div className="divide-y divide-[#E6C9A0]/60">
              {recentAuditLog.slice(0, 10).map((entry) => (
                <div
                  key={entry.id}
                  className="py-2.5 flex items-start justify-between gap-3 text-xs"
                >
                  <div>
                    <span className="font-semibold text-[#7B3519] block">
                      {entry.action.replace(/_/g, ' ')}
                    </span>
                    <p className="text-[#3A1F10] mt-0.5">{entry.details}</p>
                  </div>
                  <span className="text-[11px] text-[#7B3519] whitespace-nowrap tabular-nums shrink-0 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {formatIstDateTime(entry.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Camera QR Scanner Overlay */}
      <QrScannerOverlay
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanQrToken={handleScanQrToken}
      />
    </div>
  );
};
