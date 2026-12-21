// The feed, as the routes use it: Convex holds the data and the rules (convex/lib/feed.ts); this side resolves the
// hot-hours slot, sends Web Push and shapes HTTP responses.
import { api } from "../../../convex/_generated/api";
import { cfg } from "../backend";
import type { Backend } from "../backend";
import { env } from "../env";
import { json, respond } from "../http";
import { finite } from "../json";
import type { Json, JsonRecord } from "../json";
import { notifyNewDrafts, notifyRevisions } from "../push";
import { resolveWhen } from "../schedule/service";

export const feed = (backend: Backend) => backend.query(api.feed.cards, {});

export const health = async (backend: Backend) => ({
  ...(await backend.query(api.feed.status, {})),
  webhook: Boolean(env.webhookUrl),
});

export const pulse = async (backend: Backend) => ({
  ...(await backend.query(api.feed.pulse, {})),
  webhook: Boolean(env.webhookUrl),
});

export const agentSeen = async (backend: Backend) => {
  const status = await backend.query(api.feed.status, {});
  return status.agent;
};

export const defer = async (backend: Backend, body: JsonRecord) =>
  respond(await backend.mutation(api.feed.defer, { body }));

export const skipped = async (backend: Backend, url: URL) => {
  const offset = Math.max(0, Math.trunc(finite(url.searchParams.get("offset")) ?? 0));
  return json(await backend.query(api.feed.skipped, { offset }));
};

export const restore = async (backend: Backend, body: { id?: unknown }) =>
  respond(await backend.mutation(api.feed.restore, { id: String(body.id ?? "") }));

export const decide = async (backend: Backend, body: JsonRecord) => {
  const when = body.action === "post" ? await resolveWhen(backend, body) : undefined;
  const args = { body, cfg: cfg() };
  const result = await backend.mutation(api.feed.decide, when ? { ...args, when } : args);
  return respond(result);
};

/** Which card the detail sheet asks about, as given in the query string. */
interface DetailTarget {
  itemId?: string;
  requestId?: string;
  threadId?: string;
}

export const detail = async (backend: Backend, url: URL) => {
  const args: DetailTarget = {};
  for (const key of ["itemId", "requestId", "threadId"] as const) {
    const value = url.searchParams.get(key);
    if (value) {
      args[key] = value;
    }
  }
  return json(await backend.query(api.feed.detail, args));
};

/** Agent upsert. New drafts and regenerated cards both ping the owner's devices; push failures never fail the upsert. */
export const upsertItems = async (backend: Backend, list: Json | undefined) => {
  const result = await backend.mutation(api.feed.upsert, { items: list });
  if (!("error" in result)) {
    await notifyNewDrafts(backend, result.added);
    await notifyRevisions(backend, result.landed);
  }
  return respond(result);
};

export const heartbeat = async (backend: Backend, info: Json | undefined) =>
  respond(await backend.mutation(api.feed.heartbeat, { info: info ?? {} }));
