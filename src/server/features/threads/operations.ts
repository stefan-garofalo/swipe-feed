// Threads as the routes use them. The rules live in convex/lib/threads.ts.
import { api } from "@convex/_generated/api";
import * as Effect from "effect/Effect";
import { accepted, ConvexBackend } from "../../integrations/convex/backend";
import { AppConfig, convexCfg } from "../../platform/config/app-config";
import type { JsonBody } from "../../platform/http/request";

/** The thread sheet: make, save, approve, skip, undo... */
export const threadAction = Effect.fn("Threads.action")(function* (body: JsonBody) {
  const backend = yield* ConvexBackend;
  const settings = yield* AppConfig;
  return yield* accepted(
    yield* backend.mutation(api.threads.act, { body, cfg: convexCfg(settings) }),
  );
});

/** The agent creates or replaces a drafted thread: {id, title, batch, parts: [{num?, text}]} */
export const putThread = Effect.fn("Threads.put")(function* (body: JsonBody) {
  const backend = yield* ConvexBackend;
  const settings = yield* AppConfig;
  const result = yield* accepted(
    yield* backend.mutation(api.threads.put, { body, cfg: convexCfg(settings) }),
  );
  // Copies: an interface has no index signature, its copy's anonymous type does (see ResponseBody).
  return { ...result, skipped: result.skipped.map((part) => ({ ...part })) };
});

/** The agent splits a drafted thread back into single cards. */
export const splitThread = Effect.fn("Threads.split")(function* (id: string) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.mutation(api.threads.split, { id }));
});

export const getThread = Effect.fn("Threads.get")(function* (id: string) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.query(api.threads.get, { id }));
});
