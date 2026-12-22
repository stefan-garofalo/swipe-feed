// The Activity sheet (/api/activity, /api/request, /api/reorder), "make more drafts" (/api/batch), and the agent's
// request routes (/api/agent/pending, claim, status, cancel, request/[id], ledger).
import { finiteOf } from "@convex/lib/json";
import * as Effect from "effect/Effect";
import { decodeBody, readJsonBody } from "../../platform/http/request";
import { json } from "../../platform/http/response";
import { agentRoute, ownerRoute } from "../../platform/http/route";
import { agentSeen } from "../feed/operations";
import { followUp, followUpResult } from "../publish/follow-up";
import { scheduleInfo } from "../schedule/operations";
import {
  activity,
  cancel,
  claim,
  ledger,
  newBatch,
  pending,
  reorder,
  report,
  requestAction,
  requestStatus,
} from "./operations";
import { ActionBody, BatchBody, IdBody, ReorderBody } from "./schemas";

export const activityRoute = ownerRoute(() =>
  Effect.all(
    { agent: agentSeen, requests: activity, schedule: scheduleInfo },
    { concurrency: "unbounded" },
  ).pipe(Effect.map(json)),
);

/** Cancel, retry, drop quote, or reschedule; Retry / drop_quote publish right away (cron is the backstop). */
export const requestRoute = ownerRoute((request: Request) =>
  Effect.gen(function* () {
    const body = yield* decodeBody(ActionBody, request);
    const result = yield* requestAction(body);
    const handedOff =
      result instanceof Object && "handedOff" in result && result.handedOff === true;
    if (body.action === "drop_quote" || (body.action === "retry" && !handedOff)) {
      yield* followUp({ publish: true, requestId: body.id, runAt: null });
    }
    // Spread: an interface has no index signature, its copy's anonymous type does (see ResponseBody).
    return json({ ...result });
  }),
);

export const reorderRoute = ownerRoute((request: Request) =>
  Effect.gen(function* () {
    const body = yield* decodeBody(ReorderBody, request);
    return json(yield* reorder(body.ids));
  }),
);

/** A batch request is relayed to the pipeline webhook after the response. */
export const batchRoute = ownerRoute((request: Request) =>
  Effect.gen(function* () {
    const body = yield* decodeBody(BatchBody, request);
    const result = yield* newBatch({
      count: finiteOf(body.count) ?? 0,
      images: body.images,
      text: body.text,
    });
    yield* followUpResult(result);
    return json(result);
  }),
);

/** Edit and batch requests from the phone, oldest first. Posts and threads never show up here: the server publishes them. */
export const pendingRoute = agentRoute(() => Effect.map(pending, json));

export const claimRoute = agentRoute((request: Request) =>
  Effect.gen(function* () {
    const body = yield* decodeBody(IdBody, request);
    return json(yield* claim(body.id));
  }),
);

/** Ack an edit or batch request: {id, status: working|sent|done|failed|queued, result?} */
export const statusRoute = agentRoute((request: Request) =>
  Effect.flatMap(readJsonBody(request), report).pipe(Effect.map(json)),
);

export const cancelRoute = agentRoute((request: Request) =>
  Effect.gen(function* () {
    const body = yield* decodeBody(IdBody, request);
    return json(yield* cancel(body.id));
  }),
);

export const requestStatusRoute = agentRoute((_request: Request, params: { readonly id: string }) =>
  Effect.sync(() => decodeURIComponent(params.id)).pipe(
    Effect.flatMap(requestStatus),
    Effect.map(json),
  ),
);

/** What went out to X, keyed like the old posted-ledger.json, for analytics/lib/from_feed.py. */
export const ledgerRoute = agentRoute(() =>
  Effect.map(ledger, (entries) =>
    // Each entry copied: an interface has no index signature, its copy's anonymous type does (see ResponseBody).
    json(Object.fromEntries(Object.entries(entries).map(([key, entry]) => [key, { ...entry }]))),
  ),
);
