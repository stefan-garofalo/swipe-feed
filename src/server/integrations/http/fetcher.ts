// Outgoing HTTP for the server (X API, the pipeline webhook relay, Web Push uploads...). A thin service over `fetch`
// with a per-call timeout and a typed failure, so integrations retry with a `Schedule` and tests swap in a fake
// server without touching globals.
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FetchFailed } from "./errors";

export interface FetchCall {
  readonly init?: RequestInit;
  /** Abort after this long (default 20 s). */
  readonly timeout?: Duration.Input;
  readonly url: string;
}

export interface Fetching {
  /** One request. A network error or timeout fails with `FetchFailed`; any HTTP status is a successful Response. */
  readonly fetch: (call: FetchCall) => Effect.Effect<Response, FetchFailed>;
}

const DEFAULT_TIMEOUT = Duration.seconds(20);

const failureText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** Builds the service from any fetch-compatible function (the global one in production, a fake in tests). */
export const fromFetch = (send: typeof globalThis.fetch): Fetching => ({
  fetch: ({ init, timeout, url }) =>
    Effect.tryPromise({
      catch: (cause) => new FetchFailed({ message: failureText(cause), url }),
      try: (signal) =>
        send(url, {
          ...init,
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(
              Duration.toMillis(Duration.fromInputUnsafe(timeout ?? DEFAULT_TIMEOUT)),
            ),
          ]),
        }),
    }),
});

export class Fetcher extends Context.Service<Fetcher, Fetching>()(
  "swipe-feed/integrations/http/Fetcher",
) {
  static readonly layer = Layer.sync(Fetcher, () => Fetcher.of(fromFetch(globalThis.fetch)));

  static readonly layerFrom = (send: typeof globalThis.fetch) =>
    Layer.succeed(Fetcher, Fetcher.of(fromFetch(send)));
}
