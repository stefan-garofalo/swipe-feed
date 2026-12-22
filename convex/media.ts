// The media index: every object in Vercel Blob that drafts point at. The bytes stay in Blob (direct multipart uploads
// from the agent CLI, private store served through /api/media); Convex records which keys exist.
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import { mutation, query } from "./_generated/server";
import { now } from "./lib/db";
import { asServer, runMutation, runQuery } from "./lib/effect/run";
import { read, write } from "./lib/effect/services";

interface MediaRow {
  readonly contentType: string;
  readonly etag: string | null;
  readonly key: string;
  readonly size: number | null;
  readonly url: string;
}

const commitMedia = Effect.fn("Media.commit")(function* (media: MediaRow) {
  const row = yield* read((ctx) =>
    ctx.db
      .query("media")
      .withIndex("byKey", (q) => q.eq("key", media.key))
      .unique(),
  );
  const fields = { ...media, createdAt: yield* now };
  yield* row === null
    ? write((ctx) => ctx.db.insert("media", fields))
    : write((ctx) => ctx.db.replace(row._id, fields));
});

const mediaKeys = read((ctx) => ctx.db.query("media").collect()).pipe(
  Effect.map((rows) => rows.map((row) => row.key)),
);

export const commit = mutation({
  args: {
    contentType: v.string(),
    etag: v.union(v.null(), v.string()),
    key: v.string(),
    secret: v.string(),
    size: v.union(v.null(), v.number()),
    url: v.string(),
  },
  handler: (ctx, { secret, ...media }) => runMutation(ctx, asServer(secret, commitMedia(media))),
});

export const keys = query({
  args: { secret: v.string() },
  handler: (ctx, { secret }) => runQuery(ctx, asServer(secret, mediaKeys)),
});
