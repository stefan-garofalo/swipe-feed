import { beforeEach, describe, expect, it } from 'vitest';
import type { DB } from '@/lib/db';
import { media } from '@/lib/db/schema';
import { nowMs } from '@/lib/clock';
import { decide, restore, skipped, upsertItems } from '@/lib/feed/items';
import { agentListRejections, agentSettleRejections, saveRejection } from '@/lib/feed/rejections';
import { body, testDb } from './helpers';

let db: DB;
async function addMedia(...keys: string[]) {
  for (const key of keys) await db.insert(media).values({ key, url: 'https://blob.example/' + key, contentType: 'image/png', size: 1, createdAt: new Date(nowMs()) });
}
const piece = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `p${n}`, num: n, batch: 'b1', title: `T${n}`, caption: `caption ${n}`, alts: [`alt ${n}`],
  numbers: `n${n}`, source: `src${n}`, kind: 'still', aspect: 1, media: `m/p${n}.png`, version: 1, ...extra,
});

beforeEach(async () => {
  db = await testDb();
  await addMedia('m/p1.png', 'm/p2.png', 'm/p3.png');
  expect((await upsertItems(db, [piece(1), piece(2), piece(3)])).status).toBe(200);
});

describe('rejection reasons', () => {
  it('saves an open reason on a skipped item', async () => {
    await decide(db, { id: 'p1', action: 'pass' });
    const r = await body(await saveRejection(db, { itemId: 'p1', reason: 'caption too salesy' }));
    expect(r.status).toBe(200);
    expect(r.ok).toBe(true);
    expect(r.rejection).toMatchObject({ itemId: 'p1', reason: 'caption too salesy', status: 'open' });
    expect(r.rejection.id).toBeTruthy();
    expect(r.rejection.settledAt).toBeNull();
  });

  it('accepts optional reason on decide pass', async () => {
    const r = await body(await decide(db, { id: 'p2', action: 'pass', reason: 'visual is muddy' }));
    expect(r.ok).toBe(true);
    expect(r.rejection.status).toBe('open');
    expect(r.rejection.reason).toBe('visual is muddy');
  });

  it('lists open rejections with item context for the agent', async () => {
    await decide(db, { id: 'p1', action: 'pass', reason: 'weak hook' });
    await decide(db, { id: 'p2', action: 'pass', reason: 'bad crop' });
    const open = await body(await agentListRejections(db, new URL('http://x/api/agent/rejections')));
    expect(open.status).toBe(200);
    expect(open.rejections).toHaveLength(2);
    expect(open.rejections.map((x: { itemId: string }) => x.itemId).sort()).toEqual(['p1', 'p2']);
    const one = open.rejections.find((x: { itemId: string }) => x.itemId === 'p1');
    expect(one).toMatchObject({
      reason: 'weak hook', status: 'open', title: 'T1', batch: 'b1', caption: 'caption 1',
      source: 'src1', numbers: 'n1',
    });
    expect(one.alts).toEqual(['alt 1']);
  });

  it('settles open reasons and hides them from status=open', async () => {
    const pass = await body(await decide(db, { id: 'p1', action: 'pass', reason: 'try a diagram' }));
    const settle = await body(await agentSettleRejections(db, {
      ids: [pass.rejection.id],
      note: 'updated skill: prefer diagrams for comparisons',
    }));
    expect(settle.ok).toBe(true);
    expect(settle.settled).toBe(1);
    expect(settle.rejections[0]).toMatchObject({
      status: 'settled',
      settlementNote: 'updated skill: prefer diagrams for comparisons',
    });
    expect(settle.rejections[0].settledAt).toBeTruthy();

    const open = await body(await agentListRejections(db, new URL('http://x/api/agent/rejections?status=open')));
    expect(open.rejections).toHaveLength(0);

    const settled = await body(await agentListRejections(db, new URL('http://x/api/agent/rejections?status=settled')));
    expect(settled.rejections).toHaveLength(1);
    expect(settled.rejections[0].itemId).toBe('p1');
  });

  it('settles by item id as well as rejection id', async () => {
    await decide(db, { id: 'p1', action: 'pass', reason: 'a' });
    await decide(db, { id: 'p2', action: 'pass', reason: 'b' });
    const r = await body(await agentSettleRejections(db, { ids: ['p1', 'p2'], note: 'absorbed' }));
    expect(r.settled).toBe(2);
    const open = await body(await agentListRejections(db, new URL('http://x/api/agent/rejections?status=open')));
    expect(open.rejections).toHaveLength(0);
  });

  it('undo clears the reason; re-skip can open a new one', async () => {
    await decide(db, { id: 'p1', action: 'pass', reason: 'first' });
    await decide(db, { id: 'p1', action: 'undo' });
    const afterUndo = await body(await agentListRejections(db, new URL('http://x/api/agent/rejections?status=all')));
    expect(afterUndo.rejections).toHaveLength(0);

    await decide(db, { id: 'p1', action: 'pass', reason: 'second take' });
    const open = await body(await agentListRejections(db, new URL('http://x/api/agent/rejections')));
    expect(open.rejections).toHaveLength(1);
    expect(open.rejections[0]).toMatchObject({ reason: 'second take', status: 'open' });
  });

  it('restore clears the reason; skipped list includes rejection state', async () => {
    await decide(db, { id: 'p1', action: 'pass', reason: 'nope' });
    const s = await body(await skipped(db, new URL('http://x/api/skipped')));
    expect(s.items[0].rejection).toMatchObject({ reason: 'nope', status: 'open' });

    await restore(db, { id: 'p1' });
    const all = await body(await agentListRejections(db, new URL('http://x/api/agent/rejections?status=all')));
    expect(all.rejections).toHaveLength(0);
  });

  it('editing a settled reason reopens it as open', async () => {
    await decide(db, { id: 'p1', action: 'pass', reason: 'old' });
    await agentSettleRejections(db, { ids: ['p1'], note: 'done' });
    const r = await body(await saveRejection(db, { itemId: 'p1', reason: 'still wrong' }));
    expect(r.rejection).toMatchObject({ reason: 'still wrong', status: 'open', settlementNote: null });
    expect(r.rejection.settledAt).toBeNull();
  });

  it('refuses a reason on an undecided item', async () => {
    const r = await body(await saveRejection(db, { itemId: 'p1', reason: 'too soon' }));
    expect(r.status).toBe(409);
  });
});
