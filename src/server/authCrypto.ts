import crypto from 'node:crypto';

const FALLBACK_QR_SECRET = crypto.randomBytes(32).toString('hex');

function getQrSigningSecret(): string {
  const envSecret = process.env.QR_TOKEN_SECRET?.trim();
  return envSecret && envSecret.length >= 16 ? envSecret : FALLBACK_QR_SECRET;
}

/**
 * Hashes a user password or 4-digit PIN using Node's scrypt with a random 16-byte salt.
 */
export function hashSecret(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

/**
 * Verifies a plaintext password or PIN against a stored scrypt hash using constant-time comparison.
 */
export function verifySecret(plain: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;

  const expectedBuf = Buffer.from(hashHex, 'hex');
  const actualBuf = crypto.scryptSync(plain, salt, 32);
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Generates a cryptographically strong opaque Bearer session token.
 */
export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

function computeHmacSignature(customerId: string, issuedAtMs: number, expiresAtMs: number): string {
  const payload = `${customerId}.${issuedAtMs}.${expiresAtMs}`;
  return crypto
    .createHmac('sha256', getQrSigningSecret())
    .update(payload)
    .digest('hex')
    .slice(0, 24);
}

/**
 * Mints a server-signed short-lived QR token (rotates every 60 seconds).
 */
export function signServerQrToken(
  customerId: string,
  nowMs: number = Date.now(),
  ttlSeconds: number = 60
): { token: string; issuedAtMs: number; expiresAtMs: number } {
  const expiresAtMs = nowMs + ttlSeconds * 1000;
  const sig = computeHmacSignature(customerId, nowMs, expiresAtMs);
  const token = `CCQR.${customerId}.${nowMs}.${expiresAtMs}.${sig}`;
  return { token, issuedAtMs: nowMs, expiresAtMs };
}

/**
 * Verifies a server-signed QR token using constant-time HMAC comparison and expiry check.
 */
export function verifyServerQrToken(
  token: string,
  nowMs: number = Date.now()
): { valid: boolean; customerId?: string; error?: string } {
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
  if (
    !customerId ||
    !/^[a-zA-Z0-9_\-]+$/.test(customerId) ||
    !Number.isFinite(issuedAtMs) ||
    !Number.isFinite(expiresAtMs)
  ) {
    return { valid: false, error: 'Malformed QR token payload.' };
  }

  const expectedSig = computeHmacSignature(customerId, issuedAtMs, expiresAtMs);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { valid: false, error: 'Invalid QR signature. Tampered or forged code rejected.' };
  }

  if (nowMs > expiresAtMs) {
    return {
      valid: false,
      error: 'QR code has expired (valid for 60 seconds). Ask the customer to show their live screen.',
    };
  }

  return { valid: true, customerId };
}
