import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DB } from '@/lib/db';
import { media, requests } from '@/lib/db/schema';
import { clock, nowMs } from '@/lib/clock';
import { decide, upsertItems } from '@/lib/feed/items';
import { agentDeleteItem, agentItem, agentListItems, agentPatchItem, agentQueue } from '@/lib/feed/agent-api';
import { handleMcp } from '@/lib/mcp';
import { body, rome, testDb } from './helpers';

let db: DB;
async function addMedia(...keys: string[]) {
  for (const key of keys) await db.insert(media).values({ key, url: 'https://blob.example/' + key, contentType: 'image/png', size: 1, createdAt: new Date(nowMs()) });
}
const piece = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `p${n}`, num: n, batch: 'b1', title: `Piece ${n}`, caption: `Caption ${n}`, kind: 'still',
  aspect: 1, media: `m/p${n}.png`, version: 1,
  created: new Date(rome('2026-12-21', '09:00') + n * 60_000).toISOString(),
  ...extra,
});

beforeEach(async () => {
  clock.set(rome('2026-12-21', '10:00'));
  db = await testDb();
  await addMedia('m/p1.png', 'm/p2.png', 'm/p3.png');
  expect((await upsertItems(db, [piece(1), piece(2), piece(3)])).status).toBe(200);
});
afterEach(() => clock.reset());

describe('PATCH /api/agent/items/[id]', () => {
  it('updates caption and quote link on a draft', async () => {
    const r = await body(await agentPatchItem(db, 'p1', {
      caption: 'Rewritten caption for X',
      quoteUrl: 'https://twitter.com/EffectTS_/status/1234567890123456789?s=20',
      title: 'New title',
      numbers: 'notes here',
      source: 'agent',
      alts: ['Alt A', 'Alt B'],
    }));
    expect(r.ok).toBe(true);
    expect(r.item).toMatchObject({
      id: 'p1',
      caption: 'Rewritten caption for X',
      title: 'New title',
      numbers: 'notes here',
      source: 'agent',
      alts: ['Alt A', 'Alt B'],
      quote: { url: 'https://x.com/EffectTS_/status/1234567890123456789', handle: '', name: '', text: '' },
    });
    const got = await body(await agentItem(db, 'p1'));
    expect(got.item.quote.url).toBe('https://x.com/EffectTS_/status/1234567890123456789');
  });

  it('refuses captions over the X length limit and bad quote URLs', async () => {
    const over = await body(await agentPatchItem(db, 'p1', { caption: '🚀'.repeat(141) }));
    expect(over.status).toBe(400); expect(over.error).toMatch(/over 280/);
    const badQ = await body(await agentPatchItem(db, 'p1', { quoteUrl: 'https://example.com/not-x' }));
    expect(badQ.status).toBe(400); expect(badQ.error).toMatch(/X post link/);
  });

  it('clears a quote with null and syncs caption onto a queued post payload', async () => {
    await agentPatchItem(db, 'p1', { quoteUrl: 'https://x.com/a/status/1' });
    await decide(db, { id: 'p1', action: 'post', caption: 'going out', when: 'auto' });
    const r = await body(await agentPatchItem(db, 'p1', { caption: 'updated while queued', quote: null }));
    expect(r.ok).toBe(true);
    expect(r.item.caption).toBe('updated while queued');
    expect(r.item.quote).toBeNull();
    const [req] = await db.select().from(requests);
    expect(req.payload).toMatchObject({ caption: 'updated while queued' });
    expect(req.payload).not.toHaveProperty('quoteUrl');
  });

  it('reschedules a queued post via scheduled_at', async () => {
    await decide(db, { id: 'p1', action: 'post', caption: 'a', when: 'auto' });
    const at = new Date(rome('2026-12-22', '17:30')).toISOString();
    const r = await body(await agentPatchItem(db, 'p1', { scheduled_at: at }));
    expect(r.ok).toBe(true);
    expect(r.item.scheduledAt).toBe(at);
    expect(r.item.scheduledAtLocal).toContain('2026-12-22');
    expect(r.item.scheduledAtLocal).toContain('17:30');
    expect(r.item.request.scheduleMode).toBe('at');
  });

  it('lists and filters items; deletes a draft', async () => {
    await decide(db, { id: 'p2', action: 'pass' });
    const all = await body(await agentListItems(db, new URL('http://x/api/agent/items?batch=b1')));
    expect(all.items.length).toBe(3);
    const skipped = await body(await agentListItems(db, new URL('http://x/api/agent/items?status=pass')));
    expect(skipped.items.map((i: { id: string }) => i.id)).toEqual(['p2']);
    expect((await body(await agentDeleteItem(db, 'p3'))).deleted).toBe('p3');
    expect((await body(await agentItem(db, 'p3'))).status).toBe(404);
  });
});

describe('GET /api/agent/queue', () => {
  it('returns chronological slots in Europe/Rome', async () => {
    await decide(db, { id: 'p1', action: 'post', caption: 'a', when: 'auto' });
    await decide(db, { id: 'p2', action: 'post', caption: 'b', when: 'auto' });
    const q = await body(await agentQueue(db));
    expect(q.timeZone).toBe('Europe/Rome');
    expect(q.queue).toHaveLength(2);
    expect(q.queue[0].runAtLocal).toMatch(/2026-12-21 15:00 Europe\/Rome/);
    expect(q.queue[1].runAtLocal).toMatch(/2026-12-21 17:30 Europe\/Rome/);
    expect(q.queue.map((x: { caption: string }) => x.caption)).toEqual(['a', 'b']);
  });
});

describe('POST /api/mcp', () => {
  const rpc = async (method: string, params?: Record<string, unknown>, id: number | string = 1) =>
    body(await handleMcp(new Request('http://x/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    }), db));

  it('initialize and tools/list', async () => {
    const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    expect(init.result.serverInfo.name).toBe('swipe-feed');
    expect(init.result.capabilities.tools).toEqual({});
    const list = await rpc('tools/list', {}, 2);
    const names = list.result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(['list_items', 'get_item', 'update_item', 'delete_item', 'list_queue', 'get_x_status', 'list_rejections', 'settle_rejections']);
  });

  it('tools/call update_item and list_queue', async () => {
    const upd = await rpc('tools/call', {
      name: 'update_item',
      arguments: {
        id: 'p1',
        caption: 'MCP caption',
        quoteUrl: 'https://x.com/foo/status/99',
      },
    });
    expect(upd.result.isError).toBeFalsy();
    const payload = JSON.parse(upd.result.content[0].text);
    expect(payload.item.caption).toBe('MCP caption');
    expect(payload.item.quote.url).toBe('https://x.com/foo/status/99');

    await decide(db, { id: 'p1', action: 'post', caption: 'MCP caption', when: 'auto' });
    await decide(db, { id: 'p2', action: 'post', caption: 'second', when: 'auto' });

    const q = await rpc('tools/call', { name: 'list_queue', arguments: {} }, 9);
    const queue = JSON.parse(q.result.content[0].text);
    expect(queue.queue).toHaveLength(2);
    expect(queue.queue[0].runAtLocal).toContain('15:00');
    expect(queue.structuredContent || true).toBeTruthy();
    expect(q.result.structuredContent.queue[0].caption).toBe('MCP caption');
  });

  it('tools/call surfaces validation errors without failing the RPC envelope', async () => {
    const r = await rpc('tools/call', { name: 'update_item', arguments: { id: 'p1', quoteUrl: 'nope' } });
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toMatch(/X post link/);
  });
});
