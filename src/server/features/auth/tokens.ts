// The signed values behind owner sign-in and the phone's Convex access. Pure functions of their secret and the time,
// so tests can pin both.
//
// - Session cookie: `owner.<expiresAtMs>.<base64url(HMAC-SHA256(SESSION_SECRET, "owner.<expiresAtMs>"))>`, 30 days.
// - View token (read-only live queries): `<expiresAtMs>.<base64url(HMAC-SHA256(CONVEX_SERVER_SECRET,
//   "swipe-feed view:<expiresAtMs>"))>`, verified by convex/lib/effect/auth.ts.
// - Owner token (the phone's Convex mutations): `<expiresAtMs>.<base64url(JSON cfg)>.<base64url(HMAC-SHA256(
//   CONVEX_SERVER_SECRET, "swipe-feed owner:<expiresAtMs>.<base64url(JSON cfg)>"))>`. It carries the server settings
//   the mutation needs (caption limit, hot hours, app URL), so Convex never trusts a setting the browser chose.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_DAYS = 30;
export const LIVE_TOKEN_MS = 60 * 60_000;
const SESSION_VALUE = /^owner\.(?<expires>\d+)$/u;

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Constant-time comparison of two secrets of any length (compares their SHA-256 digests). */
export const safeEqual = (given: string, expected: string) =>
  timingSafeEqual(digest(given), digest(expected));

const mac = (key: string, payload: string) =>
  createHmac("sha256", key).update(payload).digest("base64url");

export interface Session {
  readonly expires: Date;
  readonly value: string;
}

export const makeSession = (secret: string, nowMs: number): Session => {
  const expires = nowMs + SESSION_DAYS * 86_400e3;
  const payload = `owner.${expires}`;
  return { expires: new Date(expires), value: `${payload}.${mac(secret, payload)}` };
};

export const verifySession = (value: string, secret: string, nowMs: number) => {
  const dot = value.lastIndexOf(".");
  if (dot === -1) {
    return false;
  }
  const payload = value.slice(0, dot);
  const expires = SESSION_VALUE.exec(payload)?.groups?.expires;
  if (expires === undefined || Number(expires) < nowMs) {
    return false;
  }
  return safeEqual(value.slice(dot + 1), mac(secret, payload));
};

export interface LiveToken {
  readonly expiresAt: string;
  readonly token: string;
}

export const viewToken = (secret: string, nowMs: number): LiveToken => {
  const expiresAt = nowMs + LIVE_TOKEN_MS;
  return {
    expiresAt: new Date(expiresAt).toISOString(),
    token: `${expiresAt}.${mac(secret, `swipe-feed view:${expiresAt}`)}`,
  };
};

/** The settings a phone mutation runs with; the same fields as `cfgValidator` in convex/lib/config.ts. */
export interface OwnerClaims {
  readonly appUrl: string;
  readonly captionMax: number;
  readonly holdMs: number;
  readonly spacingDefault: number;
  readonly timeZone: string;
  readonly windowEnd: number;
  readonly windowStart: number;
}

export const ownerToken = (secret: string, nowMs: number, claims: OwnerClaims): LiveToken => {
  const expiresAt = nowMs + LIVE_TOKEN_MS;
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = mac(secret, `swipe-feed owner:${expiresAt}.${payload}`);
  return {
    expiresAt: new Date(expiresAt).toISOString(),
    token: `${expiresAt}.${payload}.${signature}`,
  };
};
