// Who may call a public Convex function.
//
// - The Next.js server passes CONVEX_SERVER_SECRET as `secret` on every call. The owner cookie and the agent bearer token
//   are still checked by the Next.js routes, so every write keeps the auth boundary it had on Postgres.
// - The phone subscribes to read-only live queries with a short-lived view token that /api/live/token mints for the
//   signed-in owner: `<expiresAtMs>.<base64url(HMAC-SHA256(CONVEX_SERVER_SECRET, "swipe-feed view:" + expiresAtMs))>`.
//   The token can only read the owner's feed; it cannot call any mutation.
import { ConvexError } from "convex/values";

const encoder = new TextEncoder();
const MIN_SECRET = 32;

const digest = async (value: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));

/** Constant-time comparison of two secrets of any length (compares their SHA-256 digests). */
export const safeEqual = async (given: string, expected: string) => {
  const [left, right] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (const [index, byte] of left.entries()) {
    diff += byte === right[index] ? 0 : 1;
  }
  return diff === 0;
};

const serverSecret = () => {
  const secret = process.env.CONVEX_SERVER_SECRET ?? "";
  if (secret.length < MIN_SECRET) {
    throw new ConvexError(
      "CONVEX_SERVER_SECRET is not set on the Convex deployment (32+ characters)",
    );
  }
  return secret;
};

export const assertServer = async (secret: string) => {
  if (!(await safeEqual(secret, serverSecret()))) {
    throw new ConvexError("server secret required");
  }
};

const base64url = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/[=]+$/u, "");
};

export const viewSignature = async (expiresAt: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(serverSecret()),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`swipe-feed view:${expiresAt}`),
  );
  return base64url(new Uint8Array(signature));
};

export const assertViewer = async (token: string) => {
  const [expiresAt = "", signature = ""] = token.split(".");
  if (!/^\d{10,16}$/u.test(expiresAt) || Number(expiresAt) < Date.now()) {
    throw new ConvexError("view token expired");
  }
  if (!(await safeEqual(signature, await viewSignature(expiresAt)))) {
    throw new ConvexError("bad view token");
  }
};
