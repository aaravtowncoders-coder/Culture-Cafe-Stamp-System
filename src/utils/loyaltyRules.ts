import { CULTURE_CAFE_THEME } from '../theme.ts';

// ============================================================================
// CORE DATA TYPES (Single-cafe ready for multi-cafe via cafeId)
// ============================================================================

export type StampStatus = 'active' | 'used' | 'voided';
export type RewardStatus = 'unlocked' | 'redeemed' | 'expired' | 'cancelled';
export type StaffRole = 'cashier' | 'owner';

export interface CafeSettings {
  cafeId: string;
  stampsNeeded: number;
  minimumSpend: number;
  stampValidityDays: number;
  rewardValidityDays: number;
  ownerUid: string;
  updatedAt: string;
}

export interface Customer {
  id: string;
  cafeId: string;
  name: string;
  phone: string;
  email?: string;
  googleSub?: string;
  pinHash: string;
  failedAttempts: number;
  lockedUntil: string; // ISO string or ''
  createdAt: string;
  ownerUid: string;
}

export interface StaffMember {
  id: string;
  cafeId: string;
  name: string;
  email: string;
  role: StaffRole;
  isActive: boolean;
  passwordHash?: string;
  createdAt: string;
  ownerUid: string;
}

export interface Stamp {
  id: string;
  cafeId: string;
  customerId: string;
  staffId: string;
  staffName: string;
  billAmount: number;
  isWelcome: boolean;
  earnedAt: string;  // ISO string
  expiresAt: string; // ISO string (23:59:59.999 IST on earned date + stampValidityDays)
  status: StampStatus;
  rewardId: string;  // '' if not used for a reward yet
  usedAt?: string;   // ISO timestamp when stamp was permanently consumed/used
  usedBy?: string;   // Staff/owner name who consumed the stamp
  usedReason?: string;
  ownerUid: string;
}

export interface RewardPoolItem {
  id: string;
  cafeId: string;
  name: string;
  description: string;
  weight: number;
  isActive: boolean;
  createdAt: string;
  ownerUid: string;
}

export interface CustomerReward {
  id: string;
  cafeId: string;
  customerId: string;
  rewardPoolId: string;
  rewardName: string;
  status: RewardStatus;
  unlockedAt: string;
  expiresAt: string;
  redeemedAt: string; // '' if not redeemed
  ownerUid: string;
}

export interface Offer {
  id: string;
  cafeId: string;
  title: string;
  description: string;
  startDate: string; // YYYY-MM-DD in IST
  endDate: string;   // YYYY-MM-DD in IST
  isActive: boolean;
  createdAt: string;
  ownerUid: string;
}

export interface AuditLog {
  id: string;
  cafeId: string;
  actorId: string;
  actorRole: string;
  action: string;
  targetId: string;
  details: string;
  createdAt: string;
  ownerUid: string;
}

export interface LoyaltyState {
  settings: CafeSettings;
  customers: Customer[];
  staff: StaffMember[];
  stamps: Stamp[];
  rewardPool: RewardPoolItem[];
  customerRewards: CustomerReward[];
  offers: Offer[];
  auditLog: AuditLog[];
}

// ============================================================================
// ASIA/KOLKATA (IST, UTC+05:30) DATE & EXPIRY UTILITIES
// ============================================================================

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000; // +05:30 in milliseconds

/**
 * Returns the YYYY-MM-DD calendar date string in Asia/Kolkata (IST) for any timestamp.
 */
export function getIstDateString(dateOrIso: Date | string | number): string {
  const ms = typeof dateOrIso === 'string' || typeof dateOrIso === 'number'
    ? new Date(dateOrIso).getTime()
    : dateOrIso.getTime();
  const istDate = new Date(ms + IST_OFFSET_MS);
  const year = istDate.getUTCFullYear();
  const month = String(istDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(istDate.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats an ISO timestamp into a friendly IST date (e.g. "09 Nov 2026").
 */
export function formatIstShortDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
  }).format(d);
}

/**
 * Formats an ISO timestamp with full date & time in IST.
 */
export function formatIstDateTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

/**
 * Calculates end of day (23:59:59.999 IST) on (baseTimestamp's IST date + validityDays).
 * Rolling expiry: every stamp/reward gets its own end-of-day IST deadline.
 */
export function calculateIstEndOfDayExpiry(
  baseIsoOrDate: string | Date | number,
  validityDays: number
): string {
  const baseMs = typeof baseIsoOrDate === 'string' || typeof baseIsoOrDate === 'number'
    ? new Date(baseIsoOrDate).getTime()
    : baseIsoOrDate.getTime();

  // Shift into IST to find the calendar year, month, day in IST
  const istShifted = new Date(baseMs + IST_OFFSET_MS);
  const year = istShifted.getUTCFullYear();
  const month = istShifted.getUTCMonth();
  const day = istShifted.getUTCDate();

  // Target calendar day in IST at 23:59:59.999
  const targetIstUtcMs = Date.UTC(year, month, day + validityDays, 23, 59, 59, 999);
  // Convert back from IST wall-clock to true UTC timestamp
  const actualUtcMs = targetIstUtcMs - IST_OFFSET_MS;
  return new Date(actualUtcMs).toISOString();
}

/**
 * Checks whether a stamp is currently active at `nowIso` (default: current time).
 * "A stamp is active if it is not expired, not voided, and not already used for a reward."
 */
export function isStampActiveAt(stamp: Stamp, nowIso: string = new Date().toISOString()): boolean {
  if (stamp.status !== 'active') return false;
  if (stamp.rewardId || stamp.usedAt) return false;
  const nowMs = new Date(nowIso).getTime();
  const expMs = new Date(stamp.expiresAt).getTime();
  return expMs >= nowMs;
}

/**
 * Checks whether a stamp is expired (status === 'active' and unused, but expiresAt < now).
 */
export function isStampExpiredAt(stamp: Stamp, nowIso: string = new Date().toISOString()): boolean {
  if (stamp.status !== 'active') return false;
  if (stamp.rewardId || stamp.usedAt) return false;
  const nowMs = new Date(nowIso).getTime();
  const expMs = new Date(stamp.expiresAt).getTime();
  return expMs < nowMs;
}

/**
 * Returns all currently active stamps for a customer sorted oldest-first (by earnedAt ASC).
 */
export function getActiveCustomerStamps(
  stamps: Stamp[],
  customerId: string,
  nowIso: string = new Date().toISOString()
): Stamp[] {
  return stamps
    .filter((s) => s.customerId === customerId && isStampActiveAt(s, nowIso))
    .sort((a, b) => new Date(a.earnedAt).getTime() - new Date(b.earnedAt).getTime());
}

/**
 * Calculates how many calendar days in IST remain until the earliest expiring active stamp.
 */
export function getDaysUntilExpiryIst(expiresAtIso: string, nowIso: string = new Date().toISOString()): number {
  const nowIstDate = getIstDateString(nowIso);
  const expIstDate = getIstDateString(expiresAtIso);
  const [ny, nm, nd] = nowIstDate.split('-').map(Number);
  const [ey, em, ed] = expIstDate.split('-').map(Number);
  const diffMs = Date.UTC(ey, em - 1, ed) - Date.UTC(ny, nm - 1, nd);
  return Math.max(0, Math.round(diffMs / (1000 * 60 * 60 * 24)));
}

/**
 * Evaluates a CustomerReward's effective status at read time in IST without cron jobs.
 */
export function getEffectiveRewardStatus(
  reward: CustomerReward,
  nowIso: string = new Date().toISOString()
): RewardStatus {
  if (reward.status === 'unlocked') {
    if (new Date(reward.expiresAt).getTime() < new Date(nowIso).getTime()) {
      return 'expired';
    }
  }
  return reward.status;
}

// ============================================================================
// PIN HASHING, VALIDATION & 5-ATTEMPT 15-MINUTE LOCKOUT
// ============================================================================

export function hashPin(phone: string, pin: string): string {
  // Deterministic salted FNV-1a + DJB2 Dual Hash for synchronous client/server parity
  const input = `culture-cafe-pin-v1:${phone.trim()}:${pin.trim()}`;
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 = (Math.imul(h2, 33) ^ ch) >>> 0;
  }
  return `ccpin_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function isValidIndianPhone(phone: string): boolean {
  return /^[6-9][0-9]{9}$/.test(phone.trim());
}

export function isValidPin(pin: string): boolean {
  return /^[0-9]{4}$/.test(pin.trim());
}

export interface PinAuthResult {
  success: boolean;
  error?: string;
  updatedCustomer: Customer;
}

export function authenticateCustomerPin(
  customer: Customer,
  pinInput: string,
  nowIso: string = new Date().toISOString()
): PinAuthResult {
  const nowMs = new Date(nowIso).getTime();

  // Check if currently locked out
  if (customer.lockedUntil) {
    const lockMs = new Date(customer.lockedUntil).getTime();
    if (lockMs > nowMs) {
      const minsLeft = Math.max(1, Math.ceil((lockMs - nowMs) / 60000));
      return {
        success: false,
        error: `Account locked due to 5 failed PIN attempts. Please try again in ${minsLeft} minute${minsLeft === 1 ? '' : 's'}.`,
        updatedCustomer: customer,
      };
    }
  }

  // If lock expired, reset previous failedAttempts baseline before checking
  const baseFailures =
    customer.lockedUntil && new Date(customer.lockedUntil).getTime() <= nowMs
      ? 0
      : customer.failedAttempts;

  const expectedHash = hashPin(customer.phone, pinInput);
  if (expectedHash === customer.pinHash) {
    return {
      success: true,
      updatedCustomer: {
        ...customer,
        failedAttempts: 0,
        lockedUntil: '',
      },
    };
  }

  const nextFailures = baseFailures + 1;
  if (nextFailures >= CULTURE_CAFE_THEME.defaults.maxPinAttempts) {
    const lockedUntilIso = new Date(
      nowMs + CULTURE_CAFE_THEME.defaults.pinLockoutMinutes * 60 * 1000
    ).toISOString();
    return {
      success: false,
      error: `Wrong PIN (5 of 5 attempts). Account locked for ${CULTURE_CAFE_THEME.defaults.pinLockoutMinutes} minutes.`,
      updatedCustomer: {
        ...customer,
        failedAttempts: nextFailures,
        lockedUntil: lockedUntilIso,
      },
    };
  }

  const remaining = CULTURE_CAFE_THEME.defaults.maxPinAttempts - nextFailures;
  return {
    success: false,
    error: `Incorrect PIN. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before 15-minute lockout.`,
    updatedCustomer: {
      ...customer,
      failedAttempts: nextFailures,
      lockedUntil: '',
    },
  };
}

// ============================================================================
// SHORT-LIVED SIGNED QR TOKENS (60-SECOND ROTATION)
// ============================================================================

const QR_SECRET = 'culture-cafe-qr-hmac-2026-key';

function computeQrSignature(customerId: string, issuedAtMs: number, expiresAtMs: number): string {
  const payload = `${customerId}:${issuedAtMs}:${expiresAtMs}:${QR_SECRET}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < payload.length; i++) {
    const c = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function generateSignedQrToken(
  customerId: string,
  nowMs: number = Date.now(),
  ttlSeconds: number = CULTURE_CAFE_THEME.defaults.qrRotationSeconds
): { token: string; expiresAtMs: number } {
  const expiresAtMs = nowMs + ttlSeconds * 1000;
  const sig = computeQrSignature(customerId, nowMs, expiresAtMs);
  const token = `CCQR.${customerId}.${nowMs}.${expiresAtMs}.${sig}`;
  return { token, expiresAtMs };
}

export interface QrVerifyResult {
  valid: boolean;
  customerId?: string;
  error?: string;
}

export function verifySignedQrToken(token: string, nowMs: number = Date.now()): QrVerifyResult {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'QR code is empty or unreadable.' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 5 || parts[0] !== 'CCQR') {
    return { valid: false, error: 'Invalid Culture Cafe QR format.' };
  }
  const [, customerId, issuedStr, expiresStr, sig] = parts;
  const issuedAtMs = Number(issuedStr);
  const expiresAtMs = Number(expiresStr);
  if (!customerId || !Number.isFinite(issuedAtMs) || !Number.isFinite(expiresAtMs)) {
    return { valid: false, error: 'Malformed QR token payload.' };
  }
  const expectedSig = computeQrSignature(customerId, issuedAtMs, expiresAtMs);
  if (sig !== expectedSig) {
    return { valid: false, error: 'Invalid QR signature. Screenshot or tampered code rejected.' };
  }
  if (nowMs > expiresAtMs) {
    return {
      valid: false,
      error: 'QR code has expired (valid for 60 seconds). Ask the customer to show their live screen.',
    };
  }
  return { valid: true, customerId };
}

// ============================================================================
// WEIGHTED RANDOM REWARD PICKER
// ============================================================================

export function pickWeightedRandomReward(
  pool: RewardPoolItem[],
  randomFn: () => number = Math.random
): RewardPoolItem | null {
  const active = pool.filter((r) => r.isActive && r.weight > 0);
  if (active.length === 0) return null;
  const totalWeight = active.reduce((sum, item) => sum + item.weight, 0);
  let threshold = randomFn() * totalWeight;
  for (const item of active) {
    threshold -= item.weight;
    if (threshold <= 0) {
      return item;
    }
  }
  return active[active.length - 1];
}

// ============================================================================
// CUSTOMER SIGNUP (WITH AUTOMATIC WELCOME STAMP)
// ============================================================================

export interface SignupResult {
  ok: boolean;
  error?: string;
  customer?: Customer;
  welcomeStamp?: Stamp;
  auditEntry?: AuditLog;
}

export function createCustomerWithWelcomeStamp(params: {
  existingCustomers: Customer[];
  settings: CafeSettings;
  name: string;
  phone: string;
  pin: string;
  nowIso?: string;
  ownerUid: string;
  idGenerator?: () => string;
}): SignupResult {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const genId = params.idGenerator ?? (() => `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const cleanName = params.name.trim();
  const cleanPhone = params.phone.trim();
  const cleanPin = params.pin.trim();

  if (!cleanName || cleanName.length > 80) {
    return { ok: false, error: 'Please enter your full name (1 to 80 characters).' };
  }
  if (!isValidIndianPhone(cleanPhone)) {
    return { ok: false, error: 'Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.' };
  }
  if (!isValidPin(cleanPin)) {
    return { ok: false, error: 'Please choose a 4-digit numeric PIN.' };
  }
  if (params.existingCustomers.some((c) => c.phone === cleanPhone && c.cafeId === params.settings.cafeId)) {
    return { ok: false, error: 'An account with this phone number already exists. Please log in instead.' };
  }

  const customerId = genId();
  const customer: Customer = {
    id: customerId,
    cafeId: params.settings.cafeId,
    name: cleanName,
    phone: cleanPhone,
    pinHash: hashPin(cleanPhone, cleanPin),
    failedAttempts: 0,
    lockedUntil: '',
    createdAt: nowIso,
    ownerUid: params.ownerUid,
  };

  // Welcome stamp expires 15 days after signup at 23:59:59 IST; does not count toward daily limit
  const welcomeStamp: Stamp = {
    id: genId(),
    cafeId: params.settings.cafeId,
    customerId,
    staffId: 'system-welcome',
    staffName: 'Welcome Bonus',
    billAmount: 0,
    isWelcome: true,
    earnedAt: nowIso,
    expiresAt: calculateIstEndOfDayExpiry(nowIso, params.settings.stampValidityDays),
    status: 'active',
    rewardId: '',
    ownerUid: params.ownerUid,
  };

  const auditEntry: AuditLog = {
    id: genId(),
    cafeId: params.settings.cafeId,
    actorId: customerId,
    actorRole: 'customer',
    action: 'CUSTOMER_SIGNUP_WELCOME_STAMP',
    targetId: welcomeStamp.id,
    details: `New customer ${cleanName} (${cleanPhone}) signed up and received 1 welcome stamp.`,
    createdAt: nowIso,
    ownerUid: params.ownerUid,
  };

  return { ok: true, customer, welcomeStamp, auditEntry };
}

// ============================================================================
// ATOMIC STAMP ADDITION & 5-STAMP REWARD UNLOCK ENGINE (WITH CONCURRENCY LOCK)
// ============================================================================

const activeCustomerLocks = new Set<string>();

export interface AddStampResult {
  ok: boolean;
  error?: string;
  newStamp?: Stamp;
  updatedStamps: Stamp[];
  unlockedReward?: CustomerReward;
  auditEntry?: AuditLog;
}

export function processCashierAddStamp(params: {
  customer: Customer;
  staff: StaffMember;
  billAmount: number;
  existingStamps: Stamp[];
  rewardPool: RewardPoolItem[];
  settings: CafeSettings;
  nowIso?: string;
  ownerUid: string;
  randomFn?: () => number;
  idGenerator?: () => string;
}): AddStampResult {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const genId = params.idGenerator ?? (() => `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  // Row-level mutex lock to prevent two simultaneous scans from creating two rewards
  const lockKey = `${params.settings.cafeId}:${params.customer.id}`;
  if (activeCustomerLocks.has(lockKey)) {
    return {
      ok: false,
      error: 'A scan for this customer is already in progress. Duplicate simultaneous scan blocked.',
      updatedStamps: params.existingStamps,
    };
  }

  activeCustomerLocks.add(lockKey);
  try {
    if (!params.staff.isActive) {
      return {
        ok: false,
        error: 'Staff account is disabled. Please contact the cafe owner.',
        updatedStamps: params.existingStamps,
      };
    }

    if (!Number.isFinite(params.billAmount) || params.billAmount < params.settings.minimumSpend) {
      return {
        ok: false,
        error: `Bill amount must be at least ₹${params.settings.minimumSpend} to earn a stamp.`,
        updatedStamps: params.existingStamps,
      };
    }

    // Check max 1 non-welcome stamp per customer per calendar day (IST)
    const todayIst = getIstDateString(nowIso);
    const alreadyStampedToday = params.existingStamps.some(
      (s) =>
        s.customerId === params.customer.id &&
        s.cafeId === params.settings.cafeId &&
        !s.isWelcome &&
        s.status !== 'voided' &&
        getIstDateString(s.earnedAt) === todayIst
    );

    if (alreadyStampedToday) {
      return {
        ok: false,
        error: 'Customer already received a stamp today (maximum 1 stamp per calendar day IST).',
        updatedStamps: params.existingStamps,
      };
    }

    const newStamp: Stamp = {
      id: genId(),
      cafeId: params.settings.cafeId,
      customerId: params.customer.id,
      staffId: params.staff.id,
      staffName: params.staff.name,
      billAmount: Math.round(params.billAmount * 100) / 100,
      isWelcome: false,
      earnedAt: nowIso,
      expiresAt: calculateIstEndOfDayExpiry(nowIso, params.settings.stampValidityDays),
      status: 'active',
      rewardId: '',
      ownerUid: params.ownerUid,
    };

    const allStamps = [newStamp, ...params.existingStamps];

    // Evaluate active stamps at this exact IST moment (non-expired, non-voided, non-used)
    const activeStampsNow = getActiveCustomerStamps(allStamps, params.customer.id, nowIso);

    let unlockedReward: CustomerReward | undefined;
    let finalStamps = allStamps;

    if (activeStampsNow.length >= params.settings.stampsNeeded) {
      const stampsToConsumeIds = new Set(
        activeStampsNow.slice(0, params.settings.stampsNeeded).map((s) => s.id)
      );
      const chosenPoolReward = pickWeightedRandomReward(params.rewardPool, params.randomFn) ?? {
        id: 'default-reward',
        cafeId: params.settings.cafeId,
        name: 'Complimentary Handcrafted Beverage',
        description: 'Any hot or cold beverage on the house',
        weight: 1,
        isActive: true,
        createdAt: nowIso,
        ownerUid: params.ownerUid,
      };

      const rewardId = genId();
      unlockedReward = {
        id: rewardId,
        cafeId: params.settings.cafeId,
        customerId: params.customer.id,
        rewardPoolId: chosenPoolReward.id,
        rewardName: chosenPoolReward.name,
        status: 'unlocked',
        unlockedAt: nowIso,
        expiresAt: calculateIstEndOfDayExpiry(nowIso, params.settings.rewardValidityDays),
        redeemedAt: '',
        ownerUid: params.ownerUid,
      };

      finalStamps = allStamps.map((s) =>
        stampsToConsumeIds.has(s.id)
          ? {
              ...s,
              status: 'used' as const,
              rewardId,
              usedAt: nowIso,
              usedBy: params.staff.name,
              usedReason: `Consumed for reward: ${chosenPoolReward.name}`,
            }
          : s
      );
    }

    const updatedNewStamp = finalStamps.find((s) => s.id === newStamp.id) ?? newStamp;

    const auditEntry: AuditLog = {
      id: genId(),
      cafeId: params.settings.cafeId,
      actorId: params.staff.id,
      actorRole: params.staff.role,
      action: unlockedReward ? 'STAMP_ADDED_AND_REWARD_UNLOCKED' : 'STAMP_ADDED',
      targetId: newStamp.id,
      details: unlockedReward
        ? `Added stamp for ${params.customer.name} (Bill ₹${params.billAmount}). ${params.settings.stampsNeeded} active stamps used & removed -> Unlocked "${unlockedReward.rewardName}".`
        : `Added stamp for ${params.customer.name} (Bill ₹${params.billAmount}).`,
      createdAt: nowIso,
      ownerUid: params.ownerUid,
    };

    return {
      ok: true,
      newStamp: updatedNewStamp,
      updatedStamps: finalStamps,
      unlockedReward,
      auditEntry,
    };
  } finally {
    activeCustomerLocks.delete(lockKey);
  }
}

// ============================================================================
// REWARD REDEMPTION, STAMP VOIDING, & REWARD CANCELLATION
// ============================================================================

export function redeemCustomerReward(params: {
  reward: CustomerReward;
  customer: Customer;
  staff: StaffMember;
  nowIso?: string;
  ownerUid: string;
  idGenerator?: () => string;
}): { ok: boolean; error?: string; updatedReward?: CustomerReward; auditEntry?: AuditLog } {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const genId = params.idGenerator ?? (() => `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  const effectiveStatus = getEffectiveRewardStatus(params.reward, nowIso);
  if (effectiveStatus === 'expired') {
    return { ok: false, error: 'This reward has expired (past its 15-day validity window).' };
  }
  if (effectiveStatus !== 'unlocked') {
    return { ok: false, error: `Cannot redeem reward because its status is "${effectiveStatus}".` };
  }

  const updatedReward: CustomerReward = {
    ...params.reward,
    status: 'redeemed',
    redeemedAt: nowIso,
  };

  const auditEntry: AuditLog = {
    id: genId(),
    cafeId: params.reward.cafeId,
    actorId: params.staff.id,
    actorRole: params.staff.role,
    action: 'REWARD_REDEEMED',
    targetId: params.reward.id,
    details: `Redeemed reward "${params.reward.rewardName}" for ${params.customer.name} by ${params.staff.name}.`,
    createdAt: nowIso,
    ownerUid: params.ownerUid,
  };

  return { ok: true, updatedReward, auditEntry };
}

export function useActiveStamp(params: {
  stamp: Stamp;
  customer: Customer;
  staff: StaffMember;
  reason?: string;
  nowIso?: string;
  ownerUid: string;
  idGenerator?: () => string;
}): { ok: boolean; error?: string; statusCode?: number; updatedStamp?: Stamp; auditEntry?: AuditLog } {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const genId = params.idGenerator ?? (() => `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  if (!params.staff.isActive) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Staff account is disabled. Please contact the cafe owner.',
    };
  }
  if (params.stamp.status === 'used' || params.stamp.usedAt || params.stamp.rewardId) {
    return {
      ok: false,
      statusCode: 409,
      error: 'This stamp has already been used and removed. It cannot be used again.',
    };
  }
  if (params.stamp.status === 'voided') {
    return {
      ok: false,
      statusCode: 400,
      error: 'This stamp was voided and cannot be used.',
    };
  }
  if (isStampExpiredAt(params.stamp, nowIso)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'This stamp has expired (past its rolling IST validity) and cannot be used.',
    };
  }

  const cleanReason = params.reason?.trim() || 'Used & removed at counter';
  const updatedStamp: Stamp = {
    ...params.stamp,
    status: 'used',
    usedAt: nowIso,
    usedBy: params.staff.name,
    usedReason: cleanReason,
  };

  const auditEntry: AuditLog = {
    id: genId(),
    cafeId: params.stamp.cafeId,
    actorId: params.staff.id,
    actorRole: params.staff.role,
    action: 'STAMP_USED',
    targetId: params.stamp.id,
    details: `${params.staff.name} used & removed stamp (${params.stamp.isWelcome ? 'Welcome Stamp' : `Bill ₹${params.stamp.billAmount}`}) for ${params.customer.name}. ${cleanReason}`,
    createdAt: nowIso,
    ownerUid: params.ownerUid,
  };

  return { ok: true, updatedStamp, auditEntry };
}

export function consumeStampsForReward(params: {
  customer: Customer;
  staff: StaffMember;
  existingStamps: Stamp[];
  rewardPool: RewardPoolItem[];
  settings: CafeSettings;
  nowIso?: string;
  ownerUid: string;
  randomFn?: () => number;
  idGenerator?: () => string;
}): {
  ok: boolean;
  error?: string;
  updatedStamps: Stamp[];
  unlockedReward?: CustomerReward;
  auditEntry?: AuditLog;
} {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const genId = params.idGenerator ?? (() => `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  if (!params.staff.isActive) {
    return {
      ok: false,
      error: 'Staff account is disabled.',
      updatedStamps: params.existingStamps,
    };
  }

  const activeStampsNow = getActiveCustomerStamps(params.existingStamps, params.customer.id, nowIso);
  if (activeStampsNow.length < params.settings.stampsNeeded) {
    return {
      ok: false,
      error: `Customer has ${activeStampsNow.length} active stamp(s); ${params.settings.stampsNeeded} active stamps are required to unlock a reward.`,
      updatedStamps: params.existingStamps,
    };
  }

  const stampsToConsumeIds = new Set(
    activeStampsNow.slice(0, params.settings.stampsNeeded).map((s) => s.id)
  );
  const chosenPoolReward = pickWeightedRandomReward(params.rewardPool, params.randomFn) ?? {
    id: 'default-reward',
    cafeId: params.settings.cafeId,
    name: 'Complimentary Handcrafted Beverage',
    description: 'Any hot or cold beverage on the house',
    weight: 1,
    isActive: true,
    createdAt: nowIso,
    ownerUid: params.ownerUid,
  };

  const rewardId = genId();
  const unlockedReward: CustomerReward = {
    id: rewardId,
    cafeId: params.settings.cafeId,
    customerId: params.customer.id,
    rewardPoolId: chosenPoolReward.id,
    rewardName: chosenPoolReward.name,
    status: 'unlocked',
    unlockedAt: nowIso,
    expiresAt: calculateIstEndOfDayExpiry(nowIso, params.settings.rewardValidityDays),
    redeemedAt: '',
    ownerUid: params.ownerUid,
  };

  const updatedStamps = params.existingStamps.map((s) =>
    stampsToConsumeIds.has(s.id)
      ? {
          ...s,
          status: 'used' as const,
          rewardId,
          usedAt: nowIso,
          usedBy: params.staff.name,
          usedReason: `Consumed for reward: ${chosenPoolReward.name}`,
        }
      : s
  );

  const auditEntry: AuditLog = {
    id: genId(),
    cafeId: params.settings.cafeId,
    actorId: params.staff.id,
    actorRole: params.staff.role,
    action: 'STAMPS_USED_FOR_REWARD',
    targetId: rewardId,
    details: `${params.staff.name} consumed ${params.settings.stampsNeeded} active stamps for ${params.customer.name} -> Unlocked "${unlockedReward.rewardName}".`,
    createdAt: nowIso,
    ownerUid: params.ownerUid,
  };

  return { ok: true, updatedStamps, unlockedReward, auditEntry };
}

export function voidActiveStamp(params: {
  stamp: Stamp;
  owner: StaffMember;
  reason?: string;
  nowIso?: string;
  ownerUid: string;
  idGenerator?: () => string;
}): { ok: boolean; error?: string; updatedStamp?: Stamp; auditEntry?: AuditLog } {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const genId = params.idGenerator ?? (() => `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  if (params.owner.role !== 'owner') {
    return { ok: false, error: 'Only the cafe owner can void stamps.' };
  }
  if (params.stamp.status === 'used' || params.stamp.usedAt || params.stamp.rewardId) {
    return {
      ok: false,
      error: params.stamp.rewardId
        ? 'A stamp already used for a reward cannot be voided or restored. Cancel the unredeemed reward instead.'
        : 'This stamp has already been used and cannot be voided or restored.',
    };
  }
  if (params.stamp.status === 'voided') {
    return { ok: false, error: 'This stamp has already been voided.' };
  }

  const updatedStamp: Stamp = {
    ...params.stamp,
    status: 'voided',
  };

  const auditEntry: AuditLog = {
    id: genId(),
    cafeId: params.stamp.cafeId,
    actorId: params.owner.id,
    actorRole: 'owner',
    action: 'STAMP_VOIDED',
    targetId: params.stamp.id,
    details: `Owner voided stamp (${params.stamp.isWelcome ? 'Welcome Stamp' : `₹${params.stamp.billAmount}`}). ${params.reason ? `Reason: ${params.reason}` : ''}`.trim(),
    createdAt: nowIso,
    ownerUid: params.ownerUid,
  };

  return { ok: true, updatedStamp, auditEntry };
}

export function cancelUnredeemedReward(params: {
  reward: CustomerReward;
  owner: StaffMember;
  reason?: string;
  nowIso?: string;
  ownerUid: string;
  idGenerator?: () => string;
}): { ok: boolean; error?: string; updatedReward?: CustomerReward; auditEntry?: AuditLog } {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const genId = params.idGenerator ?? (() => `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  if (params.owner.role !== 'owner') {
    return { ok: false, error: 'Only the cafe owner can cancel an unredeemed reward.' };
  }
  const effectiveStatus = getEffectiveRewardStatus(params.reward, nowIso);
  if (effectiveStatus !== 'unlocked') {
    return { ok: false, error: `Only unlocked, unredeemed rewards can be cancelled (current status: ${effectiveStatus}).` };
  }

  const updatedReward: CustomerReward = {
    ...params.reward,
    status: 'cancelled',
  };

  const auditEntry: AuditLog = {
    id: genId(),
    cafeId: params.reward.cafeId,
    actorId: params.owner.id,
    actorRole: 'owner',
    action: 'REWARD_CANCELLED',
    targetId: params.reward.id,
    details: `Owner cancelled unredeemed reward "${params.reward.rewardName}". ${params.reason ? `Reason: ${params.reason}` : ''}`.trim(),
    createdAt: nowIso,
    ownerUid: params.ownerUid,
  };

  return { ok: true, updatedReward, auditEntry };
}
