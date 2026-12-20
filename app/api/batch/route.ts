import { after } from 'next/server';
import { ownerRoute } from '@/lib/route';
import { json, readBody } from '@/lib/http';
import { newRequest, refKeys } from '@/lib/feed/common';
import { followUp } from '@/lib/follow-up';

export const POST = ownerRoute(async (req, db) => {
  const b = await readBody(req), count = Math.max(1, Math.min(40, parseInt(String(b.count), 10) || 10)), images = refKeys(b.images);
  const id = await newRequest(db, 'batch', null, { text: String(b.text ?? '').trim().slice(0, 4000), count, ...(images.length ? { images } : {}) });
  return followUp(json({ ok: true, requestId: id, relay: true }), db, after);
});
