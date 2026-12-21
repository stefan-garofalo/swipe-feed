// Typed failures of the X integration. Every one carries the message the publisher stores on the request, so the app
// shows what went wrong without the caller re-wording it.
import * as Schema from "effect/Schema";

/**
 * - definite: X did not create anything (4xx, or failed before the request was sent). Safe to retry.
 * - unknown: the request may have reached X (network error, timeout, 5xx on a post). Never retried automatically.
 * - rate_limited: 429; not created; retry after `retryAt`.
 */
export const XErrorKinds = Schema.Literals(["definite", "rate_limited", "unknown"]);
export type XErrorKind = typeof XErrorKinds.Type;

/** X answered with an error, or a call failed on the way there. */
export class XApiError extends Schema.TaggedError<XApiError, { readonly brand: unique symbol }>()(
  "XApiError",
  {
    kind: XErrorKinds,
    message: Schema.String,
    /** Epoch ms when a rate limit resets. */
    retryAt: Schema.optionalKey(Schema.Finite),
    status: Schema.optionalKey(Schema.Finite),
  },
) {}

/** X is still processing an uploaded video at the deadline; the media id can be awaited on a later run. */
export class XMediaPending extends Schema.TaggedError<
  XMediaPending,
  { readonly brand: unique symbol }
>()("XMediaPending", {
  mediaId: Schema.String,
  message: Schema.String,
}) {}

/** The OAuth 2.0 token endpoint or /2/users/me refused or could not be reached. */
export class XOAuthError extends Schema.TaggedError<
  XOAuthError,
  { readonly brand: unique symbol }
>()("XOAuthError", {
  /** X's `error` code, e.g. invalid_grant. */
  code: Schema.optionalKey(Schema.String),
  message: Schema.String,
  status: Schema.optionalKey(Schema.Finite),
}) {
  /** The refresh token is dead (revoked, expired or already used): only a new Connect fixes it. */
  get needsReconnect() {
    return this.code === "invalid_grant" || this.code === "invalid_request" || this.status === 401;
  }
}

/** Posting needs X and no account is connected, or it must be connected again. Nothing was sent. */
export class XNotConnected extends Schema.TaggedError<
  XNotConnected,
  { readonly brand: unique symbol }
>()("XNotConnected", {
  message: Schema.String,
}) {}

/** The stored tokens could not be read, or another run kept the refresh lease too long. Nothing was sent. */
export class XTokenUnavailable extends Schema.TaggedError<
  XTokenUnavailable,
  { readonly brand: unique symbol }
>()("XTokenUnavailable", {
  message: Schema.String,
}) {}
