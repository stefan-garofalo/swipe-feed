// The app's Effect services wired to an in-memory Convex deployment (convex-test) with the real schema and
// functions, a fixed configuration and a fake outgoing HTTP server. Each test builds its own, so state never leaks.
import { convexTest } from "convex-test";
import type { TestConvex as ConvexTest } from "convex-test";
import type { FunctionReference } from "convex/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import schema from "../../convex/schema";
import { Auth } from "@/server/features/auth/service";
import { ConvexBackend } from "@/server/integrations/convex/backend";
import { Fetcher } from "@/server/integrations/http/fetcher";
import { AppConfig } from "@/server/platform/config/app-config";
import type { AppSettings } from "@/server/platform/config/app-config";
import { layerQueue } from "@/server/platform/effect/background";
import type { Background } from "@/server/platform/effect/background";
import type { BackgroundQueue } from "@/server/platform/effect/background-queue";

export const modules = import.meta.glob("../../convex/**/*.ts");
export const SERVER_SECRET = "test-convex-server-secret-0123456789abcdef";
export const SESSION_SECRET = "test-session-secret-0123456789abcdef-0123";
export const AGENT_TOKEN = "test-agent-token-0123456789abcdef";
export const CRON_SECRET = "test-cron-secret-0123";
export const OWNER_PASSCODE = "correct horse battery";

export type TestConvex = ConvexTest<typeof schema>;

const secret = (value: string) => Option.some(Redacted.make(value));

/** The configuration every test starts from; override single fields per test. */
export const testSettings = (overrides: Partial<AppSettings> = {}): AppSettings => ({
  agentToken: secret(AGENT_TOKEN),
  appUrl: "https://feed.example",
  blobAccess: "private",
  blobToken: Option.none(),
  captionMax: 280,
  convexServerSecret: secret(SERVER_SECRET),
  convexUrl: "https://convex.example",
  cronSecret: secret(CRON_SECRET),
  dryRun: false,
  ownerPasscode: secret(OWNER_PASSCODE),
  postNowHoldMs: 30_000,
  sessionSecret: secret(SESSION_SECRET),
  spacingMin: 150,
  vapid: Option.none(),
  webhookToken: Option.none(),
  webhookUrl: "",
  window: { end: 19 * 60, start: 15 * 60, timeZone: "Europe/Rome" },
  xApiBase: Option.none(),
  xClientId: "",
  xClientSecret: Option.none(),
  xHandle: "stefangarofalo",
  xRedirectUri: "",
  ...overrides,
});

/** An outgoing request a test's fake server saw. */
export interface SeenRequest {
  readonly body: string;
  readonly headers: Headers;
  readonly method: string;
  readonly url: string;
}

/** Answers every outgoing request with `respond` and records it (default: 404 for everything). */
export const fakeServer = (
  respond: (request: SeenRequest) => Response | Promise<Response> = () =>
    new Response(null, { status: 404 }),
) => {
  const seen: SeenRequest[] = [];
  const send: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const record: SeenRequest = {
      body: await request.text(),
      headers: request.headers,
      method: request.method,
      url: request.url,
    };
    seen.push(record);
    return await respond(record);
  };
  return { seen, send };
};

/** The platform services a test app provides. */
export type TestServices =
  | AppConfig
  | Auth
  | Background
  | BackgroundQueue
  | ConvexBackend
  | Fetcher;

export interface TestApp {
  /** Every platform service, wired to `t`. Provide it to the program under test. */
  readonly layer: Layer.Layer<TestServices>;
  readonly t: TestConvex;
}

/** A fresh in-memory deployment and the platform services wired to it. */
export const testApp = (
  options: {
    readonly fetch?: typeof globalThis.fetch;
    readonly settings?: Partial<AppSettings>;
  } = {},
): TestApp => {
  process.env.CONVEX_SERVER_SECRET = SERVER_SECRET;
  const t = convexTest(schema, modules);
  const config = AppConfig.layerOf(testSettings(options.settings));
  const layer = Layer.mergeAll(
    ConvexBackend.layerFromTransport({
      // convex-test takes the same one-object arguments, but its conditional rest-args type cannot resolve for a
      // generic function reference, so the call goes through the widest public reference type.
      // oxlint-disable-next-line typescript/no-unsafe-return -- convex-test answers FunctionReturnType<typeof ref>.
      mutation: (ref, args) => t.mutation<FunctionReference<"mutation">>(ref, args),
      // oxlint-disable-next-line typescript/no-unsafe-return -- convex-test answers FunctionReturnType<typeof ref>.
      query: (ref, args) => t.query<FunctionReference<"query">>(ref, args),
    }),
    Auth.layer,
    Fetcher.layerFrom(options.fetch ?? fakeServer().send),
    layerQueue,
  ).pipe(Layer.provideMerge(config));
  return { layer, t };
};

/** Runs a program against a test app (tests are an Effect edge). */
export const runWith =
  (app: TestApp) =>
  <A, E>(program: Effect.Effect<A, E, TestServices>) =>
    Effect.runPromise(Effect.provide(program, app.layer));
