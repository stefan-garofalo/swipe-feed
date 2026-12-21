// Agent-facing read/write over drafts, decisions and the posting queue (Bearer AGENT_TOKEN).
import { api } from "../../../convex/_generated/api";
import { cfg } from "../backend";
import type { Backend } from "../backend";
import { env } from "../env";
import { json, respond } from "../http";
import type { JsonRecord } from "../json";
import { connectionStatus } from "../x/token-store";

export type AgentPatch = JsonRecord;

/** The optional filters of GET /api/agent/items, as given in the query string. */
interface ListFilters {
  batch?: string;
  limit?: string;
  offset?: string;
  status?: string;
}

/** GET /api/agent/items, with optional ?batch=&status=&limit=&offset= */
export const agentListItems = async (backend: Backend, url: URL) => {
  const args: ListFilters = {};
  for (const key of ["batch", "limit", "offset", "status"] as const) {
    const value = url.searchParams.get(key);
    if (value !== null && value !== "") {
      args[key] = value;
    }
  }
  return respond(await backend.query(api.agent.list, { ...args, timeZone: env.timeZone }));
};

export const agentItem = async (backend: Backend, id: string) =>
  respond(await backend.query(api.agent.get, { id, timeZone: env.timeZone }));

/** PATCH /api/agent/items/[id]: partial update of draft fields, quote, schedule, or decision. */
export const agentPatchItem = async (backend: Backend, id: string, body: AgentPatch) =>
  respond(await backend.mutation(api.agent.patch, { body, cfg: cfg(), id }));

/** DELETE /api/agent/items/[id]: remove a draft (or skipped) item; refuses posted and in-flight posts. */
export const agentDeleteItem = async (backend: Backend, id: string) =>
  respond(await backend.mutation(api.agent.remove, { id }));

/** GET /api/agent/queue: queued/scheduled posts in time order with local slot times. */
export const agentQueue = async (backend: Backend) =>
  respond(await backend.query(api.agent.queue, { timeZone: env.timeZone }));

export const agentXStatus = async (backend: Backend) =>
  json({ ok: true, timeZone: env.timeZone, x: await connectionStatus(backend) });
