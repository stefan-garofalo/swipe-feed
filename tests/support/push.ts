// Web Push tests: a browser subscription with its own keys (so a test can decrypt what the push service received, RFC
// 8291 aes128gcm), a fake push service that keeps the raw request bytes, and signed-in owner requests for the routes.
import { createDecipheriv, createECDH, createHmac, randomBytes } from "node:crypto";
import * as Effect from "effect/Effect";
import { Auth } from "@/server/features/auth/service";
import { SESSION_COOKIE } from "@/server/features/auth/contract";
import { runWith } from "./app";
import type { TestApp } from "./app";

const hmac = (key: Buffer, ...parts: Buffer[]) =>
  createHmac("sha256", key).update(Buffer.concat(parts)).digest();

const info = (label: string) => Buffer.from(`Content-Encoding: ${label}\0\u0001`, "latin1");

/** A browser's push subscription: a P-256 key pair and an auth secret, and how to read what was sent to it. */
export const subscriber = (endpoint: string) => {
  const ecdh = createECDH("prime256v1");
  const publicKey = ecdh.generateKeys();
  const authSecret = randomBytes(16);
  return {
    /** The plaintext of an aes128gcm push message body. */
    decrypt: (body: Uint8Array) => {
      const bytes = Buffer.from(body);
      const salt = bytes.subarray(0, 16);
      const idLength = bytes.readUInt8(20);
      const serverKey = bytes.subarray(21, 21 + idLength);
      const content = bytes.subarray(21 + idLength);
      const shared = ecdh.computeSecret(serverKey);
      const keyInfo = Buffer.concat([
        Buffer.from("WebPush: info\0", "latin1"),
        publicKey,
        serverKey,
      ]);
      const ikm = hmac(hmac(authSecret, shared), keyInfo, Buffer.from([1]));
      const prk = hmac(salt, ikm);
      const decipher = createDecipheriv(
        "aes-128-gcm",
        hmac(prk, info("aes128gcm")).subarray(0, 16),
        hmac(prk, info("nonce")).subarray(0, 12),
      );
      decipher.setAuthTag(content.subarray(-16));
      const padded = Buffer.concat([decipher.update(content.subarray(0, -16)), decipher.final()]);
      // The last record ends with the delimiter 0x02, then zero padding.
      return padded.subarray(0, padded.lastIndexOf(2)).toString("utf-8");
    },
    subscription: {
      endpoint,
      keys: {
        auth: authSecret.toString("base64url"),
        p256dh: publicKey.toString("base64url"),
      },
      userAgent: "TestAgent/1.0",
    },
  };
};

export interface PushDelivery {
  readonly body: Uint8Array;
  readonly headers: Headers;
  readonly method: string;
  readonly url: string;
}

/** A push service answering each delivery with `respond` (default 201), keeping the raw bytes it received. */
export const pushService = (
  respond: (delivery: PushDelivery) => Response = () => new Response(null, { status: 201 }),
) => {
  const seen: PushDelivery[] = [];
  const send: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const delivery: PushDelivery = {
      body: new Uint8Array(await request.arrayBuffer()),
      headers: request.headers,
      method: request.method,
      url: request.url,
    };
    seen.push(delivery);
    return respond(delivery);
  };
  return { seen, send };
};

/** A same-origin request from the signed-in owner (the owner routes' caller). */
export const ownerRequest = async (
  app: TestApp,
  path: string,
  init: { readonly body?: string; readonly method?: string } = {},
) => {
  const session = await runWith(app)(
    Effect.gen(function* () {
      const auth = yield* Auth;
      return yield* auth.newSession;
    }),
  );
  return new Request(`https://feed.example${path}`, {
    ...init,
    headers: {
      cookie: `${SESSION_COOKIE}=${encodeURIComponent(session.value)}`,
      origin: "https://feed.example",
      "x-forwarded-host": "feed.example",
    },
  });
};
