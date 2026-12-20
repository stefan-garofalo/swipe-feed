// Step 1 of a media upload: a client token scoped to one Blob pathname. The CLI then uploads straight to Blob
// (multipart for big videos), so file size isn't capped by the function body limit.
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import { agentRoute } from '@/lib/route';
import { bad, json, readBody } from '@/lib/http';
import { env } from '@/lib/env';
import { MEDIA_TYPES, requireBlob, validKey } from '@/lib/media';

export const POST = agentRoute(async req => {
  requireBlob();
  const b = await readBody(req), key = String(b.key ?? ''), contentType = String(b.contentType ?? '');
  if (!validKey(key) || key.startsWith('refs/')) return bad('key must look like m/<name>.<ext> or t/<name>.<ext>');
  if (!Object.values(MEDIA_TYPES).includes(contentType)) return bad('unsupported content type ' + contentType);
  const token = await generateClientTokenFromReadWriteToken({
    pathname: key, allowedContentTypes: [contentType], maximumSizeInBytes: 1024 * 1024 * 1024, addRandomSuffix: false, allowOverwrite: true,
    validUntil: Date.now() + 60 * 60_000,
  });
  return json({ ok: true, token, pathname: key, access: env.blobAccess });
});
