import React, { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  BarChart3,
  Gift,
  Tag,
  Users,
  Settings,
  Plus,
  Trash2,
  Ban,
  ClipboardCheck,
  QrCode,
  KeyRound,
  AlertTriangle,
} from 'lucide-react';
import {
  Stamp,
  RewardPoolItem,
  CustomerReward,
  Offer,
  AuditLog,
  CafeSettings,
  StaffRole,
  getIstDateString,
  isStampActiveAt,
  isStampExpiredAt,
  getEffectiveRewardStatus,
  formatIstShortDate,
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
import { CULTURE_CAFE_THEME } from '../theme';
import { OwnerDeliverablesTab } from './OwnerDeliverablesTab';
import { CashierView } from './CashierView';

export type OwnerSubTab =
  | 'analytics'
  | 'counter'
  | 'stamps'
  | 'rewards'
  | 'offers'
  | 'staff'
  | 'voids-settings'
  | 'checklist-guide';

interface OwnerDashboardViewProps {
  currentOwnerId: string;
  customers: PublicCustomer[];
  staffList: PublicStaffMember[];
  stamps: Stamp[];
  rewardPool: RewardPoolItem[];
  customerRewards: CustomerReward[];
  offers: Offer[];
  auditLog: AuditLog[];
  settings: CafeSettings;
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
  onAddRewardPoolItem: (
    name: string,
    description: string,
    weight: number
  ) => Promise<{ ok: boolean; error?: string }>;
  onToggleRewardPoolItem: (
    id: string,
    nextActive: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateRewardWeight: (id: string, weight: number) => Promise<{ ok: boolean; error?: string }>;
  onAddOffer: (
    title: string,
    description: string,
    startDate: string,
    endDate: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onToggleOffer: (id: string, nextActive: boolean) => Promise<{ ok: boolean; error?: string }>;
  onDeleteOffer: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onCreateStaffOrOwner: (payload: {
    name: string;
    email: string;
    password?: string;
    role: StaffRole;
  }) => Promise<{ ok: boolean; error?: string }>;
  onToggleStaff: (id: string, nextActive: boolean) => Promise<{ ok: boolean; error?: string }>;
  onResetStaffPassword: (
    id: string,
    newPassword: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onVoidStamp: (stampId: string, reason: string) => Promise<{ ok: boolean; error?: string }>;
  onCancelReward: (rewardId: string, reason: string) => Promise<{ ok: boolean; error?: string }>;
  onUpdateSettings: (
    next: Partial<
      Pick<CafeSettings, 'stampsNeeded' | 'minimumSpend' | 'stampValidityDays' | 'rewardValidityDays'>
    >
  ) => Promise<{ ok: boolean; error?: string }>;
  onClearSampleData: () => Promise<{ ok: boolean; error?: string }>;
}

export const OwnerDashboardView: React.FC<OwnerDashboardViewProps> = ({
  currentOwnerId,
  customers,
  staffList,
  stamps,
  rewardPool,
  customerRewards,
  offers,
  auditLog,
  settings,
  onScanQrToken,
  onAddStamp,
  onUseStamp,
  onClaimRewardFromStamps,
  onRedeemReward,
  onAddRewardPoolItem,
  onToggleRewardPoolItem,
  onUpdateRewardWeight,
  onAddOffer,
  onToggleOffer,
  onDeleteOffer,
  onCreateStaffOrOwner,
  onToggleStaff,
  onResetStaffPassword,
  onVoidStamp,
  onCancelReward,
  onUpdateSettings,
  onClearSampleData,
}) => {
  const [subTab, setSubTab] = useState<OwnerSubTab>('analytics');
  const [trendGranularity, setTrendGranularity] = useState<'daily' | 'weekly'>('daily');
  const [stampFilter, setStampFilter] = useState<'all' | 'active' | 'used' | 'expired' | 'voided'>(
    'all'
  );
  const [stampCustomerFilter, setStampCustomerFilter] = useState<string>('all');
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Reward Pool Form State
  const [newRewardName, setNewRewardName] = useState('');
  const [newRewardDesc, setNewRewardDesc] = useState('');
  const [newRewardWeight, setNewRewardWeight] = useState(3);

  // Offer Form State
  const [newOfferTitle, setNewOfferTitle] = useState('');
  const [newOfferDesc, setNewOfferDesc] = useState('');
  const [newOfferStart, setNewOfferStart] = useState('2026-10-25');
  const [newOfferEnd, setNewOfferEnd] = useState('2026-12-31');

  // Owners (max 2) & Cashiers (max 3) Form State
  const [newAccountRole, setNewAccountRole] = useState<StaffRole>('cashier');
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [newStaffPassword, setNewStaffPassword] = useState('');
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');

  // Settings Form State
  const [stampsNeededInput, setStampsNeededInput] = useState(settings.stampsNeeded);
  const [minSpendInput, setMinSpendInput] = useState(settings.minimumSpend);
  const [stampValidityInput, setStampValidityInput] = useState(settings.stampValidityDays);
  const [rewardValidityInput, setRewardValidityInput] = useState(settings.rewardValidityDays);
  const [confirmClearSample, setConfirmClearSample] = useState(false);

  const nowIso = new Date().toISOString();
  const todayIst = getIstDateString(nowIso);
  const nowMs = new Date(nowIso).getTime();

  const currentOwnerMember =
    staffList.find((s) => s.id === currentOwnerId) ??
    staffList.find((s) => s.role === 'owner') ??
    null;

  // ==========================================================================
  // ANALYTICS & KPI COMPUTATIONS (IST)
  // ==========================================================================
  const kpis = useMemo(() => {
    const totalCustomers = customers.length;
    const newToday = customers.filter((c) => getIstDateString(c.createdAt) === todayIst).length;
    const newThisWeek = customers.filter(
      (c) => nowMs - new Date(c.createdAt).getTime() <= 7 * 86400000
    ).length;
    const newThisMonth = customers.filter(
      (c) => nowMs - new Date(c.createdAt).getTime() <= 30 * 86400000
    ).length;

    const stampsToday = stamps.filter(
      (s) => s.status !== 'voided' && getIstDateString(s.earnedAt) === todayIst
    ).length;

    const totalRewardsIssued = customerRewards.length;
    const rewardsRedeemed = customerRewards.filter(
      (r) => getEffectiveRewardStatus(r, nowIso) === 'redeemed'
    ).length;
    const rewardsExpiredUnclaimed = customerRewards.filter(
      (r) => getEffectiveRewardStatus(r, nowIso) === 'expired'
    ).length;
    const stampsExpiredUnused = stamps.filter((s) => isStampExpiredAt(s, nowIso)).length;

    const visitsByCustomer = new Map<string, number>();
    const billByCustomer = new Map<string, number>();
    for (const c of customers) {
      visitsByCustomer.set(c.id, 0);
      billByCustomer.set(c.id, 0);
    }
    for (const s of stamps) {
      if (s.status !== 'voided') {
        visitsByCustomer.set(s.customerId, (visitsByCustomer.get(s.customerId) ?? 0) + 1);
        billByCustomer.set(s.customerId, (billByCustomer.get(s.customerId) ?? 0) + s.billAmount);
      }
    }

    const repeatCustomersCount = Array.from(visitsByCustomer.values()).filter((v) => v >= 2).length;
    const repeatVisitPct =
      totalCustomers > 0 ? Math.round((repeatCustomersCount / totalCustomers) * 100) : 0;
    const totalVisits = Array.from(visitsByCustomer.values()).reduce((a, b) => a + b, 0);
    const avgVisitsPerCustomer =
      totalCustomers > 0 ? (totalVisits / totalCustomers).toFixed(1) : '0.0';

    const topByStamps = [...customers]
      .map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone || c.email || 'Google',
        totalStamps: visitsByCustomer.get(c.id) ?? 0,
        activeStamps: stamps.filter((s) => s.customerId === c.id && isStampActiveAt(s, nowIso))
          .length,
        totalSpend: billByCustomer.get(c.id) ?? 0,
      }))
      .sort((a, b) => b.totalStamps - a.totalStamps)
      .slice(0, 10);

    const topBySpend = [...topByStamps].sort((a, b) => b.totalSpend - a.totalSpend).slice(0, 10);

    return {
      totalCustomers,
      newToday,
      newThisWeek,
      newThisMonth,
      stampsToday,
      totalRewardsIssued,
      rewardsRedeemed,
      rewardsExpiredUnclaimed,
      stampsExpiredUnused,
      repeatVisitPct,
      avgVisitsPerCustomer,
      topByStamps,
      topBySpend,
    };
  }, [customers, stamps, customerRewards, nowIso, todayIst, nowMs]);

  const chartData = useMemo(() => {
    if (trendGranularity === 'daily') {
      return Array.from({ length: 7 }).map((_, idx) => {
        const dayOffset = 6 - idx;
        const dIso = new Date(nowMs - dayOffset * 86400000).toISOString();
        const istDay = getIstDateString(dIso);
        const label = formatIstShortDate(dIso);

        const dayStamps = stamps.filter(
          (s) => s.status !== 'voided' && getIstDateString(s.earnedAt) === istDay
        );
        const visits = dayStamps.length;
        const revenue = dayStamps.reduce((sum, s) => sum + s.billAmount, 0);
        const signups = customers.filter((c) => getIstDateString(c.createdAt) === istDay).length;

        return { period: label, visits, signups, revenue };
      });
    }

    return Array.from({ length: 4 }).map((_, idx) => {
      const weekEndDaysAgo = (3 - idx) * 7;
      const weekStartDaysAgo = weekEndDaysAgo + 7;
      const endMs = nowMs - weekEndDaysAgo * 86400000;
      const startMs = nowMs - weekStartDaysAgo * 86400000;

      const weekStamps = stamps.filter((s) => {
        if (s.status === 'voided') return false;
        const t = new Date(s.earnedAt).getTime();
        return t > startMs && t <= endMs;
      });
      const signups = customers.filter((c) => {
        const t = new Date(c.createdAt).getTime();
        return t > startMs && t <= endMs;
      }).length;

      return {
        period: `Week ${idx + 1}`,
        visits: weekStamps.length,
        signups,
        revenue: weekStamps.reduce((sum, s) => sum + s.billAmount, 0),
      };
    });
  }, [trendGranularity, stamps, customers, nowMs]);

  const ownerAccountsCount = staffList.filter((s) => s.role === 'owner').length;
  const cashierAccountsCount = staffList.filter((s) => s.role === 'cashier').length;
  const totalActiveRewardWeight = rewardPool
    .filter((r) => r.isActive)
    .reduce((sum, r) => sum + r.weight, 0);

  const isRoleCapReached =
    (newAccountRole === 'owner' && ownerAccountsCount >= 2) ||
    (newAccountRole === 'cashier' && cashierAccountsCount >= 3);

  return (
    <div className="min-h-[calc(100vh-4.5rem)] pb-16 bg-[#FBF3E6] text-[#3A1F10]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 space-y-6">
        {/* Top Owner Sub-Navigation Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-2xl p-3 border border-[#7B3519]/30">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'analytics', label: 'Analytics & Charts', icon: BarChart3 },
              { id: 'counter', label: 'Counter Scanner', icon: QrCode },
              { id: 'stamps', label: 'Stamp Management', icon: Ban },
              { id: 'rewards', label: 'Reward Pool', icon: Gift },
              { id: 'offers', label: 'Offers', icon: Tag },
              {
                id: 'staff',
                label: `Owners (${ownerAccountsCount}/2) & Cashiers (${cashierAccountsCount}/3)`,
                icon: Users,
              },
              { id: 'voids-settings', label: 'Settings & Rewards', icon: Settings },
              { id: 'checklist-guide', label: 'Launch Checklist', icon: ClipboardCheck },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`owner-tab-${tab.id}`}
                  onClick={() => setSubTab(tab.id as OwnerSubTab)}
                  className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-[#B5532A] text-white'
                      : 'text-[#7B3519] hover:bg-[#E6C9A0]/40'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {feedbackBanner && (
          <div
            role="alert"
            data-testid="owner-feedback-banner"
            className={`rounded-2xl p-4 text-white text-sm font-medium flex items-center justify-between ${
              feedbackBanner.type === 'success' ? 'bg-[#2F7D4F]' : 'bg-[#B3261E]'
            }`}
          >
            <span>{feedbackBanner.text}</span>
            <button
              type="button"
              onClick={() => setFeedbackBanner(null)}
              className="text-xs underline ml-4 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* ================================================================
            SUB-TAB 1: ANALYTICS & CHARTS
           ================================================================ */}
        {subTab === 'analytics' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
              <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#7B3519]">
                  Total Customers
                </span>
                <p className="font-display-bebas text-4xl text-[#141010] mt-1 tabular-nums">
                  {kpis.totalCustomers}
                </p>
                <p className="text-xs text-[#7B3519] mt-1 tabular-nums">
                  New: {kpis.newToday} today · {kpis.newThisWeek} wk · {kpis.newThisMonth} mo
                </p>
              </div>

              <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#7B3519]">
                  Stamps Given Today
                </span>
                <p className="font-display-bebas text-4xl text-[#B5532A] mt-1 tabular-nums">
                  {kpis.stampsToday}
                </p>
                <p className="text-xs text-[#7B3519] mt-1 tabular-nums">
                  Expired unused: {kpis.stampsExpiredUnused} stamps
                </p>
              </div>

              <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#7B3519]">
                  Rewards Issued / Redeemed
                </span>
                <p className="font-display-bebas text-4xl text-[#2F7D4F] mt-1 tabular-nums">
                  {kpis.totalRewardsIssued} / {kpis.rewardsRedeemed}
                </p>
                <p className="text-xs text-[#7B3519] mt-1 tabular-nums">
                  Expired unclaimed: {kpis.rewardsExpiredUnclaimed}
                </p>
              </div>

              <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#7B3519]">
                  Repeat Visits (2+ Visits)
                </span>
                <p className="font-display-bebas text-4xl text-[#7B3519] mt-1 tabular-nums">
                  {kpis.repeatVisitPct}%
                </p>
                <p className="text-xs text-[#7B3519] mt-1 tabular-nums">
                  Avg {kpis.avgVisitsPerCustomer} visits per customer
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6C9A0] pb-3">
                <div>
                  <h3 className="font-display-bebas text-2xl text-[#7B3519]">
                    Visits, Signups & Bill Revenue Trends (IST)
                  </h3>
                  <p className="text-xs text-[#7B3519]">
                    Captured from cashier stamp entries and new customer signups
                  </p>
                </div>
                <div className="flex items-center gap-1 bg-[#FBF3E6] p-1 rounded-xl border border-[#7B3519]/30">
                  <button
                    type="button"
                    onClick={() => setTrendGranularity('daily')}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                      trendGranularity === 'daily'
                        ? 'bg-[#B5532A] text-white'
                        : 'text-[#7B3519]'
                    }`}
                  >
                    Daily (7d)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrendGranularity('weekly')}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                      trendGranularity === 'weekly'
                        ? 'bg-[#B5532A] text-white'
                        : 'text-[#7B3519]'
                    }`}
                  >
                    Weekly (4w)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
                <div className="h-64">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-2">
                    Visits & New Signups
                  </p>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E6C9A0" />
                      <XAxis dataKey="period" stroke="#7B3519" fontSize={12} />
                      <YAxis stroke="#7B3519" fontSize={12} allowDecimals={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FBF3E6',
                          borderColor: '#7B3519',
                          color: '#3A1F10',
                          borderRadius: '12px',
                        }}
                      />
                      <Legend />
                      <Bar
                        dataKey="visits"
                        name="Stamps / Visits"
                        fill={CULTURE_CAFE_THEME.colors.terracotta}
                        radius={[6, 6, 0, 0]}
                      />
                      <Bar
                        dataKey="signups"
                        name="New Signups"
                        fill={CULTURE_CAFE_THEME.colors.deepBrown}
                        radius={[6, 6, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="h-64">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-2">
                    Captured Bill Revenue (INR)
                  </p>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E6C9A0" />
                      <XAxis dataKey="period" stroke="#7B3519" fontSize={12} />
                      <YAxis stroke="#7B3519" fontSize={12} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FBF3E6',
                          borderColor: '#7B3519',
                          color: '#3A1F10',
                          borderRadius: '12px',
                        }}
                      />
                      <Legend />
                      <Line
                        type="monotone"
                        dataKey="revenue"
                        name="Revenue (₹ INR)"
                        stroke={CULTURE_CAFE_THEME.colors.terracotta}
                        strokeWidth={3}
                        dot={{ fill: CULTURE_CAFE_THEME.colors.deepBrown, r: 5 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-5">
                <h3 className="font-display-bebas text-2xl text-[#7B3519] mb-3">
                  Top 10 Customers by Total Stamps
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-[#E6C9A0] text-[#7B3519]">
                        <th className="py-2 font-semibold">#</th>
                        <th className="py-2 font-semibold">Customer</th>
                        <th className="py-2 font-semibold text-right">Active</th>
                        <th className="py-2 font-semibold text-right">Total Stamps</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6C9A0]/50">
                      {kpis.topByStamps.map((c, i) => (
                        <tr key={c.id}>
                          <td className="py-2.5 font-semibold text-[#7B3519] tabular-nums">
                            {i + 1}
                          </td>
                          <td className="py-2.5">
                            <span className="font-semibold text-[#3A1F10] block">{c.name}</span>
                            <span className="text-xs text-[#7B3519] tabular-nums">{c.phone}</span>
                          </td>
                          <td className="py-2.5 text-right tabular-nums">
                            {c.activeStamps}/{settings.stampsNeeded}
                          </td>
                          <td className="py-2.5 text-right font-bold text-[#B5532A] tabular-nums">
                            {c.totalStamps}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-5">
                <h3 className="font-display-bebas text-2xl text-[#7B3519] mb-3">
                  Top 10 Customers by Total Bill Amount (INR)
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-[#E6C9A0] text-[#7B3519]">
                        <th className="py-2 font-semibold">#</th>
                        <th className="py-2 font-semibold">Customer</th>
                        <th className="py-2 font-semibold text-right">Visits</th>
                        <th className="py-2 font-semibold text-right">Total Spend</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6C9A0]/50">
                      {kpis.topBySpend.map((c, i) => (
                        <tr key={c.id}>
                          <td className="py-2.5 font-semibold text-[#7B3519] tabular-nums">
                            {i + 1}
                          </td>
                          <td className="py-2.5">
                            <span className="font-semibold text-[#3A1F10] block">{c.name}</span>
                            <span className="text-xs text-[#7B3519] tabular-nums">{c.phone}</span>
                          </td>
                          <td className="py-2.5 text-right tabular-nums">{c.totalStamps}</td>
                          <td className="py-2.5 text-right font-bold text-[#7B3519] tabular-nums">
                            ₹{c.totalSpend.toLocaleString('en-IN')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================================================================
            SUB-TAB 2: OWNER COUNTER SCANNER (Owners can also scan & redeem)
           ================================================================ */}
        {subTab === 'counter' && currentOwnerMember && (
          <CashierView
            staff={currentOwnerMember}
            settings={settings}
            recentAuditLog={auditLog.slice(0, 10)}
            onScanQrToken={onScanQrToken}
            onAddStamp={onAddStamp}
            onUseStamp={onUseStamp}
            onClaimRewardFromStamps={onClaimRewardFromStamps}
            onRedeemReward={onRedeemReward}
          />
        )}

        {/* ================================================================
            SUB-TAB 2B: DEDICATED STAMP MANAGEMENT LEDGER
           ================================================================ */}
        {subTab === 'stamps' && (() => {
          const activeCount = stamps.filter((s) => isStampActiveAt(s, nowIso)).length;
          const usedCount = stamps.filter((s) => s.status === 'used').length;
          const expiredCount = stamps.filter((s) => isStampExpiredAt(s, nowIso)).length;
          const voidedCount = stamps.filter((s) => s.status === 'voided').length;

          const filteredStamps = stamps.filter((st) => {
            if (stampCustomerFilter !== 'all' && st.customerId !== stampCustomerFilter) {
              return false;
            }
            const effStatus = isStampExpiredAt(st, nowIso) ? 'expired' : st.status;
            if (stampFilter !== 'all' && effStatus !== stampFilter) return false;
            return true;
          });

          return (
            <div className="space-y-5">
              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-4">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#7B3519]">
                    Active Stamps
                  </span>
                  <p className="font-display-bebas text-4xl text-[#2F7D4F] mt-1 tabular-nums">
                    {activeCount}
                  </p>
                  <p className="text-[11px] text-[#7B3519]">Usable on customer cards</p>
                </div>
                <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-4">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#7B3519]">
                    Used & Removed
                  </span>
                  <p className="font-display-bebas text-4xl text-[#B5532A] mt-1 tabular-nums">
                    {usedCount}
                  </p>
                  <p className="text-[11px] text-[#7B3519]">Permanently locked</p>
                </div>
                <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-4">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#7B3519]">
                    Expired Unused
                  </span>
                  <p className="font-display-bebas text-4xl text-[#B7791F] mt-1 tabular-nums">
                    {expiredCount}
                  </p>
                  <p className="text-[11px] text-[#7B3519]">Past {settings.stampValidityDays}-day IST window</p>
                </div>
                <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-4">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#7B3519]">
                    Voided
                  </span>
                  <p className="font-display-bebas text-4xl text-[#B3261E] mt-1 tabular-nums">
                    {voidedCount}
                  </p>
                  <p className="text-[11px] text-[#7B3519]">Cancelled by owner</p>
                </div>
              </div>

              {/* Filters + Ledger */}
              <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6C9A0] pb-3.5">
                  <div>
                    <h3 className="font-display-bebas text-2xl text-[#7B3519]">
                      Stamp Lifecycle Ledger
                    </h3>
                    <p className="text-xs text-[#7B3519]">
                      Use or void active stamps here. Once a stamp is used, it is immediately removed from the customer&apos;s card and permanently locked against reuse.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Filter stamps by customer"
                      value={stampCustomerFilter}
                      onChange={(e) => setStampCustomerFilter(e.target.value)}
                      className="min-h-[40px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-xs font-semibold text-[#7B3519] cursor-pointer"
                    >
                      <option value="all">All Customers ({customers.length})</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.phone || c.email || 'Google'})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Status Filter Row */}
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'all', label: `All (${stamps.length})` },
                      { id: 'active', label: `Active (${activeCount})` },
                      { id: 'used', label: `Used (${usedCount})` },
                      { id: 'expired', label: `Expired (${expiredCount})` },
                      { id: 'voided', label: `Voided (${voidedCount})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStampFilter(f.id)}
                      className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold cursor-pointer ${
                        stampFilter === f.id
                          ? 'bg-[#B5532A] text-white'
                          : 'bg-[#FBF3E6] text-[#7B3519] border border-[#7B3519]/30'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {filteredStamps.length === 0 ? (
                  <p className="text-xs text-[#7B3519] py-4">
                    No stamps match the selected filter.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E6C9A0]" data-testid="owner-stamps-ledger">
                    {filteredStamps.slice(0, 50).map((st) => {
                      const cust = customers.find((c) => c.id === st.customerId);
                      const isExpired = isStampExpiredAt(st, nowIso);
                      const isActive = isStampActiveAt(st, nowIso);
                      const statusLabel = isExpired
                        ? 'EXPIRED'
                        : st.status === 'used'
                        ? 'USED · REMOVED'
                        : st.status.toUpperCase();

                      return (
                        <div
                          key={st.id}
                          className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-[#3A1F10]">
                                {cust?.name ?? st.customerId}
                              </span>
                              <span className="text-[#7B3519] tabular-nums">
                                {st.isWelcome ? 'Welcome Stamp' : `Bill ₹${st.billAmount}`}
                              </span>
                              <span
                                className={`font-bold uppercase tracking-wider text-[11px] ${
                                  isActive
                                    ? 'text-[#2F7D4F]'
                                    : st.status === 'used'
                                    ? 'text-[#B5532A]'
                                    : 'text-[#B3261E]'
                                }`}
                              >
                                {statusLabel}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#7B3519] tabular-nums">
                              Earned {formatIstShortDate(st.earnedAt)} · Exp{' '}
                              {formatIstShortDate(st.expiresAt)}
                              {st.status === 'used' && (
                                <>
                                  {' '}
                                  · {st.usedReason || 'Consumed'}
                                  {st.usedAt ? ` (${formatIstShortDate(st.usedAt)})` : ''}
                                  {st.usedBy ? ` by ${st.usedBy}` : ''}
                                </>
                              )}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {isActive ? (
                              <>
                                <button
                                  type="button"
                                  data-testid={`owner-use-stamp-${st.id}`}
                                  onClick={async () => {
                                    const res = await onUseStamp(
                                      st.id,
                                      'Used & removed by owner'
                                    );
                                    setFeedbackBanner({
                                      type: res.ok ? 'success' : 'error',
                                      text: res.ok
                                        ? `Stamp used & permanently removed from ${cust?.name ?? 'customer'}'s card.`
                                        : res.error ?? 'Could not use stamp.',
                                    });
                                  }}
                                  className="min-h-[36px] px-3 rounded-lg bg-[#7B3519] hover:bg-[#3A1F10] text-white font-semibold cursor-pointer"
                                >
                                  Use & Remove
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await onVoidStamp(st.id, 'Voided by owner');
                                    setFeedbackBanner({
                                      type: res.ok ? 'success' : 'error',
                                      text: res.ok
                                        ? 'Stamp voided and logged.'
                                        : res.error ?? 'Error',
                                    });
                                  }}
                                  className="min-h-[36px] px-3 rounded-lg bg-[#B3261E] text-white font-semibold flex items-center gap-1 cursor-pointer"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  <span>Void</span>
                                </button>
                              </>
                            ) : (
                              <span className="text-[11px] font-semibold text-[#7B3519]/75">
                                {st.status === 'used' ? 'Locked · Cannot Reuse' : 'Inactive'}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* ================================================================
            SUB-TAB 3: REWARD POOL MANAGER
           ================================================================ */}
        {subTab === 'rewards' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="rounded-2xl bg-white border border-[#7B3519]/40 p-5 space-y-4">
              <h3 className="font-display-bebas text-2xl text-[#7B3519]">Add Reward to Pool</h3>
              <p className="text-xs text-[#7B3519]">
                When a customer reaches {settings.stampsNeeded} active stamps, one active reward is
                chosen at random weighted by its weight.
              </p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newRewardName.trim()) return;
                  const res = await onAddRewardPoolItem(
                    newRewardName.trim(),
                    newRewardDesc.trim(),
                    Number(newRewardWeight) || 1
                  );
                  if (res.ok) {
                    setNewRewardName('');
                    setNewRewardDesc('');
                    setNewRewardWeight(3);
                    setFeedbackBanner({
                      type: 'success',
                      text: 'Added new reward to the active reward pool.',
                    });
                  } else {
                    setFeedbackBanner({
                      type: 'error',
                      text: res.error ?? 'Could not add reward.',
                    });
                  }
                }}
                className="space-y-3.5"
              >
                <div>
                  <label
                    htmlFor="new-reward-name"
                    className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                  >
                    Reward Name
                  </label>
                  <input
                    id="new-reward-name"
                    type="text"
                    required
                    maxLength={100}
                    placeholder="e.g. Free Artisanal Croissant"
                    value={newRewardName}
                    onChange={(e) => setNewRewardName(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="new-reward-desc"
                    className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                  >
                    Optional Description
                  </label>
                  <textarea
                    id="new-reward-desc"
                    rows={2}
                    maxLength={240}
                    placeholder="Short description shown on unlock"
                    value={newRewardDesc}
                    onChange={(e) => setNewRewardDesc(e.target.value)}
                    className="w-full p-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="new-reward-weight"
                    className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                  >
                    Selection Weight (1–20)
                  </label>
                  <input
                    id="new-reward-weight"
                    type="number"
                    min={1}
                    max={20}
                    value={newRewardWeight}
                    onChange={(e) => setNewRewardWeight(Number(e.target.value))}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full min-h-[48px] rounded-xl bg-[#B5532A] active:bg-[#7B3519] text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Reward to Pool</span>
                </button>
              </form>
            </div>

            <div className="lg:col-span-2 space-y-3.5">
              {rewardPool.map((item) => {
                const sharePct =
                  item.isActive && totalActiveRewardWeight > 0
                    ? Math.round((item.weight / totalActiveRewardWeight) * 100)
                    : 0;
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl bg-white border border-[#7B3519]/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <span
                        className={`text-xs font-bold uppercase tracking-wider ${
                          item.isActive ? 'text-[#2F7D4F]' : 'text-[#7B3519]/60'
                        }`}
                      >
                        {item.isActive ? `Active · ${sharePct}% Odds` : 'Paused'}
                      </span>
                      <h4 className="font-display-bebas text-2xl text-[#3A1F10]">{item.name}</h4>
                      {item.description && (
                        <p className="text-xs text-[#7B3519]">{item.description}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <label className="text-xs text-[#7B3519] flex items-center gap-1.5">
                        <span>Weight:</span>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          aria-label={`Weight for ${item.name}`}
                          value={item.weight}
                          onChange={(e) =>
                            void onUpdateRewardWeight(item.id, Math.max(1, Number(e.target.value)))
                          }
                          className="w-16 min-h-[38px] px-2 rounded-lg bg-[#FBF3E6] border border-[#7B3519]/40 text-xs font-bold text-center tabular-nums"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => void onToggleRewardPoolItem(item.id, !item.isActive)}
                        className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                          item.isActive
                            ? 'bg-[#FBF3E6] text-[#7B3519] border border-[#7B3519]/40'
                            : 'bg-[#2F7D4F] text-white'
                        }`}
                      >
                        {item.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ================================================================
            SUB-TAB 4: OFFERS MANAGER
           ================================================================ */}
        {subTab === 'offers' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="rounded-2xl bg-white border border-[#7B3519]/40 p-5 space-y-4">
              <h3 className="font-display-bebas text-2xl text-[#7B3519]">
                Create Promotional Offer
              </h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newOfferTitle.trim() || !newOfferDesc.trim()) return;
                  const res = await onAddOffer(
                    newOfferTitle.trim(),
                    newOfferDesc.trim(),
                    newOfferStart,
                    newOfferEnd
                  );
                  if (res.ok) {
                    setNewOfferTitle('');
                    setNewOfferDesc('');
                    setFeedbackBanner({
                      type: 'success',
                      text: 'Published new offer to customer Offers tab.',
                    });
                  } else {
                    setFeedbackBanner({
                      type: 'error',
                      text: res.error ?? 'Could not publish offer.',
                    });
                  }
                }}
                className="space-y-3.5"
              >
                <div>
                  <label
                    htmlFor="offer-title"
                    className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                  >
                    Offer Title
                  </label>
                  <input
                    id="offer-title"
                    type="text"
                    required
                    maxLength={100}
                    placeholder="e.g. Evening Chai & Pakora Combo ₹199"
                    value={newOfferTitle}
                    onChange={(e) => setNewOfferTitle(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="offer-desc"
                    className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                  >
                    Description
                  </label>
                  <textarea
                    id="offer-desc"
                    rows={3}
                    required
                    maxLength={300}
                    placeholder="Details shown in the customer Offers tab"
                    value={newOfferDesc}
                    onChange={(e) => setNewOfferDesc(e.target.value)}
                    className="w-full p-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="offer-start"
                      className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                    >
                      Start Date
                    </label>
                    <input
                      id="offer-start"
                      type="date"
                      value={newOfferStart}
                      onChange={(e) => setNewOfferStart(e.target.value)}
                      className="w-full min-h-[42px] px-2.5 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="offer-end"
                      className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                    >
                      Valid Till
                    </label>
                    <input
                      id="offer-end"
                      type="date"
                      value={newOfferEnd}
                      onChange={(e) => setNewOfferEnd(e.target.value)}
                      className="w-full min-h-[42px] px-2.5 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-xs tabular-nums"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full min-h-[48px] rounded-xl bg-[#B5532A] active:bg-[#7B3519] text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Publish Offer</span>
                </button>
              </form>
            </div>

            <div className="lg:col-span-2 space-y-3.5">
              {offers.map((offer) => (
                <div
                  key={offer.id}
                  className="rounded-2xl bg-white border border-[#7B3519]/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <span
                      className={`text-xs font-bold uppercase tracking-wider ${
                        offer.isActive ? 'text-[#2F7D4F]' : 'text-[#7B3519]/60'
                      }`}
                    >
                      {offer.isActive ? 'Visible to Customers' : 'Hidden'} · {offer.startDate} to{' '}
                      {offer.endDate}
                    </span>
                    <h4 className="font-display-bebas text-2xl text-[#3A1F10]">{offer.title}</h4>
                    <p className="text-xs text-[#7B3519]">{offer.description}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onToggleOffer(offer.id, !offer.isActive)}
                      className="min-h-[40px] px-3.5 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-xs font-semibold text-[#7B3519] cursor-pointer"
                    >
                      {offer.isActive ? 'Hide' : 'Activate'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteOffer(offer.id)}
                      aria-label={`Delete offer ${offer.title}`}
                      className="min-h-[40px] min-w-[40px] rounded-xl bg-[#B3261E]/10 text-[#B3261E] flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ================================================================
            SUB-TAB 5: OWNERS (MAX 2) & CASHIERS (MAX 3) MANAGER
           ================================================================ */}
        {subTab === 'staff' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="rounded-2xl bg-white border border-[#7B3519]/40 p-5 space-y-4">
              <h3 className="font-display-bebas text-2xl text-[#7B3519]">
                Add Co-Owner or Cashier Account
              </h3>
              <p className="text-xs text-[#7B3519]">
                Culture Cafe supports up to <strong>2 Owners</strong> ({ownerAccountsCount}/2 used)
                and <strong>3 Cashiers</strong> ({cashierAccountsCount}/3 used). Co-Owners sign in with{' '}
                <strong>Google</strong> using the Gmail you add here; Cashiers can sign in with email & password or Google.
              </p>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await onCreateStaffOrOwner({
                    name: newStaffName,
                    email: newStaffEmail,
                    ...(newAccountRole === 'cashier' ? { password: newStaffPassword } : {}),
                    role: newAccountRole,
                  });
                  if (!res.ok) {
                    setFeedbackBanner({
                      type: 'error',
                      text: res.error ?? 'Could not create account.',
                    });
                  } else {
                    setNewStaffName('');
                    setNewStaffEmail('');
                    setNewStaffPassword('');
                    setFeedbackBanner({
                      type: 'success',
                      text:
                        newAccountRole === 'owner'
                          ? `Added Co-Owner Google email. They can now sign in with Google on the Owner tab.`
                          : `Created new Cashier account. They can sign in on the Cashier tab with password or Google.`,
                    });
                  }
                }}
                className="space-y-3.5"
              >
                <div>
                  <span className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1.5">
                    Account Role
                  </span>
                  <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#FBF3E6] rounded-xl border border-[#7B3519]/30">
                    <button
                      type="button"
                      onClick={() => setNewAccountRole('cashier')}
                      className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
                        newAccountRole === 'cashier'
                          ? 'bg-[#B5532A] text-white'
                          : 'text-[#7B3519]'
                      }`}
                    >
                      Cashier ({cashierAccountsCount}/3)
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewAccountRole('owner')}
                      className={`min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
                        newAccountRole === 'owner'
                          ? 'bg-[#B5532A] text-white'
                          : 'text-[#7B3519]'
                      }`}
                    >
                      Co-Owner ({ownerAccountsCount}/2)
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="staff-name"
                    className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                  >
                    Full Name
                  </label>
                  <input
                    id="staff-name"
                    type="text"
                    required
                    placeholder="e.g. Neha Kapoor"
                    value={newStaffName}
                    onChange={(e) => setNewStaffName(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="staff-email"
                    className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                  >
                    {newAccountRole === 'owner' ? 'Co-Owner Google Email (Gmail)' : 'Login Email'}
                  </label>
                  <input
                    id="staff-email"
                    type="email"
                    required
                    placeholder={newAccountRole === 'owner' ? 'coowner@gmail.com' : 'neha@culturecafe.in'}
                    value={newStaffEmail}
                    onChange={(e) => setNewStaffEmail(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm"
                  />
                </div>
                {newAccountRole === 'cashier' ? (
                  <div>
                    <label
                      htmlFor="staff-password"
                      className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                    >
                      Login Password (min 6 characters)
                    </label>
                    <input
                      id="staff-password"
                      type="password"
                      required
                      minLength={6}
                      placeholder="Set account password"
                      value={newStaffPassword}
                      onChange={(e) => setNewStaffPassword(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm"
                    />
                  </div>
                ) : (
                  <p className="text-[11px] text-[#7B3519] bg-[#FBF3E6] rounded-xl px-3 py-2 border border-[#7B3519]/25">
                    No password needed — Co-Owners sign in directly with Google on the Owner tab using this Gmail.
                  </p>
                )}
                <button
                  type="submit"
                  disabled={isRoleCapReached}
                  data-testid="create-staff-submit"
                  className="w-full min-h-[48px] rounded-xl bg-[#B5532A] hover:bg-[#7B3519] disabled:bg-[#E6C9A0] text-white font-semibold text-sm cursor-pointer"
                >
                  {isRoleCapReached
                    ? `Maximum ${newAccountRole === 'owner' ? '2 Owners' : '3 Cashiers'} Reached`
                    : `Create ${newAccountRole === 'owner' ? 'Co-Owner' : 'Cashier'} Account`}
                </button>
              </form>
            </div>

            <div className="lg:col-span-2 space-y-3.5">
              {staffList.map((member) => {
                const isSelf = member.id === currentOwnerId;
                const isResettingThis = resetTargetId === member.id;
                return (
                  <div
                    key={member.id}
                    className="rounded-2xl bg-white border border-[#7B3519]/30 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <span className="text-xs font-bold uppercase tracking-wider text-[#B5532A]">
                          {member.role === 'owner' ? 'OWNER' : 'CASHIER'} ·{' '}
                          {member.isActive ? 'Active' : 'Disabled'}
                          {isSelf ? ' · You' : ''}
                        </span>
                        <h4 className="font-display-bebas text-2xl text-[#3A1F10]">{member.name}</h4>
                        <p className="text-xs text-[#7B3519]">{member.email}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {member.role === 'cashier' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setResetTargetId(isResettingThis ? null : member.id);
                              setResetPasswordValue('');
                            }}
                            className="min-h-[40px] px-3.5 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-xs font-semibold text-[#7B3519] flex items-center gap-1.5 cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Set Password</span>
                          </button>
                        ) : (
                          <span className="min-h-[36px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/30 text-xs font-semibold text-[#7B3519] flex items-center">
                            Google Sign-In
                          </span>
                        )}

                        {!isSelf && (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await onToggleStaff(member.id, !member.isActive);
                              setFeedbackBanner({
                                type: res.ok ? 'success' : 'error',
                                text: res.ok
                                  ? `${member.name} is now ${!member.isActive ? 'Active' : 'Disabled'}.`
                                  : res.error ?? 'Action failed.',
                              });
                            }}
                            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                              member.isActive
                                ? 'bg-[#B3261E] text-white'
                                : 'bg-[#2F7D4F] text-white'
                            }`}
                          >
                            {member.isActive ? 'Disable Account' : 'Enable Account'}
                          </button>
                        )}
                      </div>
                    </div>

                    {isResettingThis && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const res = await onResetStaffPassword(member.id, resetPasswordValue);
                          if (res.ok) {
                            setResetTargetId(null);
                            setResetPasswordValue('');
                            setFeedbackBanner({
                              type: 'success',
                              text: `Password updated for ${member.name} (${member.email}).`,
                            });
                          } else {
                            setFeedbackBanner({
                              type: 'error',
                              text: res.error ?? 'Could not update password.',
                            });
                          }
                        }}
                        className="pt-3 border-t border-[#E6C9A0] flex flex-col sm:flex-row gap-2"
                      >
                        <input
                          type="password"
                          required
                          minLength={6}
                          aria-label={`New password for ${member.name}`}
                          placeholder="Enter new password (min 6 chars)"
                          value={resetPasswordValue}
                          onChange={(e) => setResetPasswordValue(e.target.value)}
                          className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-xs"
                        />
                        <button
                          type="submit"
                          className="min-h-[40px] px-4 rounded-xl bg-[#B5532A] text-white text-xs font-semibold cursor-pointer"
                        >
                          Save Password
                        </button>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ================================================================
            SUB-TAB 6: STAMP VOIDING, REWARD CANCELLATION & CAFE SETTINGS
           ================================================================ */}
        {subTab === 'voids-settings' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="space-y-5">
              <div className="rounded-2xl bg-white border border-[#7B3519]/40 p-5 space-y-4">
                <h3 className="font-display-bebas text-2xl text-[#7B3519]">
                  Loyalty Rules Settings
                </h3>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const res = await onUpdateSettings({
                      stampsNeeded: Number(stampsNeededInput) || 5,
                      minimumSpend: Number(minSpendInput) || 100,
                      stampValidityDays: Number(stampValidityInput) || 15,
                      rewardValidityDays: Number(rewardValidityInput) || 15,
                    });
                    setFeedbackBanner({
                      type: res.ok ? 'success' : 'error',
                      text: res.ok
                        ? 'Saved Culture Cafe loyalty settings.'
                        : res.error ?? 'Failed to save settings.',
                    });
                  }}
                  className="space-y-3.5"
                >
                  <div>
                    <label
                      htmlFor="setting-stamps-needed"
                      className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                    >
                      Stamps Needed for Reward (Default: 5)
                    </label>
                    <input
                      id="setting-stamps-needed"
                      type="number"
                      min={1}
                      max={15}
                      value={stampsNeededInput}
                      onChange={(e) => setStampsNeededInput(Number(e.target.value))}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setting-min-spend"
                      className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                    >
                      Minimum Bill Spend in INR (Default: ₹100)
                    </label>
                    <input
                      id="setting-min-spend"
                      type="number"
                      min={0}
                      value={minSpendInput}
                      onChange={(e) => setMinSpendInput(Number(e.target.value))}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setting-stamp-validity"
                      className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                    >
                      Rolling Stamp Validity Days (Default: 15)
                    </label>
                    <input
                      id="setting-stamp-validity"
                      type="number"
                      min={1}
                      max={365}
                      value={stampValidityInput}
                      onChange={(e) => setStampValidityInput(Number(e.target.value))}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setting-reward-validity"
                      className="block text-xs font-semibold uppercase tracking-wider text-[#7B3519] mb-1"
                    >
                      Unlocked Reward Validity Days (Default: 15)
                    </label>
                    <input
                      id="setting-reward-validity"
                      type="number"
                      min={1}
                      max={365}
                      value={rewardValidityInput}
                      onChange={(e) => setRewardValidityInput(Number(e.target.value))}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-sm tabular-nums"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full min-h-[48px] rounded-xl bg-[#B5532A] active:bg-[#7B3519] text-white font-semibold text-sm cursor-pointer"
                  >
                    Save Cafe Settings
                  </button>
                </form>
              </div>

              {/* Go-Live Utility: Clear Sample Analytics Data */}
              <div className="rounded-2xl bg-white border border-[#B7791F]/50 p-5 space-y-3">
                <div className="flex items-center gap-2 text-[#7B3519]">
                  <AlertTriangle className="w-4 h-4 text-[#B7791F]" />
                  <h3 className="font-display-bebas text-2xl">Go-Live Cafe Reset</h3>
                </div>
                <p className="text-xs text-[#3A1F10]">
                  Remove the preloaded sample analytics customers before opening to real cafe guests.
                  Your Owner accounts, Cashier accounts, Reward Pool, Offers, and Settings stay
                  untouched.
                </p>
                {!confirmClearSample ? (
                  <button
                    type="button"
                    onClick={() => setConfirmClearSample(true)}
                    className="w-full min-h-[44px] rounded-xl border border-[#B3261E] text-[#B3261E] hover:bg-[#B3261E]/10 text-xs font-semibold cursor-pointer"
                  >
                    Clear Sample Data for Live Launch
                  </button>
                ) : (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await onClearSampleData();
                        setConfirmClearSample(false);
                        setFeedbackBanner({
                          type: res.ok ? 'success' : 'error',
                          text: res.ok
                            ? 'Cleared sample analytics data. Ready for live cafe customers.'
                            : res.error ?? 'Failed to clear sample data.',
                        });
                      }}
                      className="flex-1 min-h-[42px] rounded-xl bg-[#B3261E] text-white text-xs font-semibold cursor-pointer"
                    >
                      Confirm Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearSample(false)}
                      className="min-h-[42px] px-3 rounded-xl bg-[#FBF3E6] border border-[#7B3519]/40 text-xs font-semibold text-[#7B3519] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Void Active Stamps & Cancel Unredeemed Rewards */}
            <div className="lg:col-span-2 space-y-5">
              <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-5 space-y-3">
                <h3 className="font-display-bebas text-2xl text-[#7B3519]">
                  Cancel Unredeemed Rewards
                </h3>
                <p className="text-xs text-[#7B3519]">
                  Stamps already used for a reward cannot be voided; cancel the unredeemed reward
                  here instead (logged in audit log).
                </p>
                <div className="divide-y divide-[#E6C9A0]">
                  {customerRewards.length === 0 ? (
                    <p className="text-xs text-[#7B3519] py-2">No rewards issued yet.</p>
                  ) : (
                    customerRewards.map((rew) => {
                      const cust = customers.find((c) => c.id === rew.customerId);
                      const effStatus = getEffectiveRewardStatus(rew, nowIso);
                      return (
                        <div
                          key={rew.id}
                          className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div>
                            <span className="font-bold text-[#3A1F10] block">
                              {rew.rewardName} — {cust?.name ?? rew.customerId}
                            </span>
                            <span className="text-[#7B3519] tabular-nums">
                              Status: {effStatus.toUpperCase()} · Unlocked{' '}
                              {formatIstShortDate(rew.unlockedAt)}
                            </span>
                          </div>
                          {effStatus === 'unlocked' && (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await onCancelReward(
                                  rew.id,
                                  'Owner cancelled unredeemed reward'
                                );
                                setFeedbackBanner({
                                  type: res.ok ? 'success' : 'error',
                                  text: res.ok
                                    ? `Cancelled reward "${rew.rewardName}".`
                                    : res.error ?? 'Failed to cancel reward.',
                                });
                              }}
                              className="min-h-[38px] px-3.5 rounded-xl bg-[#B3261E] text-white font-semibold cursor-pointer"
                            >
                              Cancel Unredeemed Reward
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="rounded-2xl bg-white border border-[#7B3519]/30 p-5 space-y-3">
                <h3 className="font-display-bebas text-2xl text-[#7B3519]">
                  Recent Stamps & Void Control
                </h3>
                <div className="divide-y divide-[#E6C9A0]">
                  {stamps.slice(0, 12).map((st) => {
                    const cust = customers.find((c) => c.id === st.customerId);
                    const isExpired = isStampExpiredAt(st, nowIso);
                    return (
                      <div
                        key={st.id}
                        className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <span className="font-bold text-[#3A1F10]">
                            {cust?.name ?? st.customerId}
                          </span>{' '}
                          ·{' '}
                          <span className="text-[#7B3519] tabular-nums">
                            {st.isWelcome ? 'Welcome Stamp' : `Bill ₹${st.billAmount}`} · Earned{' '}
                            {formatIstShortDate(st.earnedAt)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#7B3519] uppercase">
                            {isExpired ? 'EXPIRED' : st.status}
                          </span>
                          {st.status === 'active' && !isExpired && (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await onVoidStamp(st.id, 'Voided by owner');
                                setFeedbackBanner({
                                  type: res.ok ? 'success' : 'error',
                                  text: res.ok ? 'Stamp voided and logged.' : res.error ?? 'Error',
                                });
                              }}
                              className="min-h-[36px] px-3 rounded-lg bg-[#B3261E] text-white font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              <span>Void Stamp</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================================================================
            SUB-TAB 7: LAUNCH CHECKLIST & SETUP GUIDE
           ================================================================ */}
        {subTab === 'checklist-guide' && <OwnerDeliverablesTab />}
      </div>
    </div>
  );
};
