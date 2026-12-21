// @ts-check
// The failure that stops a CLI command. `runMain` prints its message as `<cli>: <message>` on stderr and exits 1.
import * as Schema from "effect/Schema";

/** @type {typeof Schema.TaggedError<CliFailure, { readonly brand: unique symbol }>} */
const taggedError = Schema.TaggedError;

/** The command cannot go on: bad arguments, a missing setting, a piece that fails its checks, a file it cannot use. */
export class CliFailure extends taggedError()("CliFailure", {
  message: Schema.String,
}) {}

/**
 * The message of a thrown value, as the old CLI printed it (`error.message`).
 * @param {unknown} cause what a Node API or a promise threw
 * @returns {string} the text to show
 */
export const messageOf = (cause) => (cause instanceof Error ? cause.message : String(cause));
