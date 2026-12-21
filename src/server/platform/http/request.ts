// Request bodies and query strings at the HTTP boundary: read once, size-limited, decoded with Schema before any
// route code branches on them.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { BadRequest, PayloadTooLarge } from "./errors";

export const DEFAULT_BODY_LIMIT = 64 * 1024;

const JsonText = Schema.fromJsonString(Schema.Json);
const decodeJsonText = Schema.decodeUnknownEffect(JsonText);

/** A JSON object body. Any other JSON value (or an empty body) reads as `{}`, the way the app has always read it. */
export type JsonBody = Schema.JsonObject;

const isJsonObject = Schema.is(Schema.JsonObject);
const asObject = (value: Schema.Json): JsonBody => (isJsonObject(value) ? value : {});

/** The body text, refused with 413 over `limit` characters. */
export const bodyText = (request: Request, limit = DEFAULT_BODY_LIMIT) =>
  Effect.promise(() => request.text()).pipe(
    Effect.filterOrFail(
      (source) => source.length <= limit,
      () => new PayloadTooLarge({ message: "body too large" }),
    ),
  );

/** The JSON object body (`{}` when empty), 400 when it is not JSON. */
export const readJsonBody = (request: Request, limit = DEFAULT_BODY_LIMIT) =>
  Effect.gen(function* () {
    const source = yield* bodyText(request, limit);
    if (source === "") {
      return asObject({});
    }
    const parsed = yield* decodeJsonText(source).pipe(
      Effect.mapError(() => new BadRequest({ message: "body is not JSON" })),
    );
    return asObject(parsed);
  });

/** Decodes the JSON body with `schema`; a mismatch is a 400 that names the problem. */
export const decodeBody = <A, I, RD>(
  schema: Schema.Codec<A, I, RD>,
  request: Request,
  limit = DEFAULT_BODY_LIMIT,
) =>
  Effect.flatMap(readJsonBody(request, limit), (body) =>
    Schema.decodeUnknownEffect(schema)(body).pipe(
      Effect.mapError((failure) => new BadRequest({ message: failure.message })),
    ),
  );

/** The query string of the request. */
export const searchParams = (request: Request) => new URL(request.url).searchParams;
