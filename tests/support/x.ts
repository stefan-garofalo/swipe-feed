// X tests: a clock whose sleeps return at once (STATUS polling, lease waits), a fake X for the OAuth endpoints, and
// helpers to read what the client sent.
import { setTimeout as delay } from "node:timers/promises";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SCOPES } from "@/server/integrations/x/oauth";
import { Fetcher } from "@/server/integrations/http/fetcher";
import { fakeServer } from "./app";
import type { SeenRequest } from "./app";

const nanos = () => BigInt(Date.now()) * 1_000_000n;

/** The live clock's time (Date, which the tests move), with sleeps that return at once. */
const instantClock: Clock.Clock = {
  currentTimeMillis: Effect.sync(() => Date.now()),
  currentTimeMillisUnsafe: () => Date.now(),
  currentTimeNanos: Effect.sync(nanos),
  currentTimeNanosUnsafe: nanos,
  monotonicTimeNanos: Effect.sync(() => process.hrtime.bigint()),
  monotonicTimeNanosUnsafe: () => process.hrtime.bigint(),
  sleep: () => Effect.void,
};

/** Runs a program against `send` as the outgoing HTTP, with instant sleeps (tests are an Effect edge). */
export const runOver =
  (send: typeof globalThis.fetch) =>
  <A, E>(program: Effect.Effect<A, E, Fetcher>) =>
    Effect.runPromise(
      program.pipe(
        Effect.provide(Fetcher.layerFrom(send)),
        Effect.provideService(Clock.Clock, instantClock),
      ),
    );

/** The layer form of the instant clock, for programs that run on a test app. */
export const instantSleeps = Layer.succeed(Clock.Clock, instantClock);

/** The JSON body a request sent. */
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

export const jsonBody = (request: SeenRequest) => decodeJson(request.body);

/** The multipart body a request sent. */
export const formBody = (request: SeenRequest) => {
  const type = request.headers.get("content-type") ?? "";
  return new Response(request.body, { headers: { "content-type": type } }).formData();
};

/** A JSON answer. */
export const reply = (
  body: Schema.Json | undefined,
  status = 200,
  headers: Readonly<Record<string, string>> = {},
) => new Response(body === undefined ? null : JSON.stringify(body), { headers, status });

export interface FakeXOptions {
  readonly refreshDelayMs?: number;
  readonly scope?: string;
  readonly username?: string;
}

/** A fake X: the token endpoint and /2/users/me. Each refresh rotates both tokens; an old refresh token is refused. */
export const fakeXAccount = (options: FakeXOptions = {}) => {
  let liveRefresh = "refresh-0";
  let refreshes = 0;
  const server = fakeServer(async (request) => {
    if (request.url.endsWith("/2/oauth2/token")) {
      const form = new URLSearchParams(request.body);
      if (form.get("grant_type") === "authorization_code") {
        return reply({
          access_token: "access-0",
          expires_in: 7200,
          refresh_token: "refresh-0",
          scope: options.scope ?? SCOPES.join(" "),
          token_type: "bearer",
        });
      }
      if (options.refreshDelayMs !== undefined) {
        await delay(options.refreshDelayMs);
      }
      if (form.get("refresh_token") !== liveRefresh) {
        return reply(
          {
            error: "invalid_request",
            error_description: "Value passed for the token was invalid.",
          },
          400,
        );
      }
      refreshes += 1;
      liveRefresh = `refresh-${refreshes}`;
      return reply({
        access_token: `access-${refreshes}`,
        expires_in: 7200,
        refresh_token: liveRefresh,
        scope: SCOPES.join(" "),
        token_type: "bearer",
      });
    }
    if (request.url.endsWith("/2/users/me")) {
      return reply({
        data: { id: "42", name: "Stefan", username: options.username ?? "stefangarofalo" },
      });
    }
    if (request.url.endsWith("/2/tweets")) {
      return reply({ data: { id: "1900", text: "hello" } }, 201);
    }
    return reply({}, 404);
  });
  return { ...server, refreshes: () => refreshes };
};

export type FakeXAccount = ReturnType<typeof fakeXAccount>;

/** One outgoing-HTTP entry point whose fake server a test can swap (the app's Fetcher is fixed when it is built). */
export const swappable = () => {
  let current: typeof globalThis.fetch = fakeServer().send;
  const send: typeof globalThis.fetch = (input, init) => current(input, init);
  return {
    send,
    use: (next: typeof globalThis.fetch) => {
      current = next;
    },
  };
};
