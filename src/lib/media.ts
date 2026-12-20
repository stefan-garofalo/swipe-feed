// Vercel Blob: drafts' media, thumbnails and reference images. Uses BLOB_READ_WRITE_TOKEN.
import { eq } from 'drizzle-orm';
import { ConfigError, type DB } from './db';
import { media } from './db/schema';
import { env } from './env';

export const MEDIA_TYPES: Record<string, string> = {
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic',
};
export const REF_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic'];
export const MEDIA_KEY = /^(?:m|t|refs)\/[\w.\-/]{1,280}$/;
export const validKey = (k: string) => MEDIA_KEY.test(k) && !k.includes('..') && !k.includes('//');

/** Fail with a clear 503 instead of the SDK's error when Blob isn't connected to the project. */
export function requireBlob() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new ConfigError('Vercel Blob is not connected: set BLOB_READ_WRITE_TOKEN (Storage > Blob > Connect to project)');
}

export type MediaReader = (key: string) => Promise<{ data: Uint8Array; contentType: string }>;

/** Read a stored object fully, for uploading it to X. */
export const readBlob: MediaReader = async key => {
  requireBlob();
  const { get } = await import('@vercel/blob');
  const r = await get(key, { access: env.blobAccess });
  if (!r || r.statusCode !== 200) throw new Error(`media ${key} not found in Blob storage`);
  const data = new Uint8Array(await new Response(r.stream).arrayBuffer());
  return { data, contentType: r.blob.contentType || 'application/octet-stream' };
};

export async function mediaRow(db: DB, key: string) {
  const [r] = await db.select().from(media).where(eq(media.key, key));
  return r ?? null;
}
