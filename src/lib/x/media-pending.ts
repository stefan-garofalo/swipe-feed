/** Thrown when X is still processing an uploaded video at the deadline. Carries the media id so it can be awaited later. */
export class XMediaPendingError extends Error {
  readonly mediaId: string;

  constructor(mediaId: string) {
    super("X is still processing the video");
    this.name = "XMediaPendingError";
    this.mediaId = mediaId;
  }
}
