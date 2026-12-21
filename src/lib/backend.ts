// The Next.js server's connection to Convex. Every call carries CONVEX_SERVER_SECRET, which each public Convex function
// checks first; routes still check the owner cookie or the agent token before they get here.
import { ConvexHttpClient } from "convex/browser";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { env } from "./env";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

type Kind = "action" | "mutation" | "query";
type Ref<K extends Kind> = FunctionReference<K, "public">;
type Args<F extends Ref<Kind>> = Omit<FunctionArgs<F>, "secret">;

/** What the app needs from Convex. Tests swap in convex-test behind the same interface. */
export interface Backend {
  mutation: <F extends Ref<"mutation">>(ref: F, args: Args<F>) => Promise<FunctionReturnType<F>>;
  query: <F extends Ref<"query">>(ref: F, args: Args<F>) => Promise<FunctionReturnType<F>>;
}

/** One raw call: any public function of that kind, with the arguments and result it declares. */
type RawCall<K extends Kind> = (
  ref: Ref<K>,
  args: FunctionArgs<Ref<K>>,
) => Promise<FunctionReturnType<Ref<K>>>;

/** The raw transport: call a function with the secret already added. */
export interface Transport {
  mutation: RawCall<"mutation">;
  query: RawCall<"query">;
}

export const serverSecret = () => {
  const secret = process.env.CONVEX_SERVER_SECRET ?? "";
  if (secret.length < 32) {
    throw new ConfigError(
      "CONVEX_SERVER_SECRET must be at least 32 characters (set the same value in Vercel and Convex)",
    );
  }
  return secret;
};

/** Wraps a transport so every call adds the server secret. */
export const backendFrom = (transport: Transport): Backend => ({
  mutation: async (ref, args) =>
    // SAFETY: the transport returns exactly what the Convex function returns for these args.
    (await transport.mutation(ref, { ...args, secret: serverSecret() })) as never,
  query: async (ref, args) =>
    // SAFETY: the transport returns exactly what the Convex function returns for these args.
    (await transport.query(ref, { ...args, secret: serverSecret() })) as never,
});

let current: Backend | null = null;

export const getBackend = (): Backend => {
  if (current) {
    return current;
  }
  const url = env.convexUrl;
  if (!url) {
    throw new ConfigError(
      "NEXT_PUBLIC_CONVEX_URL (or CONVEX_URL) is not set: connect the Convex deployment",
    );
  }
  const client = new ConvexHttpClient(url);
  current = backendFrom({
    mutation: (ref, args) => client.mutation(ref, args),
    query: (ref, args) => client.query(ref, args),
  });
  return current;
};

/** Tests swap in an in-memory Convex. */
export const setBackend = (backend: Backend | null) => {
  current = backend;
};

/** The settings each Convex call that needs them gets from the Vercel environment. */
export const cfg = () => ({
  appUrl: env.appUrl,
  captionMax: env.captionMax,
  timeZone: env.timeZone,
});
