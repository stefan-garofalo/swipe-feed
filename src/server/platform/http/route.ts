// Route programs: who may call, and how a typed failure becomes an HTTP answer. A route program is an Effect that
// answers a Response or fails with a RouteFailure; the guards below check the caller first, and `answer` maps every
// failure to `{ "error": message }` with its status. The Effect edge (platform/effect/runtime.ts) turns a guarded
// program into a Next.js route handler.
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { Auth, sameOrigin } from "../../features/auth/service";
import { Forbidden, Unauthorized } from "./errors";
import type { RouteFailure } from "./errors";
import { errorJson } from "./response";

/** A route program: the request and its dynamic segments in, a Response or a typed failure out. */
export type RouteProgram<P, R> = (
  request: Request,
  params: P,
) => Effect.Effect<Response, RouteFailure, R>;

/** A guarded route: every failure already answered. */
export type Route<P, R> = (request: Request, params: P) => Effect.Effect<Response, never, R>;

const defectMessage = (cause: Cause.Cause<never>) => {
  const error = Cause.squash(cause);
  return error instanceof Error && error.message !== "" ? error.message : String(error);
};

/** Answers every typed failure with its status, and a defect with 500 (logged with its cause). */
export const answer = <R>(program: Effect.Effect<Response, RouteFailure, R>) =>
  program.pipe(
    Effect.catchTags({
      BadRequest: (failure) => Effect.succeed(errorJson(failure.message, 400)),
      ConfigMissing: (failure) => Effect.succeed(errorJson(failure.message, 503)),
      Forbidden: (failure) => Effect.succeed(errorJson(failure.message, 403)),
      NotFound: (failure) => Effect.succeed(errorJson(failure.message, 404)),
      PayloadTooLarge: (failure) => Effect.succeed(errorJson(failure.message, 413)),
      Rejected: (failure) => Effect.succeed(errorJson(failure.message, failure.status)),
      Unauthorized: (failure) => Effect.succeed(errorJson(failure.message, 401)),
    }),
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logError("route failed", cause),
        errorJson(`server error: ${defectMessage(cause)}`, 500),
      ),
    ),
  );

const READS = new Set(["GET", "HEAD"]);

/** No caller check (sign-in, OAuth callback, manifest data). */
export const publicRoute =
  <P, R>(program: RouteProgram<P, R>): Route<P, R> =>
  (request, params) =>
    answer(program(request, params));

/** The signed-in owner; writes must also come from this site. */
export const ownerRoute =
  <P, R>(program: RouteProgram<P, R>): Route<P, R | Auth> =>
  (request, params) =>
    answer(
      Effect.gen(function* () {
        const auth = yield* Auth;
        if (!(yield* auth.isOwner(request))) {
          return yield* new Unauthorized({ message: "sign in required" });
        }
        if (!READS.has(request.method) && !sameOrigin(request)) {
          return yield* new Forbidden({ message: "cross-site request refused" });
        }
        return yield* program(request, params);
      }),
    );

/** The content agent, with `Authorization: Bearer $AGENT_TOKEN`. */
export const agentRoute =
  <P, R>(program: RouteProgram<P, R>): Route<P, R | Auth> =>
  (request, params) =>
    answer(
      Effect.gen(function* () {
        const auth = yield* Auth;
        if (!auth.isAgent(request)) {
          return yield* new Unauthorized({ message: "agent token required" });
        }
        return yield* program(request, params);
      }),
    );

/** The owner or the agent (media files both of them fetch). */
export const ownerOrAgentRoute =
  <P, R>(program: RouteProgram<P, R>): Route<P, R | Auth> =>
  (request, params) =>
    answer(
      Effect.gen(function* () {
        const auth = yield* Auth;
        if (!(auth.isAgent(request) || (yield* auth.isOwner(request)))) {
          return yield* new Unauthorized({ message: "sign in required" });
        }
        return yield* program(request, params);
      }),
    );

/**
 * The signed-in owner (writes from this site only), or the Convex deployment handing over work a phone write queued
 * (`Authorization: Bearer $CONVEX_SERVER_SECRET`, see convex/lib/handoff.ts).
 */
export const ownerOrConvexRoute =
  <P, R>(program: RouteProgram<P, R>): Route<P, R | Auth> =>
  (request, params) =>
    answer(
      Effect.gen(function* () {
        const auth = yield* Auth;
        if (auth.isConvex(request)) {
          return yield* program(request, params);
        }
        if (!(yield* auth.isOwner(request))) {
          return yield* new Unauthorized({ message: "sign in required" });
        }
        if (!READS.has(request.method) && !sameOrigin(request)) {
          return yield* new Forbidden({ message: "cross-site request refused" });
        }
        return yield* program(request, params);
      }),
    );

/**
 * Vercel Cron (`Authorization: Bearer $CRON_SECRET`) or the Convex publish cron
 * (`Authorization: Bearer $CONVEX_SERVER_SECRET`, see convex/handoff.ts `kickPublish`).
 */
export const cronRoute =
  <P, R>(program: RouteProgram<P, R>): Route<P, R | Auth> =>
  (request, params) =>
    answer(
      Effect.gen(function* () {
        const auth = yield* Auth;
        if (!(auth.isCron(request) || auth.isConvex(request))) {
          return yield* new Unauthorized({ message: "cron secret required" });
        }
        return yield* program(request, params);
      }),
    );
