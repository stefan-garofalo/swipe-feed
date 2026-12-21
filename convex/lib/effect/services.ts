// The Convex function context as Effect services. A query handler gets `Reader`; a mutation handler gets `Reader` and
// `Writer` (same transaction); an action handler gets `Runner`. Database calls are `Effect.promise`: Convex only fails
// them on a bug or a conflict, and a defect rejects the handler, which rolls the mutation back.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { ActionCtx, MutationCtx, QueryCtx } from "../../_generated/server";

export class Reader extends Context.Service<Reader, { readonly ctx: QueryCtx }>()(
  "swipe-feed/convex/Reader",
) {}

export class Writer extends Context.Service<Writer, { readonly ctx: MutationCtx }>()(
  "swipe-feed/convex/Writer",
) {}

export class Runner extends Context.Service<Runner, { readonly ctx: ActionCtx }>()(
  "swipe-feed/convex/Runner",
) {}

/** A read inside the current query or mutation. */
export const read = <A>(run: (ctx: QueryCtx) => Promise<A>) =>
  Effect.gen(function* () {
    const { ctx } = yield* Reader;
    return yield* Effect.promise(() => run(ctx));
  });

/** A write (or a scheduler call) inside the current mutation. */
export const write = <A>(run: (ctx: MutationCtx) => Promise<A>) =>
  Effect.gen(function* () {
    const { ctx } = yield* Writer;
    return yield* Effect.promise(() => run(ctx));
  });

/** A runQuery / runMutation / fetch step inside the current action. */
export const act = <A>(run: (ctx: ActionCtx) => Promise<A>) =>
  Effect.gen(function* () {
    const { ctx } = yield* Runner;
    return yield* Effect.promise(() => run(ctx));
  });
