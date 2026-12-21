// Optional: tell your content pipeline about an edit or batch request the moment you send it (PIPELINE_WEBHOOK_URL).
// Without a webhook, your agent polls GET /api/agent/pending. The body matches what the old Mac agent sent to the
// T3 Code webhook, plus image URLs your agent can fetch with its token. The signed, retried agent webhooks
// (AGENT_WEBHOOK_URL) are separate and run in Convex, see convex/webhooks.ts.
import { api } from "../../convex/_generated/api";
import type { Backend } from "./backend";
import { env } from "./env";
import { refUrls } from "./feed/requests";
import { record } from "./json";

export const relay = async (backend: Backend, id: string, fetchFn: typeof fetch = fetch) => {
  if (!env.webhookUrl) {
    return false;
  }
  const request = await backend.query(api.requests.forRelay, { id });
  if (!request) {
    return false;
  }
  const payload = record(request.payload);
  const images = refUrls(payload.images);
  const thread = payload.thread ? String(payload.thread) : "";
  const threadNote = thread
    ? `\n\nThis edit is for the whole drafted thread "${String(payload.title ?? "")}" (id ${thread}). Run \`node scripts/feed.mjs thread get ${thread}\` for its current text and order, keep the owner's own edits, make the change, then save with \`node scripts/feed.mjs thread put ${thread} <file.json>\`.`
    : "";
  const imageNote = images.length
    ? `\n\nReference images (fetch with the agent token, or run \`node scripts/feed.mjs refs ${request.id}\`): ${images.join(" , ")}`
    : "";
  const body = {
    count: request.kind === "batch" ? String(payload.count ?? 10) : "",
    id: request.id,
    images,
    kind: request.kind,
    piece: request.num ?? (thread ? "thread" : ""),
    text: String(payload.text ?? "") + threadNote + imageNote,
    title: request.title ?? payload.title ?? "",
  };
  const headers = new Headers({ "content-type": "application/json" });
  if (env.webhookToken) {
    headers.set("authorization", `Bearer ${env.webhookToken}`);
  }
  try {
    const response = await fetchFn(env.webhookUrl, {
      body: JSON.stringify(body),
      headers,
      method: "POST",
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      throw new Error(`webhook ${response.status}`);
    }
    await backend.mutation(api.requests.relayed, { id });
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await backend.mutation(api.requests.relayed, { error: message, id });
    return false;
  }
};

/** Relay each request in turn (one webhook call at a time); resolves to how many went through. */
const relayInOrder = async (backend: Backend, ids: string[]): Promise<number> => {
  const [id, ...rest] = ids;
  if (id === undefined) {
    return 0;
  }
  const sent = (await relay(backend, id)) ? 1 : 0;
  const later = await relayInOrder(backend, rest);
  return sent + later;
};

/** Cron: retry relays that failed or never ran. */
export const relayPending = async (backend: Backend) => {
  if (!env.webhookUrl) {
    return 0;
  }
  const ids = await backend.query(api.requests.unrelayed, {});
  return relayInOrder(backend, ids);
};
