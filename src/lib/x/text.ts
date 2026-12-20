// Text rules shared by the server and the phone UI (no Node-only imports here).

/** A post link on X, trimmed to https://x.com/<user>/status/<id>; null for anything else. */
export const X_POST = /^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(\w{1,15})\/status\/(\d{1,20})/;
export function quoteUrl(u: unknown): string | null {
  const m = String(u ?? '').trim().match(X_POST);
  return m ? `https://x.com/${m[1]}/status/${m[2]}` : null;
}
/** The tweet id to put in quote_tweet_id. */
export function quoteTweetId(u: unknown): string | null {
  const m = String(u ?? '').trim().match(X_POST);
  return m ? m[2] : null;
}

const URL_RE = /https?:\/\/[^\s]+|\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|ai|app|co|me|x)(?:\/[^\s]*)?/gi;
// twitter-text v3: these code points weigh 1, everything else 2; a URL weighs 23; an emoji sequence weighs 2.
const LIGHT: [number, number][] = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];
const EMOJI = /\p{Extended_Pictographic}/u;
let seg: Intl.Segmenter | null = null;

/** Length of a post the way X counts it against the 280 limit (close approximation of twitter-text v3). */
export function xLength(text: string): number {
  const s = String(text ?? '').normalize('NFC');
  let n = 0;
  const rest = s.replace(URL_RE, () => { n += 23; return ''; });
  seg ??= typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;
  const graphemes = seg ? Array.from(seg.segment(rest), g => g.segment) : Array.from(rest);
  for (const g of graphemes) {
    if (EMOJI.test(g)) { n += 2; continue; }
    for (const ch of g) {
      const cp = ch.codePointAt(0)!;
      n += LIGHT.some(([a, b]) => cp >= a && cp <= b) ? 1 : 2;
    }
  }
  return n;
}

/** Links in the post body hurt reach; the playbook keeps them out. True when the text has one. */
export const hasLink = (text: string) => new RegExp(URL_RE.source, 'i').test(String(text ?? ''));

export const tweetUrl = (id: string, handle = '') => `https://x.com/${handle || 'i'}/status/${id}`;
