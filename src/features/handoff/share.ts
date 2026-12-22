// Quote hand-off share: preload the image File when the sheet opens, then call navigator.share
// synchronously from the tap. Intent URL is a real link; share never falls through to window.open.
import type { DetailItem } from "@/entities/feed";
import { detailMedia } from "@/entities/feed";

export type ShareOutcome = "aborted" | "failed" | "shared" | "unavailable";

type ShareMedia = Pick<DetailItem, "kind" | "media" | "thumb">;

/** Composer URL with caption as `text` and the quoted post as `url`. */
export const intentPostHref = (caption: string, quoteLink: string): string => {
  const params = new URLSearchParams();
  if (caption !== "") {
    params.set("text", caption);
  }
  if (quoteLink !== "") {
    params.set("url", quoteLink);
  }
  const query = params.toString();
  return query === "" ? "https://x.com/intent/post" : `https://x.com/intent/post?${query}`;
};

export const shareTextOf = (caption: string, quoteLink: string): string =>
  quoteLink === "" ? caption : `${caption}\n${quoteLink}`;

export const needsShareImage = (item: DetailItem | null): boolean =>
  item !== null && item.kind !== "video" && detailMedia(item) !== null;

/** Fetch the card image into a File the share sheet can take. Null when there is nothing to attach. */
export const loadShareFile = async (item: ShareMedia): Promise<File | null> => {
  const media = detailMedia(item);
  if (media === null || item.kind === "video") {
    return null;
  }
  const response = await fetch(media);
  if (!response.ok) {
    return null;
  }
  const blob = await response.blob();
  const type = blob.type === "" ? "image/jpeg" : blob.type;
  const ext = type.split("/")[1] ?? "jpg";
  return new File([blob], `swipe-feed.${ext}`, { type });
};

export interface ShareNavigator {
  readonly canShare?: (data: ShareData) => boolean;
  readonly share?: (data: ShareData) => Promise<void>;
}

const aborted = (error: Error): boolean => error.name === "AbortError";

/**
 * Start a share from a tap. `navigator.share` runs before the first await so iOS keeps the user activation.
 * Does not fetch. AbortError → `aborted` (caller must do nothing). Other errors → `failed` (point at the intent link).
 */
export const sharePrepared = async (
  nav: ShareNavigator,
  data: { readonly file: File | null; readonly text: string },
): Promise<ShareOutcome> => {
  if (nav.share === undefined) {
    return "unavailable";
  }
  const withFile =
    data.file !== null && nav.canShare?.({ files: [data.file] }) === true
      ? { files: [data.file], text: data.text }
      : { text: data.text };
  try {
    await nav.share(withFile);
    return "shared";
  } catch (error) {
    return error instanceof Error && aborted(error) ? "aborted" : "failed";
  }
};
