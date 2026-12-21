// Minimal JSON-RPC 2.0 MCP over HTTP (no SDK). Auth is Bearer AGENT_TOKEN via the route wrapper.
import type { Backend as DB } from "./backend";
import { bad, json } from "./http";
import { isList, isRecord, isText, parseJson, record } from "./json";
import type { Json, JsonRecord } from "./json";
import {
  agentDeleteItem,
  agentItem,
  agentListItems,
  agentPatchItem,
  agentQueue,
  agentXStatus,
} from "./feed/agent-api";
import { agentListRejections, agentSettleRejections } from "./feed/rejections";
import { agentPending, agentStatus } from "./feed/requests";

const PROTOCOL = "2024-11-05";
const SERVER = { name: "swipe-feed", version: "1.0.0" };

/** Largest JSON-RPC request body accepted (one message or a whole batch). */
const MAX_BODY = 1024 * 1024;

const TOOLS = [
  {
    description:
      "List swipe-feed drafts with decision, caption, quote/retweet URL, scheduled slot and posted status. Optional filters: batch, status (undecided|pass|queued|scheduled|posting|posted|failed|edit), limit, offset.",
    inputSchema: {
      properties: {
        batch: { type: "string" },
        limit: { type: "number" },
        offset: { type: "number" },
        status: { type: "string" },
      },
      type: "object",
    },
    name: "list_items",
  },
  {
    description: "Read one item in full (fields, quote, decision, scheduled slot, request status).",
    inputSchema: {
      properties: { id: { description: "Item id", type: "string" } },
      required: ["id"],
      type: "object",
    },
    name: "get_item",
  },
  {
    description:
      "Partially update an item: caption (≤280 X-chars), alts, quote/quoteUrl (X post link), title, numbers, source, scheduled_at (ISO), or decision (pass|undo|null).",
    inputSchema: {
      properties: {
        alts: { items: { type: "string" }, type: "array" },
        caption: { type: "string" },
        decision: { description: "'pass', 'undo', or null" },
        id: { type: "string" },
        numbers: { type: "string" },
        quote: { description: "X post URL string, quote object, or null to clear" },
        quoteUrl: { type: "string" },
        scheduleAt: { type: "string" },
        scheduled_at: { description: "ISO timestamp to reschedule a queued post", type: "string" },
        source: { type: "string" },
        title: { type: "string" },
      },
      required: ["id"],
      type: "object",
    },
    name: "update_item",
  },
  {
    description: "Delete a draft or skipped item. Refuses posted or in-flight queued posts.",
    inputSchema: {
      properties: { id: { type: "string" } },
      required: ["id"],
      type: "object",
    },
    name: "delete_item",
  },
  {
    description:
      "List all queued/scheduled/posting posts in chronological order with Europe/Rome slot times and X status fields.",
    inputSchema: { properties: {}, type: "object" },
    name: "list_queue",
  },
  {
    description: "X account connection status (connected, username, dry run, media scope).",
    inputSchema: { properties: {}, type: "object" },
    name: "get_x_status",
  },
  {
    description:
      "List rejection reasons Stefan left on skipped drafts (reason text + item context). Filter by status: open (default), settled, or all.",
    inputSchema: {
      properties: {
        limit: { type: "number" },
        offset: { type: "number" },
        status: { description: "open | settled | all (default open)", type: "string" },
      },
      type: "object",
    },
    name: "list_rejections",
  },
  {
    description:
      "Mark rejection reasons settled after absorbing the feedback. Pass rejection ids and/or item ids; optional note describing what changed.",
    inputSchema: {
      properties: {
        ids: {
          description: "Rejection reason ids and/or item ids",
          items: { type: "string" },
          type: "array",
        },
        note: { description: "What the agent changed after reading the feedback", type: "string" },
      },
      required: ["ids"],
      type: "object",
    },
    name: "settle_rejections",
  },
  {
    description:
      "Edit (regeneration) and batch requests Stefan sent from the phone that are waiting for the agent, oldest first, with his guidance note and reference image URLs.",
    inputSchema: { properties: {}, type: "object" },
    name: "list_pending",
  },
  {
    description:
      "Report progress on an edit or batch request: claimed | working | done | failed (with an optional result summary). Marking an edit request done puts the card back at the top of the swipe queue.",
    inputSchema: {
      properties: {
        id: { type: "string" },
        result: { type: "string" },
        status: { description: "claimed | working | done | failed | queued", type: "string" },
      },
      required: ["id", "status"],
      type: "object",
    },
    name: "ack_request",
  },
] as const;

export const TOOL_NAMES = TOOLS.map((tool) => tool.name);

const rpcResult = <T>(id: Json | undefined, result: T) =>
  json({ id: id ?? null, jsonrpc: "2.0", result });
const rpcError = (id: Json | undefined, code: number, message: string) =>
  json({ error: { code, message }, id: id ?? null, jsonrpc: "2.0" });

/** A Response body as JSON; one that is empty or not JSON reads as `{ error: statusText }`. */
const readJsonBody = async (res: Response): Promise<Json> => {
  try {
    const body = await res.text();
    return parseJson(body);
  } catch {
    return { error: res.statusText || "failed" };
  }
};

/** The request body as JSON: an empty or `null` body is an empty object; arrays stay arrays (batches). */
const readRpcBody = async (req: Request): Promise<Json> => {
  const source = await req.text();
  if (source.length > MAX_BODY) {
    throw new Error("body too large");
  }
  try {
    return (source ? parseJson(source) : {}) ?? {};
  } catch {
    throw new Error("body is not JSON");
  }
};

/** The query string of a list tool: every filter that is set and not empty. */
const listUrl = (path: string, args: JsonRecord, keys: readonly string[]) => {
  const u = new URL(`http://local${path}`);
  for (const k of keys) {
    const value = args[k];
    if (value !== undefined && value !== null && value !== "") {
      u.searchParams.set(k, String(value));
    }
  }
  return u;
};

const toolCall = (db: DB, name: string, args: JsonRecord): Promise<Response> => {
  switch (name) {
    case "list_items": {
      return agentListItems(
        db,
        listUrl("/api/agent/items", args, ["batch", "status", "limit", "offset"]),
      );
    }
    case "get_item": {
      return agentItem(db, String(args.id ?? ""));
    }
    case "update_item": {
      const { id, ...patch } = args;
      return agentPatchItem(db, String(id ?? ""), patch);
    }
    case "delete_item": {
      return agentDeleteItem(db, String(args.id ?? ""));
    }
    case "list_queue": {
      return agentQueue(db);
    }
    case "get_x_status": {
      return agentXStatus(db);
    }
    case "list_rejections": {
      return agentListRejections(
        db,
        listUrl("/api/agent/rejections", args, ["status", "limit", "offset"]),
      );
    }
    case "settle_rejections": {
      return agentSettleRejections(db, { ids: args.ids, note: args.note });
    }
    case "list_pending": {
      return agentPending(db);
    }
    case "ack_request": {
      return agentStatus(db, { id: args.id, result: args.result, status: args.status });
    }
    default: {
      return Promise.resolve(bad(`unknown tool: ${name}`, 404));
    }
  }
};

/** What a failed tool call reports: the error's message, or its string form when it has none. */
const failureText = (cause: unknown) =>
  cause instanceof Error && cause.message ? cause.message : String(cause);

const callTool = async (db: DB, id: Json | undefined, params: JsonRecord) => {
  const name = String(params.name ?? "");
  const args = isRecord(params.arguments) ? params.arguments : params;
  if (!name) {
    return rpcError(id, -32_602, "tools/call requires params.name");
  }
  try {
    const res = await toolCall(db, name, args);
    const payload = await readJsonBody(res);
    if (!res.ok) {
      return rpcResult(id, {
        content: [{ text: JSON.stringify(payload), type: "text" }],
        isError: true,
      });
    }
    return rpcResult(id, {
      content: [{ text: JSON.stringify(payload), type: "text" }],
      structuredContent: payload,
    });
  } catch (error) {
    return rpcResult(id, {
      content: [{ text: failureText(error), type: "text" }],
      isError: true,
    });
  }
};

const handleOne = (db: DB, message: Json): Response | Promise<Response> => {
  const msg = record(message);
  const { id, method } = msg;
  if (msg.jsonrpc !== "2.0" || !isText(method)) {
    return rpcError(id, -32_600, "Invalid Request");
  }
  const params = record(msg.params);

  if (method === "initialize") {
    return rpcResult(id, {
      capabilities: { tools: {} },
      protocolVersion: PROTOCOL,
      serverInfo: SERVER,
    });
  }
  if (method === "notifications/initialized" || method === "initialized") {
    // Notification — no response body required; return empty ok for HTTP.
    return new Response(null, { status: 204 });
  }
  if (method === "ping") {
    return rpcResult(id, {});
  }
  if (method === "tools/list") {
    return rpcResult(id, { tools: TOOLS });
  }
  if (method === "tools/call") {
    return callTool(db, id, params);
  }
  return rpcError(id, -32_601, `Method not found: ${method}`);
};

/** POST /api/mcp — one JSON-RPC object or a batch array. */
export const handleMcp = async (req: Request, db: DB): Promise<Response> => {
  let body: Json;
  try {
    body = await readRpcBody(req);
  } catch (error) {
    return rpcError(
      null,
      -32_700,
      error instanceof Error && error.message ? error.message : "Parse error",
    );
  }

  if (isList(body)) {
    if (!body.length) {
      return rpcError(null, -32_600, "Empty batch");
    }
    const parts = await Promise.all(body.map((m) => handleOne(db, m || {})));
    // Batch: only include responses that have a body (skip 204 notifications).
    const out = await Promise.all(parts.filter((p) => p.status !== 204).map(readJsonBody));
    return json(out);
  }
  if (!isRecord(body)) {
    return rpcError(null, -32_600, "Invalid Request");
  }
  return handleOne(db, body);
};
