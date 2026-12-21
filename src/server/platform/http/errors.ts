// Typed failures a route can answer with. Each carries the message the JSON body shows as `{ "error": message }`; the
// route adapter (route.ts) maps the tag to its HTTP status, so domain code never builds a Response for an error.
import * as Schema from "effect/Schema";

/** 400: the request is malformed or asks for something the rules refuse. */
export class BadRequest extends Schema.TaggedError<BadRequest, { readonly brand: unique symbol }>()(
  "BadRequest",
  {
    message: Schema.String,
  },
) {}

/** 401: no owner session, agent token or cron secret. */
export class Unauthorized extends Schema.TaggedError<
  Unauthorized,
  { readonly brand: unique symbol }
>()("Unauthorized", {
  message: Schema.String,
}) {}

/** 403: a state-changing owner call from another site. */
export class Forbidden extends Schema.TaggedError<Forbidden, { readonly brand: unique symbol }>()(
  "Forbidden",
  {
    message: Schema.String,
  },
) {}

/** 404: the item, request, thread or file does not exist. */
export class NotFound extends Schema.TaggedError<NotFound, { readonly brand: unique symbol }>()(
  "NotFound",
  {
    message: Schema.String,
  },
) {}

/** 413: the body is over the route's limit. */
export class PayloadTooLarge extends Schema.TaggedError<
  PayloadTooLarge,
  { readonly brand: unique symbol }
>()("PayloadTooLarge", {
  message: Schema.String,
}) {}

/** 503: a setting the call needs is not configured (Convex URL, a secret, X keys...). */
export class ConfigMissing extends Schema.TaggedError<
  ConfigMissing,
  { readonly brand: unique symbol }
>()("ConfigMissing", {
  message: Schema.String,
}) {}

/**
 * A rule refused the call with its own status: Convex functions answer `{ error, status }` for expected refusals
 * (409 already decided, 404 unknown id...), and integrations report upstream statuses the same way.
 */
export class Rejected extends Schema.TaggedError<Rejected, { readonly brand: unique symbol }>()(
  "Rejected",
  {
    message: Schema.String,
    status: Schema.Finite,
  },
) {}

/** Every failure a route program may end with. Anything else is a defect and answers 500. */
export type RouteFailure =
  | BadRequest
  | ConfigMissing
  | Forbidden
  | NotFound
  | PayloadTooLarge
  | Rejected
  | Unauthorized;
