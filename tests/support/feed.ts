// Feed API tests: the test app plus the X account store (production gets it from the publishing Layer), operations
// run the way their routes answer them, and signed owner / agent requests for route programs.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { SESSION_COOKIE } from "@/server/features/auth/contract";
import { Auth } from "@/server/features/auth/service";
import { XTokens } from "@/server/features/x-account/tokens";
import type { RouteFailure } from "@/server/platform/http/errors";
import { json } from "@/server/platform/http/response";
import { answer } from "@/server/platform/http/route";
import { AGENT_TOKEN, runWith } from "./app";
import type { TestApp, TestServices } from "./app";

/** What the feed API's programs may require in a test. */
export type FeedServices = TestServices | XTokens;

/** Runs a program against the test app with the X account store. */
export const runFeed =
  (app: TestApp) =>
  <A, E>(program: Effect.Effect<A, E, FeedServices>) =>
    runWith(app)(Effect.provide(program, XTokens.layer));

const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Json));
const decodeError = Schema.decodeUnknownSync(Schema.Struct({ error: Schema.String }));

/** A route's answer: its status and JSON body (null for an empty body). */
export const read = async (response: Response) => {
  const text = await response.text();
  return { body: text === "" ? null : decodeJson(text), status: response.status };
};

/** How an operation's route answers its failure: the status and the `error` message. */
export const refusal =
  (app: TestApp) =>
  async <A>(program: Effect.Effect<A, RouteFailure, FeedServices>) => {
    const response = await runFeed(app)(answer(Effect.as(program, json(null))));
    const { body, status } = await read(response);
    return { error: decodeError(body).error, status };
  };

/** The session cookie of a freshly signed-in owner. */
export const ownerCookie = async (app: TestApp) => {
  const session = await runWith(app)(
    Effect.gen(function* () {
      const auth = yield* Auth;
      return yield* auth.newSession;
    }),
  );
  return `${SESSION_COOKIE}=${encodeURIComponent(session.value)}`;
};

interface Call {
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly method?: string;
}

/** A request to the app as the browser sends it (same origin unless `headers` say otherwise). */
export const request = (path: string, call: Call = {}) =>
  new Request(`https://feed.example${path}`, {
    body: call.body,
    headers: {
      "content-type": "application/json",
      origin: "https://feed.example",
      "x-forwarded-host": "feed.example",
      ...call.headers,
    },
    method: call.method ?? (call.body === undefined ? "GET" : "POST"),
  });

/** A same-origin request from the signed-in owner. */
export const ownerRequest = async (app: TestApp, path: string, call: Call = {}) =>
  request(path, { ...call, headers: { cookie: await ownerCookie(app), ...call.headers } });

/** A request from the content agent (bearer AGENT_TOKEN). */
export const agentRequest = (path: string, call: Call = {}) =>
  request(path, { ...call, headers: { authorization: `Bearer ${AGENT_TOKEN}`, ...call.headers } });
