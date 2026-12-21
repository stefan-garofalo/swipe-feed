// JSON over fetch for the phone's calls to the app's own routes. Phone networks drop requests after sleep or a network
// switch, so a call that never reached the server is retried with backoff; any answer from the server is final.
// Replies are decoded with Schema, and `{ "error": ... }` answers become typed failures.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { BadReply, NetworkFailed, Refused, SignedOut } from "./errors";

/** A JSON request body. */
export type JsonBody = Schema.JsonObject;

const RETRY = Schedule.exponential("600 millis", 2.2);
const RETRIES = 3;

const JsonText = Schema.fromJsonString(Schema.Json);
const decodeJsonText = Schema.decodeUnknownOption(JsonText);
const ErrorReply = Schema.Struct({ error: Schema.String });
const decodeErrorReply = Schema.decodeUnknownOption(ErrorReply);

const send = (path: string, init: RequestInit) =>
  Effect.tryPromise({
    catch: () => new NetworkFailed({ message: "No connection to the feed server, tap again" }),
    try: (signal) => fetch(path, { ...init, cache: "no-store", signal }),
  }).pipe(Effect.retry({ schedule: RETRY, times: RETRIES }));

const bodyOf = (response: Response) =>
  Effect.tryPromise({
    catch: () => new NetworkFailed({ message: "The connection dropped, tap again" }),
    try: () => response.text(),
  }).pipe(
    // An empty or broken body reads as an empty object, the way the app has always read it.
    Effect.map((text): Schema.Json => Option.getOrElse(decodeJsonText(text), () => ({}))),
  );

const refusal = (response: Response, body: Schema.Json) => {
  const message = Option.match(decodeErrorReply(body), {
    onNone: () => (response.status === 401 ? "sign in" : "Request failed"),
    onSome: (answer) => answer.error,
  });
  return response.status === 401
    ? new SignedOut({ message })
    : new Refused({ message, status: response.status });
};

const reply = <A, I>(schema: Schema.Codec<A, I>, path: string, init: RequestInit) =>
  Effect.gen(function* () {
    const response = yield* send(path, init);
    const body = yield* bodyOf(response);
    if (!response.ok) {
      return yield* refusal(response, body);
    }
    return yield* Schema.decodeUnknownEffect(schema)(body).pipe(
      Effect.mapError(() => new BadReply({ message: `Unexpected answer from ${path}` })),
    );
  });

/** GET a route and decode its JSON reply. */
export const getJson = <A, I>(path: string, schema: Schema.Codec<A, I>) =>
  reply(schema, path, { method: "GET" });

/** POST a JSON body to a route and decode its JSON reply. */
export const postJson = <A, I>(path: string, body: JsonBody, schema: Schema.Codec<A, I>) =>
  reply(schema, path, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
