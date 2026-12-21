// Which media keys and types the app stores in Blob. Drafts' media and thumbnails live under m/ and t/ (uploaded by the
// agent CLI), the owner's reference images under refs/ (uploaded from the phone).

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
} as const;

export const REF_TYPES: readonly string[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
];

export const MEDIA_KEY = /^(?:m|t|refs)\/[\w.\-/]{1,280}$/u;

export const validKey = (key: string) =>
  MEDIA_KEY.test(key) && !key.includes("..") && !key.includes("//");

/** The phone's reference uploads: refs/<yyyy-mm-dd>/<name>.<image ext>. */
export const UPLOAD_PATH = /^refs\/\d{4}-\d{2}-\d{2}\/[\w-]+\.(?:jpg|jpeg|png|webp|gif|heic)$/u;
