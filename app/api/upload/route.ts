// Reference images from the phone go straight from the browser to Vercel Blob (no 4.5 MB function body limit).
// This route only hands out a short-lived upload token, and only to the signed-in owner.
import { handleUpload } from "@vercel/blob/client";
import type { HandleUploadBody } from "@vercel/blob/client";
import { ownerFromRequest, sameOrigin } from "@/lib/auth";
import { bad, errorResponse, json } from "@/lib/http";
import { REF_TYPES, requireBlob } from "@/lib/media";

const UPLOAD_PATH = /^refs\/\d{4}-\d{2}-\d{2}\/[\w-]+\.(?:jpg|jpeg|png|webp|gif|heic)$/u;

export const POST = async (req: Request) => {
  try {
    requireBlob();
    // SAFETY: handleUpload dispatches on the body's `type` and rejects any body that is not one of its events.
    const body = (await req.json()) as HandleUploadBody;
    if (
      body.type === "blob.generate-client-token" &&
      (!ownerFromRequest(req) || !sameOrigin(req))
    ) {
      return bad("sign in required", 401);
    }
    const result = await handleUpload({
      body,
      onBeforeGenerateToken: (pathname) => {
        if (!UPLOAD_PATH.test(pathname)) {
          return Promise.reject(new Error("bad upload path"));
        }
        return Promise.resolve({
          addRandomSuffix: false,
          allowedContentTypes: REF_TYPES,
          maximumSizeInBytes: 15 * 1024 * 1024,
          validUntil: Date.now() + 10 * 60_000,
        });
      },
      // Nothing to record when an upload finishes; keeping the hook makes Blob confirm completed uploads.
      onUploadCompleted: () => Promise.resolve(),
      request: req,
    });
    return json(result);
  } catch (error) {
    return error instanceof Error && /bad upload path/u.test(error.message)
      ? bad(error.message)
      : errorResponse(error);
  }
};
