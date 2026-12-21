// Effect edge for Convex. Each Convex function keeps Convex's own `query` / `mutation` / `action` definition, so
// reactive queries, transactions, argument validators and `ctx.scheduler` stay exactly Convex's. Its handler builds
// one Effect and runs it here, with the function context provided as `Reader` / `Writer` / `Runner`:
//
//   export const cards = query({
//     args: { secret: v.string() },
//     handler: (ctx, { secret }) => runQuery(ctx, asServer(secret, feedCards)),
//   });
//
// A public function names its caller check in its own args (`secret`, or `token` for the phone), so the auth boundary
// is visible in convex/_generated/api.d.ts. A `Denied` caller is raised as a ConvexError, the way Convex clients
// expect a refused call.
import { ConvexError } from "convex/values";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Scheduler from "effect/Scheduler";
import type { ActionCtx, MutationCtx, QueryCtx } from "../../_generated/server";
import type { Cfg } from "../config";
import { checkOwner, checkServer, checkViewer } from "./auth";
import type { Denied, Refused } from "./errors";
import { Reader, Runner, Writer } from "./services";

/** The `{ error, status }` result an expected refusal answers with. */
export interface Refusal {
  readonly error: string;
  readonly status: number;
}

/** Answers a `Refused` failure as its `{ error, status }` result (the Next.js routes map it to that HTTP status). */
export const asResult = <A, R>(program: Effect.Effect<A, Refused, R>) =>
  Effect.catchTag(program, "Refused", (refused) =>
    Effect.succeed<Refusal>({ error: refused.message, status: refused.status }),
  );

/** Called by the Next.js server: CONVEX_SERVER_SECRET checked first. */
export const asServer = <A, E, R>(secret: string, program: Effect.Effect<A, E, R>) =>
  Effect.andThen(checkServer(secret), program);

/** Called by the phone's live subscription: the view token checked first. */
export const asViewer = <A, E, R>(token: string, program: Effect.Effect<A, E, R>) =>
  Effect.andThen(checkViewer(token), program);

/** Called by the phone's own write: the owner token checked first; `program` gets the server settings it carries. */
export const asOwner = <A, E, R>(token: string, program: (cfg: Cfg) => Effect.Effect<A, E, R>) =>
  Effect.flatMap(checkOwner(token), program);

// Convex runs a query or mutation as one deterministic transaction with no event loop to come back to: a fiber that
// yields to a timer after its operation budget would never resume. So every handler runs on the synchronous scheduler
// with yield checks off; the work is one short request either way.
const scheduling = Context.make(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")).pipe(
  Context.add(Scheduler.PreventSchedulerYield, true),
);

// The Convex environment (README "Convex environment", set with `npx convex env set`). Effect's default provider reads
// `import.meta.env`, which the Convex runtime rejects, and Convex's `process.env` cannot be enumerated, so each run
// reads exactly these names, as they are now.
const CONVEX_ENV = [
  "AGENT_WEBHOOK_SECRET",
  "AGENT_WEBHOOK_URL",
  "APP_URL",
  "CONVEX_SERVER_SECRET",
  "SWIPE_FEED_URL",
] as const;

const servicesNow = () =>
  Context.add(
    scheduling,
    ConfigProvider.ConfigProvider,
    ConfigProvider.fromEnv({
      env: Object.fromEntries(
        CONVEX_ENV.flatMap((name) => {
          const value = process.env[name];
          return value === undefined ? [] : [[name, value] as const];
        }),
      ),
    }),
  );

const finish = <A>(program: Effect.Effect<A, Denied>) =>
  Effect.runPromiseWith(servicesNow())(
    Effect.catchTag(program, "Denied", (denied) => Effect.die(new ConvexError(denied.message))),
  );

export const runQuery = <A>(ctx: QueryCtx, program: Effect.Effect<A, Denied, Reader>) =>
  finish(Effect.provideService(program, Reader, Reader.of({ ctx })));

export const runMutation = <A>(
  ctx: MutationCtx,
  program: Effect.Effect<A, Denied, Reader | Writer>,
) =>
  finish(
    program.pipe(
      Effect.provideService(Writer, Writer.of({ ctx })),
      Effect.provideService(Reader, Reader.of({ ctx })),
    ),
  );

export const runAction = <A>(ctx: ActionCtx, program: Effect.Effect<A, Denied, Runner>) =>
  finish(Effect.provideService(program, Runner, Runner.of({ ctx })));
