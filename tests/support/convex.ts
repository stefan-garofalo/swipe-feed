// Helpers for tests that drive the Convex functions directly (t.query / t.mutation / t.action): the settings the
// server passes, seeded drafts and media, stored rows, the phone's signed tokens, and a movable clock.
import { createHmac } from "node:crypto";
import * as Schema from "effect/Schema";
import { vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { TableNames } from "../../convex/_generated/dataModel";
import type { Json } from "../../convex/lib/json";
import { ownerToken, viewToken } from "@/server/features/auth/tokens";
import { convexCfg } from "@/server/platform/config/app-config";
import type { AppSettings } from "@/server/platform/config/app-config";
import { SERVER_SECRET, testSettings } from "./app";
import type { TestConvex } from "./app";

/** The `cfg` the Next.js server passes (and signs into the owner token) for these settings. */
export const cfgOf = (settings: Partial<AppSettings> = {}) => convexCfg(testSettings(settings));

/** 2026-12-21 is a Monday; Rome is UTC+1 in winter. */
export const rome = (day: string, hhmm: string, offset = "+01:00") =>
  new Date(`${day}T${hhmm}:00${offset}`).getTime();

export const isoOf = (ms: number) => new Date(ms).toISOString();

/** Moves Date (seen by the tests and by the Convex functions alike); timers stay real. */
export const clock = {
  advance: (ms: number) => {
    vi.setSystemTime(Date.now() + ms);
  },
  reset: () => {
    vi.useRealTimers();
  },
  set: (at: number) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at);
  },
};

export const addMedia = (t: TestConvex, ...keys: string[]) =>
  t.run(async (ctx) => {
    await Promise.all(
      keys.map((key) =>
        ctx.db.insert("media", {
          contentType: key.endsWith(".mp4") ? "video/mp4" : "image/png",
          createdAt: Date.now(),
          // Distinct etag per key by default so a new key counts as a new image unless tests share etags.
          etag: `etag-${key}`,
          key,
          size: 3,
          url: `https://blob.example/${key}`,
        }),
      ),
    );
  });

/** Commit media with an explicit etag (same etag ⇒ same image bytes across keys). */
export const addMediaWithEtag = (t: TestConvex, key: string, etag: string, size = 3) =>
  t.run(async (ctx) => {
    await ctx.db.insert("media", {
      contentType: key.endsWith(".mp4") ? "video/mp4" : "image/png",
      createdAt: Date.now(),
      etag,
      key,
      size,
      url: `https://blob.example/${key}`,
    });
  });

/** Every row of a table, in insertion order. */
export const rows = <T extends TableNames>(t: TestConvex, table: T) =>
  t.run((ctx) => ctx.db.query(table).collect());

/** A still draft the way the agent sends it. */
export const piece = (n: number) => ({
  aspect: 1,
  batch: "b1",
  caption: `Caption ${n}`,
  created: new Date(rome("2026-12-21", "09:00") + n * 60_000).toISOString(),
  id: `p${n}`,
  kind: "still",
  media: `m/p${n}.png`,
  num: n,
  title: `Piece ${n}`,
  version: 1,
});

/** Stores the media and upserts drafts p1..pN through the agent's own function. */
export const seedPieces = async (t: TestConvex, count: number) => {
  const numbers = Array.from({ length: count }, (_, index) => index + 1);
  await addMedia(t, ...numbers.map((n) => `m/p${n}.png`));
  return await t.mutation(api.feed.upsert, {
    items: numbers.map((n) => piece(n)),
    secret: SERVER_SECRET,
  });
};

/** The owner token /api/live/token hands the phone (valid for an hour from `nowMs`). */
export const ownerTokenFor = (nowMs = Date.now(), settings: Partial<AppSettings> = {}) =>
  ownerToken(SERVER_SECRET, nowMs, cfgOf(settings)).token;

/** The read-only view token /api/live/token hands the phone. */
export const viewTokenFor = (nowMs = Date.now()) => viewToken(SERVER_SECRET, nowMs).token;

/** An owner token signed with `secret` over any payload text (to forge or corrupt one). */
export const signedOwnerToken = (expiresAt: number, payload: string, secret = SERVER_SECRET) => {
  const signature = createHmac("sha256", secret)
    .update(`swipe-feed owner:${expiresAt}.${payload}`)
    .digest("base64url");
  return `${expiresAt}.${payload}.${signature}`;
};

const UUID = /[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/giu;

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/** A result as JSON with its random ids replaced, so two deployments' answers to the same steps compare equal. */
export const withoutIds = (value: Json | undefined) =>
  decodeJson((JSON.stringify(value) ?? "null").replaceAll(UUID, "<id>"));
