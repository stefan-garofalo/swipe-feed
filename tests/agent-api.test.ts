import type { Json } from "@convex/lib/json";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  deleteItem,
  getItem,
  listItems,
  patchItem,
  queue,
} from "@/server/features/agent/operations";
import { getItemRoute, listItemsRoute, webhooksRoute } from "@/server/features/agent/routes";
import { decide, upsert } from "@/server/features/feed/operations";
import { handleMcp } from "@/server/features/mcp/operations";
import { mcpInfoRoute, mcpRoute } from "@/server/features/mcp/routes";
import { testApp } from "./support/app";
import type { TestApp, TestConvex } from "./support/app";
import { addMedia as storeMedia, clock, rome, rows } from "./support/convex";
import { agentRequest, read, refusal, request, runFeed } from "./support/feed";
import { must } from "./support/publish";

let app: TestApp;
let t: TestConvex;
let run: ReturnType<typeof runFeed>;
let refused: ReturnType<typeof refusal>;
const addMedia = (...keys: string[]) => storeMedia(t, ...keys);
const piece = (n: number) => ({
  aspect: 1,
  batch: "b1",
  caption: `Caption ${n}`,
  created: new Date(rome("2026-12-21", "09:00") + n * 60_000).toISOString(),
  id: `p${n}`,
  kind: "still",
  media: `m/p${n}.png`,
  num: n,
  title: `Piece ${n}`,
  version: 1,
});

const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Json));
const ToolResult = Schema.Struct({
  content: Schema.Array(Schema.Struct({ text: Schema.String, type: Schema.String })),
  isError: Schema.optionalKey(Schema.Boolean),
  structuredContent: Schema.optionalKey(Schema.Json),
});
const decodeTool = Schema.decodeUnknownSync(Schema.Struct({ result: ToolResult }));
const decodeTools = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
  }),
);

const decodeQueue = Schema.decodeUnknownSync(
  Schema.Struct({
    queue: Schema.Array(Schema.Struct({ caption: Schema.String, runAtLocal: Schema.String })),
  }),
);

const mcpPost = (body: string) =>
  agentRequest("/api/mcp", { body, headers: { "content-type": "application/json" } });

/** One JSON-RPC call to POST /api/mcp: its answer's JSON body. */
const rpc = async (method: string, params?: Json, id: number | string = 1) => {
  const answered = await read(
    await run(handleMcp(mcpPost(JSON.stringify({ id, jsonrpc: "2.0", method, params })))),
  );
  return answered.body;
};

/** A tools/call: the tool result, and its text read back as JSON when it is JSON. */
const callTool = async (name: string, args: Json) => {
  const { result } = decodeTool(await rpc("tools/call", { arguments: args, name }));
  const text = result.content[0]?.text ?? "";
  return { result, text };
};

const updateViaMcp = () =>
  callTool("update_item", {
    caption: "MCP caption",
    id: "p1",
    quoteUrl: "https://x.com/foo/status/99",
  });

describe("agent API", () => {
  beforeEach(async () => {
    clock.set(rome("2026-12-21", "10:00"));
    app = testApp();
    ({ t } = app);
    run = runFeed(app);
    refused = refusal(app);
    await addMedia("m/p1.png", "m/p2.png", "m/p3.png");
    await run(upsert([piece(1), piece(2), piece(3)]));
  });
  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
  });

  describe("PATCH /api/agent/items/[id]", () => {
    it("updates caption and quote link on a draft", async () => {
      const r = await run(
        patchItem("p1", {
          alts: ["Alt A", "Alt B"],
          caption: "Rewritten caption for X",
          numbers: "notes here",
          quoteUrl: "https://twitter.com/EffectTS_/status/1234567890123456789?s=20",
          source: "agent",
          title: "New title",
        }),
      );
      expect(r.ok).toBeTruthy();
      expect(r.item).toMatchObject({
        alts: ["Alt A", "Alt B"],
        caption: "Rewritten caption for X",
        id: "p1",
        numbers: "notes here",
        quote: {
          handle: "",
          name: "",
          text: "",
          url: "https://x.com/EffectTS_/status/1234567890123456789",
        },
        source: "agent",
        title: "New title",
      });
      const got = await run(getItem("p1"));
      expect(got.item.quote?.url).toBe("https://x.com/EffectTS_/status/1234567890123456789");
    });

    it("refuses captions over the X length limit and bad quote URLs", async () => {
      const over = await refused(patchItem("p1", { caption: "🚀".repeat(141) }));
      expect(over.status).toBe(400);
      expect(over.error).toMatch(/over 280/u);
      const badQ = await refused(patchItem("p1", { quoteUrl: "https://example.com/not-x" }));
      expect(badQ.status).toBe(400);
      expect(badQ.error).toMatch(/X post link/u);
    });

    it("clears a quote with null and syncs caption onto a queued post payload", async () => {
      await run(patchItem("p1", { quoteUrl: "https://x.com/a/status/1" }));
      await run(decide({ action: "post", caption: "going out", id: "p1", when: "auto" }));
      const r = await run(patchItem("p1", { caption: "updated while queued", quote: null }));
      expect(r.ok).toBeTruthy();
      expect(r.item).toMatchObject({ caption: "updated while queued", quote: null });
      const [req] = await rows(t, "requests");
      expect(req?.payload).toMatchObject({ caption: "updated while queued" });
      expect(req?.payload).not.toHaveProperty("quoteUrl");
    });

    it("reschedules a queued post via scheduled_at", async () => {
      await run(decide({ action: "post", caption: "a", id: "p1", when: "auto" }));
      const at = new Date(rome("2026-12-22", "17:30")).toISOString();
      const r = await run(patchItem("p1", { scheduled_at: at }));
      expect(r.ok).toBeTruthy();
      expect(r.item).toMatchObject({ request: { scheduleMode: "at" }, scheduledAt: at });
      const local = must(r.item, "patch answered no item").scheduledAtLocal;
      expect(local).toContain("2026-12-22");
      expect(local).toContain("17:30");
    });

    it("lists and filters items; deletes a draft", async () => {
      await run(decide({ action: "pass", id: "p2" }));
      const all = await run(listItems({ batch: "b1" }));
      expect(all.items).toHaveLength(3);
      const skipped = await run(listItems({ status: "pass" }));
      expect(skipped.items.map((i) => i.id)).toStrictEqual(["p2"]);
      const deleted = await run(deleteItem("p3"));
      expect(deleted.deleted).toBe("p3");
      const gone = await refused(getItem("p3"));
      expect(gone.status).toBe(404);
    });

    it("refuses delete while a quote post awaits the owner", async () => {
      await run(
        decide({
          action: "post",
          caption: "quote me",
          id: "p1",
          quoteUrl: "https://x.com/EffectTS_/status/1868000000000000001",
          when: "now",
        }),
      );
      await t.run(async (ctx) => {
        const decision = await ctx.db
          .query("decisions")
          .withIndex("byItem", (q) => q.eq("itemId", "p1"))
          .unique();
        const requestId = decision?.requestId;
        if (decision === null || requestId === undefined || requestId === null) {
          throw new Error("missing decision");
        }
        const row = await ctx.db
          .query("requests")
          .withIndex("byId", (q) => q.eq("id", requestId))
          .unique();
        if (row === null) {
          throw new Error("missing request");
        }
        await ctx.db.patch(row._id, { status: "awaiting_owner" });
        await ctx.db.patch(decision._id, { status: "awaiting_owner" });
      });
      const blocked = await refused(deleteItem("p1"));
      expect(blocked.status).toBe(409);
    });

    it("marks a failed quote as posted with tweetUrl (no hand-off)", async () => {
      await run(
        decide({
          action: "post",
          caption: "orthogonality",
          id: "p1",
          quoteUrl: "https://x.com/EffectTS_/status/1868000000000000001",
          when: "now",
        }),
      );
      await t.run(async (ctx) => {
        const decision = await ctx.db
          .query("decisions")
          .withIndex("byItem", (q) => q.eq("itemId", "p1"))
          .unique();
        const requestId = decision?.requestId;
        if (decision === null || requestId === undefined || requestId === null) {
          throw new Error("missing decision");
        }
        const row = await ctx.db
          .query("requests")
          .withIndex("byId", (q) => q.eq("id", requestId))
          .unique();
        if (row === null) {
          throw new Error("missing request");
        }
        await ctx.db.patch(row._id, {
          result: "You can only reply to or quote posts where you are mentioned or are the author.",
          status: "failed",
        });
        await ctx.db.patch(decision._id, { status: "failed" });
      });
      const missing = await refused(patchItem("p1", { decision: "posted" }));
      expect(missing.status).toBe(400);
      const r = await run(
        patchItem("p1", {
          decision: "posted",
          tweetUrl: "x.com/stefangarofalo/status/2135393022338855171",
        }),
      );
      expect(r.ok).toBeTruthy();
      expect(r.item).toMatchObject({
        decision: {
          status: "posted",
          tweetUrl: "https://x.com/stefangarofalo/status/2135393022338855171",
        },
        status: "posted",
        tweetUrl: "https://x.com/stefangarofalo/status/2135393022338855171",
      });
    });

    it("the routes read filters from the query string and the id from the path", async () => {
      await run(decide({ action: "pass", id: "p2" }));
      const listed = await read(
        await run(listItemsRoute(agentRequest("/api/agent/items?status=pass&batch="), {})),
      );
      expect(listed).toMatchObject({ body: { items: [{ id: "p2" }] }, status: 200 });
      const one = await read(
        await run(getItemRoute(agentRequest("/api/agent/items/p1"), { id: "p%31" })),
      );
      expect(one).toMatchObject({ body: { item: { id: "p1" } }, status: 200 });
      const anonymous = await read(await run(listItemsRoute(request("/api/agent/items"), {})));
      expect(anonymous).toStrictEqual({ body: { error: "agent token required" }, status: 401 });
    });
  });

  describe("GET /api/agent/queue", () => {
    it("returns chronological slots in Europe/Rome", async () => {
      await run(decide({ action: "post", caption: "a", id: "p1", when: "auto" }));
      await run(decide({ action: "post", caption: "b", id: "p2", when: "auto" }));
      const q = await run(queue);
      expect(q.timeZone).toBe("Europe/Rome");
      expect(q.queue).toHaveLength(2);
      expect(q.queue[0]?.runAtLocal).toMatch(/2026-12-21 15:00 Europe\/Rome/u);
      expect(q.queue[1]?.runAtLocal).toMatch(/2026-12-21 17:30 Europe\/Rome/u);
      expect(q.queue.map((x) => x.caption)).toStrictEqual(["a", "b"]);
    });
  });

  describe("GET /api/agent/webhooks", () => {
    it("lists signed deliveries newest first, 50 by default", async () => {
      await run(decide({ action: "pass", id: "p1", reason: "weak hook" }));
      const listed = await read(
        await run(webhooksRoute(agentRequest("/api/agent/webhooks?limit=0"), {})),
      );
      expect(listed.status).toBe(200);
      expect(listed.body).toMatchObject({ deliveries: [{ event: "piece_rejected" }] });
    });
  });

  describe("POST /api/mcp", () => {
    it("initialize and tools/list", async () => {
      const init = await rpc("initialize", {
        capabilities: {},
        clientInfo: { name: "test", version: "0" },
        protocolVersion: "2024-11-05",
      });
      expect(init).toMatchObject({
        id: 1,
        jsonrpc: "2.0",
        result: { capabilities: { tools: {} }, serverInfo: { name: "swipe-feed" } },
      });
      const list = decodeTools(await rpc("tools/list", {}, 2));
      expect(list.result.tools.map((tool) => tool.name)).toStrictEqual([
        "list_items",
        "get_item",
        "update_item",
        "delete_item",
        "list_queue",
        "get_x_status",
        "list_rejections",
        "settle_rejections",
        "list_pending",
        "ack_request",
      ]);
    });

    it("tools/call update_item", async () => {
      const upd = await updateViaMcp();
      expect(upd.result.isError).toBeUndefined();
      expect(decodeJson(upd.text)).toMatchObject({
        item: { caption: "MCP caption", quote: { url: "https://x.com/foo/status/99" } },
      });
    });

    it("tools/call list_queue after update_item", async () => {
      await updateViaMcp();
      await run(decide({ action: "post", caption: "MCP caption", id: "p1", when: "auto" }));
      await run(decide({ action: "post", caption: "second", id: "p2", when: "auto" }));

      const q = await callTool("list_queue", {});
      const queued = decodeQueue(decodeJson(q.text));
      expect(queued.queue).toHaveLength(2);
      expect(queued.queue[0]?.runAtLocal).toContain("15:00");
      expect(decodeQueue(q.result.structuredContent).queue[0]?.caption).toBe("MCP caption");
    });

    it("tools/call surfaces validation errors without failing the RPC envelope", async () => {
      const r = await callTool("update_item", { id: "p1", quoteUrl: "nope" });
      expect(r.result.isError).toBeTruthy();
      expect(r.text).toMatch(/X post link/u);
      const unknown = await callTool("make_coffee", {});
      expect(decodeJson(unknown.text)).toStrictEqual({ error: "unknown tool: make_coffee" });
    });

    it("answers batches without notifications, and malformed messages with JSON-RPC errors", async () => {
      const batch = await read(
        await run(
          handleMcp(
            mcpPost(
              JSON.stringify([
                { id: 1, jsonrpc: "2.0", method: "ping" },
                { jsonrpc: "2.0", method: "notifications/initialized" },
                { id: 2, jsonrpc: "1.0", method: "ping" },
                { id: 3, jsonrpc: "2.0", method: "nope" },
              ]),
            ),
          ),
        ),
      );
      expect(batch.body).toStrictEqual([
        { id: 1, jsonrpc: "2.0", result: {} },
        { error: { code: -32_600, message: "Invalid Request" }, id: 2, jsonrpc: "2.0" },
        { error: { code: -32_601, message: "Method not found: nope" }, id: 3, jsonrpc: "2.0" },
      ]);
      const notification = await run(
        handleMcp(mcpPost(JSON.stringify({ jsonrpc: "2.0", method: "initialized" }))),
      );
      expect(notification.status).toBe(204);
      const broken = await read(await run(handleMcp(mcpPost("{nope"))));
      expect(broken.body).toStrictEqual({
        error: { code: -32_700, message: "body is not JSON" },
        id: null,
        jsonrpc: "2.0",
      });
      const empty = await read(await run(handleMcp(mcpPost("[]"))));
      expect(empty.body).toMatchObject({ error: { code: -32_600, message: "Empty batch" } });
    });

    it("needs the agent token, and describes itself on GET", async () => {
      const anonymous = await read(await run(mcpRoute(request("/api/mcp", { body: "{}" }), {})));
      expect(anonymous).toStrictEqual({ body: { error: "agent token required" }, status: 401 });
      const info = await read(await run(mcpInfoRoute(agentRequest("/api/mcp"), {})));
      expect(info).toMatchObject({
        body: { name: "swipe-feed", protocolVersion: "2024-11-05", transport: "streamable-http" },
        status: 200,
      });
      const ack = await callTool("ack_request", { id: "nope", status: "done" });
      expect(must(ack.result.isError, "ack of an unknown request is an error")).toBeTruthy();
    });
  });
});
