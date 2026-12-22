// Post text rules: X's character count and the quote-post link. Pure functions, no I/O, shared by Convex, the Next.js
// server (src/server/integrations/x/text.ts) and the phone.
import { textOf } from "./json";
import type { Json } from "./json";

/** Any owner's status URL: optional scheme, www/mobile, x.com or twitter.com. */
const X_POST =
  /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?<user>\w{1,15})\/status\/(?<id>\d{1,20})/iu;

/** A post link on X, trimmed to https://x.com/<user>/status/<id>; null for anything else. */
export const quoteUrl = (value: Json | undefined): string | null => {
  const groups = X_POST.exec(textOf(value).trim())?.groups;
  const user = groups?.user;
  const id = groups?.id;
  return user === undefined || id === undefined ? null : `https://x.com/${user}/status/${id}`;
};

const URL_RE =
  /https?:\/\/[^\s]+|\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|ai|app|co|me|x)(?:\/[^\s]*)?/giu;
// twitter-text v3: these code points weigh 1, everything else 2; a URL weighs 23; an emoji sequence weighs 2.
const LIGHT: readonly (readonly [number, number])[] = [
  [0, 4351],
  [8192, 8205],
  [8208, 8223],
  [8242, 8247],
];
const EMOJI = /\p{Extended_Pictographic}/u;
const URL_WEIGHT = 23;

/** Grapheme clusters; code points where the runtime has no Intl.Segmenter. */
const graphemes = (text: string) =>
  "Segmenter" in Intl
    ? Array.from(
        new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text),
        (part) => part.segment,
      )
    : text.split(/(?:)/u);

const weightOf = (grapheme: string) => {
  if (EMOJI.test(grapheme)) {
    return 2;
  }
  let weight = 0;
  for (const char of grapheme) {
    const point = char.codePointAt(0) ?? 0;
    weight += LIGHT.some(([low, high]) => point >= low && point <= high) ? 1 : 2;
  }
  return weight;
};

/** Length of a post the way X counts it against the 280 limit (close approximation of twitter-text v3). */
export const xLength = (text: string): number => {
  const normalized = text.normalize("NFC");
  const urls = normalized.match(URL_RE)?.length ?? 0;
  const rest = normalized.replaceAll(URL_RE, "");
  let length = urls * URL_WEIGHT;
  for (const grapheme of graphemes(rest)) {
    length += weightOf(grapheme);
  }
  return length;
};
