// Step 2 of a media upload: record the stored object (checked against Blob) so drafts can point at it.
import { head } from "@vercel/blob";
import { api } from "@convex/_generated/api";
import { bad, json, readBody } from "@/lib/http";
import { requireBlob, validKey } from "@/lib/media";
import { agentRoute } from "@/lib/route";

export const POST = agentRoute(async (request, backend) => {
  requireBlob();
  const body = await readBody(request);
  const key = String(body.key ?? "");
  if (!validKey(key)) {
    return bad("bad key");
  }
  const stored = await head(key).catch(() => null);
  if (!stored) {
    return bad("not found in Blob storage; upload it first", 404);
  }
  const contentType = stored.contentType || "application/octet-stream";
  await backend.mutation(api.media.commit, {
    contentType,
    key,
    size: stored.size,
    url: stored.url,
  });
  return json({ contentType, key, ok: true, size: stored.size });
});
