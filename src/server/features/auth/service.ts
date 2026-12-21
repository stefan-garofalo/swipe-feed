// Who is calling: the owner (signed HttpOnly session cookie), the content agent (bearer AGENT_TOKEN) or Vercel Cron
// (bearer CRON_SECRET). Also mints the session cookie and the phone's short-lived Convex tokens.
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { AppConfig, convexCfg } from "../../platform/config/app-config";
import { ConfigMissing } from "../../platform/http/errors";
import { SESSION_COOKIE } from "./contract";
import { makeSession, ownerToken, safeEqual, verifySession, viewToken } from "./tokens";
import type { LiveToken, Session } from "./tokens";

const COOKIE_VALUE = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=(?<value>[^;]+)`, "u");

export interface AuthChecks {
  /** The agent's bearer token matches AGENT_TOKEN (24+ characters; shorter or unset refuses every call). */
  readonly isAgent: (request: Request) => boolean;
  readonly isCron: (request: Request) => boolean;
  /** The Convex deployment itself, with `Authorization: Bearer $CONVEX_SERVER_SECRET` (32+ characters). */
  readonly isConvex: (request: Request) => boolean;
  /** The request carries a valid, unexpired owner session cookie. */
  readonly isOwner: (request: Request) => Effect.Effect<boolean>;
  /** A raw cookie value is a valid, unexpired owner session (server components read it through next/headers). */
  readonly isOwnerSession: (value: string | undefined) => Effect.Effect<boolean>;
  readonly liveTokens: Effect.Effect<
    { readonly owner: LiveToken; readonly view: LiveToken },
    ConfigMissing
  >;
  readonly newSession: Effect.Effect<Session, ConfigMissing>;
  /** The passcode typed on the login page matches OWNER_PASSCODE (8+ characters). */
  readonly passcodeMatches: (given: string) => Effect.Effect<boolean, ConfigMissing>;
}

/** State-changing owner calls must come from this site (the cookie is SameSite=Lax; this closes the rest). */
export const sameOrigin = (request: Request) => {
  const origin = request.headers.get("origin");
  if (origin === null) {
    return request.headers.get("sec-fetch-site") !== "cross-site";
  }
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  return URL.canParse(origin) && new URL(origin).host === host;
};

const bearer = (request: Request, expected: string) =>
  safeEqual(request.headers.get("authorization") ?? "", `Bearer ${expected}`);

const reveal = (secret: Option.Option<Redacted.Redacted>) =>
  secret.pipe(
    Option.map(Redacted.value),
    Option.getOrElse(() => ""),
  );

const required = (secret: Option.Option<Redacted.Redacted>, min: number, message: string) =>
  Effect.fromOption(
    secret.pipe(
      Option.map(Redacted.value),
      Option.filter((value) => value.length >= min),
    ),
  ).pipe(Effect.mapError(() => new ConfigMissing({ message })));

export class Auth extends Context.Service<Auth, AuthChecks>()("swipe-feed/features/auth/Auth") {
  static readonly layer = Layer.effect(
    Auth,
    Effect.gen(function* () {
      const settings = yield* AppConfig;
      const sessionSecret = required(
        settings.sessionSecret,
        32,
        "SESSION_SECRET must be at least 32 characters",
      );
      const serverSecret = required(
        settings.convexServerSecret,
        32,
        "CONVEX_SERVER_SECRET must be at least 32 characters (set the same value in Vercel and Convex)",
      );

      const ownerSession = (value: string | undefined) =>
        Effect.gen(function* () {
          if (value === undefined || value === "") {
            return false;
          }
          const now = yield* Clock.currentTimeMillis;
          return yield* sessionSecret.pipe(
            Effect.map((secret) => verifySession(value, secret, now)),
            Effect.catchTag("ConfigMissing", () => Effect.succeed(false)),
          );
        });

      return Auth.of({
        isAgent: (request) => {
          const token = reveal(settings.agentToken);
          return token.length >= 24 && bearer(request, token);
        },
        isConvex: (request) => {
          const secret = reveal(settings.convexServerSecret);
          return secret.length >= 32 && bearer(request, secret);
        },
        isCron: (request) => {
          const secret = reveal(settings.cronSecret);
          return secret !== "" && bearer(request, secret);
        },
        isOwner: (request) => {
          const raw = COOKIE_VALUE.exec(request.headers.get("cookie") ?? "")?.groups?.value;
          return ownerSession(raw === undefined ? undefined : decodeURIComponent(raw));
        },
        isOwnerSession: ownerSession,
        liveTokens: Effect.gen(function* () {
          const secret = yield* serverSecret;
          const now = yield* Clock.currentTimeMillis;
          return {
            owner: ownerToken(secret, now, convexCfg(settings)),
            view: viewToken(secret, now),
          };
        }),
        newSession: Effect.gen(function* () {
          const secret = yield* sessionSecret;
          return makeSession(secret, yield* Clock.currentTimeMillis);
        }),
        passcodeMatches: (given) =>
          required(settings.ownerPasscode, 8, "OWNER_PASSCODE must be at least 8 characters").pipe(
            Effect.map((passcode) => safeEqual(given, passcode)),
          ),
      });
    }),
  );
}
