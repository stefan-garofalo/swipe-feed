// Failures of the Convex domain code. An expected refusal is the adapter's `Refused` (answered as `{ error, status }`);
// the agent webhook delivery has its own typed failure.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Refused } from "./effect/errors";

/** Fails with the refusal the Next.js route turns into `{ error }` with this HTTP status. */
export const refuse = (message: string, status = 400) =>
  Effect.fail(new Refused({ message, status }));

/** A webhook POST that did not get a 2xx answer: a network error, a timeout or an HTTP status. */
export class DeliveryFailed extends Schema.TaggedError<
  DeliveryFailed,
  { readonly brand: unique symbol }
>()("DeliveryFailed", {
  message: Schema.String,
  responseStatus: Schema.optionalKey(Schema.Finite),
}) {}

/** The agent webhook is not set up (no signing secret, or a bad URL): the delivery is skipped, never sent unsigned. */
export class DeliverySkipped extends Schema.TaggedError<
  DeliverySkipped,
  { readonly brand: unique symbol }
>()("DeliverySkipped", {
  message: Schema.String,
}) {}

/** The server's follow-up route did not take a hand-off (see convex/handoff.ts); the cron backstop covers it. */
export class HandoffFailed extends Schema.TaggedError<
  HandoffFailed,
  { readonly brand: unique symbol }
>()("HandoffFailed", { message: Schema.String }) {}
