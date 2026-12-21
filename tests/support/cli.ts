// Test doubles for the agent CLIs in scripts/: a fake fetch behind the AgentApi service, settings without the real
// environment, and a real run of a CLI entry against a local HTTP server.
import { spawn } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import path from "node:path";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import type * as Schema from "effect/Schema";
import { AgentApi } from "../../scripts/lib/agent-api.mjs";
import { configProvider } from "../../scripts/lib/settings.mjs";
import type { Environment } from "../../scripts/lib/settings.mjs";

export const TEST_TOKEN = "test-agent-token";
export const TEST_URL = "https://feed.example";

/** One answer of the fake app: an HTTP status with a body, or no answer at all. */
export type Reply =
  | { readonly kind: "answer"; readonly status: number; readonly body: string }
  | { readonly kind: "down"; readonly message: string };

/**
 * @param status the HTTP status
 * @param body the raw body
 * @returns the reply
 */
export const answer = (status: number, body: string): Reply => ({ body, kind: "answer", status });

/**
 * @param status the HTTP status
 * @param value sent as JSON
 * @returns the reply
 */
export const json = (status: number, value: Schema.Json): Reply =>
  answer(status, JSON.stringify(value));

/** The app does not answer (a network error). */
export const down: Reply = { kind: "down", message: "fetch failed" };

/**
 * Settings from a fixed environment and `.env` text, never from this process's environment.
 * @param env the environment
 * @param dotEnv the `.env` text
 * @returns the layer that replaces the settings source
 */
export const settingsLayer = (env: Environment, dotEnv = ""): Layer.Layer<never> =>
  ConfigProvider.layer(configProvider(env, dotEnv));

/** A request the fake app saw. */
export interface SeenCall {
  readonly authorization: string | null;
  readonly body: string;
  readonly contentType: string | null;
  readonly method: string;
  readonly url: string;
}

export interface FakeAgent {
  /** Every request so far, in order. */
  readonly calls: SeenCall[];
  /** AgentApi over the fake, plus settings that point at it. */
  readonly layer: Layer.Layer<AgentApi>;
}

/**
 * The agent API against a fake app that gives `replies` in order (the last one repeats).
 * @param replies what each call gets
 * @returns the calls it sees and the layer to provide
 */
export const fakeAgent = (replies: readonly Reply[]): FakeAgent => {
  const calls: SeenCall[] = [];
  const send: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push({
      authorization: request.headers.get("authorization"),
      body: await request.text(),
      contentType: request.headers.get("content-type"),
      method: request.method,
      url: request.url,
    });
    const reply = replies[Math.min(calls.length, replies.length) - 1] ?? down;
    if (reply.kind === "down") {
      throw new TypeError(reply.message);
    }
    return new Response(reply.body, { status: reply.status });
  };
  return {
    calls,
    layer: Layer.merge(
      AgentApi.layerFrom(send),
      settingsLayer({ AGENT_TOKEN: TEST_TOKEN, FEED_URL: `${TEST_URL}/` }),
    ),
  };
};

/** A request the local app saw. */
export interface ServerCall {
  readonly body: string;
  /** `METHOD /path?query` */
  readonly key: string;
}

export interface CliRun {
  readonly calls: readonly ServerCall[];
  readonly code: number | null;
  readonly stderr: string;
  readonly stdout: string;
}

/**
 * Runs `node scripts/<script> ...args` against a local app whose routes (`"GET /api/agent/pending"`) answer.
 * The CLI gets only PATH, HOME, NODE_ENV, FEED_URL, AGENT_TOKEN and `env`.
 * @param script the entry, e.g. `feed.mjs`
 * @param args its arguments
 * @param routes the app's answers by `METHOD /path`
 * @param env more variables (PIECES_DIR...)
 * @returns the exit code, the output, and the requests the app saw
 */
export const runCli = async (
  script: string,
  args: readonly string[],
  routes: ReadonlyMap<string, Reply> = new Map(),
  env: Environment = {},
): Promise<CliRun> => {
  const calls: ServerCall[] = [];
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      const key = `${request.method ?? ""} ${request.url ?? ""}`;
      calls.push({ body: Buffer.concat(chunks).toString("utf-8"), key });
      const reply = routes.get(key) ?? json(404, { error: `no route ${key}` });
      if (reply.kind === "down") {
        request.socket.destroy();
        return;
      }
      response.writeHead(reply.status, { "content-type": "application/json" });
      response.end(reply.body);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const port = address === null || Predicate.isString(address) ? 0 : address.port;
  const child = spawn(
    process.execPath,
    [path.resolve(import.meta.dirname, "../../scripts", script), ...args],
    {
      env: {
        AGENT_TOKEN: TEST_TOKEN,
        FEED_URL: `http://127.0.0.1:${port}/`,
        HOME: process.env.HOME,
        NODE_ENV: "test",
        PATH: process.env.PATH,
        ...env,
      },
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf-8");
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf-8");
  });
  const closed: unknown[] = await once(child, "close");
  const [code] = closed;
  server.close();
  return { calls, code: Predicate.isNumber(code) ? code : null, stderr, stdout };
};
