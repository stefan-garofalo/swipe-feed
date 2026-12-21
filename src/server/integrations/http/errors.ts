import * as Schema from "effect/Schema";

/** The request never got an HTTP answer: network error, DNS failure or timeout. */
export class FetchFailed extends Schema.TaggedError<
  FetchFailed,
  { readonly brand: unique symbol }
>()("FetchFailed", { message: Schema.String, url: Schema.String }) {}
