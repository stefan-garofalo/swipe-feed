import * as Schema from "effect/Schema";

/** A step failed unexpectedly (a Convex call, a bug). Nothing was sent by it; the request is retried like a transient error. */
export class StepFailed extends Schema.TaggedError<StepFailed, { readonly brand: unique symbol }>()(
  "StepFailed",
  {
    message: Schema.String,
  },
) {}
