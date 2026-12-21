// Who may call a public Convex function.
//
// - The Next.js server passes CONVEX_SERVER_SECRET as `secret` on every call. The owner cookie and the agent bearer
//   token are checked by the Next.js routes in front of it.
// - The phone subscribes to read-only live queries with a short-lived view token that /api/live/token mints for the
//   signed-in owner: `<expiresAtMs>.<base64url(HMAC-SHA256(CONVEX_SERVER_SECRET, "swipe-feed view:" + expiresAtMs))>`.
// - The phone's own writes (swipe, undo, regenerate, reject...) are mutations that take the owner token from the same
//   route: `<expiresAtMs>.<base64url(JSON settings)>.<base64url(HMAC-SHA256(CONVEX_SERVER_SECRET,
//   "swipe-feed owner:" + expiresAtMs + "." + base64url(JSON settings)))>`. The signed settings are the ones the server
//   would pass (caption limit, hot hours, app URL), so a mutation never runs with a value the browser chose.
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CfgSchema } from "../config";
import { Denied } from "./errors";

const encoder = new TextEncoder();
const MIN_SECRET = 32;
const EXPIRY = /^\d{10,16}$/u;

const digest = (value: string) =>
  Effect.promise(
    async () => new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))),
  );

/** Constant-time comparison of two secrets of any length (compares their SHA-256 digests). */
export const safeEqual = (given: string, expected: string) =>
  Effect.map(Effect.all([digest(given), digest(expected)]), ([left, right]) => {
    let diff = 0;
    for (const [index, byte] of left.entries()) {
      diff += byte === right[index] ? 0 : 1;
    }
    return diff === 0;
  });

const serverSecret = Config.String("CONVEX_SERVER_SECRET").pipe(
  Config.withDefault(""),
  Effect.orDie,
  Effect.filterOrFail(
    (secret) => secret.length >= MIN_SECRET,
    () =>
      new Denied({
        message: "CONVEX_SERVER_SECRET is not set on the Convex deployment (32+ characters)",
      }),
  ),
);

const base64url = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/[=]+$/u, "");
};

const fromBase64url = (value: string) => {
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0));
};

/** base64url(HMAC-SHA256(CONVEX_SERVER_SECRET, message)). */
export const sign = (message: string) =>
  Effect.gen(function* () {
    const secret = yield* serverSecret;
    const signature = yield* Effect.promise(async () => {
      const key = await crypto.subtle.importKey(
        "raw",
        encoder.encode(secret),
        { hash: "SHA-256", name: "HMAC" },
        false,
        ["sign"],
      );
      return await crypto.subtle.sign("HMAC", key, encoder.encode(message));
    });
    return base64url(new Uint8Array(signature));
  });

/** Succeeds when `check` holds, else fails with Denied(message). */
const require = (check: Effect.Effect<boolean, Denied>, message: string) =>
  Effect.asVoid(Effect.filterOrFail(check, Boolean, () => new Denied({ message })));

/** `given` equals the signature of `message`. */
const signedBy = (given: string, message: string) =>
  Effect.flatMap(sign(message), (expected) => safeEqual(given, expected));

export const checkServer = (secret: string) =>
  require(Effect.flatMap(serverSecret, (expected) =>
    safeEqual(secret, expected),
  ), "server secret required");

const unexpired = (expiresAt: string, label: string) =>
  require(Effect.map(
    Clock.currentTimeMillis,
    (now) => EXPIRY.test(expiresAt) && Number(expiresAt) >= now,
  ), `${label} token expired`);

const tokenParts = (token: string, count: number) => {
  const parts = token.split(".");
  return Array.from({ length: count }, (_, index) => parts[index] ?? "");
};

export const checkViewer = (token: string) => {
  const [expiresAt = "", signature = ""] = tokenParts(token, 2);
  return Effect.andThen(
    unexpired(expiresAt, "view"),
    require(signedBy(signature, `swipe-feed view:${expiresAt}`), "bad view token"),
  );
};

const decodeCfg = Schema.decodeUnknownEffect(Schema.fromJsonString(CfgSchema));

/** Verifies an owner token and answers the settings signed into it. */
export const checkOwner = (token: string) => {
  const [expiresAt = "", payload = "", signature = ""] = tokenParts(token, 3);
  return unexpired(expiresAt, "owner").pipe(
    Effect.andThen(
      require(signedBy(signature, `swipe-feed owner:${expiresAt}.${payload}`), "bad owner token"),
    ),
    Effect.andThen(
      Effect.try({
        catch: () => new Denied({ message: "bad owner token" }),
        try: () => fromBase64url(payload),
      }),
    ),
    Effect.flatMap((json) =>
      Effect.mapError(decodeCfg(json), () => new Denied({ message: "bad owner token" })),
    ),
  );
};
