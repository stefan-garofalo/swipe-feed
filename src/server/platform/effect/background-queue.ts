import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** The tasks a test's routes scheduled, oldest first. */
export class BackgroundQueue extends Context.Service<
  BackgroundQueue,
  {
    /** Runs every scheduled task (and any task they schedule) and resolves once the queue is empty. */
    readonly drain: Effect.Effect<number>;
  }
>()("swipe-feed/platform/effect/BackgroundQueue") {}
