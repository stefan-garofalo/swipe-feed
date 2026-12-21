// Requests, as the routes use them: the Activity sheet, schedule settings, and the agent's edit/batch work.
import { api } from "../../../convex/_generated/api";
import { cfg } from "../backend";
import type { Backend } from "../backend";
import { env } from "../env";
import { bad, json, respond } from "../http";
import { finite, isList } from "../json";
import type { Json, JsonRecord } from "../json";
import { describeWindow } from "../schedule/hot-hours";
import { hotHours, SPACING_RANGE, spacingMin } from "../schedule/service";

export const requestAction = async (
  backend: Backend,
  body: { action?: unknown; id?: unknown; scheduleAt?: unknown },
) => {
  const args = { action: String(body.action ?? ""), cfg: cfg(), id: String(body.id ?? "") };
  const result = await backend.mutation(
    api.requests.action,
    body.scheduleAt === undefined ? args : { ...args, scheduleAt: body.scheduleAt },
  );
  return respond(result);
};

export const agentCancel = async (backend: Backend, id: Json | undefined) =>
  respond(await backend.mutation(api.requests.cancel, { id: String(id ?? "") }));

export const activity = (backend: Backend) => backend.query(api.requests.activity, {});

export const reorder = async (backend: Backend, body: { ids?: unknown }) =>
  respond(await backend.mutation(api.requests.reorder, { ids: body.ids ?? null }));

export const scheduleInfo = async (backend: Backend) => {
  const window = await hotHours(backend);
  return {
    dryRun: env.dryRun,
    holdSeconds: env.postNowHoldMs / 1000,
    spacingDefault: env.spacingMin,
    spacingMin: window.spacingMs / 60_000,
    spacingRange: SPACING_RANGE,
    timeZone: window.timeZone,
    window: describeWindow(window),
    windowEnd: window.end,
    windowStart: window.start,
  };
};

export const saveSettings = async (backend: Backend, body: { spacingMin?: unknown }) => {
  if (body.spacingMin === undefined) {
    return bad("spacingMin required");
  }
  const value = body.spacingMin;
  if (!(
    Number.isInteger(value) &&
    Number(value) >= SPACING_RANGE[0] &&
    Number(value) <= SPACING_RANGE[1]
  )) {
    return bad(`spacingMin must be a whole number from ${SPACING_RANGE[0]} to ${SPACING_RANGE[1]}`);
  }
  await backend.mutation(api.schedule.setSpacing, { spacingMin: Number(value) });
  return json({
    ok: true,
    schedule: await scheduleInfo(backend),
    spacingMin: await spacingMin(backend),
  });
};

export const newBatch = async (backend: Backend, body: JsonRecord) => {
  const count = Math.max(1, Math.min(40, Math.trunc(finite(body.count) ?? 0) || 10));
  return respond(
    await backend.mutation(api.requests.batch, {
      count,
      images: body.images ?? null,
      text: String(body.text ?? "")
        .trim()
        .slice(0, 4000),
    }),
  );
};

// ---- agent side of edit and batch requests (posts and threads are published by the server, see publish/) ----
export const agentPending = async (backend: Backend) =>
  json(await backend.query(api.requests.pending, { appUrl: env.appUrl }));

export const agentClaim = async (backend: Backend, body: { id?: unknown }) =>
  json(await backend.mutation(api.requests.claim, { id: String(body.id ?? "") }));

export const agentStatus = async (backend: Backend, body: JsonRecord) =>
  respond(await backend.mutation(api.requests.report, { body }));

export const requestStatus = async (backend: Backend, id: string) =>
  respond(await backend.query(api.requests.get, { id }));

export const ledger = async (backend: Backend) =>
  json(await backend.query(api.requests.ledger, {}));

/** Reference image URLs the agent can fetch with its token. */
export const refUrls = (keys: Json | undefined) =>
  (isList(keys) ? keys : []).map(
    (key) => `${env.appUrl}/api/media/${String(key).split("/").map(encodeURIComponent).join("/")}`,
  );
