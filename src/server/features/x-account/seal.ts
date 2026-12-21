// Encryption at rest for the X tokens (AES-256-GCM). The key comes from SESSION_SECRET, which never leaves the Next.js
// server, so Convex only ever stores `v1.<iv>.<ciphertext>.<tag>` (base64url parts). The format is unchanged from the
// first version, so tokens stored before keep decrypting.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import * as Effect from "effect/Effect";
import { XTokenUnavailable } from "../../integrations/x/errors";

/** The AES key derived from SESSION_SECRET. */
export const sealKey = (secret: string) =>
  createHash("sha256").update(`swipe-feed x tokens:${secret}`).digest();

export const seal = (key: Buffer, plain: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain, "utf-8"), cipher.final()]);
  return [
    "v1",
    iv.toString("base64url"),
    body.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
  ].join(".");
};

/** The plain value; XTokenUnavailable when it was sealed with another key or is not a sealed value. */
export const unseal = (key: Buffer, sealed: string) => {
  const [version, iv = "", body = "", tag = ""] = sealed.split(".");
  if (version !== "v1") {
    return Effect.fail(new XTokenUnavailable({ message: "unknown token format" }));
  }
  return Effect.try({
    catch: (cause) =>
      new XTokenUnavailable({
        message: `the stored X token cannot be read: ${cause instanceof Error ? cause.message : String(cause)}`,
      }),
    try: () => {
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(body, "base64url")),
        decipher.final(),
      ]).toString("utf-8");
    },
  });
};
