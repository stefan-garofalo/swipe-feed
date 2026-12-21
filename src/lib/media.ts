// Vercel Blob: drafts' media, thumbnails and reference images. Uses BLOB_READ_WRITE_TOKEN. Convex keeps the index of
// stored keys (convex/media.ts); the bytes stay in Blob.
import { ConfigError } from "./backend";
import { env } from "./env";

export const MEDIA_TYPES = {
  gif: "image/gif",
  heic: "image/heic",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  mov: "video/quicktime",
  mp4: "video/mp4",
  png: "image/png",
  webm: "video/webm",
  webp: "image/webp",
} satisfies Record<string, string>;
export const REF_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic"];
export const MEDIA_KEY = /^(?:m|t|refs)\/[\w.\-/]{1,280}$/u;
export const validKey = (key: string) =>
  MEDIA_KEY.test(key) && !key.includes("..") && !key.includes("//");

/** Fail with a clear 503 instead of the SDK's error when Blob isn't connected to the project. */
export const requireBlob = () => {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new ConfigError(
      "Vercel Blob is not connected: set BLOB_READ_WRITE_TOKEN (Storage > Blob > Connect to project)",
    );
  }
};

export type MediaReader = (key: string) => Promise<{ contentType: string; data: Uint8Array }>;

/** Read a stored object fully, for uploading it to X. */
export const readBlob: MediaReader = async (key) => {
  requireBlob();
  const { get } = await import("@vercel/blob");
  const result = await get(key, { access: env.blobAccess });
  if (result?.statusCode !== 200) {
    throw new Error(`media ${key} not found in Blob storage`);
  }
  const data = new Uint8Array(await new Response(result.stream).arrayBuffer());
  return { contentType: result.blob.contentType || "application/octet-stream", data };
};
