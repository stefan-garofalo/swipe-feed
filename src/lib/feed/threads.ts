// Threads, as the routes use them. The rules live in convex/lib/threads.ts.
import { api } from "../../../convex/_generated/api";
import { cfg } from "../backend";
import type { Backend } from "../backend";
import { respond } from "../http";
import type { JsonRecord } from "../json";
import { resolveWhen } from "../schedule/service";

export const MAX_PARTS = 25;

export const threadAction = async (backend: Backend, body: JsonRecord) => {
  const when = body.action === "post" ? await resolveWhen(backend, body) : undefined;
  const args = { body, cfg: cfg() };
  const result = await backend.mutation(api.threads.act, when ? { ...args, when } : args);
  return respond(result);
};

export const agentThread = async (backend: Backend, body: JsonRecord) =>
  respond(await backend.mutation(api.threads.put, { body, cfg: cfg() }));

export const agentThreadSplit = async (backend: Backend, body: { id?: unknown }) =>
  respond(await backend.mutation(api.threads.split, { id: String(body.id ?? "") }));

export const agentThreadGet = async (backend: Backend, id: string) =>
  respond(await backend.query(api.threads.get, { id }));
