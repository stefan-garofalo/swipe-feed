// Effect edge for the Next.js server. Route handlers, server components and after-response work run here, on one
// ManagedRuntime built from the production Layer. The runtime is built on first use, so `next build` never reads a
// secret or opens a connection.
import "server-only";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { after } from "next/server";
import type { Route } from "../http/route";
import { appLayer } from "./app";
import { Background } from "./background";

/** `after()` work keeps the services of the request that scheduled it. */
const runAfter = <R>(task: Effect.Effect<void, never, R>) =>
  Effect.contextWith((services: Context.Context<R>) =>
    Effect.sync(() => {
      after(() => Effect.runPromiseWith(services)(task));
    }),
  );

const backgroundLayer = Layer.succeed(Background, Background.of({ run: runAfter }));

const runtime = ManagedRuntime.make(Layer.merge(appLayer, backgroundLayer));

/** Every service a route program may require. */
export type AppServices = ManagedRuntime.ManagedRuntime.Services<typeof runtime>;

interface RouteContext<P> {
  readonly params: Promise<P>;
}

/** A Next.js route handler for a guarded route program (`export const POST = serve(decide)`). */
export const serve =
  <P>(route: Route<P, AppServices>) =>
  async (request: Request, context: RouteContext<P>) =>
    await runtime.runPromise(route(request, await context.params));

/** Runs a server-component read (the page's owner check) on the shared runtime. */
export const runServerProgram = <A>(program: Effect.Effect<A, never, AppServices>) =>
  runtime.runPromise(program);
