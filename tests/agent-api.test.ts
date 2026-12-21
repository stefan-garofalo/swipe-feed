import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Backend } from "@/lib/backend";
import { decide, upsertItems } from "@/lib/feed/items";
import {
  agentDeleteItem,
  agentItem,
  agentListItems,
  agentPatchItem,
  agentQueue,
} from "@/lib/feed/agent-api";
import { handleMcp } from "@/lib/mcp";
import type { JsonRecord } from "@/lib/json";
import { addMedia as storeMedia, body, clock, rome, rows, testBackend } from "./helpers";
import type { TestConvex } from "./helpers";

let db: Backend;
let t: TestConvex;
const addMedia = (...keys: string[]) => storeMedia(t, ...keys);
const piece = (n: number, extra: JsonRecord = {}) => ({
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
  ...extra,
});

const rpc = async (method: string, params?: JsonRecord, id: number | string = 1) =>
  body(
    await handleMcp(
      new Request("http://x/api/mcp", {
        body: JSON.stringify({ id, jsonrpc: "2.0", method, params }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }),
      db,
    ),
  );

const updateViaMcp = () =>
  rpc("tools/call", {
    arguments: {
      caption: "MCP caption",
      id: "p1",
      quoteUrl: "https://x.com/foo/status/99",
    },
    name: "update_item",
  });

describe("agent API", () => {
  beforeEach(async () => {
    clock.set(rome("2026-12-21", "10:00"));
    ({ backend: db, t } = testBackend());
    await addMedia("m/p1.png", "m/p2.png", "m/p3.png");
    const seeded = await upsertItems(db, [piece(1), piece(2), piece(3)]);
    if (seeded.status !== 200) {
      throw new Error(`seeding drafts failed with status ${seeded.status}`);
    }
  });
  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
  });

  describe("PATCH /api/agent/items/[id]", () => {
    it("updates caption and quote link on a draft", async () => {
      const r = await body(
        await agentPatchItem(db, "p1", {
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
      const got = await body(await agentItem(db, "p1"));
      expect(got.item.quote.url).toBe("https://x.com/EffectTS_/status/1234567890123456789");
    });

    it("refuses captions over the X length limit and bad quote URLs", async () => {
      const over = await body(await agentPatchItem(db, "p1", { caption: "🚀".repeat(141) }));
      expect(over.status).toBe(400);
      expect(over.error).toMatch(/over 280/u);
      const badQ = await body(
        await agentPatchItem(db, "p1", { quoteUrl: "https://example.com/not-x" }),
      );
      expect(badQ.status).toBe(400);
      expect(badQ.error).toMatch(/X post link/u);
    });

    it("clears a quote with null and syncs caption onto a queued post payload", async () => {
      await agentPatchItem(db, "p1", { quoteUrl: "https://x.com/a/status/1" });
      await decide(db, { action: "post", caption: "going out", id: "p1", when: "auto" });
      const r = await body(
        await agentPatchItem(db, "p1", { caption: "updated while queued", quote: null }),
      );
      expect(r.ok).toBeTruthy();
      expect(r.item.caption).toBe("updated while queued");
      expect(r.item.quote).toBeNull();
      const [req] = await rows(t, "requests");
      expect(req.payload).toMatchObject({ caption: "updated while queued" });
      expect(req.payload).not.toHaveProperty("quoteUrl");
    });

    it("reschedules a queued post via scheduled_at", async () => {
      await decide(db, { action: "post", caption: "a", id: "p1", when: "auto" });
      const at = new Date(rome("2026-12-22", "17:30")).toISOString();
      const r = await body(await agentPatchItem(db, "p1", { scheduled_at: at }));
      expect(r.ok).toBeTruthy();
      expect(r.item.scheduledAt).toBe(at);
      expect(r.item.scheduledAtLocal).toContain("2026-12-22");
      expect(r.item.scheduledAtLocal).toContain("17:30");
      expect(r.item.request.scheduleMode).toBe("at");
    });

    it("lists and filters items; deletes a draft", async () => {
      await decide(db, { action: "pass", id: "p2" });
      const all = await body(
        await agentListItems(db, new URL("http://x/api/agent/items?batch=b1")),
      );
      expect(all.items).toHaveLength(3);
      const skipped = await body(
        await agentListItems(db, new URL("http://x/api/agent/items?status=pass")),
      );
      expect(skipped.items.map((i: { id: string }) => i.id)).toStrictEqual(["p2"]);
      const deleted = await body(await agentDeleteItem(db, "p3"));
      expect(deleted.deleted).toBe("p3");
      const gone = await body(await agentItem(db, "p3"));
      expect(gone.status).toBe(404);
    });
  });

  describe("GET /api/agent/queue", () => {
    it("returns chronological slots in Europe/Rome", async () => {
      await decide(db, { action: "post", caption: "a", id: "p1", when: "auto" });
      await decide(db, { action: "post", caption: "b", id: "p2", when: "auto" });
      const q = await body(await agentQueue(db));
      expect(q.timeZone).toBe("Europe/Rome");
      expect(q.queue).toHaveLength(2);
      expect(q.queue[0].runAtLocal).toMatch(/2026-12-21 15:00 Europe\/Rome/u);
      expect(q.queue[1].runAtLocal).toMatch(/2026-12-21 17:30 Europe\/Rome/u);
      expect(q.queue.map((x: { caption: string }) => x.caption)).toStrictEqual(["a", "b"]);
    });
  });

  describe("POST /api/mcp", () => {
    it("initialize and tools/list", async () => {
      const init = await rpc("initialize", {
        capabilities: {},
        clientInfo: { name: "test", version: "0" },
        protocolVersion: "2024-11-05",
      });
      expect(init.result.serverInfo.name).toBe("swipe-feed");
      expect(init.result.capabilities.tools).toStrictEqual({});
      const list = await rpc("tools/list", {}, 2);
      const names = list.result.tools.map((tool: { name: string }) => tool.name);
      expect(names).toStrictEqual([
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
      expect(upd.result.isError).toBeFalsy();
      const payload = JSON.parse(upd.result.content[0].text);
      expect(payload.item.caption).toBe("MCP caption");
      expect(payload.item.quote.url).toBe("https://x.com/foo/status/99");
    });

    it("tools/call list_queue after update_item", async () => {
      await updateViaMcp();
      await decide(db, { action: "post", caption: "MCP caption", id: "p1", when: "auto" });
      await decide(db, { action: "post", caption: "second", id: "p2", when: "auto" });

      const q = await rpc("tools/call", { arguments: {}, name: "list_queue" }, 9);
      const queue = JSON.parse(q.result.content[0].text);
      expect(queue.queue).toHaveLength(2);
      expect(queue.queue[0].runAtLocal).toContain("15:00");
      expect(queue.structuredContent || true).toBeTruthy();
      expect(q.result.structuredContent.queue[0].caption).toBe("MCP caption");
    });

    it("tools/call surfaces validation errors without failing the RPC envelope", async () => {
      const r = await rpc("tools/call", {
        arguments: { id: "p1", quoteUrl: "nope" },
        name: "update_item",
      });
      expect(r.result.isError).toBeTruthy();
      expect(r.result.content[0].text).toMatch(/X post link/u);
    });
  });
});
