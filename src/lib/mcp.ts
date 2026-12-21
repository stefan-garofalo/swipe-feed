// Minimal JSON-RPC 2.0 MCP over HTTP (no SDK). Auth is Bearer AGENT_TOKEN via the route wrapper.
import type { DB } from './db';
import { bad, json, readBody } from './http';
import {
  agentDeleteItem, agentItem, agentListItems, agentPatchItem, agentQueue, agentXStatus, type AgentPatch,
} from './feed/agent-api';
import { agentListRejections, agentSettleRejections } from './feed/rejections';

const PROTOCOL = '2024-11-05';
const SERVER = { name: 'swipe-feed', version: '1.0.0' };

type RpcId = string | number | null;
type RpcReq = { jsonrpc?: string; id?: RpcId; method?: string; params?: Record<string, unknown> };

const TOOLS = [
  {
    name: 'list_items',
    description: 'List swipe-feed drafts with decision, caption, quote/retweet URL, scheduled slot and posted status. Optional filters: batch, status (undecided|pass|queued|scheduled|posting|posted|failed|edit), limit, offset.',
    inputSchema: {
      type: 'object',
      properties: {
        batch: { type: 'string' },
        status: { type: 'string' },
        limit: { type: 'number' },
        offset: { type: 'number' },
      },
    },
  },
  {
    name: 'get_item',
    description: 'Read one item in full (fields, quote, decision, scheduled slot, request status).',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', description: 'Item id' } },
    },
  },
  {
    name: 'update_item',
    description: 'Partially update an item: caption (≤280 X-chars), alts, quote/quoteUrl (X post link), title, numbers, source, scheduled_at (ISO), or decision (pass|undo|null).',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        caption: { type: 'string' },
        alts: { type: 'array', items: { type: 'string' } },
        quote: { description: 'X post URL string, quote object, or null to clear' },
        quoteUrl: { type: 'string' },
        title: { type: 'string' },
        numbers: { type: 'string' },
        source: { type: 'string' },
        scheduled_at: { type: 'string', description: 'ISO timestamp to reschedule a queued post' },
        scheduleAt: { type: 'string' },
        decision: { description: "'pass', 'undo', or null" },
      },
    },
  },
  {
    name: 'delete_item',
    description: 'Delete a draft or skipped item. Refuses posted or in-flight queued posts.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string' } },
    },
  },
  {
    name: 'list_queue',
    description: 'List all queued/scheduled/posting posts in chronological order with Europe/Rome slot times and X status fields.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_x_status',
    description: 'X account connection status (connected, username, dry run, media scope).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_rejections',
    description: 'List rejection reasons Stefan left on skipped drafts (reason text + item context). Filter by status: open (default), settled, or all.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'open | settled | all (default open)' },
        limit: { type: 'number' },
        offset: { type: 'number' },
      },
    },
  },
  {
    name: 'settle_rejections',
    description: 'Mark rejection reasons settled after absorbing the feedback. Pass rejection ids and/or item ids; optional note describing what changed.',
    inputSchema: {
      type: 'object',
      required: ['ids'],
      properties: {
        ids: { type: 'array', items: { type: 'string' }, description: 'Rejection reason ids and/or item ids' },
        note: { type: 'string', description: 'What the agent changed after reading the feedback' },
      },
    },
  },
] as const;

function rpcResult(id: RpcId | undefined, result: unknown) {
  return json({ jsonrpc: '2.0', id: id ?? null, result });
}
function rpcError(id: RpcId | undefined, code: number, message: string, data?: unknown) {
  return json({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data !== undefined ? { data } : {}) } });
}

async function readJsonBody(res: Response): Promise<unknown> {
  try { return await res.json(); } catch { return { error: res.statusText || 'failed' }; }
}

async function toolCall(db: DB, name: string, args: Record<string, unknown>) {
  switch (name) {
    case 'list_items': {
      const u = new URL('http://local/api/agent/items');
      for (const k of ['batch', 'status', 'limit', 'offset'] as const) {
        if (args[k] != null && args[k] !== '') u.searchParams.set(k, String(args[k]));
      }
      return agentListItems(db, u);
    }
    case 'get_item':
      return agentItem(db, String(args.id ?? ''));
    case 'update_item': {
      const id = String(args.id ?? '');
      const patch: AgentPatch = { ...args };
      delete (patch as Record<string, unknown>).id;
      return agentPatchItem(db, id, patch);
    }
    case 'delete_item':
      return agentDeleteItem(db, String(args.id ?? ''));
    case 'list_queue':
      return agentQueue(db);
    case 'get_x_status':
      return agentXStatus(db);
    case 'list_rejections': {
      const u = new URL('http://local/api/agent/rejections');
      for (const k of ['status', 'limit', 'offset'] as const) {
        if (args[k] != null && args[k] !== '') u.searchParams.set(k, String(args[k]));
      }
      return agentListRejections(db, u);
    }
    case 'settle_rejections':
      return agentSettleRejections(db, { ids: args.ids, note: args.note });
    default:
      return bad(`unknown tool: ${name}`, 404);
  }
}

async function handleOne(db: DB, msg: RpcReq): Promise<Response> {
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(msg.id, -32600, 'Invalid Request');
  }
  const id = msg.id, method = msg.method, params = (msg.params || {}) as Record<string, unknown>;

  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: PROTOCOL,
      capabilities: { tools: {} },
      serverInfo: SERVER,
    });
  }
  if (method === 'notifications/initialized' || method === 'initialized') {
    // Notification — no response body required; return empty ok for HTTP.
    return new Response(null, { status: 204 });
  }
  if (method === 'ping') return rpcResult(id, {});
  if (method === 'tools/list') return rpcResult(id, { tools: TOOLS });

  if (method === 'tools/call') {
    const name = String(params.name ?? '');
    const args = (params.arguments && typeof params.arguments === 'object'
      ? params.arguments : params) as Record<string, unknown>;
    if (!name) return rpcError(id, -32602, 'tools/call requires params.name');
    try {
      const res = await toolCall(db, name, args);
      const payload = await readJsonBody(res);
      if (!res.ok) {
        return rpcResult(id, {
          content: [{ type: 'text', text: JSON.stringify(payload) }],
          isError: true,
        });
      }
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        structuredContent: payload,
      });
    } catch (e) {
      return rpcResult(id, {
        content: [{ type: 'text', text: (e as Error).message || String(e) }],
        isError: true,
      });
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
}

/** POST /api/mcp — one JSON-RPC object or a batch array. */
export async function handleMcp(req: Request, db: DB): Promise<Response> {
  let body: unknown;
  try { body = await readBody(req, 1024 * 1024); }
  catch (e) { return rpcError(null, -32700, (e as Error).message || 'Parse error'); }

  if (Array.isArray(body)) {
    if (!body.length) return rpcError(null, -32600, 'Empty batch');
    const parts = await Promise.all(body.map(m => handleOne(db, (m || {}) as RpcReq)));
    // Batch: only include responses that have a body (skip 204 notifications).
    const out: unknown[] = [];
    for (const p of parts) {
      if (p.status === 204) continue;
      out.push(await readJsonBody(p));
    }
    return json(out);
  }
  if (!body || typeof body !== 'object') return rpcError(null, -32600, 'Invalid Request');
  return handleOne(db, body as RpcReq);
}
