// /api/thread (the owner's thread sheet) and the agent's /api/agent/thread, thread/[id] and thread-split.
import * as Effect from "effect/Effect";
import { decodeBody, readJsonBody } from "../../platform/http/request";
import { json } from "../../platform/http/response";
import { agentRoute, ownerRoute } from "../../platform/http/route";
import { followUpResult } from "../publish/follow-up";
import { getThread, putThread, splitThread, threadAction } from "./operations";
import { SplitBody } from "./schemas";

const THREAD_LIMIT = 512 * 1024;

/** A thread approved for "Post now" publishes after its undo hold; an edit request is relayed, after the response. */
export const threadRoute = ownerRoute((request: Request) =>
  Effect.gen(function* () {
    const result = yield* threadAction(yield* readJsonBody(request, THREAD_LIMIT));
    yield* followUpResult(result);
    // Spread: an interface has no index signature, its copy's anonymous type does (see ResponseBody).
    return json({ ...result });
  }),
);

/** Create or replace a drafted thread: {id, title, batch, parts: [{num?, text}]} */
export const agentThreadRoute = agentRoute((request: Request) =>
  Effect.flatMap(readJsonBody(request, THREAD_LIMIT), putThread).pipe(Effect.map(json)),
);

export const threadSplitRoute = agentRoute((request: Request) =>
  Effect.gen(function* () {
    const body = yield* decodeBody(SplitBody, request);
    return json(yield* splitThread(body.id));
  }),
);

export const threadGetRoute = agentRoute((_request: Request, params: { readonly id: string }) =>
  Effect.sync(() => decodeURIComponent(params.id)).pipe(
    Effect.flatMap(getThread),
    Effect.map(json),
  ),
);
