// OAuth 1.0a User Context request signing (HMAC-SHA1), as X documents it:
// https://docs.x.com/resources/fundamentals/authentication/oauth-1-0a/creating-a-signature
// Only query parameters and application/x-www-form-urlencoded bodies are signed; JSON and multipart bodies are not.
import { createHmac, randomBytes } from 'node:crypto';

export type OAuth1Credentials = { consumerKey: string; consumerSecret: string; token: string; tokenSecret: string };

/** RFC 3986 percent-encoding (encodeURIComponent leaves !*'() alone). */
export const pct = (s: string) => encodeURIComponent(s).replace(/[!*'()]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function signatureBase(method: string, url: string, params: [string, string][]) {
  const u = new URL(url);
  const all: [string, string][] = [...params];
  u.searchParams.forEach((v, k) => all.push([k, v]));
  const norm = all.map(([k, v]) => [pct(k), pct(v)] as const).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
  const base = `${u.protocol}//${u.host}${u.pathname}`;
  return [method.toUpperCase(), pct(base), pct(norm.map(([k, v]) => `${k}=${v}`).join('&'))].join('&');
}

export function sign(base: string, consumerSecret: string, tokenSecret: string) {
  return createHmac('sha1', `${pct(consumerSecret)}&${pct(tokenSecret)}`).update(base).digest('base64');
}

/**
 * The Authorization header for one request.
 * @param formParams the decoded fields of an application/x-www-form-urlencoded body, if any
 */
export function authorizationHeader(
  method: string, url: string, c: OAuth1Credentials,
  { formParams = [], nonce = randomBytes(16).toString('hex'), timestamp = Math.floor(Date.now() / 1000) }: { formParams?: [string, string][]; nonce?: string; timestamp?: number } = {},
) {
  const oauth: [string, string][] = [
    ['oauth_consumer_key', c.consumerKey],
    ['oauth_nonce', nonce],
    ['oauth_signature_method', 'HMAC-SHA1'],
    ['oauth_timestamp', String(timestamp)],
    ['oauth_token', c.token],
    ['oauth_version', '1.0'],
  ];
  const signature = sign(signatureBase(method, url, [...oauth, ...formParams]), c.consumerSecret, c.tokenSecret);
  return 'OAuth ' + [...oauth, ['oauth_signature', signature]].map(([k, v]) => `${pct(k)}="${pct(v)}"`).join(', ');
}
