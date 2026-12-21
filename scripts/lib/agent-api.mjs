// @ts-check
// The app's agent API (`/api/agent/*`, `/api/media/*`) with the agent token. JSON calls retry network errors, bodies
// that are not JSON, 5xx and 429 (4 tries in all, waiting 1.5 s, 3 s and 4.5 s); the answer is decoded with a Schema.
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { ApiFailure, isRetryable } from "./api-failure.mjs";
import { CliFailure, messageOf } from "./failure.mjs";
import { parseJson, writeFileIn } from "./files.mjs";
import { agentTarget } from "./settings.mjs";

const CALL_TIMEOUT = Duration.seconds(60);
const DOWNLOAD_TIMEOUT = Duration.seconds(120);

/** After the first try: 3 more, the n-th one 1.5 s × n later. */
export const retrySchedule = Schedule.recurs(3).pipe(
  Schedule.addDelay(({ attempt }) => Effect.succeed(Duration.millis(1500 * attempt))),
);

/**
 * @template B
 * @typedef {object} ApiCall
 * @property {"GET" | "POST"} method the HTTP method
 * @property {string} path the app path, e.g. `/api/agent/pending`
 * @property {B} [body] sent as JSON
 */

/**
 * @typedef {object} AgentCalls
 * @property {<A, B>(call: ApiCall<B>, answer: Schema.Decoder<A>) => Effect.Effect<A, ApiFailure | CliFailure>} call
 *   one JSON call, decoded with `answer`; a body that does not match fails with a CliFailure
 * @property {(path: string, file: string) => Effect.Effect<string, ApiFailure | CliFailure>} download
 *   saves what the app serves at `path` to `file` (made with its folder) and answers the file
 */

/** @type {typeof Context.Service<AgentApi, AgentCalls>} */
const service = Context.Service;

/**
 * @param {Duration.Duration} timeout the limit for this request
 * @param {AbortSignal} signal aborted when the Effect is interrupted
 * @returns {AbortSignal} aborted by either
 */
const limited = (timeout, signal) =>
  AbortSignal.any([signal, AbortSignal.timeout(Duration.toMillis(timeout))]);

/**
 * @param {unknown} cause what fetch or a body read threw
 * @returns {ApiFailure} the failure, with no status: worth another try
 */
const failed = (cause) => new ApiFailure({ message: messageOf(cause) });

/**
 * The agent API over any fetch-compatible function (the global one, or a fake in tests).
 * @param {typeof globalThis.fetch} send the fetch to use
 * @returns {AgentCalls} the calls
 */
export const fromFetch = (send) => ({
  call: ({ body, method, path }, answer) =>
    Effect.gen(function* () {
      const { token, url } = yield* agentTarget;
      const authorization = `Bearer ${Redacted.value(token)}`;
      const once = Effect.tryPromise({
        catch: failed,
        try: async (signal) => {
          const response = await send(url + path, {
            body: body === undefined ? undefined : JSON.stringify(body),
            headers:
              body === undefined
                ? { authorization }
                : { authorization, "content-type": "application/json" },
            method,
            signal: limited(CALL_TIMEOUT, signal),
          });
          return { ok: response.ok, status: response.status, text: await response.text() };
        },
      }).pipe(
        Effect.flatMap(({ ok, status, text }) => {
          if (!ok) {
            return Effect.fail(
              new ApiFailure({
                message: `${method} ${path} -> ${status} ${text.slice(0, 300)}`,
                status,
              }),
            );
          }
          return text === ""
            ? Effect.succeed({})
            : parseJson(text).pipe(
                Effect.mapError((failure) => new ApiFailure({ message: failure.message })),
              );
        }),
      );
      const json = yield* once.pipe(Effect.retry({ schedule: retrySchedule, while: isRetryable }));
      return yield* Schema.decodeUnknownEffect(answer)(json).pipe(
        Effect.mapError(
          (failure) =>
            new CliFailure({ message: `${method} ${path}: unexpected answer: ${failure.message}` }),
        ),
      );
    }),
  download: (path, file) =>
    Effect.gen(function* () {
      const { token, url } = yield* agentTarget;
      const response = yield* Effect.tryPromise({
        catch: failed,
        try: (signal) =>
          send(url + path, {
            headers: { authorization: `Bearer ${Redacted.value(token)}` },
            signal: limited(DOWNLOAD_TIMEOUT, signal),
          }),
      });
      if (!response.ok) {
        return yield* new ApiFailure({
          message: `GET ${path} -> ${response.status}`,
          status: response.status,
        });
      }
      const bytes = yield* Effect.tryPromise({
        catch: failed,
        try: async () => new Uint8Array(await response.arrayBuffer()),
      });
      yield* writeFileIn(file, bytes);
      return file;
    }),
});

/** The agent API service. */
export class AgentApi extends service()("swipe-feed/scripts/AgentApi") {
  static layer = Layer.sync(AgentApi, () => AgentApi.of(fromFetch(globalThis.fetch)));

  /**
   * @param {typeof globalThis.fetch} send a fake fetch
   * @returns {Layer.Layer<AgentApi>} the service over it
   */
  static layerFrom = (send) => Layer.succeed(AgentApi, AgentApi.of(fromFetch(send)));
}
