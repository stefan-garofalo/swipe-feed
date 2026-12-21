// The owner's feed routes (/api/feed, /api/pulse, /api/decide, /api/defer, /api/skipped, /api/restore, /api/item) and
// the agent's draft upsert and heartbeat.
import { finiteOf } from "@convex/lib/json";
import * as Effect from "effect/Effect";
import { decodeBody, readJsonBody, searchParams } from "../../platform/http/request";
import { json } from "../../platform/http/response";
import { agentRoute, ownerRoute } from "../../platform/http/route";
import { followUpResult } from "../publish/follow-up";
import {
  decide,
  defer,
  detail,
  feedPage,
  heartbeat,
  pulse,
  restore,
  skipped,
  upsert,
} from "./operations";
import type { DetailTarget } from "./operations";
import { RestoreBody, UpsertBody } from "./schemas";

const UPSERT_LIMIT = 4 * 1024 * 1024;
const HEARTBEAT_LIMIT = 8 * 1024;

export const feedRoute = ownerRoute(() => Effect.map(feedPage, json));

export const pulseRoute = ownerRoute(() => Effect.map(pulse, json));

/** A swipe; a new "Post now" publishes after its undo hold, an edit request is relayed, after the response. */
export const decideRoute = ownerRoute((request: Request) =>
  Effect.gen(function* () {
    const result = yield* decide(yield* readJsonBody(request));
    yield* followUpResult(result);
    // Spread: an interface has no index signature, its copy's anonymous type does (see ResponseBody).
    return json({ ...result });
  }),
);

export const deferRoute = ownerRoute((request: Request) =>
  Effect.flatMap(readJsonBody(request), defer).pipe(Effect.map(json)),
);

/** ?offset= */
export const skippedRoute = ownerRoute((request: Request) => {
  const offset = finiteOf(searchParams(request).get("offset")) ?? 0;
  return Effect.map(skipped(Math.max(0, Math.trunc(offset))), json);
});

export const restoreRoute = ownerRoute((request: Request) =>
  Effect.gen(function* () {
    const body = yield* decodeBody(RestoreBody, request);
    return json(yield* restore(body.id));
  }),
);

/** ?itemId= | ?requestId= | ?threadId= : one card with its decision, request and where it is now (Activity details). */
export const itemRoute = ownerRoute((request: Request) => {
  const params = searchParams(request);
  const target: Partial<Record<keyof DetailTarget, string>> = {};
  for (const key of ["itemId", "requestId", "threadId"] as const) {
    const value = params.get(key);
    if (value !== null && value !== "") {
      target[key] = value;
    }
  }
  return Effect.map(detail(target), json);
});

/** Create or update drafts: {items: [{id, num, batch, title, caption, alts, numbers, source, kind, aspect, media, thumb, version, quote}]} */
export const upsertRoute = agentRoute((request: Request) =>
  Effect.gen(function* () {
    const body = yield* decodeBody(UpsertBody, request, UPSERT_LIMIT);
    return json(yield* upsert(body.items ?? []));
  }),
);

export const heartbeatRoute = agentRoute((request: Request) =>
  Effect.gen(function* () {
    const body = yield* readJsonBody(request, HEARTBEAT_LIMIT);
    return json(yield* heartbeat(body));
  }),
);
