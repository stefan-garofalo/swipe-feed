// Convex writes as Effects, and what happens when Convex refuses the phone's short-lived token. Convex raises a
// `ConvexError` whose data names the refusal ("owner token expired", "bad view token"...); that becomes
// `TokenRefused`, the session mints a fresh pair, and the write runs once more with it. Any other rejection is a
// `NetworkFailed`, and an expected refusal answer (`{ error, status }`) is a `Refused`.
import { ConvexError } from "convex/values";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { NetworkFailed, Refused, TokenRefused } from "@/integrations/effect";

const TOKEN_REFUSALS = new Set([
  "bad owner token",
  "bad view token",
  "owner token expired",
  "view token expired",
]);

/** The refusal message when Convex refused the view or owner token, else null. */
export const tokenRefusalOf = (cause: Error): string | null =>
  cause instanceof ConvexError && Predicate.isString(cause.data) && TOKEN_REFUSALS.has(cause.data)
    ? cause.data
    : null;

const failureOf = (cause: Error | null) => {
  if (cause === null) {
    return new NetworkFailed({ message: "The change did not go through" });
  }
  const token = tokenRefusalOf(cause);
  return token === null
    ? new NetworkFailed({ message: cause.message })
    : new TokenRefused({ message: token });
};

/** A Convex mutation call as an Effect. */
export const liveWrite = <A>(call: () => Promise<A>) =>
  Effect.tryPromise({
    catch: (cause) => failureOf(cause instanceof Error ? cause : null),
    try: call,
  });

/** An expected refusal from a Convex function: the `{ error, status }` the HTTP routes answer with. */
export interface Refusal {
  readonly error: string;
  readonly status: number;
}

const isRefusal = <T extends object>(
  result: Refusal | T,
): result is Extract<Refusal | T, Refusal> => Predicate.hasProperty(result, "error");

/** A mutation's answer: an expected refusal becomes `Refused`, anything else is the accepted value. */
export const accepted = <T extends object>(result: Refusal | T): Effect.Effect<T, Refused> =>
  isRefusal(result)
    ? Effect.fail(new Refused({ message: result.error, status: result.status }))
    : Effect.succeed(result);

/**
 * Run an owner write with `token`; when Convex refuses the token, `renew` mints a fresh one and the write runs once
 * more with it (a second refusal, or no fresh token, is the answer).
 */
export const withFreshToken = <A, E>(
  write: (token: string) => Effect.Effect<A, E | TokenRefused>,
  token: string,
  renew: () => Promise<string | null>,
): Effect.Effect<A, E | TokenRefused> =>
  write(token).pipe(
    Effect.catchTag("TokenRefused", (refused) =>
      Effect.flatMap(Effect.promise(renew), (fresh) =>
        fresh === null ? Effect.fail(refused) : write(fresh),
      ),
    ),
  );
