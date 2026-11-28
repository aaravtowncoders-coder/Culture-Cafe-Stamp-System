import React, { useEffect, useState, useCallback } from 'react';
import QRCode from 'qrcode';
import {
  Utensils,
  CupSoda,
  Users,
  QrCode,
  Gift,
  Tag,
  CreditCard,
  Clock,
  Copy,
  Check,
  Lock,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import {
  Stamp,
  CustomerReward,
  Offer,
  CafeSettings,
  getActiveCustomerStamps,
  isStampExpiredAt,
  getDaysUntilExpiryIst,
  formatIstShortDate,
  getEffectiveRewardStatus,
} from '../utils/loyaltyRules';
import type { CustomerQrPayload, PublicCustomer } from '../lib/api';
import { MandalaPatternBand, MandalaPatternFrame } from './MandalaPattern';

export type CustomerTab = 'stamp-card' | 'reward' | 'offers';

interface CustomerViewProps {
  customer: PublicCustomer;
  stamps: Stamp[];
  customerRewards: CustomerReward[];
  offers: Offer[];
  settings: CafeSettings;
  onRefresh: () => Promise<void>;
  onRequestQrToken: () => Promise<{ ok: boolean; data?: CustomerQrPayload; error?: string }>;
}

const STAMP_ICONS = [Utensils, CupSoda, Users] as const;

export const CustomerView: React.FC<CustomerViewProps> = ({
  customer,
  stamps,
  customerRewards,
  offers,
  settings,
  onRefresh,
  onRequestQrToken,
}) => {
  const [activeTab, setActiveTab] = useState<CustomerTab>('stamp-card');
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrToken, setQrToken] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrSecondsLeft, setQrSecondsLeft] = useState<number>(60);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const issueNewQr = useCallback(async (): Promise<number> => {
    setQrError(null);
    const res = await onRequestQrToken();
    if (!res.ok || !res.data) {
      setQrError(res.error ?? 'Could not generate live QR code.');
      return 0;
    }

    setQrToken(res.data.token);
    setQrSecondsLeft(res.data.ttlSeconds);

    try {
      const dataUrl = await QRCode.toDataURL(res.data.token, {
        width: 240,
        margin: 1,
        color: {
          dark: '#141010',
          light: '#FBF3E6',
        },
      });
      setQrDataUrl(dataUrl);
    } catch {
      setQrError('Could not render QR image.');
    }

    return res.data.expiresAtMs;
  }, [onRequestQrToken]);

  // Rotate personal server-signed QR token every 60 seconds while modal is open
  useEffect(() => {
    if (!showQrModal) return;

    let cancelled = false;
    let expiresAt = 0;

    const load = async () => {
      const exp = await issueNewQr();
      if (!cancelled) {
        expiresAt = exp;
      }
    };

    void load();

    const interval = window.setInterval(() => {
      if (!expiresAt) return;
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      if (remaining <= 0) {
        expiresAt = 0;
        void load();
      } else {
        setQrSecondsLeft(remaining);
      }
    }, 1000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [showQrModal, issueNewQr]);

  // Keep stamp card synchronized when counter staff adds or uses a stamp
  useEffect(() => {
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void onRefresh();
      }
    }, 10000);
    return () => window.clearInterval(poll);
  }, [onRefresh]);

  const handleCloseQrModal = () => {
    setShowQrModal(false);
    void onRefresh();
  };

  const handleRefreshClick = async () => {
    setIsRefreshing(true);
    await onRefresh();
    setIsRefreshing(false);
  };

  const nowIso = new Date().toISOString();
  const activeStamps = getActiveCustomerStamps(stamps, customer.id, nowIso);
  const usedStamps = stamps
    .filter((s) => s.customerId === customer.id && s.status === 'used')
    .sort(
      (a, b) =>
        new Date(b.usedAt ?? b.earnedAt).getTime() - new Date(a.usedAt ?? a.earnedAt).getTime()
    );
  const expiredStamps = stamps.filter(
    (s) => s.customerId === customer.id && isStampExpiredAt(s, nowIso)
  );
  const myRewards = customerRewards
    .filter((r) => r.customerId === customer.id)
    .sort((a, b) => new Date(b.unlockedAt).getTime() - new Date(a.unlockedAt).getTime());

  const unlockedRewards = myRewards.filter(
    (r) => getEffectiveRewardStatus(r, nowIso) === 'unlocked'
  );
  const activeOffers = offers.filter((o) => o.isActive);

  const earliestExpiringStamp = activeStamps[0];
  const nextExpiryDays = earliestExpiringStamp
    ? getDaysUntilExpiryIst(earliestExpiringStamp.expiresAt, nowIso)
    : null;

  const slotsCount = settings.stampsNeeded;

  return (
    <div className="min-h-[calc(100vh-4.5rem)] pb-24 bg-[#FBF3E6] text-[#3A1F10]">
      <div className="max-w-xl mx-auto px-4 pt-4 space-y-5">
        {/* Customer Identity Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-2xl p-3.5 border border-[#7B3519]/30">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-full bg-[#B5532A] text-white font-display-bebas text-2xl flex items-center justify-center shrink-0">
              {customer.name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <h2 className="font-semibold text-base text-[#3A1F10] leading-tight truncate">
                {customer.name}
              </h2>
              <p className="text-xs text-[#7B3519] tabular-nums">
                {customer.phone ? `+91 ${customer.phone}` : (customer.email || 'Google Account')} · Loyalty Member
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRefreshClick}
            disabled={isRefreshing}
            aria-label="Refresh stamp card"
            className="min-h-[40px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-[#7B3519] hover:bg-[#E6C9A0]/50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* ================================================================
            TAB 1: STAMP CARD
           ================================================================ */}
        {activeTab === 'stamp-card' && (
          <div className="space-y-5">
            {unlockedRewards.length > 0 && (
              <MandalaPatternFrame>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#B5532A]">
                      Reward Unlocked & Ready
                    </p>
                    <h3 className="font-display-bebas text-2xl sm:text-3xl text-[#7B3519] mt-0.5">
                      Reward unlocked: {unlockedRewards[0].rewardName}
                    </h3>
                    <p className="text-xs text-[#3A1F10] mt-1 tabular-nums">
                      Valid till {formatIstShortDate(unlockedRewards[0].expiresAt)} (23:59 IST)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('reward')}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#B5532A] active:bg-[#7B3519] text-white text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    View Reward
                  </button>
                </div>
              </MandalaPatternFrame>
            )}

            {/* Main 5-Slot Stamp Card */}
            <section
              aria-label="Culture Cafe Loyalty Stamp Card"
              className="rounded-2xl bg-[#FBF3E6] border-2 border-[#7B3519] shadow-sm overflow-hidden"
            >
              <MandalaPatternBand height={12} variant="card" />

              <div className="p-5 sm:p-6">
                <div className="flex items-baseline justify-between gap-2 border-b border-[#E6C9A0] pb-3.5">
                  <div>
                    <h3 className="font-display-bebas text-3xl text-[#7B3519] tracking-wide">
                      Loyalty Stamp Card
                    </h3>
                    <p className="font-accent-playfair text-xs sm:text-sm text-[#7B3519]">
                      Eat • Sip • Gather — ₹{settings.minimumSpend}+ bill earns 1 stamp
                    </p>
                  </div>
                  <div className="text-right">
                    <span
                      data-testid="active-stamp-count"
                      className="font-display-bebas text-3xl text-[#B5532A] tabular-nums"
                    >
                      {activeStamps.length} of {slotsCount} stamps
                    </span>
                  </div>
                </div>

                {/* 5 Round Stamp Slots */}
                <div className="grid grid-cols-5 gap-2.5 sm:gap-4 my-6">
                  {Array.from({ length: slotsCount }).map((_, index) => {
                    const stamp = activeStamps[index];
                    const IconComponent = STAMP_ICONS[index % STAMP_ICONS.length];

                    if (stamp) {
                      return (
                        <div key={stamp.id} className="flex flex-col items-center text-center">
                          <div
                            className="w-13 h-13 sm:w-16 sm:h-16 rounded-full bg-[#B5532A] p-1 flex items-center justify-center shadow-sm animate-stamp-press"
                            title={
                              stamp.isWelcome ? 'Welcome Stamp' : `Bill ₹${stamp.billAmount}`
                            }
                          >
                            <div className="w-full h-full rounded-full border border-[#FBF3E6] flex items-center justify-center text-white">
                              <IconComponent className="w-6 h-6 sm:w-7 sm:h-7 stroke-[2.2]" />
                            </div>
                          </div>
                          <span className="mt-1.5 text-[11px] font-medium text-[#7B3519] tabular-nums leading-tight">
                            Exp {formatIstShortDate(stamp.expiresAt)}
                          </span>
                          <span className="text-[10px] text-[#3A1F10]/75">
                            {stamp.isWelcome ? 'Welcome' : `₹${stamp.billAmount}`}
                          </span>
                        </div>
                      );
                    }

                    return (
                      <div key={`empty-${index}`} className="flex flex-col items-center text-center">
                        <div className="w-13 h-13 sm:w-16 sm:h-16 rounded-full border-2 border-dashed border-[#B5532A] bg-[#FBF3E6] flex items-center justify-center">
                          <span className="font-display-bebas text-2xl text-[#B5532A]/45 tabular-nums">
                            {index + 1}
                          </span>
                        </div>
                        <span className="mt-1.5 text-[11px] text-[#7B3519]/60">
                          Slot {index + 1}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Rolling Expiry Status Line */}
                <div className="rounded-xl bg-white border border-[#E6C9A0] p-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Clock className="w-4 h-4 text-[#B5532A] shrink-0" />
                    {activeStamps.length > 0 && nextExpiryDays !== null ? (
                      <p className="text-xs sm:text-sm text-[#3A1F10] font-medium">
                        Your next stamp expires in{' '}
                        <strong className="text-[#7B3519] tabular-nums">
                          {nextExpiryDays} {nextExpiryDays === 1 ? 'day' : 'days'}
                        </strong>{' '}
                        ({formatIstShortDate(earliestExpiringStamp.expiresAt)}, 23:59 IST)
                      </p>
                    ) : (
                      <p className="text-xs sm:text-sm text-[#7B3519] font-accent-playfair">
                        Eat. Sip. Gather. Your first stamp is waiting.
                      </p>
                    )}
                  </div>
                </div>

                {/* Current Reward Status Summary Line */}
                <div className="mt-3 flex items-center justify-between text-xs text-[#7B3519] px-1">
                  <span>
                    Current reward status:{' '}
                    <strong className="text-[#3A1F10]">
                      {unlockedRewards.length > 0
                        ? `1 Unlocked (${unlockedRewards[0].rewardName})`
                        : `${Math.max(0, slotsCount - activeStamps.length)} more active stamp${
                            slotsCount - activeStamps.length === 1 ? '' : 's'
                          } to unlock`}
                    </strong>
                  </span>
                  <span className="tabular-nums">{settings.stampValidityDays}-day rolling</span>
                </div>

                {/* Big Primary CTA: Show my QR */}
                <button
                  type="button"
                  data-testid="show-my-qr-button"
                  onClick={() => setShowQrModal(true)}
                  className="mt-5 w-full min-h-[54px] rounded-xl bg-[#B5532A] active:bg-[#7B3519] hover:bg-[#7B3519] text-white font-display-bebas text-2xl tracking-wider flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer"
                >
                  <QrCode className="w-6 h-6" />
                  <span>Show my QR</span>
                </button>
              </div>
            </section>

            {/* Used & Removed Stamps Archive (Read-Only, Cannot Be Reused) */}
            {usedStamps.length > 0 && (
              <section
                aria-label="Used and Removed Stamps History"
                data-testid="customer-used-stamps-section"
                className="rounded-2xl bg-white border border-[#7B3519]/30 p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between border-b border-[#E6C9A0] pb-2">
                  <h4 className="font-display-bebas text-xl text-[#7B3519] tracking-wide">
                    Used Stamps ({usedStamps.length})
                  </h4>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7B3519]">
                    Removed · Cannot Reuse
                  </span>
                </div>
                <div className="divide-y divide-[#E6C9A0]/60">
                  {usedStamps.slice(0, 8).map((st) => (
                    <div
                      key={st.id}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-[#3A1F10] block">
                          {st.isWelcome ? 'Welcome Stamp' : `Bill ₹${st.billAmount}`} · Earned{' '}
                          {formatIstShortDate(st.earnedAt)}
                        </span>
                        <span className="text-[11px] text-[#7B3519]">
                          {st.usedReason || 'Consumed for reward'}
                          {st.usedAt ? ` · Used ${formatIstShortDate(st.usedAt)}` : ''}
                        </span>
                      </div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#7B3519]/75 shrink-0">
                        Used
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Expired Stamps Notice */}
            {expiredStamps.length > 0 && (
              <div className="rounded-2xl bg-[#E6C9A0]/45 border border-[#7B3519]/30 p-4 text-xs text-[#3A1F10]">
                <p className="font-semibold text-[#7B3519]">
                  Rolling {settings.stampValidityDays}-Day Expiry Note ({expiredStamps.length}{' '}
                  expired stamp{expiredStamps.length === 1 ? '' : 's'} hidden from card)
                </p>
                <p className="mt-1">
                  Each stamp is valid until 23:59 IST on the {settings.stampValidityDays}th day
                  after it was earned. Expired stamps no longer count toward your{' '}
                  {settings.stampsNeeded} active stamps.
                </p>
              </div>
            )}
          </div>
        )}

        {/* ================================================================
            TAB 2: REWARD
           ================================================================ */}
        {activeTab === 'reward' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display-bebas text-3xl text-[#7B3519]">Your Cafe Rewards</h3>
              <span className="text-xs font-medium text-[#7B3519] tabular-nums">
                {myRewards.length} total
              </span>
            </div>

            {myRewards.length === 0 ? (
              <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-8 text-center space-y-3">
                <div className="w-14 h-14 rounded-full bg-[#E6C9A0]/50 text-[#B5532A] mx-auto flex items-center justify-center">
                  <Gift className="w-7 h-7" />
                </div>
                <p className="font-accent-playfair text-lg text-[#7B3519]">
                  Eat. Sip. Gather. Your first reward is waiting.
                </p>
                <p className="text-xs text-[#3A1F10] max-w-xs mx-auto">
                  Collect {settings.stampsNeeded} active stamps (within {settings.stampValidityDays}{' '}
                  days each) to unlock a surprise reward from our active reward pool.
                </p>
                <button
                  type="button"
                  onClick={() => setShowQrModal(true)}
                  className="mt-2 min-h-[48px] px-5 rounded-xl bg-[#B5532A] active:bg-[#7B3519] text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <QrCode className="w-4 h-4" />
                  <span>Show my QR at Counter</span>
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {myRewards.map((reward) => {
                  const status = getEffectiveRewardStatus(reward, nowIso);
                  if (status === 'unlocked') {
                    return (
                      <MandalaPatternFrame key={reward.id}>
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold uppercase tracking-wider text-[#2F7D4F] flex items-center gap-1.5">
                              <Sparkles className="w-4 h-4" />
                              Unlocked & Active
                            </span>
                            <span className="text-xs text-[#7B3519] tabular-nums">
                              Expires {formatIstShortDate(reward.expiresAt)} (23:59 IST)
                            </span>
                          </div>
                          <h4 className="font-display-bebas text-3xl sm:text-4xl text-[#141010] leading-none">
                            Reward unlocked: {reward.rewardName}
                          </h4>
                          <p className="text-xs sm:text-sm text-[#3A1F10]">
                            Show your personal QR code to the cashier at Culture Cafe to redeem this
                            reward before it expires.
                          </p>
                          <button
                            type="button"
                            onClick={() => setShowQrModal(true)}
                            className="w-full min-h-[48px] rounded-xl bg-[#B5532A] active:bg-[#7B3519] text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <QrCode className="w-4 h-4" />
                            <span>Show QR to Redeem</span>
                          </button>
                        </div>
                      </MandalaPatternFrame>
                    );
                  }

                  return (
                    <div
                      key={reward.id}
                      className="rounded-2xl bg-white border border-[#7B3519]/30 p-4 flex items-center justify-between gap-3"
                    >
                      <div>
                        <span className="text-xs font-semibold uppercase tracking-wider text-[#7B3519]">
                          {status === 'redeemed'
                            ? 'Redeemed'
                            : status === 'expired'
                            ? `Expired (${settings.rewardValidityDays}-Day Limit)`
                            : 'Cancelled'}
                        </span>
                        <h4 className="font-display-bebas text-2xl text-[#3A1F10] mt-0.5">
                          {reward.rewardName}
                        </h4>
                        <p className="text-xs text-[#7B3519] tabular-nums">
                          {status === 'redeemed' && reward.redeemedAt
                            ? `Redeemed on ${formatIstShortDate(reward.redeemedAt)}`
                            : `Expired on ${formatIstShortDate(reward.expiresAt)}`}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-semibold uppercase tracking-wider ${
                          status === 'redeemed' ? 'text-[#2F7D4F]' : 'text-[#B3261E]'
                        }`}
                      >
                        {status === 'redeemed' ? 'Redeemed' : status.toUpperCase()}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================
            TAB 3: OFFERS
           ================================================================ */}
        {activeTab === 'offers' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display-bebas text-3xl text-[#7B3519]">Active Cafe Offers</h3>
              <span className="font-accent-playfair text-xs text-[#7B3519]">
                Eat • Sip • Gather
              </span>
            </div>

            {activeOffers.length === 0 ? (
              <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-8 text-center space-y-2">
                <p className="font-accent-playfair text-lg text-[#7B3519]">
                  Eat. Sip. Gather. Fresh seasonal offers are brewing soon.
                </p>
              </div>
            ) : (
              <div className="space-y-3.5">
                {activeOffers.map((offer) => (
                  <article
                    key={offer.id}
                    className="rounded-2xl bg-white border border-[#7B3519]/40 overflow-hidden shadow-xs"
                  >
                    <MandalaPatternBand height={8} variant="card" />
                    <div className="p-4 sm:p-5 space-y-2">
                      <h4 className="font-display-bebas text-2xl text-[#7B3519] tracking-wide">
                        {offer.title}
                      </h4>
                      <p className="text-sm text-[#3A1F10] leading-relaxed">{offer.description}</p>
                      <div className="pt-2 border-t border-[#E6C9A0] flex items-center justify-between text-xs text-[#7B3519] tabular-nums">
                        <span>Mention at the counter</span>
                        <span className="font-semibold">Valid till {offer.endDate}</span>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ====================================================================
          PERSONAL QR MODAL (Server-Signed Short-Lived 60s Token in Mandala Frame)
         ==================================================================== */}
      {showQrModal && (
        <div
          className="fixed inset-0 z-50 bg-[#141010]/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="customer-qr-title"
          data-testid="customer-qr-modal"
        >
          <div className="w-full max-w-sm">
            <MandalaPatternFrame>
              <div className="text-center space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#7B3519] flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5 text-[#B5532A]" />
                    Server-Signed 60s QR
                  </span>
                  <span className="text-xs font-bold text-[#B5532A] tabular-nums">
                    Rotates in {qrSecondsLeft}s
                  </span>
                </div>

                <h3
                  id="customer-qr-title"
                  className="font-display-bebas text-3xl text-[#141010]"
                >
                  {customer.name}
                </h3>

                {qrError ? (
                  <div className="rounded-xl bg-[#B3261E] text-white p-3 text-xs">{qrError}</div>
                ) : (
                  <div className="mx-auto w-56 h-56 rounded-2xl bg-[#FBF3E6] border-2 border-[#7B3519] p-2 flex items-center justify-center">
                    {qrDataUrl ? (
                      <img
                        src={qrDataUrl}
                        alt={`Personal QR Code for ${customer.name}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain rounded-lg"
                      />
                    ) : (
                      <span className="text-xs text-[#7B3519]">Generating live signed QR...</span>
                    )}
                  </div>
                )}

                <div className="w-full h-2 rounded-full bg-[#E6C9A0] overflow-hidden">
                  <div
                    className="h-full bg-[#B5532A] transition-all duration-500"
                    style={{ width: `${(qrSecondsLeft / 60) * 100}%` }}
                  />
                </div>

                <p className="text-xs text-[#3A1F10]">
                  Show this live code to the cashier at the counter. Screenshots expire automatically
                  after 60 seconds.
                </p>

                {/* Copy Token Helper for Accessibility / Camera-Blocked Counter Fallback */}
                <button
                  type="button"
                  data-testid="copy-qr-token-button"
                  disabled={!qrToken}
                  onClick={() => {
                    if (!qrToken) return;
                    void navigator.clipboard?.writeText(qrToken);
                    setCopiedToken(true);
                    window.setTimeout(() => setCopiedToken(false), 2000);
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-[#7B3519] text-[#7B3519] hover:bg-[#E6C9A0]/40 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedToken ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#2F7D4F]" />
                      <span>Live QR Token Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Live QR Token</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleCloseQrModal}
                  className="w-full min-h-[48px] rounded-xl bg-[#B5532A] active:bg-[#7B3519] text-white font-semibold text-sm cursor-pointer"
                >
                  Done
                </button>
              </div>
            </MandalaPatternFrame>
          </div>
        </div>
      )}

      {/* ====================================================================
          BOTTOM TAB BAR (Cream background, active tab Terracotta, 3 tabs only)
         ==================================================================== */}
      <nav
        aria-label="Customer Bottom Navigation"
        className="fixed bottom-0 left-0 right-0 z-40 bg-[#FBF3E6] border-t-2 border-[#7B3519]"
      >
        <div className="max-w-xl mx-auto grid grid-cols-3 h-16 px-2 gap-1.5 items-center">
          <button
            type="button"
            onClick={() => setActiveTab('stamp-card')}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center transition-colors cursor-pointer ${
              activeTab === 'stamp-card'
                ? 'bg-[#B5532A] text-white font-semibold'
                : 'text-[#7B3519] hover:bg-[#E6C9A0]/40'
            }`}
          >
            <CreditCard className="w-5 h-5" />
            <span className="text-[11px] mt-0.5">Stamp Card</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('reward')}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center transition-colors cursor-pointer ${
              activeTab === 'reward'
                ? 'bg-[#B5532A] text-white font-semibold'
                : 'text-[#7B3519] hover:bg-[#E6C9A0]/40'
            }`}
          >
            <Gift className="w-5 h-5" />
            <span className="text-[11px] mt-0.5">
              Reward {unlockedRewards.length > 0 ? `(${unlockedRewards.length})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('offers')}
            className={`min-h-[48px] rounded-xl flex flex-col items-center justify-center transition-colors cursor-pointer ${
              activeTab === 'offers'
                ? 'bg-[#B5532A] text-white font-semibold'
                : 'text-[#7B3519] hover:bg-[#E6C9A0]/40'
            }`}
          >
            <Tag className="w-5 h-5" />
            <span className="text-[11px] mt-0.5">Offers</span>
          </button>
        </div>
      </nav>
    </div>
  );
};
