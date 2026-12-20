// Reference images from the phone go straight from the browser to Vercel Blob (no 4.5 MB function body limit).
// This route only hands out a short-lived upload token, and only to the signed-in owner.
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { ownerFromRequest, sameOrigin } from '@/lib/auth';
import { bad, errorResponse, json } from '@/lib/http';
import { REF_TYPES, requireBlob } from '@/lib/media';

export async function POST(req: Request) {
  try {
    requireBlob();
    const body = (await req.json()) as HandleUploadBody;
    if (body.type === 'blob.generate-client-token' && (!ownerFromRequest(req) || !sameOrigin(req))) return bad('sign in required', 401);
    const result = await handleUpload({
      request: req, body,
      onBeforeGenerateToken: async pathname => {
        if (!/^refs\/\d{4}-\d{2}-\d{2}\/[\w-]+\.(jpg|jpeg|png|webp|gif|heic)$/.test(pathname)) throw new Error('bad upload path');
        return { allowedContentTypes: REF_TYPES, maximumSizeInBytes: 15 * 1024 * 1024, addRandomSuffix: false, validUntil: Date.now() + 10 * 60_000 };
      },
      onUploadCompleted: async () => {},
    });
    return json(result);
  } catch (e) { return e instanceof Error && /bad upload path/.test(e.message) ? bad(e.message) : errorResponse(e); }
}
