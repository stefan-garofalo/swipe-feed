import * as Schema from "effect/Schema";

/** A call Convex refused for a reason other than the shared secret: the mutation rolled back. */
export class ConvexCallFailed extends Schema.TaggedError<
  ConvexCallFailed,
  { readonly brand: unique symbol }
>()("ConvexCallFailed", { message: Schema.String }) {}
