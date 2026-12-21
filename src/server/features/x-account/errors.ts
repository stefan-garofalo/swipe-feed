import * as Schema from "effect/Schema";

/** Connect X cannot go on; the message is shown to the owner (`/?x=error&reason=...`). */
export class ConnectRefused extends Schema.TaggedError<
  ConnectRefused,
  { readonly brand: unique symbol }
>()("ConnectRefused", {
  message: Schema.String,
}) {}
