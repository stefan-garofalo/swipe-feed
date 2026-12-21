// Typed failures of the phone's own I/O: HTTP calls to the app's routes, Convex writes and browser APIs. Each carries
// the text a toast shows; the runtime edge (runtime.ts) turns them into an Outcome.
import * as Schema from "effect/Schema";

/** The request never reached the server (offline, a dropped connection after sleep, a timeout). */
export class NetworkFailed extends Schema.TaggedError<
  NetworkFailed,
  { readonly brand: unique symbol }
>()("NetworkFailed", {
  message: Schema.String,
}) {}

/** 401 from an owner route: the session cookie is gone or expired. */
export class SignedOut extends Schema.TaggedError<SignedOut, { readonly brand: unique symbol }>()(
  "SignedOut",
  {
    message: Schema.String,
  },
) {}

/** The server or Convex refused the call with its own message (`{ "error": ... }`). */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {
    message: Schema.String,
    status: Schema.Finite,
  },
) {}

/** Convex refused the short-lived view or owner token (expired, rotated or forged): mint a fresh pair. */
export class TokenRefused extends Schema.TaggedError<
  TokenRefused,
  { readonly brand: unique symbol }
>()("TokenRefused", {
  message: Schema.String,
}) {}

/** The reply was not the JSON the caller expected. */
export class BadReply extends Schema.TaggedError<BadReply, { readonly brand: unique symbol }>()(
  "BadReply",
  {
    message: Schema.String,
  },
) {}

/** A browser capability (canvas, push, service worker, storage) failed or is missing. */
export class DeviceFailed extends Schema.TaggedError<
  DeviceFailed,
  { readonly brand: unique symbol }
>()("DeviceFailed", {
  message: Schema.String,
}) {}

/** Every failure the phone's I/O programs end with. */
export type BrowserFailure =
  | BadReply
  | DeviceFailed
  | NetworkFailed
  | Refused
  | SignedOut
  | TokenRefused;
