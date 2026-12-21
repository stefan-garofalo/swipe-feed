// Owner sign-in with a passcode, kept in a signed HttpOnly cookie; agents use a bearer token.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { ConfigError, serverSecret } from "./backend";

export const SESSION_COOKIE = "sf_session";
export const SESSION_DAYS = 30;

const digest = (s: string) => createHash("sha256").update(s).digest();
/** Constant-time comparison of two secrets of any length (compares their SHA-256 digests). */
export const safeEqual = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

const secret = () => {
  const s = process.env.SESSION_SECRET || "";
  if (s.length < 32) {
    throw new ConfigError("SESSION_SECRET must be at least 32 characters");
  }
  return s;
};
const mac = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");

export const makeSession = (nowMs = Date.now()) => {
  const exp = nowMs + SESSION_DAYS * 86_400e3;
  const payload = `owner.${exp}`;
  return { expires: new Date(exp), value: `${payload}.${mac(payload)}` };
};

export const verifySession = (value: string | undefined, nowMs = Date.now()) => {
  if (!value) {
    return false;
  }
  const i = value.lastIndexOf(".");
  if (i === -1) {
    return false;
  }
  const payload = value.slice(0, i);
  const sig = value.slice(i + 1);
  const m = payload.match(/^owner\.(?<exp>\d+)$/u);
  if (!m || +m[1] < nowMs) {
    return false;
  }
  try {
    return safeEqual(sig, mac(payload));
  } catch {
    return false;
  }
};

export const checkPasscode = (given: string) => {
  const want = process.env.OWNER_PASSCODE || "";
  if (want.length < 8) {
    throw new ConfigError("OWNER_PASSCODE must be at least 8 characters");
  }
  return safeEqual(String(given ?? ""), want);
};

export const isOwner = async () => {
  const jar = await cookies();
  return verifySession(jar.get(SESSION_COOKIE)?.value);
};

export const ownerFromRequest = (req: Request) => {
  const c = req.headers.get("cookie") || "";
  const m = c.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=(?<value>[^;]+)`, "u"));
  return verifySession(m ? decodeURIComponent(m[1]) : undefined);
};

/** State-changing owner calls must come from this site (the cookie is SameSite=Lax; this closes the rest). */
export const sameOrigin = (req: Request) => {
  const origin = req.headers.get("origin");
  if (!origin) {
    return req.headers.get("sec-fetch-site") !== "cross-site";
  }
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
};

export const agentFromRequest = (req: Request) => {
  const token = process.env.AGENT_TOKEN || "";
  if (token.length < 24) {
    return false;
  }
  const h = req.headers.get("authorization") || "";
  return h.startsWith("Bearer ") && safeEqual(h.slice(7), token);
};

const LIVE_TOKEN_MS = 60 * 60_000;

/**
 * A read-only view token for the phone's live Convex queries: `<expiresAtMs>.<HMAC-SHA256(CONVEX_SERVER_SECRET, ...)>`,
 * verified by convex/lib/auth.ts. It can only read the owner's feed, never write.
 */
export const liveToken = (nowMs = Date.now()) => {
  const key = serverSecret();
  const expiresAt = nowMs + LIVE_TOKEN_MS;
  const signature = createHmac("sha256", key)
    .update(`swipe-feed view:${expiresAt}`)
    .digest("base64url");
  return { expiresAt: new Date(expiresAt).toISOString(), token: `${expiresAt}.${signature}` };
};

export const cronFromRequest = (req: Request) => {
  const s = process.env.CRON_SECRET || "";
  if (!s) {
    return false;
  }
  return safeEqual(req.headers.get("authorization") || "", `Bearer ${s}`);
};
