// Read-only live queries for the phone. The browser subscribes with a short-lived view token from /api/live/token
// (owner cookie required), and Convex pushes a new result whenever a card, decision, request or thread changes: a
// regeneration being picked up, a revised card landing, a post going out. Writes still go through the Next.js API.
import { v } from "convex/values";
import { query } from "./_generated/server";
import { assertViewer } from "./lib/auth";
import { iso, kvGet } from "./lib/db";
import { feedCards, statusInfo } from "./lib/feed";
import { activity as activityOf } from "./lib/requests";
import { cardDetail } from "./feed";
import { TOKEN_KEY } from "./kv";

interface StoredX {
  expiresAt?: number;
  needsReconnect?: string | null;
  refresh?: string | null;
  scope?: string;
  username?: string;
}

export const feed = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await assertViewer(token);
    const [items, status, stored] = await Promise.all([
      feedCards(ctx),
      statusInfo(ctx),
      kvGet<StoredX>(ctx, TOKEN_KEY),
    ]);
    const x = stored?.v;
    const scopes = (x?.scope ?? "").split(/\s+/u).filter(Boolean);
    return {
      items,
      ...status,
      xAccount: {
        canRefresh: Boolean(x?.refresh),
        canUploadMedia: scopes.includes("media") || scopes.includes("media.write"),
        connected: Boolean(x) && !x?.needsReconnect,
        expiresAt: iso(x?.expiresAt),
        needsReconnect: x?.needsReconnect ?? null,
        scopes,
        username: x?.username ?? null,
      },
    };
  },
});

export const activity = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await assertViewer(token);
    return activityOf(ctx);
  },
});

export const detail = query({
  args: {
    itemId: v.optional(v.string()),
    requestId: v.optional(v.string()),
    threadId: v.optional(v.string()),
    token: v.string(),
  },
  handler: async (ctx, { token, ...args }) => {
    await assertViewer(token);
    return cardDetail(ctx, args);
  },
});
