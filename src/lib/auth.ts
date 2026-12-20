// Owner sign-in with a passcode, kept in a signed HttpOnly cookie; agents use a bearer token.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { ConfigError } from './db';

export const SESSION_COOKIE = 'sf_session';
export const SESSION_DAYS = 30;

const digest = (s: string) => createHash('sha256').update(s).digest();
/** Constant-time comparison of two secrets of any length (compares their SHA-256 digests). */
export const safeEqual = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

function secret() {
  const s = process.env.SESSION_SECRET || '';
  if (s.length < 32) throw new ConfigError('SESSION_SECRET must be at least 32 characters');
  return s;
}
const mac = (payload: string) => createHmac('sha256', secret()).update(payload).digest('base64url');

export function makeSession(nowMs = Date.now()) {
  const exp = nowMs + SESSION_DAYS * 86400e3;
  const payload = `owner.${exp}`;
  return { value: `${payload}.${mac(payload)}`, expires: new Date(exp) };
}

export function verifySession(value: string | undefined, nowMs = Date.now()) {
  if (!value) return false;
  const i = value.lastIndexOf('.');
  if (i < 0) return false;
  const payload = value.slice(0, i), sig = value.slice(i + 1);
  const m = payload.match(/^owner\.(\d+)$/);
  if (!m || +m[1] < nowMs) return false;
  try { return safeEqual(sig, mac(payload)); } catch { return false; }
}

export function checkPasscode(given: string) {
  const want = process.env.OWNER_PASSCODE || '';
  if (want.length < 8) throw new ConfigError('OWNER_PASSCODE must be at least 8 characters');
  return safeEqual(String(given ?? ''), want);
}

export async function isOwner() {
  const jar = await cookies();
  return verifySession(jar.get(SESSION_COOKIE)?.value);
}

export function ownerFromRequest(req: Request) {
  const c = req.headers.get('cookie') || '';
  const m = c.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return verifySession(m ? decodeURIComponent(m[1]) : undefined);
}

/** State-changing owner calls must come from this site (the cookie is SameSite=Lax; this closes the rest). */
export function sameOrigin(req: Request) {
  const origin = req.headers.get('origin');
  if (!origin) return req.headers.get('sec-fetch-site') !== 'cross-site';
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  try { return new URL(origin).host === host; } catch { return false; }
}

export function agentFromRequest(req: Request) {
  const token = process.env.AGENT_TOKEN || '';
  if (token.length < 24) return false;
  const h = req.headers.get('authorization') || '';
  return h.startsWith('Bearer ') && safeEqual(h.slice(7), token);
}

export function cronFromRequest(req: Request) {
  const s = process.env.CRON_SECRET || '';
  if (!s) return false;
  return safeEqual(req.headers.get('authorization') || '', `Bearer ${s}`);
}
