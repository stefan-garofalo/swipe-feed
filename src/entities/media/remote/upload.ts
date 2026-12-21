// Reference images go straight from the phone to Vercel Blob (no function body limit): POST /api/upload hands out a
// short-lived token for one refs/<day>/<key>.<ext> path. Large photos are scaled down first.
import { upload } from "@vercel/blob/client";
import * as Effect from "effect/Effect";
import { DeviceFailed, NetworkFailed, runOutcome } from "@/integrations/effect";
import { newKey } from "@/modules/device";
import { shrinkImage } from "@/modules/images";

const EXTENSIONS = new Map([
  ["image/gif", "gif"],
  ["image/heic", "heic"],
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

const failureText = (cause: Error | null) => cause?.message ?? "Upload failed";

/** Upload one image; answers its Blob pathname, the key a request carries. */
export const uploadReference = (file: File, access: "private" | "public") =>
  runOutcome(
    Effect.gen(function* () {
      const blob = yield* shrinkImage(file);
      const type = [blob.type, file.type].find((value) => value !== "") ?? "image/jpeg";
      const extension = EXTENSIONS.get(type);
      if (extension === undefined) {
        return yield* new DeviceFailed({ message: "images only (jpeg, png, webp, gif, heic)" });
      }
      const pathname = `refs/${new Date().toISOString().slice(0, 10)}/${newKey()}.${extension}`;
      const result = yield* Effect.tryPromise({
        catch: (cause) =>
          new NetworkFailed({ message: failureText(cause instanceof Error ? cause : null) }),
        try: () =>
          upload(pathname, blob, { access, contentType: type, handleUploadUrl: "/api/upload" }),
      });
      return result.pathname;
    }),
  );
