// Owner sign-in with the passcode (a signed HttpOnly session cookie), sign-out, and the phone's short-lived Convex
// tokens. Wrong passcodes are counted in kv 'login_fail': 10 within 15 minutes lock sign-in until the window ends.
import { api } from "@convex/_generated/api";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ConvexBackend } from "../../integrations/convex/backend";
import { AppConfig } from "../../platform/config/app-config";
import { ConfigMissing, Rejected, Unauthorized } from "../../platform/http/errors";
import { SESSION_COOKIE } from "../auth/contract";
import { Auth } from "../auth/service";
import { decodeFails } from "./schemas";
import type { Fails } from "./schemas";

const FAILS_KEY = "login_fail";
const WINDOW_MS = 15 * 60_000;
const MAX_FAILS = 10;
const WRONG_DELAY = Duration.millis(400);

const cookie = (value: string, lifetime: string) =>
  `${SESSION_COOKIE}=${value}; Path=/; ${lifetime}; HttpOnly; Secure; SameSite=Lax`;

/** The cookie that keeps the owner signed in. */
const sessionCookie = (session: { readonly expires: Date; readonly value: string }) =>
  cookie(encodeURIComponent(session.value), `Expires=${session.expires.toUTCString()}`);

/** The cookie that signs the owner out. */
export const clearedCookie = cookie("", "Max-Age=0");

/** Checks the passcode against the lockout; the new session's cookie on success. */
export const signIn = Effect.fn("Session.signIn")(function* (passcode: string) {
  const backend = yield* ConvexBackend;
  const auth = yield* Auth;
  const row = yield* backend.query(api.kv.get, { k: FAILS_KEY });
  const now = yield* Clock.currentTimeMillis;
  const fails: Fails = decodeFails(row?.v).pipe(
    Option.filter((stored) => now - stored.since < WINDOW_MS),
    Option.getOrElse(() => ({ n: 0, since: now })),
  );
  if (fails.n >= MAX_FAILS) {
    return yield* new Rejected({
      message: "Too many wrong passcodes. Try again in 15 minutes.",
      status: 429,
    });
  }
  if (!(yield* auth.passcodeMatches(passcode))) {
    yield* backend.mutation(api.kv.set, {
      k: FAILS_KEY,
      v: { n: fails.n + 1, since: fails.since },
    });
    yield* Effect.sleep(WRONG_DELAY);
    return yield* new Unauthorized({ message: "Wrong passcode" });
  }
  yield* backend.mutation(api.kv.set, {
    k: FAILS_KEY,
    v: { n: 0, since: yield* Clock.currentTimeMillis },
  });
  return sessionCookie(yield* auth.newSession);
});

/** GET /api/live/token: the read-only view token and the owner token the phone's Convex client uses (1 h each). */
export const liveTokens = Effect.gen(function* () {
  const settings = yield* AppConfig;
  if (settings.convexUrl === "") {
    return yield* new ConfigMissing({ message: "Convex is not configured" });
  }
  const auth = yield* Auth;
  const { owner, view } = yield* auth.liveTokens;
  return {
    convexUrl: settings.convexUrl,
    expiresAt: view.expiresAt,
    ownerToken: owner.token,
    token: view.token,
  };
});
