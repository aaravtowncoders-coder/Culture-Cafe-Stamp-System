import crypto from 'node:crypto';
import {
  type AuditLog,
  type CafeSettings,
  type Customer,
  type LoyaltyState,
  type Stamp,
  calculateIstEndOfDayExpiry,
} from '../utils/loyaltyRules.ts';
import { hashSecret } from './authCrypto.ts';

export interface VerifiedGoogleUser {
  sub: string;
  email: string;
  name: string;
}

export type GoogleTokenVerifier = (
  idToken: string,
  expectedClientId: string
) => Promise<VerifiedGoogleUser>;

interface GoogleJwk extends crypto.JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

let jwksCache: { keys: Map<string, crypto.KeyObject>; expiresAtMs: number } = {
  keys: new Map(),
  expiresAtMs: 0,
};

export function getGoogleClientId(): string | null {
  const val = process.env.GOOGLE_CLIENT_ID?.trim();
  return val ? val : null;
}

function decodeJwtPart<T>(segment: string): T {
  const json = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(json) as T;
}

async function fetchGooglePublicKey(kid: string): Promise<crypto.KeyObject | null> {
  const now = Date.now();
  if (now < jwksCache.expiresAtMs && jwksCache.keys.has(kid)) {
    return jwksCache.keys.get(kid) ?? null;
  }

  const res = await fetch(GOOGLE_JWKS_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Unable to fetch Google JWKS (${res.status}).`);
  }

  const cacheControl = res.headers.get('cache-control') ?? '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;

  const body = (await res.json()) as { keys?: GoogleJwk[] };
  const nextMap = new Map<string, crypto.KeyObject>();
  for (const jwk of body.keys ?? []) {
    if (!jwk.kid) continue;
    nextMap.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
  }

  jwksCache = { keys: nextMap, expiresAtMs: now + ttlMs };
  return nextMap.get(kid) ?? null;
}

/**
 * Cryptographically verifies a Google Identity Services ID token (JWT) against
 * Google's public JWKS keys using RS256 and validates issuer, audience, expiry,
 * and verified-email claims.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  expectedClientId?: string
): Promise<VerifiedGoogleUser> {
  const clientId = expectedClientId ?? getGoogleClientId();
  if (!clientId) {
    throw new Error('Google Sign-In is not configured on this server.');
  }

  const token = typeof idToken === 'string' ? idToken.trim() : '';
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) {
    throw new Error('Invalid Google ID token format.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    iss?: string;
    aud?: string;
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    exp?: number;
  };

  try {
    header = decodeJwtPart(headerB64);
    payload = decodeJwtPart(payloadB64);
  } catch {
    throw new Error('Malformed Google ID token payload.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Google token signing algorithm.');
  }

  const publicKey = await fetchGooglePublicKey(header.kid);
  if (!publicKey) {
    throw new Error('Google signing key not found. Please try again.');
  }

  const signedContent = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = Buffer.from(signatureB64, 'base64url');
  const signatureValid = crypto.verify('RSA-SHA256', signedContent, publicKey, signature);
  if (!signatureValid) {
    throw new Error('Google token signature verification failed.');
  }

  if (!payload.iss || !VALID_GOOGLE_ISSUERS.has(payload.iss)) {
    throw new Error('Invalid Google token issuer.');
  }
  if (payload.aud !== clientId) {
    throw new Error('Google token audience mismatch.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Google sign-in token has expired. Please try again.');
  }
  if (!payload.email_verified || !payload.email || !payload.sub) {
    throw new Error('Your Google account must have a verified email address.');
  }

  const email = payload.email.trim().toLowerCase();
  const rawName = (payload.name ?? '').replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 80);

  return {
    sub: payload.sub.trim(),
    email,
    name: rawName || email.split('@')[0],
  };
}

export interface GoogleLoginStaffLike {
  id: string;
  cafeId: string;
  name: string;
  email: string;
  role: 'cashier' | 'owner';
  isActive: boolean;
  passwordHash: string;
  failedAttempts: number;
  lockedUntil: string;
  createdAt: string;
  ownerUid: string;
  envManaged?: boolean;
  googleSub?: string;
}

export interface GoogleLoginSessionLike {
  token: string;
  role: 'customer' | 'cashier' | 'owner';
  userId: string;
  name: string;
  identifier: string;
  createdAt: string;
}

export interface GoogleLoginStateSlice {
  settings: CafeSettings;
  customers: Customer[];
  staff: GoogleLoginStaffLike[];
  stamps: Stamp[];
  auditLog: AuditLog[];
  bootstrapClaimed: boolean;
}

/**
 * Shared role-enforced Google login/signup/bootstrap logic used by both JSON and MySQL stores.
 * Security rules:
 * - Customer: signs in existing Google customer, or registers new customer (+1 Welcome Stamp).
 * - Cashier: strictly requires an existing, active Cashier staff record matching the Google email.
 * - Owner: strictly requires an existing, active Owner record matching the Google email, OR
 *   allows claiming Owner 1 only when mode === 'bootstrap' and no owners exist yet.
 */
export function authenticateGoogleUser(params: {
  state: GoogleLoginStateSlice;
  isOwnerBootstrapRequired: () => boolean;
  existingToken?: string | null;
  checkNoActiveSession: (
    existingToken?: string | null
  ) => { ok: false; status: number; error: string } | null;
  role: 'customer' | 'cashier' | 'owner';
  mode?: 'login' | 'signup' | 'bootstrap';
  googleUser: VerifiedGoogleUser;
  createSession: (
    role: 'customer' | 'cashier' | 'owner',
    userId: string,
    name: string,
    identifier: string
  ) => GoogleLoginSessionLike;
  onPersistCustomer: (c: Customer) => void;
  onPersistStaff: (s: GoogleLoginStaffLike) => void;
  onPersistStamp: (st: Stamp) => void;
  onPersistAudit: (a: AuditLog) => void;
  onAfterMutate?: () => void;
}):
  | { ok: true; status: number; data: Record<string, unknown> }
  | { ok: false; status: number; error: string } {
  const conflict = params.checkNoActiveSession(params.existingToken);
  if (conflict) return conflict;

  const email = params.googleUser.email.trim().toLowerCase();
  const sub = params.googleUser.sub.trim();
  const displayName = params.googleUser.name.trim().slice(0, 80) || email.split('@')[0];
  const nowIso = new Date().toISOString();
  const { state } = params;

  if (params.role === 'customer') {
    const existing = state.customers.find(
      (c) =>
        (c.googleSub && c.googleSub === sub) ||
        (c.email && c.email.toLowerCase() === email)
    );

    if (existing) {
      let changed = false;
      if (existing.googleSub !== sub) {
        existing.googleSub = sub;
        changed = true;
      }
      if (existing.email !== email) {
        existing.email = email;
        changed = true;
      }
      if (changed) {
        params.onPersistCustomer(existing);
        params.onAfterMutate?.();
      }
      const session = params.createSession(
        'customer',
        existing.id,
        existing.name,
        existing.phone || existing.email || email
      );
      return {
        ok: true,
        status: 200,
        data: {
          session,
          customer: {
            id: existing.id,
            cafeId: existing.cafeId,
            name: existing.name,
            phone: existing.phone,
            email: existing.email,
            createdAt: existing.createdAt,
          },
        },
      };
    }

    const customerId = `cust_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const customer: Customer = {
      id: customerId,
      cafeId: state.settings.cafeId,
      name: displayName,
      phone: '',
      email,
      googleSub: sub,
      pinHash: '',
      failedAttempts: 0,
      lockedUntil: '',
      createdAt: nowIso,
      ownerUid: state.settings.ownerUid,
    };

    const welcomeStamp: Stamp = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      cafeId: state.settings.cafeId,
      customerId,
      staffId: 'system-welcome',
      staffName: 'Welcome Bonus',
      billAmount: 0,
      isWelcome: true,
      earnedAt: nowIso,
      expiresAt: calculateIstEndOfDayExpiry(nowIso, state.settings.stampValidityDays),
      status: 'active',
      rewardId: '',
      ownerUid: state.settings.ownerUid,
    };

    const auditEntry: AuditLog = {
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      cafeId: state.settings.cafeId,
      actorId: customerId,
      actorRole: 'customer',
      action: 'CUSTOMER_GOOGLE_SIGNUP_WELCOME_STAMP',
      targetId: welcomeStamp.id,
      details: `New customer ${displayName} (${email}) signed up via Google and received 1 welcome stamp.`,
      createdAt: nowIso,
      ownerUid: state.settings.ownerUid,
    };

    state.customers.unshift(customer);
    state.stamps.unshift(welcomeStamp);
    state.auditLog.unshift(auditEntry);
    params.onPersistCustomer(customer);
    params.onPersistStamp(welcomeStamp);
    params.onPersistAudit(auditEntry);
    params.onAfterMutate?.();

    const session = params.createSession('customer', customer.id, customer.name, email);
    return {
      ok: true,
      status: 201,
      data: {
        session,
        customer: {
          id: customer.id,
          cafeId: customer.cafeId,
          name: customer.name,
          phone: customer.phone,
          email: customer.email,
          createdAt: customer.createdAt,
        },
      },
    };
  }

  // Staff / Owner verification
  const member = state.staff.find(
    (s) => s.email.toLowerCase() === email || (s.googleSub && s.googleSub === sub)
  );

  if (params.role === 'cashier') {
    if (!member) {
      return {
        ok: false,
        status: 403,
        error: `No Cashier account matches ${email}. Ask a cafe owner to add this Gmail in Staff Manager first.`,
      };
    }
    if (member.role !== 'cashier') {
      return {
        ok: false,
        status: 403,
        error: 'This Google account belongs to an Owner. Please use the Owner tab to sign in.',
      };
    }
    if (!member.isActive) {
      return {
        ok: false,
        status: 403,
        error: 'This Cashier account has been disabled. Please contact a cafe owner.',
      };
    }

    if (member.googleSub !== sub || member.failedAttempts > 0 || member.lockedUntil) {
      member.googleSub = sub;
      member.failedAttempts = 0;
      member.lockedUntil = '';
      params.onPersistStaff(member);
      params.onAfterMutate?.();
    }

    const session = params.createSession('cashier', member.id, member.name, member.email);
    return {
      ok: true,
      status: 200,
      data: {
        session,
        staff: {
          id: member.id,
          cafeId: member.cafeId,
          name: member.name,
          email: member.email,
          role: member.role,
          isActive: member.isActive,
          createdAt: member.createdAt,
          envManaged: member.envManaged,
        },
      },
    };
  }

  // Owner role
  if (member) {
    if (member.role !== 'owner') {
      return {
        ok: false,
        status: 403,
        error: 'This Google account belongs to a Cashier. Please use the Cashier tab to sign in.',
      };
    }
    if (!member.isActive) {
      return {
        ok: false,
        status: 403,
        error: 'This Owner account has been disabled.',
      };
    }

    if (member.googleSub !== sub || member.failedAttempts > 0 || member.lockedUntil) {
      member.googleSub = sub;
      member.failedAttempts = 0;
      member.lockedUntil = '';
      params.onPersistStaff(member);
      params.onAfterMutate?.();
    }

    const session = params.createSession('owner', member.id, member.name, member.email);
    return {
      ok: true,
      status: 200,
      data: {
        session,
        staff: {
          id: member.id,
          cafeId: member.cafeId,
          name: member.name,
          email: member.email,
          role: member.role,
          isActive: member.isActive,
          createdAt: member.createdAt,
          envManaged: member.envManaged,
        },
      },
    };
  }

  // First-time Owner setup via Google (only when no owners exist yet and mode === 'bootstrap')
  if (params.mode === 'bootstrap' && params.isOwnerBootstrapRequired()) {
    const owner1: GoogleLoginStaffLike = {
      id: `owner_${Date.now()}_1`,
      cafeId: state.settings.cafeId,
      name: displayName,
      email,
      role: 'owner',
      isActive: true,
      // Random unguessable secret so password login cannot be guessed for Google-created owner
      passwordHash: hashSecret(crypto.randomBytes(32).toString('hex')),
      failedAttempts: 0,
      lockedUntil: '',
      googleSub: sub,
      createdAt: nowIso,
      ownerUid: state.settings.ownerUid,
    };

    const auditEntry: AuditLog = {
      id: `log_${Date.now()}`,
      cafeId: state.settings.cafeId,
      actorId: owner1.id,
      actorRole: 'owner',
      action: 'OWNER_GOOGLE_INITIALIZED',
      targetId: owner1.id,
      details: `Initialized Primary Owner via Google: ${owner1.name} (${owner1.email}).`,
      createdAt: nowIso,
      ownerUid: state.settings.ownerUid,
    };

    state.staff.push(owner1);
    state.bootstrapClaimed = true;
    state.auditLog.unshift(auditEntry);
    params.onPersistStaff(owner1);
    params.onPersistAudit(auditEntry);
    params.onAfterMutate?.();

    const session = params.createSession('owner', owner1.id, owner1.name, owner1.email);
    return {
      ok: true,
      status: 201,
      data: {
        session,
        staff: {
          id: owner1.id,
          cafeId: owner1.cafeId,
          name: owner1.name,
          email: owner1.email,
          role: owner1.role,
          isActive: owner1.isActive,
          createdAt: owner1.createdAt,
        },
      },
    };
  }

  return {
    ok: false,
    status: 403,
    error: `Google account ${email} is not an authorized Owner for ${state.settings.cafeId === 'culture-cafe' ? 'Culture Cafe' : state.settings.cafeId}.`,
  };
}
