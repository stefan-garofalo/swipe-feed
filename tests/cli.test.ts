// The agent CLIs in scripts/: settings and .env precedence, the agent API's retries and answer decoding, `feed`
// argument parsing, the Vercel build choice, the Neon row mapping, and whole runs of `node scripts/feed.mjs`.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { AgentApi } from "../scripts/lib/agent-api.mjs";
import { buildPlan } from "../scripts/lib/build.mjs";
import { parseFeed, USAGE } from "../scripts/lib/feed.mjs";
import { mapRow } from "../scripts/lib/migrate.mjs";
import { ClaimAnswer, LedgerAnswer, PendingAnswer } from "../scripts/lib/schemas.mjs";
import { agentTarget, parseDotEnv, piecesDir, ROOT } from "../scripts/lib/settings.mjs";
import {
  answer,
  down,
  fakeAgent,
  json,
  runCli,
  settingsLayer,
  TEST_TOKEN,
  TEST_URL,
} from "./support/cli";
import type { Reply, SeenCall } from "./support/cli";

/** Lets the fake fetch's promise and the fiber waiting on it run, without moving the test clock. */
const settle = Effect.promise(() => sleep(5));

/**
 * Runs a test program with the test clock (sleeps wait for `TestClock.adjust`).
 * @param program the test
 * @returns its result
 */
const run = <A, E>(program: Effect.Effect<A, E>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, TestClock.layer()));

const pending = { method: "GET", path: "/api/agent/pending" } as const;

/**
 * Runs a test against the agent API over a fake app.
 * @param replies the fake app's answers, in order
 * @param test the test, given the API and the calls the app saw
 * @returns the test's result
 */
const withAgent = <A, E>(
  replies: readonly Reply[],
  test: (api: AgentApi["Service"], calls: readonly SeenCall[]) => Effect.Effect<A, E>,
): Promise<A> => {
  const app = fakeAgent(replies);
  return run(
    Effect.flatMap(Effect.service(AgentApi), (api) => test(api, app.calls)).pipe(
      Effect.provide(app.layer),
    ),
  );
};

describe("CLI settings", () => {
  it("reads KEY=value lines, drops one pair of quotes, and keeps the first line of a name", () => {
    const entries = parseDotEnv(
      [
        'FEED_URL="https://a.example"',
        "  AGENT_TOKEN = 'tok'  ",
        "# note",
        "lower=x",
        "FEED_URL=second",
      ].join("\n"),
    );
    expect([...entries]).toStrictEqual([
      ["FEED_URL", "https://a.example"],
      ["AGENT_TOKEN", "tok"],
    ]);
  });

  it("lets the real environment win over .env, an empty variable too", () =>
    run(
      Effect.gen(function* () {
        const target = yield* agentTarget.pipe(
          Effect.provide(
            settingsLayer(
              { APP_URL: "https://app.example/", FEED_URL: "" },
              "FEED_URL=https://dot.example\nAGENT_TOKEN=dot-token\nAPP_URL=https://other.example",
            ),
          ),
        );
        expect(target.url).toBe("https://app.example");
        expect(Redacted.value(target.token)).toBe("dot-token");
      }),
    ));

  it("asks for FEED_URL, then for the token, with the old messages", () =>
    run(
      Effect.gen(function* () {
        const noUrl = yield* Effect.flip(agentTarget.pipe(Effect.provide(settingsLayer({}))));
        const noToken = yield* Effect.flip(
          agentTarget.pipe(Effect.provide(settingsLayer({ FEED_URL: "https://a.example" }))),
        );
        const feedToken = yield* agentTarget.pipe(
          Effect.provide(settingsLayer({ FEED_TOKEN: "old-name", FEED_URL: "https://a.example" })),
        );
        expect(noUrl.message).toBe("set FEED_URL (your Vercel URL) in .env");
        expect(noToken.message).toBe("set AGENT_TOKEN in .env");
        expect(Redacted.value(feedToken.token)).toBe("old-name");
      }),
    ));

  it("puts the drafts in PIECES_DIR, relative to the repo root, or in pieces/", () =>
    run(
      Effect.gen(function* () {
        const fallback = yield* piecesDir.pipe(Effect.provide(settingsLayer({})));
        const custom = yield* piecesDir.pipe(
          Effect.provide(settingsLayer({}, "PIECES_DIR=drafts/x")),
        );
        expect(fallback).toBe(path.join(ROOT, "pieces"));
        expect(custom).toBe(path.join(ROOT, "drafts", "x"));
      }),
    ));
});

describe("agent API calls", () => {
  it("send the bearer token and a JSON body, and decode the answer", () =>
    withAgent([json(200, { ok: true })], (api, calls) =>
      Effect.gen(function* () {
        const claimed = yield* api.call(
          { body: { id: "r1" }, method: "POST", path: "/api/agent/claim" },
          ClaimAnswer,
        );
        expect(claimed).toStrictEqual({ ok: true });
        expect(calls).toStrictEqual([
          {
            authorization: `Bearer ${TEST_TOKEN}`,
            body: '{"id":"r1"}',
            contentType: "application/json",
            method: "POST",
            url: `${TEST_URL}/api/agent/claim`,
          },
        ]);
      }),
    ));

  it("retry 5xx, 429, network errors and bodies that are not JSON, 1.5 s, 3 s, then 4.5 s apart", () =>
    withAgent(
      [
        json(503, { error: "busy" }),
        json(429, {}),
        down,
        answer(200, "<html>"),
        json(200, { requests: [] }),
      ],
      (api, calls) =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(api.call(pending, PendingAnswer));
          const seen = [];
          for (const step of [0, 1499, 1, 2999, 1, 4499, 1]) {
            yield* TestClock.adjust(step);
            yield* settle;
            seen.push(calls.length);
          }
          expect(seen).toStrictEqual([1, 1, 2, 2, 3, 3, 4]);
          // The fourth try got a body that is not JSON; it was the last one.
          const failure = yield* Effect.flip(Fiber.join(fiber));
          expect(failure.message).toMatch(/is not valid JSON/u);
        }),
    ));

  it("give up after four tries with the last failure", () =>
    withAgent([answer(500, "busy")], (api, calls) =>
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Effect.flip(api.call(pending, PendingAnswer)));
        for (let tick = 0; tick < 12; tick += 1) {
          yield* TestClock.adjust("1 second");
          yield* settle;
        }
        expect(yield* Fiber.join(fiber)).toMatchObject({
          _tag: "ApiFailure",
          message: "GET /api/agent/pending -> 500 busy",
          status: 500,
        });
        expect(calls).toHaveLength(4);
      }),
    ));

  it("succeed on a later try", () =>
    withAgent([down, json(200, { requests: [] })], (api, calls) =>
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(api.call(pending, PendingAnswer));
        yield* settle;
        yield* TestClock.adjust("1500 millis");
        yield* settle;
        expect(yield* Fiber.join(fiber)).toStrictEqual({ requests: [] });
        expect(calls).toHaveLength(2);
      }),
    ));

  it.each([404, 400, 401, 409])("do not retry a %i", (status) =>
    withAgent([json(status, { error: "no" }), json(200, { requests: [] })], (api, calls) =>
      Effect.gen(function* () {
        const failure = yield* Effect.flip(api.call(pending, PendingAnswer));
        expect(failure).toMatchObject({ _tag: "ApiFailure", status });
        expect(calls).toHaveLength(1);
      }),
    ),
  );

  it("fail once, without a retry, when the answer does not match its schema", () =>
    withAgent([json(200, { requests: [{ id: 7 }] })], (api, calls) =>
      Effect.gen(function* () {
        const failure = yield* Effect.flip(api.call(pending, PendingAnswer));
        expect(failure._tag).toBe("CliFailure");
        expect(failure.message).toMatch(/^GET \/api\/agent\/pending: unexpected answer: /u);
        expect(calls).toHaveLength(1);
      }),
    ));

  it("read an empty body as {}", () =>
    withAgent([answer(200, "")], (api) =>
      Effect.gen(function* () {
        const ledger = yield* api.call({ method: "GET", path: "/api/agent/ledger" }, LedgerAnswer);
        expect(ledger).toStrictEqual({});
      }),
    ));
});

describe("feed arguments", () => {
  it.each([
    [[], USAGE],
    [["bogus"], USAGE],
    [["new"], "usage: feed new <slug> [--batch name]"],
    [["take"], USAGE],
    [["thread", "get"], USAGE],
    [["thread", "put", "t1"], USAGE],
    [["thread", "zap", "t1"], USAGE],
    [["ack", "r1"], 'usage: feed ack <id> <working|done|failed> ["summary"]'],
    [["rejections", "--status"], "usage: feed rejections [--status open|settled|all]"],
    [["settle"], 'usage: feed settle <id>... [--note "..."]'],
    [["settle", "a", "--note"], 'usage: feed settle <id>... [--note "..."]'],
  ])("%j fails with its usage line", (argv, message) =>
    run(
      Effect.gen(function* () {
        const failure = yield* Effect.flip(parseFeed(argv));
        expect(failure.message).toBe(message);
      }),
    ),
  );

  it.each([
    [["new", "idea", "--batch", "first"], { _tag: "New", batch: "first", slug: "idea" }],
    [["new", "idea"], { _tag: "New", batch: null, slug: "idea" }],
    [["ack", "r1", "done"], { _tag: "Ack", id: "r1", status: "done", summary: null }],
    [
      ["ack", "r1", "done", "reworked"],
      { _tag: "Ack", id: "r1", status: "done", summary: "reworked" },
    ],
    [["rejections"], { _tag: "Rejections", status: "open" }],
    [["settle", "a", "b"], { _tag: "Settle", ids: ["a", "b"], note: undefined }],
    [["settle", "a", "--note", "", "b"], { _tag: "Settle", ids: ["a", "b"], note: "" }],
    [["refs", "r1", "refs/a.png"], { _tag: "Refs", id: "r1", keys: ["refs/a.png"] }],
    [["ledger", "out.json"], { _tag: "Ledger", file: "out.json" }],
  ])("%j reads as a command", (argv, command) =>
    run(
      Effect.gen(function* () {
        expect(yield* parseFeed(argv)).toStrictEqual(command);
      }),
    ),
  );
});

describe("vercel build", () => {
  it.each([
    ["", "npm", ["run", "build"]],
    ["   ", "npm", ["run", "build"]],
    ["prod:abc|secret", "npx", ["convex", "deploy", "--cmd", "npm run build"]],
  ])("runs the build that fits CONVEX_DEPLOY_KEY=%j", (key, command, args) => {
    const plan = buildPlan(key);
    expect([plan.command, plan.args]).toStrictEqual([command, args]);
  });
});

describe("Neon import rows", () => {
  it("turn columns into Convex fields and fill what items and kv rows need", () => {
    const at = new Date("2026-01-02T03:04:05.000Z");
    const item = mapRow(
      "items",
      { alts: null, created: null, decided: true, item_id: "001", updated_at: at },
      42,
    );
    const kv = mapRow("kv", { k: "agent", v: null }, 42);
    expect(item).toStrictEqual({ alts: [], created: 42, itemId: "001", updatedAt: at.getTime() });
    expect(kv).toStrictEqual({ k: "agent", v: {} });
  });
});

describe("node scripts/feed.mjs", () => {
  it("prints the usage as an error and exits 1", async () => {
    const result = await runCli("feed.mjs", []);
    expect([result.code, result.stdout, result.stderr]).toStrictEqual([1, "", `feed: ${USAGE}\n`]);
  });

  it("prints each waiting request on one line in the agent's field order", async () => {
    const requests: Schema.Json = [
      {
        id: "r1",
        images: ["https://x/1.png"],
        kind: "edit",
        num: 7,
        payload: { text: "red" },
        title: null,
      },
      { id: "r2", kind: "batch", num: null, payload: { count: 5, text: "" }, title: null },
      {
        id: "r3",
        kind: "edit",
        num: null,
        payload: { text: "fix", thread: "t9", title: "Th" },
        title: null,
      },
    ];
    const result = await runCli(
      "feed.mjs",
      ["pending"],
      new Map([["GET /api/agent/pending", json(200, { requests })]]),
    );
    expect(result.stdout.split("\n")).toStrictEqual([
      '{"id":"r1","kind":"edit","piece":7,"title":"","text":"red","images":["https://x/1.png"],"planRequired":false,"card":null}',
      '{"id":"r2","kind":"batch","piece":null,"title":"","text":"","count":5,"planRequired":false,"card":null}',
      '{"id":"r3","kind":"edit","piece":"thread t9","title":"Th","text":"fix","planRequired":false,"card":null}',
      "",
    ]);
    expect(result.code).toBe(0);
  });

  it("exits 3 when take finds the request already taken", async () => {
    const result = await runCli(
      "feed.mjs",
      ["take", "r1"],
      new Map([["POST /api/agent/claim", json(200, { ok: false })]]),
    );
    expect([result.code, result.stdout]).toStrictEqual([3, "already taken or not waiting\n"]);
    expect(result.calls).toStrictEqual([{ body: '{"id":"r1"}', key: "POST /api/agent/claim" }]);
  });

  it("publishes a text draft from PIECES_DIR and reports it", async () => {
    const pieces = fs.mkdtempSync(path.join(os.tmpdir(), "feed-cli-test-"));
    try {
      fs.mkdirSync(path.join(pieces, "001-hello"));
      fs.writeFileSync(
        path.join(pieces, "001-hello", "meta.json"),
        JSON.stringify({
          caption: "hi",
          created: "2026-01-01T00:00:00.000Z",
          kind: "text",
          numbers: 3,
        }),
      );
      const routes = new Map([
        ["GET /api/agent/media-keys", json(200, { keys: [] })],
        ["POST /api/agent/items", json(200, { added: 1, ok: true, updated: 0 })],
      ]);
      const result = await runCli("feed.mjs", ["publish", "1"], routes, { PIECES_DIR: pieces });
      expect(result.stdout).toBe(
        '{"added":1,"items":1,"updated":0,"uploaded":0}\nfeed: 001-hello is in the app\n',
      );
      expect(JSON.parse(result.calls[1]?.body ?? "{}")).toMatchObject({
        items: [
          {
            caption: "hi",
            id: "001-hello",
            kind: "text",
            media: null,
            num: 1,
            numbers: 3,
            title: "",
          },
        ],
      });
    } finally {
      fs.rmSync(pieces, { force: true, recursive: true });
    }
  });
});
