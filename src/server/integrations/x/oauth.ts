// OAuth 2.0 Authorization Code Flow with PKCE for X (confidential client), as X documents it:
// https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code
// The HTTP calls only; storing the tokens belongs to the x-account feature.
import { createHash, randomBytes } from "node:crypto";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import { Fetcher } from "../http/fetcher";
import { XOAuthError } from "./errors";
import { decodeJson, firstText, MeBody, readBody, TokenBody } from "./schemas";

export const AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
// X's OAuth 2.0 scope for media upload is `media` (OpenAPI securitySchemes.OAuth2UserToken).
// Older docs and some clients say `media.write`; X may echo either. Prefer the canonical name.
export const MEDIA_UPLOAD_SCOPE = "media";
export const SCOPES: readonly string[] = [
  "tweet.read",
  "tweet.write",
  "users.read",
  MEDIA_UPLOAD_SCOPE,
  "offline.access",
];

/** A scope string (space separated, as X answers it) as a list. */
export const scopeList = (scopes: string) => scopes.split(/\s+/u).filter((scope) => scope !== "");

/** True when the token can call POST /2/media/upload/* (canonical `media`, or legacy `media.write`). */
export const hasMediaUploadScope = (scopes: readonly string[] | string) => {
  const list = Predicate.isString(scopes) ? scopeList(scopes) : scopes;
  return list.includes("media") || list.includes("media.write");
};

export interface ClientCreds {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted;
}

export interface TokenSet {
  readonly accessToken: string;
  readonly expiresAt: number;
  readonly refreshToken: string | null;
  readonly scope: string;
}

export interface XUser {
  readonly id: string;
  readonly name: string;
  readonly username: string;
}

const DEFAULT_BASE = "https://api.x.com";
const DEFAULT_EXPIRES_S = 7200;

/** The API origin to call (X_API_BASE, default https://api.x.com), without a trailing slash. */
export const apiBase = (base: string | undefined) => (base ?? DEFAULT_BASE).replace(/\/$/u, "");

/** RFC 7636: a 43-character verifier and its S256 challenge. */
export const pkcePair = (verifier = randomBytes(32).toString("base64url")) => ({
  challenge: createHash("sha256").update(verifier).digest("base64url"),
  verifier,
});

export const newState = () => randomBytes(32).toString("base64url");

export interface AuthorizeRequest {
  readonly challenge: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scopes?: readonly string[];
  readonly state: string;
}

export const authorizeUrl = (request: AuthorizeRequest) => {
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: request.clientId,
    code_challenge: request.challenge,
    code_challenge_method: "S256",
    redirect_uri: request.redirectUri,
    response_type: "code",
    scope: (request.scopes ?? SCOPES).join(" "),
    state: request.state,
  }).toString();
  return url.toString();
};

const basic = (creds: ClientCreds) =>
  `Basic ${Buffer.from(
    `${encodeURIComponent(creds.clientId)}:${encodeURIComponent(Redacted.value(creds.clientSecret))}`,
  ).toString("base64")}`;

/** The response body as JSON; an empty or malformed body reads as nothing. */
const responseJson = (response: Response) =>
  Effect.tryPromise(() => response.text()).pipe(
    Effect.orElseSucceed(() => ""),
    Effect.map(decodeJson),
  );

const readToken = readBody(TokenBody, {});
const readMe = readBody(MeBody, {});

interface TokenCall {
  readonly base: string;
  readonly creds: ClientCreds;
  readonly form: Readonly<Record<string, string>>;
}

const tokenCall = Effect.fnUntraced(function* ({ base, creds, form }: TokenCall) {
  const fetcher = yield* Fetcher;
  const response = yield* fetcher
    .fetch({
      init: {
        body: new URLSearchParams({ ...form, client_id: creds.clientId }).toString(),
        headers: {
          authorization: basic(creds),
          "content-type": "application/x-www-form-urlencoded",
        },
        method: "POST",
      },
      timeout: Duration.seconds(20),
      url: `${base}/2/oauth2/token`,
    })
    .pipe(
      Effect.mapError(
        (failure) =>
          new XOAuthError({ message: `X token endpoint unreachable: ${failure.message}` }),
      ),
    );
  const body = readToken(yield* responseJson(response));
  const accessToken = body.access_token ?? "";
  if (!response.ok || accessToken === "") {
    return yield* new XOAuthError({
      message: `X token request failed (${response.status}): ${firstText(body.error_description, body.error, "no access token")}`,
      status: response.status,
      ...(body.error !== undefined && { code: body.error }),
    });
  }
  const now = yield* Clock.currentTimeMillis;
  const expiresIn = Number(body.expires_in ?? "");
  const tokens: TokenSet = {
    accessToken,
    expiresAt:
      now + (Number.isFinite(expiresIn) && expiresIn !== 0 ? expiresIn : DEFAULT_EXPIRES_S) * 1000,
    refreshToken: body.refresh_token ?? null,
    scope: body.scope ?? "",
  };
  return tokens;
});

export interface CodeExchange {
  readonly base: string;
  readonly code: string;
  readonly creds: ClientCreds;
  readonly redirectUri: string;
  readonly verifier: string;
}

export const exchangeCode = (exchange: CodeExchange) =>
  tokenCall({
    base: exchange.base,
    creds: exchange.creds,
    form: {
      code: exchange.code,
      code_verifier: exchange.verifier,
      grant_type: "authorization_code",
      redirect_uri: exchange.redirectUri,
    },
  });

export interface Refresh {
  readonly base: string;
  readonly creds: ClientCreds;
  readonly refreshToken: string;
}

/** X rotates refresh tokens; the old one is kept only when none comes back. */
export const refreshTokens = (refresh: Refresh) =>
  tokenCall({
    base: refresh.base,
    creds: refresh.creds,
    form: { grant_type: "refresh_token", refresh_token: refresh.refreshToken },
  }).pipe(
    Effect.map((tokens): TokenSet => ({
      ...tokens,
      refreshToken: tokens.refreshToken ?? refresh.refreshToken,
    })),
  );

export interface Revoke {
  readonly base: string;
  readonly creds: ClientCreds;
  readonly hint: "access_token" | "refresh_token";
  readonly token: string;
}

/** Best effort: the account is already forgotten here, so a failed revoke changes nothing. */
export const revoke = Effect.fnUntraced(function* ({ base, creds, hint, token }: Revoke) {
  const fetcher = yield* Fetcher;
  yield* fetcher
    .fetch({
      init: {
        body: new URLSearchParams({
          client_id: creds.clientId,
          token,
          token_type_hint: hint,
        }).toString(),
        headers: {
          authorization: basic(creds),
          "content-type": "application/x-www-form-urlencoded",
        },
        method: "POST",
      },
      timeout: Duration.seconds(10),
      url: `${base}/2/oauth2/revoke`,
    })
    .pipe(Effect.ignore);
});

export interface MeRequest {
  readonly accessToken: string;
  readonly base: string;
}

/** The account the access token belongs to. */
export const getMe = Effect.fnUntraced(function* ({ accessToken, base }: MeRequest) {
  const fetcher = yield* Fetcher;
  const response = yield* fetcher
    .fetch({
      init: { headers: { authorization: `Bearer ${accessToken}` } },
      timeout: Duration.seconds(15),
      url: `${base}/2/users/me`,
    })
    .pipe(Effect.mapError((failure) => new XOAuthError({ message: failure.message })));
  const body = readMe(yield* responseJson(response));
  const username = body.data?.username ?? "";
  if (!response.ok || username === "") {
    return yield* new XOAuthError({
      message: `X /2/users/me failed (${response.status}): ${firstText(body.detail, body.title, "no user")}`,
      status: response.status,
    });
  }
  const user: XUser = { id: body.data?.id ?? "", name: body.data?.name ?? "", username };
  return user;
});
