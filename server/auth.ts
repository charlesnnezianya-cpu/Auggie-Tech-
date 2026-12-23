import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { getStoredAdminHash, setStoredAdminHash } from './store.js';

/**
 * Server-side Admin Authentication & Bearer Token Verification.
 *
 * Uses process.env.ADMIN_PASSWORD when configured.
 * If ADMIN_PASSWORD is unset/empty, supports a one-time atomic setup/claim
 * flow using scrypt + per-credential salt stored securely server-side.
 */

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const explicit = process.env.SESSION_SECRET?.trim();
  if (explicit) return explicit;

  const seedParts = [
    process.env.ADMIN_PASSWORD?.trim(),
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
    process.env.PAYSTACK_LIVE_SECRET_KEY?.trim(),
    process.env.PAYSTACK_SECRET_KEY?.trim(),
    process.env.PAYSTACK_TEST_SECRET_KEY?.trim(),
    process.env.CJ_API_KEY?.trim(),
  ].filter(Boolean);

  if (seedParts.length > 0) {
    return crypto
      .createHmac('sha256', 'auggie-admin-session-v1')
      .update(seedParts.join(':'))
      .digest('hex');
  }

  return EPHEMERAL_SESSION_SECRET;
}

function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPasswordScrypt(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export async function getAdminAuthStatus(): Promise<{
  mode: 'env' | 'claimed' | 'needs_claim';
}> {
  if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim() !== '') {
    return { mode: 'env' };
  }
  const storedHash = await getStoredAdminHash();
  if (storedHash) {
    return { mode: 'claimed' };
  }
  return { mode: 'needs_claim' };
}

export async function verifyAdminPassword(password: string): Promise<boolean> {
  const clean = password.trim();
  if (!clean) return false;

  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (envPass) {
    const a = Buffer.from(clean, 'utf8');
    const b = Buffer.from(envPass, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  const storedHash = await getStoredAdminHash();
  if (!storedHash) return false;
  return verifyPasswordScrypt(clean, storedHash);
}

export async function claimInitialAdminPassword(password: string): Promise<{ ok: boolean; error?: string }> {
  const status = await getAdminAuthStatus();
  if (status.mode !== 'needs_claim') {
    return { ok: false, error: 'Admin access is already configured.' };
  }
  if (!password || password.trim().length < 8) {
    return { ok: false, error: 'Choose an admin password with at least 8 characters.' };
  }
  const hashed = hashPasswordScrypt(password.trim());
  await setStoredAdminHash(hashed);
  return { ok: true };
}

export function issueAdminToken(): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + 12 * 60 * 60 * 1000; // 12 hours
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp: expiresAt })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt };
}

export function verifyAdminToken(token: string): boolean {
  if (!token || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;

  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return false;
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return decoded?.role === 'admin' && typeof decoded?.exp === 'number' && Date.now() < decoded.exp;
  } catch {
    return false;
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!verifyAdminToken(token)) {
    return res.status(401).json({ error: 'Unauthorized. Please sign in to Admin Console.' });
  }
  return next();
}
