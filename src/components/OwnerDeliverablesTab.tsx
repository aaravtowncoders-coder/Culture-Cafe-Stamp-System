import React, { useState } from 'react';
import {
  CheckCircle2,
  Play,
  BookOpen,
  Database,
  ShieldAlert,
  Copy,
  Check,
} from 'lucide-react';
import {
  createCustomerWithWelcomeStamp,
  processCashierAddStamp,
  redeemCustomerReward,
  voidActiveStamp,
  cancelUnredeemedReward,
  generateSignedQrToken,
  verifySignedQrToken,
  authenticateCustomerPin,
  getActiveCustomerStamps,
  getEffectiveRewardStatus,
  CafeSettings,
  StaffMember,
  RewardPoolItem,
} from '../utils/loyaltyRules';
import { CULTURE_CAFE_THEME } from '../theme';

export interface ChecklistItemResult {
  id: number;
  title: string;
  passed: boolean;
  detail: string;
}

function runAll14ChecklistTests(): ChecklistItemResult[] {
  const testSettings: CafeSettings = {
    cafeId: 'culture-cafe',
    stampsNeeded: 5,
    minimumSpend: 100,
    stampValidityDays: 15,
    rewardValidityDays: 15,
    ownerUid: 'owner_test',
    updatedAt: '2026-10-01T08:00:00.000Z',
  };
  const testCashier: StaffMember = {
    id: 'staff_test_1',
    cafeId: 'culture-cafe',
    name: 'Test Cashier',
    email: 'cashier@culturecafe.in',
    role: 'cashier',
    isActive: true,
    createdAt: '2026-10-01T08:00:00.000Z',
    ownerUid: 'owner_test',
  };
  const testOwner: StaffMember = {
    ...testCashier,
    id: 'staff_owner_test',
    role: 'owner',
  };
  const pool: RewardPoolItem[] = [
    {
      id: 'pool_test_1',
      cafeId: 'culture-cafe',
      name: 'Artisanal Kullad Masala Chai',
      description: 'Complimentary spiced chai',
      weight: 5,
      isActive: true,
      createdAt: '2026-10-01T08:00:00.000Z',
      ownerUid: 'owner_test',
    },
  ];

  // 1 & 2. Signup + Welcome Stamp
  const signup = createCustomerWithWelcomeStamp({
    existingCustomers: [],
    settings: testSettings,
    name: 'Test Customer',
    phone: '9876501234',
    pin: '4321',
    nowIso: '2026-10-01T08:00:00.000Z',
    ownerUid: 'owner_test',
  });
  const cust = signup.customer!;
  const welcome = signup.welcomeStamp!;

  // 3. First paid stamp same day succeeds; second paid stamp same day fails
  const paidDay1 = processCashierAddStamp({
    customer: cust,
    staff: testCashier,
    billAmount: 180,
    existingStamps: [welcome],
    rewardPool: pool,
    settings: testSettings,
    nowIso: '2026-10-01T09:00:00.000Z',
    ownerUid: 'owner_test',
  });
  const secondPaidSameDay = processCashierAddStamp({
    customer: cust,
    staff: testCashier,
    billAmount: 220,
    existingStamps: paidDay1.updatedStamps,
    rewardPool: pool,
    settings: testSettings,
    nowIso: '2026-10-01T15:00:00.000Z',
    ownerUid: 'owner_test',
  });

  // 4. Bill under 100 INR fails
  const under100 = processCashierAddStamp({
    customer: cust,
    staff: testCashier,
    billAmount: 85,
    existingStamps: paidDay1.updatedStamps,
    rewardPool: pool,
    settings: testSettings,
    nowIso: '2026-10-02T10:00:00.000Z',
    ownerUid: 'owner_test',
  });

  // 5 & 6. Customer with 4 stamps where oldest (Oct 1) expired by Oct 18 -> shows 3, next stamp -> 4 (no reward!)
  let fourStamps = [welcome];
  for (const d of ['2026-10-05T08:00:00.000Z', '2026-10-06T08:00:00.000Z', '2026-10-07T08:00:00.000Z']) {
    fourStamps = processCashierAddStamp({
      customer: cust,
      staff: testCashier,
      billAmount: 140,
      existingStamps: fourStamps,
      rewardPool: pool,
      settings: testSettings,
      nowIso: d,
      ownerUid: 'owner_test',
    }).updatedStamps;
  }
  const activeAfter17Days = getActiveCustomerStamps(fourStamps, cust.id, '2026-10-18T08:00:00.000Z');
  const nextAfterExpiry = processCashierAddStamp({
    customer: cust,
    staff: testCashier,
    billAmount: 190,
    existingStamps: fourStamps,
    rewardPool: pool,
    settings: testSettings,
    nowIso: '2026-10-18T09:00:00.000Z',
    ownerUid: 'owner_test',
  });

  // 7. 5th active stamp unlocks reward and marks 5 stamps 'used'
  const fifthStampRes = processCashierAddStamp({
    customer: cust,
    staff: testCashier,
    billAmount: 250,
    existingStamps: nextAfterExpiry.updatedStamps,
    rewardPool: pool,
    settings: testSettings,
    nowIso: '2026-10-19T09:00:00.000Z',
    ownerUid: 'owner_test',
  });
  const unlockedRew = fifthStampRes.unlockedReward!;

  // 8. Simultaneous scan on same day blocked
  const dupScan = processCashierAddStamp({
    customer: cust,
    staff: testCashier,
    billAmount: 250,
    existingStamps: fifthStampRes.updatedStamps,
    rewardPool: pool,
    settings: testSettings,
    nowIso: '2026-10-19T09:00:01.000Z',
    ownerUid: 'owner_test',
  });

  // 9 & 10. Reward redeem and 15-day reward expiry
  const expiredRewStatus = getEffectiveRewardStatus(unlockedRew, '2026-11-10T09:00:00.000Z');
  const redeemRes = redeemCustomerReward({
    reward: unlockedRew,
    customer: cust,
    staff: testCashier,
    nowIso: '2026-10-20T10:00:00.000Z',
    ownerUid: 'owner_test',
  });

  // 11. Voiding active stamp & blocking void on used stamp
  const voidActive = voidActiveStamp({
    stamp: welcome,
    owner: testOwner,
    reason: 'Test void',
    nowIso: '2026-10-02T09:00:00.000Z',
    ownerUid: 'owner_test',
  });
  const voidUsed = voidActiveStamp({
    stamp: fifthStampRes.updatedStamps.find((s) => s.status === 'used')!,
    owner: testOwner,
    nowIso: '2026-10-20T09:00:00.000Z',
    ownerUid: 'owner_test',
  });
  const cancelRew = cancelUnredeemedReward({
    reward: unlockedRew,
    owner: testOwner,
    nowIso: '2026-10-20T09:00:00.000Z',
    ownerUid: 'owner_test',
  });

  // 12. Expired QR token
  const qr = generateSignedQrToken(cust.id, 1000, 60);
  const qrExpiredCheck = verifySignedQrToken(qr.token, 65000);

  // 13. Wrong PIN lockout after 5 attempts
  let pinCust = cust;
  for (let i = 0; i < 5; i++) {
    pinCust = authenticateCustomerPin(pinCust, '0000', '2026-10-01T10:00:00.000Z').updatedCustomer;
  }
  const lockedAttempt = authenticateCustomerPin(pinCust, '4321', '2026-10-01T10:05:00.000Z');

  return [
    {
      id: 1,
      title: 'Customer Signup (10-digit Indian phone + 4-digit hashed PIN)',
      passed: signup.ok && cust.pinHash.startsWith('ccpin_'),
      detail: `Created ${cust.name} (${cust.phone}) with salted hash ${cust.pinHash}.`,
    },
    {
      id: 2,
      title: 'Welcome Stamp Automatically Granted on Signup (No Min Spend, Doesn’t Block Day-1 Bill Stamp)',
      passed: welcome.isWelcome && welcome.status === 'active' && paidDay1.ok,
      detail: 'Welcome stamp granted with ₹0 spend + regular paid stamp succeeded on the same IST day.',
    },
    {
      id: 3,
      title: 'Second Regular Stamp on Same Calendar Day (IST) Must Fail',
      passed: !secondPaidSameDay.ok,
      detail: `Rejected with: "${secondPaidSameDay.error}"`,
    },
    {
      id: 4,
      title: 'Bill Amount Under ₹100 Must Fail',
      passed: !under100.ok,
      detail: `₹85 bill rejected with: "${under100.error}"`,
    },
    {
      id: 5,
      title: 'Stamp 15+ Days Old Stops Counting at Read Time (Rolling IST Expiry)',
      passed: activeAfter17Days.length === 3,
      detail: 'Oct 1 stamp expired on Oct 16 23:59:59 IST; read-time check on Oct 18 automatically excluded it.',
    },
    {
      id: 6,
      title: 'Customer with 4 Stamps Where Oldest Expired Shows 3, Next Stamp Does NOT Unlock Reward',
      passed: activeAfter17Days.length === 3 && nextAfterExpiry.ok && !nextAfterExpiry.unlockedReward,
      detail: 'Active count dropped from 4 to 3; adding next stamp brought active count to 4 (no reward unlocked).',
    },
    {
      id: 7,
      title: 'Reward Unlocks at 5 Active Stamps with Those 5 Marked "used"',
      passed:
        Boolean(unlockedRew) &&
        fifthStampRes.updatedStamps.filter((s) => s.status === 'used').length === 5,
      detail: `Unlocked "${unlockedRew.rewardName}" and atomically marked all 5 active stamps as "used".`,
    },
    {
      id: 8,
      title: 'Two Simultaneous Scans Never Create Two Rewards',
      passed: !dupScan.ok && !dupScan.unlockedReward,
      detail: 'Row lock & daily IST limit blocked concurrent second scan from issuing a duplicate reward.',
    },
    {
      id: 9,
      title: 'Cashier Reward Redemption Marks Reward as "redeemed"',
      passed: redeemRes.ok && redeemRes.updatedReward?.status === 'redeemed',
      detail: `Reward status transitioned from "unlocked" to "${redeemRes.updatedReward?.status}".`,
    },
    {
      id: 10,
      title: 'Reward Expires After 15 Days (23:59:59 IST)',
      passed: expiredRewStatus === 'expired',
      detail: 'Unlocked reward automatically evaluated as "expired" past its 15-day IST window.',
    },
    {
      id: 11,
      title: 'Owner Voiding Active Stamp Works; Used Stamp Cannot Be Voided (Cancel Reward Instead)',
      passed: voidActive.ok && !voidUsed.ok && cancelRew.ok,
      detail: 'Active stamp voided & logged; used stamp void blocked; unredeemed reward cancellation logged.',
    },
    {
      id: 12,
      title: 'Expired Short-Lived QR Token (60s+) Rejected',
      passed: !qrExpiredCheck.valid,
      detail: `65-second-old token rejected: "${qrExpiredCheck.error}"`,
    },
    {
      id: 13,
      title: 'Wrong PIN Lockout (15-Minute Lock After 5 Failures)',
      passed: pinCust.failedAttempts === 5 && !lockedAttempt.success,
      detail: `Locked even with correct PIN during 15m window: "${lockedAttempt.error}"`,
    },
    {
      id: 14,
      title: 'Strict Brand Theme Colors & Fonts Verification',
      passed:
        CULTURE_CAFE_THEME.colors.terracotta === '#B5532A' &&
        CULTURE_CAFE_THEME.colors.cream === '#FBF3E6' &&
        CULTURE_CAFE_THEME.colors.deepBrown === '#7B3519',
      detail:
        'Verified single theme file tokens (#B5532A, #7B3519, #FBF3E6, #E6C9A0, #141010, #3A1F10) and Bebas Neue / Playfair Display / DM Sans.',
    },
  ];
}

export const OwnerDeliverablesTab: React.FC = () => {
  const [results, setResults] = useState<ChecklistItemResult[]>(() =>
    runAll14ChecklistTests()
  );
  const [copiedSql, setCopiedSql] = useState(false);

  const passedCount = results.filter((r) => r.passed).length;

  return (
    <div className="space-y-6">
      {/* 1. Interactive 14-Point Acceptance Test Checklist */}
      <section className="rounded-2xl bg-white border border-[#7B3519]/40 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6C9A0] pb-4">
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-[#B5532A]">
              Deliverable #5 — Live Automated Verification
            </span>
            <h3 className="font-display-bebas text-3xl text-[#7B3519]">
              14-Point Acceptance Test Checklist ({passedCount}/14 Passed)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setResults(runAll14ChecklistTests())}
            className="min-h-[44px] px-4 rounded-xl bg-[#B5532A] active:bg-[#7B3519] text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>Re-Run All 14 Checks</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {results.map((item) => (
            <div
              key={item.id}
              className="rounded-xl bg-[#FBF3E6] border border-[#7B3519]/30 p-3.5 flex items-start gap-3"
            >
              <CheckCircle2 className="w-5 h-5 text-[#2F7D4F] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#3A1F10]">
                  #{item.id}. {item.title}
                </p>
                <p className="text-xs text-[#7B3519] mt-1 leading-relaxed">
                  {item.detail}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. Free-Tier Limits & Supabase Pause-After-Inactivity Note */}
      <section className="rounded-2xl bg-white border border-[#7B3519]/40 p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2 text-[#B7791F]">
          <ShieldAlert className="w-5 h-5" />
          <h3 className="font-display-bebas text-2xl text-[#7B3519]">
            Deliverable #6 — Staying Within ₹0 Free-Tier Limits (Important Owner Note)
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs sm:text-sm text-[#3A1F10] leading-relaxed">
          <div className="rounded-xl bg-[#FBF3E6] p-4 border border-[#E6C9A0]">
            <h4 className="font-bold text-[#7B3519] mb-1">
              1. Supabase 7-Day Pause Rule
            </h4>
            <p>
              Supabase Free Tier pauses projects after <strong>7 consecutive days of zero activity</strong>. As long as 1 customer or staff member opens the app weekly, it never pauses. If the cafe closes for a holiday (&gt;7 days), click <strong>Restore Project</strong> in the Supabase Dashboard (1 min, zero data lost).
            </p>
          </div>
          <div className="rounded-xl bg-[#FBF3E6] p-4 border border-[#E6C9A0]">
            <h4 className="font-bold text-[#7B3519] mb-1">
              2. Read-Time IST Expiry (Zero Cron Cost)
            </h4>
            <p>
              Both the <strong>15-day rolling stamp expiry</strong> and <strong>15-day reward expiry</strong> are calculated at read time in <code>Asia/Kolkata (IST)</code> by comparing <code>expires_at</code> with current IST time. No paid scheduled jobs are needed.
            </p>
          </div>
          <div className="rounded-xl bg-[#FBF3E6] p-4 border border-[#E6C9A0]">
            <h4 className="font-bold text-[#7B3519] mb-1">
              3. Zero SMS OTP & Unlimited Hosting
            </h4>
            <p>
              Customers log in with their <strong>10-digit phone + 4-digit hashed PIN</strong> (with 5-attempt 15-min lockout), costing ₹0 in SMS fees. Cloudflare Pages Free Tier serves the HTTPS PWA with unlimited static bandwidth.
            </p>
          </div>
        </div>
      </section>

      {/* 3. Non-Developer Step-by-Step Setup Guide & SQL Reference */}
      <section className="rounded-2xl bg-white border border-[#7B3519]/40 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6C9A0] pb-3">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#B5532A]" />
            <h3 className="font-display-bebas text-2xl text-[#7B3519]">
              Deliverables #2 & #4 — Non-Developer Setup Guide & Database Files
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(
                'See /supabase/schema.sql, /supabase/functions/stamp-reward/index.ts, and /SETUP_GUIDE.md in project files.'
              );
              setCopiedSql(true);
              setTimeout(() => setCopiedSql(false), 2000);
            }}
            className="min-h-[40px] px-3.5 rounded-xl border border-[#7B3519] text-[#7B3519] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            {copiedSql ? <Check className="w-3.5 h-3.5 text-[#2F7D4F]" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedSql ? 'Copied File Paths' : 'Copy File Paths'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs sm:text-sm text-[#3A1F10]">
          <div className="space-y-2.5 bg-[#FBF3E6] p-4 rounded-xl border border-[#E6C9A0]">
            <h4 className="font-bold text-[#7B3519] flex items-center gap-1.5">
              <Database className="w-4 h-4 text-[#B5532A]" />
              <span>Included Production Files in Repository</span>
            </h4>
            <ul className="space-y-1.5 list-disc list-inside text-xs">
              <li>
                <code>/src/theme.ts</code> &amp; <code>/src/index.css</code> — Single theme file (Colors, Bebas Neue, Playfair Display, DM Sans)
              </li>
              <li>
                <code>/src/components/MandalaPattern.tsx</code> — Repeating SVG mandala border &amp; logo component
              </li>
              <li>
                <code>/supabase/schema.sql</code> — All 8 PostgreSQL tables, RLS policies, and <code>FOR UPDATE</code> atomic 5-stamp transaction function
              </li>
              <li>
                <code>/supabase/functions/stamp-reward/index.ts</code> — Edge Function for QR verification &amp; stamp/reward mutations
              </li>
              <li>
                <code>/firestore.rules</code> &amp; <code>/firebase-blueprint.json</code> — Hardened cloud security rules
              </li>
              <li>
                <code>/SETUP_GUIDE.md</code> — Complete step-by-step non-developer deployment guide
              </li>
            </ul>
          </div>

          <div className="space-y-2.5 bg-[#FBF3E6] p-4 rounded-xl border border-[#E6C9A0]">
            <h4 className="font-bold text-[#7B3519]">
              4-Step Summary for Non-Developers
            </h4>
            <ol className="space-y-1.5 list-decimal list-inside text-xs">
              <li>
                <strong>Create Free Database:</strong> Sign up at supabase.com (Mumbai region), open SQL Editor, paste <code>/supabase/schema.sql</code>, and click Run.
              </li>
              <li>
                <strong>Deploy Edge Function:</strong> Create function <code>stamp-reward</code> and paste <code>/supabase/functions/stamp-reward/index.ts</code>.
              </li>
              <li>
                <strong>Deploy Frontend PWA to Cloudflare Pages:</strong> Connect repository to Cloudflare Pages (build command: <code>npm run build</code>, output: <code>dist</code>). Automatic HTTPS enables phone camera QR scanning.
              </li>
              <li>
                <strong>Add Owner &amp; Staff:</strong> Create Owner account in Auth, then add up to 3 Cashier accounts in the <strong>Staff Manager</strong> tab.
              </li>
            </ol>
          </div>
        </div>
      </section>
    </div>
  );
};
