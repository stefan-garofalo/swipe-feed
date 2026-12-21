// Rejection reasons: optional feedback when Stefan skips a draft. Agent reads open ones, settles after absorbing.
import { and, desc, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { DB } from '../db';
import { decisions, items, rejectionReasons, type RejectionStatus } from '../db/schema';
import { iso, now } from '../clock';
import { bad, json } from '../http';

const REASON_MAX = 4000;
const NOTE_MAX = 4000;

export function rejectionOut(r: typeof rejectionReasons.$inferSelect) {
  return {
    id: r.id,
    itemId: r.itemId,
    reason: r.reason,
    status: r.status as RejectionStatus,
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
    settledAt: iso(r.settledAt),
    settlementNote: r.settlementNote,
  };
}

/** Clear any rejection reason for an item (undo skip / restore / delete). */
export async function clearRejection(db: DB, itemId: string) {
  await db.delete(rejectionReasons).where(eq(rejectionReasons.itemId, itemId));
}

async function requireSkipped(db: DB, itemId: string): Promise<Response | null> {
  const [row] = await db.select({ id: items.id, status: decisions.status, requestId: decisions.requestId })
    .from(items).leftJoin(decisions, eq(decisions.itemId, items.id)).where(eq(items.id, itemId));
  if (!row) return bad('unknown item', 404);
  if (row.status !== 'pass' || row.requestId) return bad('item is not skipped', 409);
  return null;
}

/**
 * Upsert an open rejection reason for a skipped item.
 * Re-skip after undo (or editing later) reopens as open and clears any prior settlement.
 */
export async function saveRejection(db: DB, b: { itemId?: unknown; reason?: unknown }): Promise<Response> {
  const itemId = String(b.itemId ?? '').trim();
  const reason = String(b.reason ?? '').trim().slice(0, REASON_MAX);
  if (!itemId) return bad('itemId required');
  if (!reason) return bad('reason required');
  const gate = await requireSkipped(db, itemId);
  if (gate) return gate;

  const t = now();
  const [existing] = await db.select().from(rejectionReasons).where(eq(rejectionReasons.itemId, itemId));
  if (existing) {
    const [row] = await db.update(rejectionReasons).set({
      reason, status: 'open', updatedAt: t, settledAt: null, settlementNote: null,
    }).where(eq(rejectionReasons.id, existing.id)).returning();
    return json({ ok: true, rejection: rejectionOut(row) });
  }
  const id = randomUUID();
  const [row] = await db.insert(rejectionReasons).values({
    id, itemId, reason, status: 'open', createdAt: t, updatedAt: t, settledAt: null, settlementNote: null,
  }).returning();
  return json({ ok: true, rejection: rejectionOut(row) });
}

/** Owner: attach reason during or right after skip (item must already be pass). */
export async function saveRejectionForPass(db: DB, itemId: string, reason: string) {
  const text = reason.trim().slice(0, REASON_MAX);
  if (!text) return null;
  const t = now();
  const [existing] = await db.select().from(rejectionReasons).where(eq(rejectionReasons.itemId, itemId));
  if (existing) {
    const [row] = await db.update(rejectionReasons).set({
      reason: text, status: 'open', updatedAt: t, settledAt: null, settlementNote: null,
    }).where(eq(rejectionReasons.id, existing.id)).returning();
    return row ? rejectionOut(row) : null;
  }
  const id = randomUUID();
  const [row] = await db.insert(rejectionReasons).values({
    id, itemId, reason: text, status: 'open', createdAt: t, updatedAt: t, settledAt: null, settlementNote: null,
  }).returning();
  return row ? rejectionOut(row) : null;
}

/** GET /api/agent/rejections?status=open|settled|all (default open) */
export async function agentListRejections(db: DB, url: URL) {
  const raw = (url.searchParams.get('status') || 'open').toLowerCase();
  if (raw !== 'open' && raw !== 'settled' && raw !== 'all') return bad("status must be 'open', 'settled', or 'all'");
  const status = raw as 'open' | 'settled' | 'all';
  const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit') || '100', 10) || 100));
  const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);

  const where = status === 'all' ? undefined : eq(rejectionReasons.status, status);
  const rows = await db.select({ r: rejectionReasons, i: items })
    .from(rejectionReasons).innerJoin(items, eq(items.id, rejectionReasons.itemId))
    .where(where)
    .orderBy(desc(rejectionReasons.createdAt))
    .limit(limit).offset(offset);

  return json({
    rejections: rows.map(({ r, i }) => ({
      ...rejectionOut(r),
      title: i.title,
      batch: i.batch,
      caption: i.caption,
      alts: i.alts || [],
      source: i.source,
      numbers: i.numbers,
      quote: i.quote || null,
      num: i.num,
      kind: i.kind,
    })),
    filter: status, limit, offset,
  });
}

/**
 * POST /api/agent/rejections/settle — { ids: string[], note?: string }
 * Each id may be a rejection reason id or an item id (whichever matches).
 */
export async function agentSettleRejections(db: DB, b: { ids?: unknown; note?: unknown }) {
  if (!Array.isArray(b.ids) || !b.ids.length) return bad('ids must be a non-empty list');
  if (b.ids.length > 200) return bad('200 ids per call at most');
  const ids = [...new Set(b.ids.map(x => String(x ?? '').trim()).filter(Boolean))];
  if (!ids.length) return bad('ids must be a non-empty list');
  const note = b.note == null || b.note === '' ? null : String(b.note).trim().slice(0, NOTE_MAX) || null;
  const t = now();

  const byId = await db.select().from(rejectionReasons).where(inArray(rejectionReasons.id, ids));
  const byItem = await db.select().from(rejectionReasons).where(inArray(rejectionReasons.itemId, ids));
  const map = new Map<string, typeof rejectionReasons.$inferSelect>();
  for (const r of [...byId, ...byItem]) map.set(r.id, r);
  const targets = [...map.values()];
  if (!targets.length) return bad('no matching rejection reasons', 404);

  const openIds = targets.filter(r => r.status === 'open').map(r => r.id);
  if (openIds.length) {
    await db.update(rejectionReasons).set({
      status: 'settled', settledAt: t, updatedAt: t, settlementNote: note,
    }).where(and(inArray(rejectionReasons.id, openIds), eq(rejectionReasons.status, 'open')));
  }

  const next = await db.select().from(rejectionReasons).where(inArray(rejectionReasons.id, targets.map(r => r.id)));
  return json({
    ok: true,
    settled: openIds.length,
    alreadySettled: targets.length - openIds.length,
    rejections: next.map(rejectionOut),
  });
}
