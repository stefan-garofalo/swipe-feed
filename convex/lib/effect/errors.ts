import * as Schema from "effect/Schema";

/**
 * An expected refusal (unknown id, already decided, caption too long...). The function adapter answers it as the
 * `{ error, status }` result the Next.js routes turn into that HTTP status.
 */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {
    message: Schema.String,
    status: Schema.Finite,
  },
) {}

/** The caller is not allowed: bad server secret, expired or forged view or owner token. Raised as a ConvexError. */
export class Denied extends Schema.TaggedError<Denied, { readonly brand: unique symbol }>()(
  "Denied",
  {
    message: Schema.String,
  },
) {}
