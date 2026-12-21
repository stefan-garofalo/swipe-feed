// The Next.js server's connection to Convex. Every call carries CONVEX_SERVER_SECRET, which each public Convex function
// checks first; routes still check the owner cookie or the agent token before they get here.
import { ConvexHttpClient } from "convex/browser";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import { AppConfig } from "../../platform/config/app-config";
import { ConfigMissing, Rejected } from "../../platform/http/errors";
import { ConvexCallFailed } from "./errors";

type MutationRef = FunctionReference<"mutation">;
type QueryRef = FunctionReference<"query">;
/** A public function's arguments without `secret`, which the backend adds. */
export type CallArgs<F extends MutationRef | QueryRef> = Omit<FunctionArgs<F>, "secret">;

/** The raw transport (ConvexHttpClient in production, convex-test in tests). */
export interface ConvexTransport {
  readonly mutation: <F extends MutationRef>(
    ref: F,
    args: FunctionArgs<F>,
  ) => Promise<FunctionReturnType<F>>;
  readonly query: <F extends QueryRef>(
    ref: F,
    args: FunctionArgs<F>,
  ) => Promise<FunctionReturnType<F>>;
}

export interface ConvexCalls {
  readonly mutation: <F extends MutationRef>(
    ref: F,
    args: CallArgs<F>,
  ) => Effect.Effect<FunctionReturnType<F>, ConfigMissing>;
  readonly query: <F extends QueryRef>(
    ref: F,
    args: CallArgs<F>,
  ) => Effect.Effect<FunctionReturnType<F>, ConfigMissing>;
}

const SECRET_MIN = 32;
const NOT_SET_UP = /CONVEX_SERVER_SECRET|server secret required/u;

/** Classifies a failed call: a deployment without the shared secret is a setup problem (503), anything else a defect. */
const failureText = (cause: unknown) => {
  if (cause instanceof ConvexError) {
    return String(cause.data);
  }
  return cause instanceof Error ? cause.message : String(cause);
};

const classify = (cause: unknown) => {
  const message = failureText(cause);
  return NOT_SET_UP.test(message)
    ? new ConfigMissing({ message: `Convex is not set up: ${message}` })
    : new ConvexCallFailed({ message });
};

const call = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ catch: classify, try: run }).pipe(
    Effect.catchTag("ConvexCallFailed", (failure) => Effect.die(new Error(failure.message))),
  );

/** Adds the shared secret to a call's arguments (every public function declares `secret: string`). */
const signed = <F extends MutationRef | QueryRef>(
  args: CallArgs<F>,
  secret: string,
): FunctionArgs<F> => ({
  ...args,
  secret,
});

export class ConvexBackend extends Context.Service<ConvexBackend, ConvexCalls>()(
  "swipe-feed/integrations/convex/ConvexBackend",
) {
  static readonly make = (transport: Effect.Effect<ConvexTransport, ConfigMissing>) =>
    Effect.gen(function* () {
      const settings = yield* AppConfig;
      const secret = Effect.fromOption(
        settings.convexServerSecret.pipe(
          Option.map(Redacted.value),
          Option.filter((value) => value.length >= SECRET_MIN),
        ),
      ).pipe(
        Effect.mapError(
          () =>
            new ConfigMissing({
              message:
                "CONVEX_SERVER_SECRET must be at least 32 characters (set the same value in Vercel and Convex)",
            }),
        ),
      );
      return ConvexBackend.of({
        mutation: (ref, args) =>
          Effect.gen(function* () {
            const client = yield* transport;
            const key = yield* secret;
            return yield* call(() => client.mutation(ref, signed(args, key)));
          }),
        query: (ref, args) =>
          Effect.gen(function* () {
            const client = yield* transport;
            const key = yield* secret;
            return yield* call(() => client.query(ref, signed(args, key)));
          }),
      });
    });

  /** ConvexHttpClient against NEXT_PUBLIC_CONVEX_URL (or CONVEX_URL), created on first use. */
  static readonly layer = Layer.effect(
    ConvexBackend,
    Effect.gen(function* () {
      const settings = yield* AppConfig;
      const transport = yield* Effect.cached(
        settings.convexUrl === ""
          ? Effect.fail(
              new ConfigMissing({
                message:
                  "NEXT_PUBLIC_CONVEX_URL (or CONVEX_URL) is not set: connect the Convex deployment",
              }),
            )
          : Effect.sync((): ConvexTransport => {
              const client = new ConvexHttpClient(settings.convexUrl);
              return {
                mutation: (ref, args) => client.mutation(ref, args),
                query: (ref, args) => client.query(ref, args),
              };
            }),
      );
      return yield* ConvexBackend.make(transport);
    }),
  );

  /** A fixed transport, such as an in-memory convex-test deployment. */
  static readonly layerFromTransport = (transport: ConvexTransport) =>
    Layer.effect(ConvexBackend, ConvexBackend.make(Effect.succeed(transport)));
}

/** A Convex result that refused the call: `{ error, status }`. */
interface Refusal {
  readonly error: string;
  readonly status: number;
}

const isRefusal = <A>(result: A): result is A & Refusal =>
  Predicate.hasProperty(result, "error") &&
  Predicate.hasProperty(result, "status") &&
  Predicate.isString(result.error) &&
  Predicate.isNumber(result.status);

const isAccepted = <A>(result: A): result is Exclude<A, Refusal> => !isRefusal(result);

/** Turns a `{ error, status }` result into a typed `Rejected` failure and passes any other result through. */
export const accepted = <A>(result: A): Effect.Effect<Exclude<A, Refusal>, Rejected> => {
  if (isAccepted(result)) {
    return Effect.succeed(result);
  }
  return isRefusal(result)
    ? Effect.fail(new Rejected({ message: result.error, status: result.status }))
    : Effect.die(new Error("unreachable: a result is either accepted or a refusal"));
};
