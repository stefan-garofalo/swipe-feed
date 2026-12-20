// Step 2 of a media upload: record the stored object (checked against Blob) so drafts can point at it.
import { head } from '@vercel/blob';
import { agentRoute } from '@/lib/route';
import { bad, json, readBody } from '@/lib/http';
import { media } from '@/lib/db/schema';
import { now } from '@/lib/clock';
import { requireBlob, validKey } from '@/lib/media';

export const POST = agentRoute(async (req, db) => {
  requireBlob();
  const key = String((await readBody(req)).key ?? '');
  if (!validKey(key)) return bad('bad key');
  const h = await head(key).catch(() => null);
  if (!h) return bad('not found in Blob storage; upload it first', 404);
  const row = { key, url: h.url, contentType: h.contentType || 'application/octet-stream', size: h.size, createdAt: now() };
  await db.insert(media).values(row).onConflictDoUpdate({ target: media.key, set: row });
  return json({ ok: true, key, size: h.size, contentType: row.contentType });
});
