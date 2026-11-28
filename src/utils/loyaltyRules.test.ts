import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CafeSettings,
  StaffMember,
  RewardPoolItem,
  calculateIstEndOfDayExpiry,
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
} from './loyaltyRules';
import { CULTURE_CAFE_THEME } from '../theme';

const defaultSettings: CafeSettings = {
  cafeId: 'culture-cafe',
  stampsNeeded: 5,
  minimumSpend: 100,
  stampValidityDays: 15,
  rewardValidityDays: 15,
  ownerUid: 'owner_1',
  updatedAt: '2026-10-01T10:00:00.000Z',
};

const cashierStaff: StaffMember = {
  id: 'staff_cashier_1',
  cafeId: 'culture-cafe',
  name: 'Riya Sharma',
  email: 'riya@culturecafe.in',
  role: 'cashier',
  isActive: true,
  createdAt: '2026-10-01T10:00:00.000Z',
  ownerUid: 'owner_1',
};

const ownerStaff: StaffMember = {
  id: 'staff_owner_1',
  cafeId: 'culture-cafe',
  name: 'Aarav Mehta',
  email: 'owner@culturecafe.in',
  role: 'owner',
  isActive: true,
  createdAt: '2026-10-01T10:00:00.000Z',
  ownerUid: 'owner_1',
};

const rewardPool: RewardPoolItem[] = [
  {
    id: 'reward_pool_1',
    cafeId: 'culture-cafe',
    name: 'Free Filter Coffee & Maskabun',
    description: 'Traditional South Indian filter coffee with butter maskabun',
    weight: 5,
    isActive: true,
    createdAt: '2026-10-01T10:00:00.000Z',
    ownerUid: 'owner_1',
  },
];

test('1 & 2. Signup grants 1 welcome stamp automatically and welcome stamp does not block a regular stamp on same day', () => {
  const signupTime = '2026-10-01T08:00:00.000Z';
  const res = createCustomerWithWelcomeStamp({
    existingCustomers: [],
    settings: defaultSettings,
    name: 'Ananya Verma',
    phone: '9876543210',
    pin: '4321',
    nowIso: signupTime,
    ownerUid: 'owner_1',
  });

  assert.equal(res.ok, true);
  assert.ok(res.customer);
  assert.ok(res.welcomeStamp);
  assert.equal(res.welcomeStamp.isWelcome, true);
  assert.equal(res.welcomeStamp.status, 'active');

  // Welcome stamp does not count toward daily limit — adding a paid stamp on the same day succeeds
  const firstPaid = processCashierAddStamp({
    customer: res.customer,
    staff: cashierStaff,
    billAmount: 180,
    existingStamps: [res.welcomeStamp],
    rewardPool,
    settings: defaultSettings,
    nowIso: '2026-10-01T09:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.equal(firstPaid.ok, true);
  assert.equal(getActiveCustomerStamps(firstPaid.updatedStamps, res.customer.id, '2026-10-01T09:05:00.000Z').length, 2);
});

test('3. A second paid stamp on the same calendar day (IST) must fail', () => {
  const signup = createCustomerWithWelcomeStamp({
    existingCustomers: [],
    settings: defaultSettings,
    name: 'Karan Nair',
    phone: '9812345678',
    pin: '1122',
    nowIso: '2026-10-02T06:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.ok(signup.customer && signup.welcomeStamp);

  const stamp1 = processCashierAddStamp({
    customer: signup.customer,
    staff: cashierStaff,
    billAmount: 150,
    existingStamps: [signup.welcomeStamp],
    rewardPool,
    settings: defaultSettings,
    nowIso: '2026-10-02T07:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.equal(stamp1.ok, true);

  // Second stamp later on the same IST calendar day must fail
  const stamp2SameDay = processCashierAddStamp({
    customer: signup.customer,
    staff: cashierStaff,
    billAmount: 250,
    existingStamps: stamp1.updatedStamps,
    rewardPool,
    settings: defaultSettings,
    nowIso: '2026-10-02T14:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.equal(stamp2SameDay.ok, false);
  assert.match(stamp2SameDay.error ?? '', /already received a stamp today/i);
});

test('4. A bill under 100 INR must fail', () => {
  const signup = createCustomerWithWelcomeStamp({
    existingCustomers: [],
    settings: defaultSettings,
    name: 'Meera Iyer',
    phone: '9765432109',
    pin: '9988',
    nowIso: '2026-10-03T06:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.ok(signup.customer && signup.welcomeStamp);

  const underMin = processCashierAddStamp({
    customer: signup.customer,
    staff: cashierStaff,
    billAmount: 95,
    existingStamps: [signup.welcomeStamp],
    rewardPool,
    settings: defaultSettings,
    nowIso: '2026-10-03T07:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.equal(underMin.ok, false);
  assert.match(underMin.error ?? '', /at least ₹100/i);
});

test('5 & 6. Rolling 15-day expiry: stamp 15+ days old stops counting; customer with 4 stamps where oldest expired shows 3 and next stamp does NOT unlock reward', () => {
  const day1 = '2026-10-01T08:00:00.000Z';
  const signup = createCustomerWithWelcomeStamp({
    existingCustomers: [],
    settings: defaultSettings,
    name: 'Vikram Joshi',
    phone: '9123456780',
    pin: '2468',
    nowIso: day1,
    ownerUid: 'owner_1',
  });
  assert.ok(signup.customer && signup.welcomeStamp);

  // Add 3 more stamps on Oct 5, Oct 6, Oct 7 -> Total 4 stamps
  let stamps = [signup.welcomeStamp];
  for (const iso of ['2026-10-05T08:00:00.000Z', '2026-10-06T08:00:00.000Z', '2026-10-07T08:00:00.000Z']) {
    const res = processCashierAddStamp({
      customer: signup.customer,
      staff: cashierStaff,
      billAmount: 120,
      existingStamps: stamps,
      rewardPool,
      settings: defaultSettings,
      nowIso: iso,
      ownerUid: 'owner_1',
    });
    assert.equal(res.ok, true);
    stamps = res.updatedStamps;
  }

  // On Oct 10, all 4 stamps are active
  assert.equal(getActiveCustomerStamps(stamps, signup.customer.id, '2026-10-10T08:00:00.000Z').length, 4);

  // On Oct 18 (17 days after Oct 1 welcome stamp), the Oct 1 stamp has expired (expired end of day Oct 16 IST)
  const checkOct18 = '2026-10-18T08:00:00.000Z';
  const activeOnOct18 = getActiveCustomerStamps(stamps, signup.customer.id, checkOct18);
  assert.equal(activeOnOct18.length, 3);

  // Adding a stamp on Oct 18 brings active stamps from 3 -> 4, so it MUST NOT unlock a reward!
  const nextStamp = processCashierAddStamp({
    customer: signup.customer,
    staff: cashierStaff,
    billAmount: 200,
    existingStamps: stamps,
    rewardPool,
    settings: defaultSettings,
    nowIso: checkOct18,
    ownerUid: 'owner_1',
  });
  assert.equal(nextStamp.ok, true);
  assert.equal(nextStamp.unlockedReward, undefined);
  assert.equal(getActiveCustomerStamps(nextStamp.updatedStamps, signup.customer.id, checkOct18).length, 4);
});

test('7, 9 & 10. Reward unlocks at 5 active stamps with all 5 marked "used", can be redeemed, or expires after 15 days', () => {
  const signup = createCustomerWithWelcomeStamp({
    existingCustomers: [],
    settings: defaultSettings,
    name: 'Priya Menon',
    phone: '9988776655',
    pin: '1357',
    nowIso: '2026-10-01T08:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.ok(signup.customer && signup.welcomeStamp);

  let stamps = [signup.welcomeStamp];
  const dates = [
    '2026-10-02T08:00:00.000Z',
    '2026-10-03T08:00:00.000Z',
    '2026-10-04T08:00:00.000Z',
    '2026-10-05T08:00:00.000Z',
  ];

  let unlockedReward;
  for (const iso of dates) {
    const res = processCashierAddStamp({
      customer: signup.customer,
      staff: cashierStaff,
      billAmount: 150,
      existingStamps: stamps,
      rewardPool,
      settings: defaultSettings,
      nowIso: iso,
      ownerUid: 'owner_1',
    });
    assert.equal(res.ok, true);
    stamps = res.updatedStamps;
    if (res.unlockedReward) unlockedReward = res.unlockedReward;
  }

  // At 5th active stamp on Oct 5, reward is unlocked and all 5 stamps are marked 'used'
  assert.ok(unlockedReward);
  assert.equal(unlockedReward.rewardName, 'Free Filter Coffee & Maskabun');
  assert.equal(stamps.filter((s) => s.status === 'used').length, 5);
  assert.equal(getActiveCustomerStamps(stamps, signup.customer.id, '2026-10-05T09:00:00.000Z').length, 0);

  // Check reward expiry after 15 days (unlocked Oct 5 -> expires end of day Oct 20 IST)
  assert.equal(getEffectiveRewardStatus(unlockedReward, '2026-10-15T08:00:00.000Z'), 'unlocked');
  assert.equal(getEffectiveRewardStatus(unlockedReward, '2026-10-22T08:00:00.000Z'), 'expired');

  // Redeeming before expiry succeeds
  const redeemRes = redeemCustomerReward({
    reward: unlockedReward,
    customer: signup.customer,
    staff: cashierStaff,
    nowIso: '2026-10-06T10:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.equal(redeemRes.ok, true);
  assert.equal(redeemRes.updatedReward?.status, 'redeemed');
});

test('11. Voiding an active stamp works; voiding a "used" stamp fails; owner can cancel unredeemed reward', () => {
  const signup = createCustomerWithWelcomeStamp({
    existingCustomers: [],
    settings: defaultSettings,
    name: 'Rohan Das',
    phone: '9001122334',
    pin: '5555',
    nowIso: '2026-10-01T08:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.ok(signup.customer && signup.welcomeStamp);

  // Voiding active stamp by owner succeeds
  const voidRes = voidActiveStamp({
    stamp: signup.welcomeStamp,
    owner: ownerStaff,
    reason: 'Entered in error',
    nowIso: '2026-10-01T09:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.equal(voidRes.ok, true);
  assert.equal(voidRes.updatedStamp?.status, 'voided');

  // Voiding a used stamp fails
  const usedStamp = { ...signup.welcomeStamp, status: 'used' as const, rewardId: 'rew_1' };
  const voidUsed = voidActiveStamp({
    stamp: usedStamp,
    owner: ownerStaff,
    nowIso: '2026-10-01T09:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.equal(voidUsed.ok, false);
  assert.match(voidUsed.error ?? '', /already used for a reward cannot be voided/i);

  // Owner can cancel an unredeemed reward
  const cancelRes = cancelUnredeemedReward({
    reward: {
      id: 'rew_1',
      cafeId: 'culture-cafe',
      customerId: signup.customer.id,
      rewardPoolId: 'reward_pool_1',
      rewardName: 'Free Filter Coffee & Maskabun',
      status: 'unlocked',
      unlockedAt: '2026-10-01T08:00:00.000Z',
      expiresAt: calculateIstEndOfDayExpiry('2026-10-01T08:00:00.000Z', 15),
      redeemedAt: '',
      ownerUid: 'owner_1',
    },
    owner: ownerStaff,
    reason: 'Bill refunded',
    nowIso: '2026-10-02T08:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.updatedReward?.status, 'cancelled');
});

test('12 & 13 & 14. Expired QR token fails, 5 wrong PIN attempts lock account for 15 minutes, and theme palette is exact', () => {
  // QR Token valid at t=1000, expired at t=62000 (after 60s)
  const { token } = generateSignedQrToken('cust_123', 1000, 60);
  assert.equal(verifySignedQrToken(token, 30000).valid, true);
  const expiredCheck = verifySignedQrToken(token, 62000);
  assert.equal(expiredCheck.valid, false);
  assert.match(expiredCheck.error ?? '', /expired/i);

  // PIN Lockout after 5 wrong attempts
  const signup = createCustomerWithWelcomeStamp({
    existingCustomers: [],
    settings: defaultSettings,
    name: 'Sneha Kulkarni',
    phone: '9887766554',
    pin: '7777',
    nowIso: '2026-10-01T08:00:00.000Z',
    ownerUid: 'owner_1',
  });
  assert.ok(signup.customer);

  let cust = signup.customer;
  for (let i = 1; i <= 5; i++) {
    const attempt = authenticateCustomerPin(cust, '0000', '2026-10-01T08:01:00.000Z');
    assert.equal(attempt.success, false);
    cust = attempt.updatedCustomer;
  }
  assert.equal(cust.failedAttempts, 5);
  assert.ok(cust.lockedUntil);

  // Even with the RIGHT PIN ('7777') 5 minutes later, account is still locked!
  const duringLock = authenticateCustomerPin(cust, '7777', '2026-10-01T08:06:00.000Z');
  assert.equal(duringLock.success, false);
  assert.match(duringLock.error ?? '', /locked/i);

  // After 16 minutes, right PIN succeeds and resets failedAttempts
  const afterLock = authenticateCustomerPin(cust, '7777', '2026-10-01T08:17:00.000Z');
  assert.equal(afterLock.success, true);
  assert.equal(afterLock.updatedCustomer.failedAttempts, 0);

  // Theme colors verification
  assert.equal(CULTURE_CAFE_THEME.colors.terracotta, '#B5532A');
  assert.equal(CULTURE_CAFE_THEME.colors.deepBrown, '#7B3519');
  assert.equal(CULTURE_CAFE_THEME.colors.cream, '#FBF3E6');
  assert.equal(CULTURE_CAFE_THEME.colors.sand, '#E6C9A0');
  assert.equal(CULTURE_CAFE_THEME.colors.inkBlack, '#141010');
  assert.equal(CULTURE_CAFE_THEME.colors.bodyText, '#3A1F10');
});
