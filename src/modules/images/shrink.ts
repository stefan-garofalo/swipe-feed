// Phone photos are big: scale them to 2400 px on the long side as JPEG before an upload. Small JPEG/PNG/WebP files and
// GIFs go as they are, and any failure (an unsupported HEIC decoder, no canvas) falls back to the original file.
import * as Effect from "effect/Effect";

const LONG_SIDE = 2400;
const SMALL_BYTES = 1.5e6;
const PASS_THROUGH = /^image\/(?:jpeg|png|webp)$/u;

const toBlob = (canvas: HTMLCanvasElement, fallback: Blob) =>
  Effect.callback<Blob>((resume) => {
    canvas.toBlob(
      (blob) => {
        resume(Effect.succeed(blob ?? fallback));
      },
      "image/jpeg",
      0.9,
    );
  });

const scaled = (file: File) =>
  Effect.gen(function* () {
    const bitmap = yield* Effect.tryPromise(() => createImageBitmap(file));
    const scale = Math.min(1, LONG_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return yield* toBlob(canvas, file);
  });

/** The file to upload: scaled down when it is a large photo, else the file itself. */
export const shrinkImage = (file: File): Effect.Effect<Blob> =>
  file.type === "image/gif" || (file.size < SMALL_BYTES && PASS_THROUGH.test(file.type))
    ? Effect.succeed(file)
    : scaled(file).pipe(Effect.orElseSucceed((): Blob => file));
