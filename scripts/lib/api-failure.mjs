// @ts-check
// A failed call to the app's agent API. `status` is set when the app answered with an HTTP error.
import * as Schema from "effect/Schema";

/** @type {typeof Schema.TaggedError<ApiFailure, { readonly brand: unique symbol }>} */
const taggedError = Schema.TaggedError;

/** The app did not answer, answered with an error status, or sent a body that is not JSON. */
export class ApiFailure extends taggedError()("ApiFailure", {
  message: Schema.String,
  status: Schema.optionalKey(Schema.Finite),
}) {}

/**
 * Network errors, timeouts, unreadable bodies, 5xx and 429 get another try; any other status is final.
 * @param {ApiFailure} failure the failed try
 * @returns {boolean} true when the call is worth another try
 */
export const isRetryable = (failure) =>
  failure.status === undefined || failure.status >= 500 || failure.status === 429;
