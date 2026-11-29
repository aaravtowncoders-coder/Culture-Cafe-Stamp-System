import fs from 'node:fs';
import path from 'node:path';
import {
  type AuditLog,
  type CafeSettings,
  type Customer,
  type CustomerReward,
  type LoyaltyState,
  type Offer,
  type RewardPoolItem,
  type StaffMember,
  type StaffRole,
  type Stamp,
  calculateIstEndOfDayExpiry,
  cancelUnredeemedReward,
  consumeStampsForReward,
  getActiveCustomerStamps,
  getEffectiveRewardStatus,
  isValidIndianPhone,
  isValidPin,
  processCashierAddStamp,
  redeemCustomerReward,
  useActiveStamp,
  voidActiveStamp,
} from '../utils/loyaltyRules.ts';
import { createInitialSeedState } from '../utils/seedData.ts';
import { CULTURE_CAFE_THEME } from '../theme.ts';
import {
  generateSessionToken,
  hashSecret,
  signServerQrToken,
  verifySecret,
  verifyServerQrToken,
} from './authCrypto.ts';
import {
  authenticateGoogleUser,
  getGoogleClientId,
  type VerifiedGoogleUser,
} from './googleAuth.ts';

export type SessionRole = 'customer' | 'cashier' | 'owner';

export interface ServerStaffRecord extends StaffMember {
  passwordHash: string;
  failedAttempts: number;
  lockedUntil: string;
  envManaged?: boolean;
  googleSub?: string;
}

export interface ActiveSession {
  token: string;
  role: SessionRole;
  userId: string;
  name: string;
  identifier: string; // email for staff/owner, phone for customer
  createdAt: string;
}

export interface PublicStaffMember {
  id: string;
  cafeId: string;
  name: string;
  email: string;
  role: StaffRole;
  isActive: boolean;
  createdAt: string;
  envManaged?: boolean;
}

export interface PublicCustomer {
  id: string;
  cafeId: string;
  name: string;
  phone: string;
  email?: string;
  createdAt: string;
}

export interface StoreResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  error?: string;
  data?: T;
}

const MAX_OWNERS = 2;
const MAX_CASHIERS = CULTURE_CAFE_THEME.defaults.maxStaffAccounts; // 3
const MAX_AUTH_FAILURES = CULTURE_CAFE_THEME.defaults.maxPinAttempts; // 5
const LOCKOUT_MINUTES = CULTURE_CAFE_THEME.defaults.pinLockoutMinutes; // 15

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function isValidPassword(password: string): boolean {
  return typeof password === 'string' && password.length >= 6 && password.length <= 128;
}

function sanitizeStaff(s: ServerStaffRecord): PublicStaffMember {
  return {
    id: s.id,
    cafeId: s.cafeId,
    name: s.name,
    email: s.email,
    role: s.role,
    isActive: s.isActive,
    createdAt: s.createdAt,
    envManaged: s.envManaged,
  };
}

function sanitizeCustomer(c: Customer): PublicCustomer {
  return {
    id: c.id,
    cafeId: c.cafeId,
    name: c.name,
    phone: c.phone,
    email: c.email,
    createdAt: c.createdAt,
  };
}

interface PersistedServerData {
  settings: CafeSettings;
  customers: Customer[];
  staff: ServerStaffRecord[];
  stamps: Stamp[];
  rewardPool: RewardPoolItem[];
  customerRewards: CustomerReward[];
  offers: Offer[];
  auditLog: AuditLog[];
  bootstrapClaimed: boolean;
}

export class CafeServerStore {
  private state: PersistedServerData;
  private sessions = new Map<string, ActiveSession>();
  private persistPath: string | null;

  constructor(persistPath: string | null = null) {
    this.persistPath = persistPath;
    this.state = this.loadInitialState();
    this.syncEnvOwners();
  }

  private loadInitialState(): PersistedServerData {
    if (this.persistPath && fs.existsSync(this.persistPath)) {
      try {
        const raw = fs.readFileSync(this.persistPath, 'utf8');
        const parsed = JSON.parse(raw) as PersistedServerData;
        if (parsed && parsed.settings && Array.isArray(parsed.customers) && Array.isArray(parsed.staff)) {
          return parsed;
        }
      } catch {
        // Fall through to clean seed state if file is unreadable
      }
    }

    const seed: LoyaltyState = createInitialSeedState();
    return {
      settings: seed.settings,
      customers: seed.customers,
      staff: [],
      stamps: seed.stamps,
      rewardPool: seed.rewardPool,
      customerRewards: seed.customerRewards,
      offers: seed.offers,
      auditLog: seed.auditLog,
      bootstrapClaimed: false,
    };
  }

  private persist(): void {
    if (!this.persistPath) return;
    try {
      const dir = path.dirname(this.persistPath);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.persistPath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed to persist store:', err);
    }
  }

  /**
   * Synchronizes environment-configured owner credentials (OWNER_1_EMAIL / OWNER_1_PASSWORD,
   * OWNER_2_EMAIL / OWNER_2_PASSWORD). Configured process.env credentials always override
   * any claimed fallback hash.
   */
  public syncEnvOwners(): void {
    const envPairs: Array<{ slot: number; email?: string; password?: string; defaultName: string }> = [
      {
        slot: 1,
        email: process.env.OWNER_1_EMAIL?.trim().toLowerCase(),
        password: process.env.OWNER_1_PASSWORD,
        defaultName: 'Primary Owner',
      },
      {
        slot: 2,
        email: process.env.OWNER_2_EMAIL?.trim().toLowerCase(),
        password: process.env.OWNER_2_PASSWORD,
        defaultName: 'Co-Owner',
      },
    ];

    for (const entry of envPairs) {
      if (!entry.email || !entry.password) continue;
      const existing = this.state.staff.find(
        (s) => s.email.toLowerCase() === entry.email || s.id === `env-owner-${entry.slot}`
      );
      const hashed = hashSecret(entry.password);
      if (existing) {
        existing.email = entry.email;
        existing.role = 'owner';
        existing.isActive = true;
        existing.passwordHash = hashed;
        existing.envManaged = true;
      } else {
        this.state.staff.push({
          id: `env-owner-${entry.slot}`,
          cafeId: this.state.settings.cafeId,
          name: entry.defaultName,
          email: entry.email,
          role: 'owner',
          isActive: true,
          passwordHash: hashed,
          failedAttempts: 0,
          lockedUntil: '',
          createdAt: new Date().toISOString(),
          ownerUid: this.state.settings.ownerUid,
          envManaged: true,
        });
      }
      this.state.bootstrapClaimed = true;
    }
  }

  public isOwnerBootstrapRequired(): boolean {
    const hasOwners = this.state.staff.some((s) => s.role === 'owner' && s.isActive);
    return !hasOwners && !this.state.bootstrapClaimed;
  }

  public getAuthStatus(): {
    ownerBootstrapRequired: boolean;
    ownerCount: number;
    maxOwners: number;
    cashierCount: number;
    maxCashiers: number;
    cafeName: string;
    googleClientId: string | null;
  } {
    return {
      ownerBootstrapRequired: this.isOwnerBootstrapRequired(),
      ownerCount: this.state.staff.filter((s) => s.role === 'owner').length,
      maxOwners: MAX_OWNERS,
      cashierCount: this.state.staff.filter((s) => s.role === 'cashier').length,
      maxCashiers: MAX_CASHIERS,
      cafeName: CULTURE_CAFE_THEME.brand.name,
      googleClientId: getGoogleClientId(),
    };
  }

  public getSession(token?: string | null): ActiveSession | null {
    if (!token) return null;
    return this.sessions.get(token) ?? null;
  }

  private assertNoActiveSession(existingToken?: string | null): StoreResult | null {
    const active = this.getSession(existingToken);
    if (active) {
      return {
        ok: false,
        status: 409,
        error: `Only one login is allowed at a time. You are currently signed in as ${active.role} (${active.name}). Please sign out first.`,
      };
    }
    return null;
  }

  private createSession(role: SessionRole, userId: string, name: string, identifier: string): ActiveSession {
    // Revoke any previous session for the exact same userId to keep session state tidy
    for (const [tok, sess] of this.sessions.entries()) {
      if (sess.userId === userId && sess.role === role) {
        this.sessions.delete(tok);
      }
    }
    const token = generateSessionToken();
    const session: ActiveSession = {
      token,
      role,
      userId,
      name,
      identifier,
      createdAt: new Date().toISOString(),
    };
    this.sessions.set(token, session);
    return session;
  }

  public logout(token?: string | null): StoreResult<{ loggedOut: boolean }> {
    if (token) {
      this.sessions.delete(token);
    }
    return { ok: true, status: 200, data: { loggedOut: true } };
  }

  public loginWithGoogle(params: {
    existingToken?: string | null;
    role: SessionRole;
    mode?: 'login' | 'signup' | 'bootstrap';
    googleUser: VerifiedGoogleUser;
  }): StoreResult<Record<string, unknown>> {
    return authenticateGoogleUser({
      state: this.state,
      isOwnerBootstrapRequired: () => this.isOwnerBootstrapRequired(),
      existingToken: params.existingToken,
      checkNoActiveSession: (tok) => this.assertNoActiveSession(tok) as { ok: false; status: number; error: string } | null,
      role: params.role,
      mode: params.mode,
      googleUser: params.googleUser,
      createSession: (r, id, name, ident) => this.createSession(r, id, name, ident),
      onPersistCustomer: () => {},
      onPersistStaff: () => {},
      onPersistStamp: () => {},
      onPersistAudit: () => {},
      onAfterMutate: () => this.persist(),
    });
  }

  // ============================================================================
  // FIRST-RUN OWNER SETUP / BOOTSTRAP (SUPPORTS 1 OR 2 OWNERS ATOMICALLY)
  // ============================================================================
  public bootstrapOwners(params: {
    existingToken?: string | null;
    owner1Name: string;
    owner1Email: string;
    owner1Password: string;
    owner2Name?: string;
    owner2Email?: string;
    owner2Password?: string;
  }): StoreResult<{ session: ActiveSession; owners: PublicStaffMember[] }> {
    const conflict = this.assertNoActiveSession(params.existingToken);
    if (conflict) return conflict as StoreResult<{ session: ActiveSession; owners: PublicStaffMember[] }>;

    if (!this.isOwnerBootstrapRequired()) {
      return {
        ok: false,
        status: 403,
        error: 'Owner setup is already complete. Please sign in with your Owner email and password.',
      };
    }

    const name1 = params.owner1Name?.trim() ?? '';
    const email1 = params.owner1Email?.trim().toLowerCase() ?? '';
    const pass1 = params.owner1Password ?? '';

    if (!name1 || name1.length > 80) {
      return { ok: false, status: 400, error: 'Please enter Primary Owner name (1-80 characters).' };
    }
    if (!isValidEmail(email1)) {
      return { ok: false, status: 400, error: 'Please enter a valid Primary Owner email address.' };
    }
    if (!isValidPassword(pass1)) {
      return { ok: false, status: 400, error: 'Primary Owner password must be at least 6 characters.' };
    }

    const hasOwner2Input = Boolean(
      params.owner2Email?.trim() || params.owner2Name?.trim() || params.owner2Password
    );
    let owner2Record: ServerStaffRecord | null = null;
    const nowIso = new Date().toISOString();

    if (hasOwner2Input) {
      const name2 = params.owner2Name?.trim() ?? '';
      const email2 = params.owner2Email?.trim().toLowerCase() ?? '';
      const pass2 = params.owner2Password ?? '';
      if (!name2 || name2.length > 80) {
        return { ok: false, status: 400, error: 'Please enter Second Owner name (1-80 characters).' };
      }
      if (!isValidEmail(email2)) {
        return { ok: false, status: 400, error: 'Please enter a valid Second Owner email address.' };
      }
      if (email2 === email1) {
        return { ok: false, status: 400, error: 'Owner 1 and Owner 2 must use different email addresses.' };
      }
      if (!isValidPassword(pass2)) {
        return { ok: false, status: 400, error: 'Second Owner password must be at least 6 characters.' };
      }
      owner2Record = {
        id: `owner_${Date.now()}_2`,
        cafeId: this.state.settings.cafeId,
        name: name2,
        email: email2,
        role: 'owner',
        isActive: true,
        passwordHash: hashSecret(pass2),
        failedAttempts: 0,
        lockedUntil: '',
        createdAt: nowIso,
        ownerUid: this.state.settings.ownerUid,
      };
    }

    const owner1Record: ServerStaffRecord = {
      id: `owner_${Date.now()}_1`,
      cafeId: this.state.settings.cafeId,
      name: name1,
      email: email1,
      role: 'owner',
      isActive: true,
      passwordHash: hashSecret(pass1),
      failedAttempts: 0,
      lockedUntil: '',
      createdAt: nowIso,
      ownerUid: this.state.settings.ownerUid,
    };

    this.state.staff.push(owner1Record);
    if (owner2Record) {
      this.state.staff.push(owner2Record);
    }
    this.state.bootstrapClaimed = true;

    this.state.auditLog.unshift({
      id: `log_${Date.now()}`,
      cafeId: this.state.settings.cafeId,
      actorId: owner1Record.id,
      actorRole: 'owner',
      action: 'OWNER_ACCOUNTS_INITIALIZED',
      targetId: owner1Record.id,
      details: owner2Record
        ? `Initialized 2 Owner accounts: ${owner1Record.name} & ${owner2Record.name}.`
        : `Initialized Primary Owner account: ${owner1Record.name}.`,
      createdAt: nowIso,
      ownerUid: this.state.settings.ownerUid,
    });

    this.persist();
    const session = this.createSession('owner', owner1Record.id, owner1Record.name, owner1Record.email);
    const createdOwners = [sanitizeStaff(owner1Record)];
    if (owner2Record) createdOwners.push(sanitizeStaff(owner2Record));

    return { ok: true, status: 201, data: { session, owners: createdOwners } };
  }

  // ============================================================================
  // OWNER & CASHIER EMAIL + PASSWORD LOGIN (WITH 5-ATTEMPT 15-MIN LOCKOUT)
  // ============================================================================
  public loginStaffOrOwner(params: {
    existingToken?: string | null;
    expectedRole: 'owner' | 'cashier';
    email: string;
    password: string;
    nowIso?: string;
  }): StoreResult<{ session: ActiveSession; staff: PublicStaffMember }> {
    const conflict = this.assertNoActiveSession(params.existingToken);
    if (conflict) return conflict as StoreResult<{ session: ActiveSession; staff: PublicStaffMember }>;

    const email = params.email?.trim().toLowerCase() ?? '';
    const password = params.password ?? '';
    const nowIso = params.nowIso ?? new Date().toISOString();
    const nowMs = new Date(nowIso).getTime();

    if (!isValidEmail(email) || !password) {
      return { ok: false, status: 400, error: 'Please enter both email address and password.' };
    }

    const member = this.state.staff.find((s) => s.email.toLowerCase() === email);
    if (!member) {
      return { ok: false, status: 401, error: 'Invalid email or password.' };
    }

    if (member.role !== params.expectedRole) {
      return {
        ok: false,
        status: 403,
        error:
          params.expectedRole === 'owner'
            ? 'This email belongs to a Cashier account. Please use the Cashier Login screen.'
            : 'This email belongs to an Owner account. Please use the Owner Login screen.',
      };
    }

    if (!member.isActive) {
      return {
        ok: false,
        status: 403,
        error: 'This account has been disabled. Please contact a cafe owner.',
      };
    }

    // Check 15-minute lockout
    if (member.lockedUntil) {
      const lockMs = new Date(member.lockedUntil).getTime();
      if (lockMs > nowMs) {
        const minsLeft = Math.max(1, Math.ceil((lockMs - nowMs) / 60000));
        return {
          ok: false,
          status: 429,
          error: `Account locked due to ${MAX_AUTH_FAILURES} failed login attempts. Try again in ${minsLeft} minute${minsLeft === 1 ? '' : 's'}.`,
        };
      }
      member.failedAttempts = 0;
      member.lockedUntil = '';
    }

    const passwordMatches = verifySecret(password, member.passwordHash);
    if (!passwordMatches) {
      member.failedAttempts += 1;
      if (member.failedAttempts >= MAX_AUTH_FAILURES) {
        member.lockedUntil = new Date(nowMs + LOCKOUT_MINUTES * 60 * 1000).toISOString();
        this.persist();
        return {
          ok: false,
          status: 429,
          error: `Incorrect password (${MAX_AUTH_FAILURES} of ${MAX_AUTH_FAILURES} attempts). Account locked for ${LOCKOUT_MINUTES} minutes.`,
        };
      }
      const left = MAX_AUTH_FAILURES - member.failedAttempts;
      this.persist();
      return {
        ok: false,
        status: 401,
        error: `Invalid email or password. ${left} attempt${left === 1 ? '' : 's'} remaining before lockout.`,
      };
    }

    member.failedAttempts = 0;
    member.lockedUntil = '';
    this.persist();

    const session = this.createSession(member.role, member.id, member.name, member.email);
    return {
      ok: true,
      status: 200,
      data: { session, staff: sanitizeStaff(member) },
    };
  }

  // ============================================================================
  // CUSTOMER SIGNUP & LOGIN (10-DIGIT INDIAN MOBILE + 4-DIGIT SCRYPT PIN)
  // ============================================================================
  public signupCustomer(params: {
    existingToken?: string | null;
    name: string;
    phone: string;
    pin: string;
    nowIso?: string;
  }): StoreResult<{ session: ActiveSession; customer: PublicCustomer }> {
    const conflict = this.assertNoActiveSession(params.existingToken);
    if (conflict) return conflict as StoreResult<{ session: ActiveSession; customer: PublicCustomer }>;

    const cleanName = params.name?.trim() ?? '';
    const cleanPhone = params.phone?.trim() ?? '';
    const cleanPin = params.pin?.trim() ?? '';
    const nowIso = params.nowIso ?? new Date().toISOString();

    if (!cleanName || cleanName.length > 80) {
      return { ok: false, status: 400, error: 'Please enter your full name (1 to 80 characters).' };
    }
    if (!isValidIndianPhone(cleanPhone)) {
      return {
        ok: false,
        status: 400,
        error: 'Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.',
      };
    }
    if (!isValidPin(cleanPin)) {
      return { ok: false, status: 400, error: 'Please choose a 4-digit numeric PIN.' };
    }

    if (this.state.customers.some((c) => c.phone === cleanPhone)) {
      return {
        ok: false,
        status: 409,
        error: 'An account with this mobile number already exists. Please use Customer Login.',
      };
    }

    const customerId = `cust_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const customer: Customer = {
      id: customerId,
      cafeId: this.state.settings.cafeId,
      name: cleanName,
      phone: cleanPhone,
      pinHash: hashSecret(cleanPin),
      failedAttempts: 0,
      lockedUntil: '',
      createdAt: nowIso,
      ownerUid: this.state.settings.ownerUid,
    };

    const welcomeStamp: Stamp = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      cafeId: this.state.settings.cafeId,
      customerId,
      staffId: 'system-welcome',
      staffName: 'Welcome Bonus',
      billAmount: 0,
      isWelcome: true,
      earnedAt: nowIso,
      expiresAt: calculateIstEndOfDayExpiry(nowIso, this.state.settings.stampValidityDays),
      status: 'active',
      rewardId: '',
      ownerUid: this.state.settings.ownerUid,
    };

    const auditEntry: AuditLog = {
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      cafeId: this.state.settings.cafeId,
      actorId: customerId,
      actorRole: 'customer',
      action: 'CUSTOMER_SIGNUP_WELCOME_STAMP',
      targetId: welcomeStamp.id,
      details: `New customer ${cleanName} (${cleanPhone}) signed up and received 1 welcome stamp.`,
      createdAt: nowIso,
      ownerUid: this.state.settings.ownerUid,
    };

    this.state.customers.unshift(customer);
    this.state.stamps.unshift(welcomeStamp);
    this.state.auditLog.unshift(auditEntry);
    this.persist();

    const session = this.createSession('customer', customer.id, customer.name, customer.phone);
    return {
      ok: true,
      status: 201,
      data: { session, customer: sanitizeCustomer(customer) },
    };
  }

  public loginCustomer(params: {
    existingToken?: string | null;
    phone: string;
    pin: string;
    nowIso?: string;
  }): StoreResult<{ session: ActiveSession; customer: PublicCustomer }> {
    const conflict = this.assertNoActiveSession(params.existingToken);
    if (conflict) return conflict as StoreResult<{ session: ActiveSession; customer: PublicCustomer }>;

    const cleanPhone = params.phone?.trim() ?? '';
    const cleanPin = params.pin?.trim() ?? '';
    const nowIso = params.nowIso ?? new Date().toISOString();
    const nowMs = new Date(nowIso).getTime();

    if (!isValidIndianPhone(cleanPhone) || !isValidPin(cleanPin)) {
      return {
        ok: false,
        status: 400,
        error: 'Enter a valid 10-digit Indian mobile number and 4-digit PIN.',
      };
    }

    const customer = this.state.customers.find((c) => c.phone === cleanPhone);
    if (!customer || !customer.pinHash) {
      return {
        ok: false,
        status: 401,
        error: 'No registered customer account found with that mobile number. Please sign up first.',
      };
    }

    if (customer.lockedUntil) {
      const lockMs = new Date(customer.lockedUntil).getTime();
      if (lockMs > nowMs) {
        const minsLeft = Math.max(1, Math.ceil((lockMs - nowMs) / 60000));
        return {
          ok: false,
          status: 429,
          error: `Account locked due to ${MAX_AUTH_FAILURES} failed PIN attempts. Try again in ${minsLeft} minute${minsLeft === 1 ? '' : 's'}.`,
        };
      }
      customer.failedAttempts = 0;
      customer.lockedUntil = '';
    }

    if (!verifySecret(cleanPin, customer.pinHash)) {
      customer.failedAttempts += 1;
      if (customer.failedAttempts >= MAX_AUTH_FAILURES) {
        customer.lockedUntil = new Date(nowMs + LOCKOUT_MINUTES * 60 * 1000).toISOString();
        this.persist();
        return {
          ok: false,
          status: 429,
          error: `Wrong PIN (${MAX_AUTH_FAILURES} of ${MAX_AUTH_FAILURES} attempts). Account locked for ${LOCKOUT_MINUTES} minutes.`,
        };
      }
      const remaining = MAX_AUTH_FAILURES - customer.failedAttempts;
      this.persist();
      return {
        ok: false,
        status: 401,
        error: `Incorrect PIN. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before 15-minute lockout.`,
      };
    }

    customer.failedAttempts = 0;
    customer.lockedUntil = '';
    this.persist();

    const session = this.createSession('customer', customer.id, customer.name, customer.phone);
    return {
      ok: true,
      status: 200,
      data: { session, customer: sanitizeCustomer(customer) },
    };
  }

  // ============================================================================
  // CUSTOMER PORTAL ENDPOINTS (STRICTLY OWN DATA ONLY)
  // ============================================================================
  public getCustomerDashboard(session: ActiveSession): StoreResult<{
    customer: PublicCustomer;
    stamps: Stamp[];
    rewards: CustomerReward[];
    offers: Offer[];
    settings: CafeSettings;
  }> {
    if (session.role !== 'customer') {
      return { ok: false, status: 403, error: 'Customer session required.' };
    }
    const customer = this.state.customers.find((c) => c.id === session.userId);
    if (!customer) {
      return { ok: false, status: 404, error: 'Customer account not found.' };
    }
    const customerStamps = this.state.stamps
      .filter((s) => s.customerId === customer.id)
      .sort((a, b) => new Date(b.earnedAt).getTime() - new Date(a.earnedAt).getTime());

    return {
      ok: true,
      status: 200,
      data: {
        customer: sanitizeCustomer(customer),
        stamps: customerStamps,
        rewards: this.state.customerRewards.filter((r) => r.customerId === customer.id),
        offers: this.state.offers.filter((o) => o.isActive),
        settings: this.state.settings,
      },
    };
  }

  public mintCustomerQr(session: ActiveSession, nowMs: number = Date.now()): StoreResult<{
    token: string;
    expiresAtMs: number;
    ttlSeconds: number;
  }> {
    if (session.role !== 'customer') {
      return { ok: false, status: 403, error: 'Customer session required.' };
    }
    const ttlSeconds = CULTURE_CAFE_THEME.defaults.qrRotationSeconds;
    const signed = signServerQrToken(session.userId, nowMs, ttlSeconds);
    return {
      ok: true,
      status: 200,
      data: {
        token: signed.token,
        expiresAtMs: signed.expiresAtMs,
        ttlSeconds,
      },
    };
  }

  // ============================================================================
  // CASHIER & OWNER COUNTER OPERATIONS (QR SCAN, ADD STAMP, REDEEM REWARD)
  // ============================================================================
  public getCashierContext(session: ActiveSession): StoreResult<{
    staff: PublicStaffMember;
    settings: CafeSettings;
    recentAuditLog: AuditLog[];
  }> {
    if (session.role !== 'cashier' && session.role !== 'owner') {
      return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    }
    const member = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!member) {
      return { ok: false, status: 403, error: 'Staff account is inactive.' };
    }
    return {
      ok: true,
      status: 200,
      data: {
        staff: sanitizeStaff(member),
        settings: this.state.settings,
        recentAuditLog: this.state.auditLog.slice(0, 10),
      },
    };
  }

  private getUsedCustomerStamps(customerId: string): Stamp[] {
    return this.state.stamps
      .filter((s) => s.customerId === customerId && s.status === 'used')
      .sort(
        (a, b) =>
          new Date(b.usedAt ?? b.earnedAt).getTime() - new Date(a.usedAt ?? a.earnedAt).getTime()
      );
  }

  public scanCustomerQr(
    session: ActiveSession,
    qrToken: string,
    nowMs: number = Date.now()
  ): StoreResult<{
    customer: PublicCustomer;
    activeStamps: Stamp[];
    usedStamps: Stamp[];
    unlockedRewards: CustomerReward[];
  }> {
    if (session.role !== 'cashier' && session.role !== 'owner') {
      return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    }
    const member = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!member) {
      return { ok: false, status: 403, error: 'Active staff account required.' };
    }

    const verified = verifyServerQrToken(qrToken, nowMs);
    if (!verified.valid || !verified.customerId) {
      return { ok: false, status: 400, error: verified.error ?? 'Invalid QR code.' };
    }

    const customer = this.state.customers.find((c) => c.id === verified.customerId);
    if (!customer) {
      return { ok: false, status: 404, error: 'Customer not found for this QR code.' };
    }

    const nowIso = new Date(nowMs).toISOString();
    const activeStamps = getActiveCustomerStamps(this.state.stamps, customer.id, nowIso);
    const usedStamps = this.getUsedCustomerStamps(customer.id).slice(0, 10);
    const unlockedRewards = this.state.customerRewards.filter(
      (r) => r.customerId === customer.id && getEffectiveRewardStatus(r, nowIso) === 'unlocked'
    );

    return {
      ok: true,
      status: 200,
      data: {
        customer: sanitizeCustomer(customer),
        activeStamps,
        usedStamps,
        unlockedRewards,
      },
    };
  }

  public addStampAtCounter(
    session: ActiveSession,
    customerId: string,
    billAmount: number,
    nowIso: string = new Date().toISOString()
  ): StoreResult<{
    customer: PublicCustomer;
    activeStamps: Stamp[];
    usedStamps: Stamp[];
    unlockedRewards: CustomerReward[];
    newlyUnlockedReward?: CustomerReward;
    recentAuditLog: AuditLog[];
  }> {
    if (session.role !== 'cashier' && session.role !== 'owner') {
      return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    }
    const staff = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!staff) {
      return { ok: false, status: 403, error: 'Active staff account required.' };
    }
    const customer = this.state.customers.find((c) => c.id === customerId);
    if (!customer) {
      return { ok: false, status: 404, error: 'Customer not found.' };
    }

    const res = processCashierAddStamp({
      customer,
      staff,
      billAmount: Number(billAmount),
      existingStamps: this.state.stamps,
      rewardPool: this.state.rewardPool,
      settings: this.state.settings,
      nowIso,
      ownerUid: this.state.settings.ownerUid,
    });

    if (!res.ok) {
      return { ok: false, status: 400, error: res.error };
    }

    this.state.stamps = res.updatedStamps;
    if (res.unlockedReward) {
      this.state.customerRewards.unshift(res.unlockedReward);
    }
    if (res.auditEntry) {
      this.state.auditLog.unshift(res.auditEntry);
    }
    this.persist();

    const activeStamps = getActiveCustomerStamps(this.state.stamps, customer.id, nowIso);
    const usedStamps = this.getUsedCustomerStamps(customer.id).slice(0, 10);
    const unlockedRewards = this.state.customerRewards.filter(
      (r) => r.customerId === customer.id && getEffectiveRewardStatus(r, nowIso) === 'unlocked'
    );

    return {
      ok: true,
      status: 200,
      data: {
        customer: sanitizeCustomer(customer),
        activeStamps,
        usedStamps,
        unlockedRewards,
        newlyUnlockedReward: res.unlockedReward,
        recentAuditLog: this.state.auditLog.slice(0, 10),
      },
    };
  }

  /**
   * Permanently uses & removes a single active stamp so it can never be used again.
   * Available to both Cashiers (at counter) and Owners (in Counter or Stamp Management).
   */
  public useStampAtCounter(
    session: ActiveSession,
    stampId: string,
    reason: string = '',
    nowIso: string = new Date().toISOString()
  ): StoreResult<{
    usedStamp: Stamp;
    customer: PublicCustomer;
    activeStamps: Stamp[];
    usedStamps: Stamp[];
    unlockedRewards: CustomerReward[];
    recentAuditLog: AuditLog[];
  }> {
    if (session.role !== 'cashier' && session.role !== 'owner') {
      return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    }
    const staff = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!staff) {
      return { ok: false, status: 403, error: 'Active staff account required.' };
    }
    const stamp = this.state.stamps.find((s) => s.id === stampId);
    if (!stamp) {
      return { ok: false, status: 404, error: 'Stamp not found.' };
    }
    const customer = this.state.customers.find((c) => c.id === stamp.customerId);
    if (!customer) {
      return { ok: false, status: 404, error: 'Customer not found for this stamp.' };
    }

    const res = useActiveStamp({
      stamp,
      customer,
      staff,
      reason,
      nowIso,
      ownerUid: this.state.settings.ownerUid,
    });
    if (!res.ok || !res.updatedStamp) {
      return { ok: false, status: res.statusCode ?? 400, error: res.error };
    }

    this.state.stamps = this.state.stamps.map((s) =>
      s.id === stampId ? res.updatedStamp! : s
    );
    if (res.auditEntry) {
      this.state.auditLog.unshift(res.auditEntry);
    }
    this.persist();

    const activeStamps = getActiveCustomerStamps(this.state.stamps, customer.id, nowIso);
    const usedStamps = this.getUsedCustomerStamps(customer.id).slice(0, 10);
    const unlockedRewards = this.state.customerRewards.filter(
      (r) => r.customerId === customer.id && getEffectiveRewardStatus(r, nowIso) === 'unlocked'
    );

    return {
      ok: true,
      status: 200,
      data: {
        usedStamp: res.updatedStamp,
        customer: sanitizeCustomer(customer),
        activeStamps,
        usedStamps,
        unlockedRewards,
        recentAuditLog: this.state.auditLog.slice(0, 10),
      },
    };
  }

  /**
   * Consumes `settings.stampsNeeded` active stamps for a customer to unlock a reward immediately,
   * removing those stamps permanently from active slots.
   */
  public claimRewardFromStampsAtCounter(
    session: ActiveSession,
    customerId: string,
    nowIso: string = new Date().toISOString()
  ): StoreResult<{
    customer: PublicCustomer;
    activeStamps: Stamp[];
    usedStamps: Stamp[];
    unlockedRewards: CustomerReward[];
    newlyUnlockedReward: CustomerReward;
    recentAuditLog: AuditLog[];
  }> {
    if (session.role !== 'cashier' && session.role !== 'owner') {
      return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    }
    const staff = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!staff) {
      return { ok: false, status: 403, error: 'Active staff account required.' };
    }
    const customer = this.state.customers.find((c) => c.id === customerId);
    if (!customer) {
      return { ok: false, status: 404, error: 'Customer not found.' };
    }

    const res = consumeStampsForReward({
      customer,
      staff,
      existingStamps: this.state.stamps,
      rewardPool: this.state.rewardPool,
      settings: this.state.settings,
      nowIso,
      ownerUid: this.state.settings.ownerUid,
    });
    if (!res.ok || !res.unlockedReward) {
      return { ok: false, status: 400, error: res.error };
    }

    this.state.stamps = res.updatedStamps;
    this.state.customerRewards.unshift(res.unlockedReward);
    if (res.auditEntry) {
      this.state.auditLog.unshift(res.auditEntry);
    }
    this.persist();

    const activeStamps = getActiveCustomerStamps(this.state.stamps, customer.id, nowIso);
    const usedStamps = this.getUsedCustomerStamps(customer.id).slice(0, 10);
    const unlockedRewards = this.state.customerRewards.filter(
      (r) => r.customerId === customer.id && getEffectiveRewardStatus(r, nowIso) === 'unlocked'
    );

    return {
      ok: true,
      status: 200,
      data: {
        customer: sanitizeCustomer(customer),
        activeStamps,
        usedStamps,
        unlockedRewards,
        newlyUnlockedReward: res.unlockedReward,
        recentAuditLog: this.state.auditLog.slice(0, 10),
      },
    };
  }

  public redeemRewardAtCounter(
    session: ActiveSession,
    rewardId: string,
    nowIso: string = new Date().toISOString()
  ): StoreResult<{
    reward: CustomerReward;
    unlockedRewards: CustomerReward[];
    recentAuditLog: AuditLog[];
  }> {
    if (session.role !== 'cashier' && session.role !== 'owner') {
      return { ok: false, status: 403, error: 'Cashier or Owner session required.' };
    }
    const staff = this.state.staff.find((s) => s.id === session.userId && s.isActive);
    if (!staff) {
      return { ok: false, status: 403, error: 'Active staff account required.' };
    }
    const reward = this.state.customerRewards.find((r) => r.id === rewardId);
    if (!reward) {
      return { ok: false, status: 404, error: 'Reward not found.' };
    }
    const customer = this.state.customers.find((c) => c.id === reward.customerId);
    if (!customer) {
      return { ok: false, status: 404, error: 'Customer not found.' };
    }

    const res = redeemCustomerReward({
      reward,
      customer,
      staff,
      nowIso,
      ownerUid: this.state.settings.ownerUid,
    });

    if (!res.ok || !res.updatedReward) {
      return { ok: false, status: 400, error: res.error };
    }

    this.state.customerRewards = this.state.customerRewards.map((r) =>
      r.id === rewardId ? res.updatedReward! : r
    );
    if (res.auditEntry) {
      this.state.auditLog.unshift(res.auditEntry);
    }
    this.persist();

    const unlockedRewards = this.state.customerRewards.filter(
      (r) => r.customerId === customer.id && getEffectiveRewardStatus(r, nowIso) === 'unlocked'
    );

    return {
      ok: true,
      status: 200,
      data: {
        reward: res.updatedReward,
        unlockedRewards,
        recentAuditLog: this.state.auditLog.slice(0, 10),
      },
    };
  }

  // ============================================================================
  // OWNER DASHBOARD & MANAGEMENT ENDPOINTS (STRICTLY OWNER ROLE ONLY)
  // ============================================================================
  public getOwnerDashboard(session: ActiveSession): StoreResult<{
    settings: CafeSettings;
    customers: PublicCustomer[];
    staff: PublicStaffMember[];
    stamps: Stamp[];
    rewardPool: RewardPoolItem[];
    customerRewards: CustomerReward[];
    offers: Offer[];
    auditLog: AuditLog[];
  }> {
    if (session.role !== 'owner') {
      return { ok: false, status: 403, error: 'Owner session required.' };
    }
    const sortedStamps = [...this.state.stamps].sort(
      (a, b) => new Date(b.earnedAt).getTime() - new Date(a.earnedAt).getTime()
    );

    return {
      ok: true,
      status: 200,
      data: {
        settings: this.state.settings,
        customers: this.state.customers.map(sanitizeCustomer),
        staff: this.state.staff.map(sanitizeStaff),
        stamps: sortedStamps,
        rewardPool: this.state.rewardPool,
        customerRewards: this.state.customerRewards,
        offers: this.state.offers,
        auditLog: this.state.auditLog,
      },
    };
  }

  public addRewardPoolItem(
    session: ActiveSession,
    name: string,
    description: string,
    weight: number
  ): StoreResult<RewardPoolItem> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const cleanName = name?.trim() ?? '';
    if (!cleanName || cleanName.length > 100) {
      return { ok: false, status: 400, error: 'Reward name must be 1 to 100 characters.' };
    }
    const item: RewardPoolItem = {
      id: `pool_${Date.now()}`,
      cafeId: this.state.settings.cafeId,
      name: cleanName,
      description: (description ?? '').trim().slice(0, 240),
      weight: Math.min(20, Math.max(1, Number(weight) || 1)),
      isActive: true,
      createdAt: new Date().toISOString(),
      ownerUid: this.state.settings.ownerUid,
    };
    this.state.rewardPool.unshift(item);
    this.persist();
    return { ok: true, status: 201, data: item };
  }

  public updateRewardPoolItem(
    session: ActiveSession,
    id: string,
    patch: { isActive?: boolean; weight?: number; name?: string; description?: string }
  ): StoreResult<RewardPoolItem> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const item = this.state.rewardPool.find((r) => r.id === id);
    if (!item) return { ok: false, status: 404, error: 'Reward item not found.' };

    if (typeof patch.isActive === 'boolean') item.isActive = patch.isActive;
    if (typeof patch.weight === 'number' && Number.isFinite(patch.weight)) {
      item.weight = Math.min(20, Math.max(1, Math.round(patch.weight)));
    }
    if (typeof patch.name === 'string' && patch.name.trim()) {
      item.name = patch.name.trim().slice(0, 100);
    }
    if (typeof patch.description === 'string') {
      item.description = patch.description.trim().slice(0, 240);
    }
    this.persist();
    return { ok: true, status: 200, data: item };
  }

  public addOffer(
    session: ActiveSession,
    params: { title: string; description: string; startDate: string; endDate: string }
  ): StoreResult<Offer> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const title = params.title?.trim() ?? '';
    const description = params.description?.trim() ?? '';
    if (!title || title.length > 100 || !description || description.length > 300) {
      return { ok: false, status: 400, error: 'Provide a valid offer title (max 100) and description (max 300).' };
    }
    const offer: Offer = {
      id: `offer_${Date.now()}`,
      cafeId: this.state.settings.cafeId,
      title,
      description,
      startDate: params.startDate || '2026-10-25',
      endDate: params.endDate || '2026-12-31',
      isActive: true,
      createdAt: new Date().toISOString(),
      ownerUid: this.state.settings.ownerUid,
    };
    this.state.offers.unshift(offer);
    this.persist();
    return { ok: true, status: 201, data: offer };
  }

  public updateOffer(
    session: ActiveSession,
    id: string,
    patch: { isActive?: boolean; title?: string; description?: string; startDate?: string; endDate?: string }
  ): StoreResult<Offer> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const offer = this.state.offers.find((o) => o.id === id);
    if (!offer) return { ok: false, status: 404, error: 'Offer not found.' };
    if (typeof patch.isActive === 'boolean') offer.isActive = patch.isActive;
    if (typeof patch.title === 'string' && patch.title.trim()) offer.title = patch.title.trim().slice(0, 100);
    if (typeof patch.description === 'string' && patch.description.trim()) {
      offer.description = patch.description.trim().slice(0, 300);
    }
    if (typeof patch.startDate === 'string') offer.startDate = patch.startDate.slice(0, 32);
    if (typeof patch.endDate === 'string') offer.endDate = patch.endDate.slice(0, 32);
    this.persist();
    return { ok: true, status: 200, data: offer };
  }

  public deleteOffer(session: ActiveSession, id: string): StoreResult<{ deleted: boolean }> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const before = this.state.offers.length;
    this.state.offers = this.state.offers.filter((o) => o.id !== id);
    if (this.state.offers.length === before) {
      return { ok: false, status: 404, error: 'Offer not found.' };
    }
    this.persist();
    return { ok: true, status: 200, data: { deleted: true } };
  }

  /**
   * Creates either a Cashier (max 3) or a Second Owner (max 2 owners total) with a scrypt-hashed password.
   */
  public createStaffOrOwner(
    session: ActiveSession,
    params: { name: string; email: string; password?: string; role: StaffRole }
  ): StoreResult<PublicStaffMember> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };

    const name = params.name?.trim() ?? '';
    const email = params.email?.trim().toLowerCase() ?? '';
    const rawPassword = typeof params.password === 'string' ? params.password : '';
    const role: StaffRole = params.role === 'owner' ? 'owner' : 'cashier';

    if (!name || name.length > 80) {
      return { ok: false, status: 400, error: 'Name must be between 1 and 80 characters.' };
    }
    if (!isValidEmail(email)) {
      return { ok: false, status: 400, error: 'Please enter a valid email address.' };
    }
    if (role === 'cashier' || rawPassword.length > 0) {
      if (!isValidPassword(rawPassword)) {
        return { ok: false, status: 400, error: 'Password must be at least 6 characters.' };
      }
    }
    const effectiveSecret = rawPassword.length > 0 ? rawPassword : generateSessionToken();
    if (this.state.staff.some((s) => s.email.toLowerCase() === email)) {
      return { ok: false, status: 409, error: 'An account with this email already exists.' };
    }

    if (role === 'owner') {
      const ownerCount = this.state.staff.filter((s) => s.role === 'owner').length;
      if (ownerCount >= MAX_OWNERS) {
        return { ok: false, status: 400, error: `Maximum of ${MAX_OWNERS} Owner accounts allowed.` };
      }
    } else {
      const cashierCount = this.state.staff.filter((s) => s.role === 'cashier').length;
      if (cashierCount >= MAX_CASHIERS) {
        return { ok: false, status: 400, error: `Maximum of ${MAX_CASHIERS} Cashier staff accounts allowed.` };
      }
    }

    const nowIso = new Date().toISOString();
    const record: ServerStaffRecord = {
      id: `${role}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      cafeId: this.state.settings.cafeId,
      name,
      email,
      role,
      isActive: true,
      passwordHash: hashSecret(effectiveSecret),
      failedAttempts: 0,
      lockedUntil: '',
      createdAt: nowIso,
      ownerUid: this.state.settings.ownerUid,
    };

    this.state.staff.push(record);
    this.state.auditLog.unshift({
      id: `log_${Date.now()}`,
      cafeId: this.state.settings.cafeId,
      actorId: session.userId,
      actorRole: 'owner',
      action: role === 'owner' ? 'CO_OWNER_CREATED' : 'STAFF_CREATED',
      targetId: record.id,
      details: `Owner ${session.name} created ${role} account for ${name} (${email}).`,
      createdAt: nowIso,
      ownerUid: this.state.settings.ownerUid,
    });
    this.persist();

    return { ok: true, status: 201, data: sanitizeStaff(record) };
  }

  public updateStaffMember(
    session: ActiveSession,
    id: string,
    patch: { isActive?: boolean; newPassword?: string }
  ): StoreResult<PublicStaffMember> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const target = this.state.staff.find((s) => s.id === id);
    if (!target) return { ok: false, status: 404, error: 'Staff account not found.' };

    const nowIso = new Date().toISOString();

    if (typeof patch.isActive === 'boolean') {
      if (target.id === session.userId && !patch.isActive) {
        return { ok: false, status: 400, error: 'You cannot disable your own active owner account.' };
      }
      target.isActive = patch.isActive;
      if (!patch.isActive) {
        // Revoke active sessions for disabled account
        for (const [tok, sess] of this.sessions.entries()) {
          if (sess.userId === target.id) this.sessions.delete(tok);
        }
      }
      this.state.auditLog.unshift({
        id: `log_${Date.now()}_a`,
        cafeId: this.state.settings.cafeId,
        actorId: session.userId,
        actorRole: 'owner',
        action: patch.isActive ? 'STAFF_ENABLED' : 'STAFF_DISABLED',
        targetId: target.id,
        details: `Owner ${session.name} ${patch.isActive ? 'enabled' : 'disabled'} ${target.name} (${target.email}).`,
        createdAt: nowIso,
        ownerUid: this.state.settings.ownerUid,
      });
    }

    if (typeof patch.newPassword === 'string' && patch.newPassword.length > 0) {
      if (!isValidPassword(patch.newPassword)) {
        return { ok: false, status: 400, error: 'New password must be at least 6 characters.' };
      }
      target.passwordHash = hashSecret(patch.newPassword);
      target.failedAttempts = 0;
      target.lockedUntil = '';
      this.state.auditLog.unshift({
        id: `log_${Date.now()}_p`,
        cafeId: this.state.settings.cafeId,
        actorId: session.userId,
        actorRole: 'owner',
        action: 'STAFF_PASSWORD_RESET',
        targetId: target.id,
        details: `Owner ${session.name} updated password for ${target.name} (${target.email}).`,
        createdAt: nowIso,
        ownerUid: this.state.settings.ownerUid,
      });
    }

    this.persist();
    return { ok: true, status: 200, data: sanitizeStaff(target) };
  }

  public voidStampByOwner(session: ActiveSession, stampId: string, reason: string): StoreResult<Stamp> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const owner = this.state.staff.find((s) => s.id === session.userId && s.role === 'owner');
    const stamp = this.state.stamps.find((s) => s.id === stampId);
    if (!owner || !stamp) return { ok: false, status: 404, error: 'Stamp or owner record not found.' };

    const res = voidActiveStamp({
      stamp,
      owner,
      reason,
      ownerUid: this.state.settings.ownerUid,
    });
    if (!res.ok || !res.updatedStamp) {
      return { ok: false, status: 400, error: res.error };
    }
    this.state.stamps = this.state.stamps.map((s) => (s.id === stampId ? res.updatedStamp! : s));
    if (res.auditEntry) this.state.auditLog.unshift(res.auditEntry);
    this.persist();
    return { ok: true, status: 200, data: res.updatedStamp };
  }

  public cancelRewardByOwner(
    session: ActiveSession,
    rewardId: string,
    reason: string
  ): StoreResult<CustomerReward> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const owner = this.state.staff.find((s) => s.id === session.userId && s.role === 'owner');
    const reward = this.state.customerRewards.find((r) => r.id === rewardId);
    if (!owner || !reward) return { ok: false, status: 404, error: 'Reward or owner record not found.' };

    const res = cancelUnredeemedReward({
      reward,
      owner,
      reason,
      ownerUid: this.state.settings.ownerUid,
    });
    if (!res.ok || !res.updatedReward) {
      return { ok: false, status: 400, error: res.error };
    }
    this.state.customerRewards = this.state.customerRewards.map((r) =>
      r.id === rewardId ? res.updatedReward! : r
    );
    if (res.auditEntry) this.state.auditLog.unshift(res.auditEntry);
    this.persist();
    return { ok: true, status: 200, data: res.updatedReward };
  }

  public updateSettings(
    session: ActiveSession,
    patch: Partial<Pick<CafeSettings, 'stampsNeeded' | 'minimumSpend' | 'stampValidityDays' | 'rewardValidityDays'>>
  ): StoreResult<CafeSettings> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };

    const next: CafeSettings = {
      ...this.state.settings,
      stampsNeeded:
        patch.stampsNeeded !== undefined
          ? Math.min(20, Math.max(1, Math.round(Number(patch.stampsNeeded))))
          : this.state.settings.stampsNeeded,
      minimumSpend:
        patch.minimumSpend !== undefined
          ? Math.min(100000, Math.max(0, Number(patch.minimumSpend)))
          : this.state.settings.minimumSpend,
      stampValidityDays:
        patch.stampValidityDays !== undefined
          ? Math.min(365, Math.max(1, Math.round(Number(patch.stampValidityDays))))
          : this.state.settings.stampValidityDays,
      rewardValidityDays:
        patch.rewardValidityDays !== undefined
          ? Math.min(365, Math.max(1, Math.round(Number(patch.rewardValidityDays))))
          : this.state.settings.rewardValidityDays,
      updatedAt: new Date().toISOString(),
    };

    this.state.settings = next;

    // If owner lowered stampsNeeded, immediately consume full sets of active stamps into rewards
    // so stamps are never left stuck un-consumed at or above the card threshold.
    const owner = this.state.staff.find((s) => s.id === session.userId && s.role === 'owner');
    if (owner) {
      const nowIso = new Date().toISOString();
      for (const customer of this.state.customers) {
        let safety = 0;
        while (
          safety < 10 &&
          getActiveCustomerStamps(this.state.stamps, customer.id, nowIso).length >= next.stampsNeeded
        ) {
          const consumed = consumeStampsForReward({
            customer,
            staff: owner,
            existingStamps: this.state.stamps,
            rewardPool: this.state.rewardPool,
            settings: next,
            nowIso,
            ownerUid: next.ownerUid,
          });
          if (!consumed.ok || !consumed.unlockedReward) break;
          this.state.stamps = consumed.updatedStamps;
          this.state.customerRewards.unshift(consumed.unlockedReward);
          if (consumed.auditEntry) this.state.auditLog.unshift(consumed.auditEntry);
          safety += 1;
        }
      }
    }

    this.persist();
    return { ok: true, status: 200, data: next };
  }

  /**
   * Clears sample analytics customers/stamps/rewards while keeping Owner/Staff accounts,
   * Settings, Reward Pool, and Offers intact — ready to go live in a real cafe.
   */
  public clearSampleDataForLiveCafe(session: ActiveSession): StoreResult<{ cleared: boolean }> {
    if (session.role !== 'owner') return { ok: false, status: 403, error: 'Owner session required.' };
    const sampleIds = new Set(['cust-ananya', 'cust-rohan', 'cust-meera', 'cust-vikram', 'cust-priya']);
    this.state.customers = this.state.customers.filter((c) => !sampleIds.has(c.id));
    this.state.stamps = this.state.stamps.filter((s) => !sampleIds.has(s.customerId));
    this.state.customerRewards = this.state.customerRewards.filter((r) => !sampleIds.has(r.customerId));
    this.state.auditLog.unshift({
      id: `log_${Date.now()}`,
      cafeId: this.state.settings.cafeId,
      actorId: session.userId,
      actorRole: 'owner',
      action: 'SAMPLE_DATA_CLEARED_FOR_LIVE_LAUNCH',
      targetId: this.state.settings.cafeId,
      details: `Owner ${session.name} cleared sample analytics records for live cafe operations.`,
      createdAt: new Date().toISOString(),
      ownerUid: this.state.settings.ownerUid,
    });
    this.persist();
    return { ok: true, status: 200, data: { cleared: true } };
  }
}
