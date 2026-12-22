// How X reads a post: links to other posts, the length X counts against the 280 limit, and the link to a posted tweet.
// Pure functions; the character count itself lives in convex/lib/text.ts, shared with Convex and the phone.

/** Any owner's status URL: optional scheme, www/mobile, x.com or twitter.com. */
export const X_POST =
  /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?<user>\w{1,15})\/status\/(?<id>\d{1,20})/iu;

const postParts = (link: string | null | undefined) => X_POST.exec((link ?? "").trim())?.groups;

/** The canonical https://x.com/<user>/status/<id> link; null for anything else. */
export const quoteUrl = (link: string | null | undefined) => {
  const parts = postParts(link);
  return parts === undefined ? null : `https://x.com/${parts.user}/status/${parts.id}`;
};

/** The tweet id to put in quote_tweet_id; null when the link is not a post on X. */
export const quoteTweetId = (link: string | null | undefined) => postParts(link)?.id ?? null;

const URL_PATTERN =
  /https?:\/\/[^\s]+|\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|ai|app|co|me|x)(?:\/[^\s]*)?/giu;

/** Length of a post the way X counts it: one implementation, shared with Convex and the phone. */
export { xLength } from "@convex/lib/text";

/** Links in the post body hurt reach; the playbook keeps them out. True when the text has one. */
export const hasLink = (text: string) => new RegExp(URL_PATTERN.source, "iu").test(text);

/** The public link of a posted tweet (`i` stands in for the handle when none is set). */
export const tweetUrl = (id: string, handle = "") =>
  `https://x.com/${handle === "" ? "i" : handle}/status/${id}`;
