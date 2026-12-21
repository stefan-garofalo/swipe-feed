// Work that runs after the response is sent: publishing a "Post now" once its undo hold is over, relaying an edit
// request to the pipeline webhook. In production the Effect edge hands each task to next/server `after()`; tests use
// `Background.layerQueue` and run the queued tasks themselves.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { BackgroundQueue } from "./background-queue";

export interface BackgroundWork {
  /** Schedules `task` to run after the response; it must handle its own failures. */
  readonly run: <R>(task: Effect.Effect<void, never, R>) => Effect.Effect<void, never, R>;
}

export class Background extends Context.Service<Background, BackgroundWork>()(
  "swipe-feed/platform/effect/Background",
) {}

/** Background work kept in memory until `BackgroundQueue.drain` runs it (tests). */
export const layerQueue = Layer.effectContext(
  Effect.gen(function* () {
    const queue = yield* Ref.make<readonly Effect.Effect<void>[]>([]);
    const run = <R>(task: Effect.Effect<void, never, R>) =>
      Effect.contextWith((services: Context.Context<R>) =>
        Ref.update(queue, (tasks) => [...tasks, Effect.provideContext(task, services)]),
      );
    const drainFrom = (done: number): Effect.Effect<number> =>
      Effect.gen(function* () {
        const tasks = yield* Ref.getAndSet(queue, []);
        if (tasks.length === 0) {
          return done;
        }
        yield* Effect.forEach(tasks, (task) => task, { discard: true });
        return yield* drainFrom(done + tasks.length);
      });
    return Context.make(Background, Background.of({ run })).pipe(
      Context.add(BackgroundQueue, BackgroundQueue.of({ drain: drainFrom(0) })),
    );
  }),
);
