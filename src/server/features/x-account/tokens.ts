// The connected X account's OAuth 2.0 tokens, in kv 'x_oauth', sealed at rest (see seal.ts). X refresh tokens are
// single use: refreshing takes a short lease in Convex first (convex/kv.ts beginRefresh), so overlapping runs refresh
// once and the others pick up the new tokens.
import { api } from "@convex/_generated/api";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import { ConvexBackend } from "../../integrations/convex/backend";
import { Fetcher } from "../../integrations/http/fetcher";
import type { XTokenFailure } from "../../integrations/x/client";
import { XNotConnected, XTokenUnavailable } from "../../integrations/x/errors";
import type { XOAuthError } from "../../integrations/x/errors";
import { apiBase, hasMediaUploadScope, refreshTokens, scopeList } from "../../integrations/x/oauth";
import type { ClientCreds, TokenSet } from "../../integrations/x/oauth";
import { AppConfig } from "../../platform/config/app-config";
import type { AppSettings } from "../../platform/config/app-config";
import { ConfigMissing } from "../../platform/http/errors";
import type { XStatus } from "./contract";
import { decodePendingSignIn, decodeStoredToken } from "./schemas";
import type { StoredToken } from "./schemas";
import { seal, sealKey, unseal } from "./seal";

export const TOKEN_KEY = "x_oauth";
const REFRESH_MARGIN_MS = 5 * 60_000;
const LEASE_POLL = Duration.millis(400);
const LEASE_POLLS = 75;
const STATE = /^[\w-]{20,100}$/u;

const NOT_CONNECTED = "X is not connected: open the app and tap Connect X";

/** The X app's client id and secret, when both are set. */
export const clientCreds = (settings: AppSettings): Option.Option<ClientCreds> =>
  settings.xClientId === ""
    ? Option.none()
    : Option.map(settings.xClientSecret, (clientSecret) => ({
        clientId: settings.xClientId,
        clientSecret,
      }));

export const credsMissing = () =>
  new ConfigMissing({ message: "X_CLIENT_ID and X_CLIENT_SECRET are not set" });

/** A sign-in in progress: where X sends the browser back, and the PKCE verifier. */
export interface PendingSignIn {
  readonly redirectUri: string;
  readonly verifier: string;
}

export interface PlainTokens {
  readonly access: string;
  readonly refresh: string | null;
}

export interface XTokenStore {
  /**
   * A valid access token for the connected account, refreshed when it is within 5 minutes of expiry (or `force`,
   * after X answered 401). XNotConnected when there is nothing usable.
   */
  readonly accessToken: (request: {
    readonly force: boolean;
  }) => Effect.Effect<string, XTokenFailure>;
  /** Forgets the account; the plain tokens (to revoke at X), or None when nothing readable was stored. */
  readonly disconnect: Effect.Effect<Option.Option<PlainTokens>, ConfigMissing>;
  readonly saveConnection: (
    tokens: TokenSet,
    user: { readonly id: string; readonly username: string },
  ) => Effect.Effect<void, ConfigMissing>;
  /** One-time PKCE state for an authorization in progress (10 minutes, see convex/kv.ts). */
  readonly savePending: (
    state: string,
    pending: PendingSignIn,
  ) => Effect.Effect<void, ConfigMissing>;
  readonly status: Effect.Effect<XStatus, ConfigMissing>;
  /** Takes (and deletes) the pending authorization for this state, if it is under 10 minutes old. */
  readonly takePending: (
    state: string,
  ) => Effect.Effect<Option.Option<PendingSignIn>, ConfigMissing | XTokenUnavailable>;
}

const present = (value: string | null) => value !== null && value !== "";

/** X refused the refresh token itself (revoked, expired or already used). */
const dead = (failure: ConfigMissing | XOAuthError | XTokenUnavailable) =>
  failure._tag === "XOAuthError" && failure.needsReconnect;

export class XTokens extends Context.Service<XTokens, XTokenStore>()(
  "swipe-feed/features/x-account/XTokens",
) {
  static readonly layer = Layer.effect(
    XTokens,
    Effect.gen(function* () {
      const settings = yield* AppConfig;
      const backend = yield* ConvexBackend;
      const fetcher = yield* Fetcher;
      const base = apiBase(Option.getOrUndefined(settings.xApiBase));

      const key = Effect.fromOption(
        settings.sessionSecret.pipe(
          Option.map(Redacted.value),
          Option.filter((secret) => secret.length >= 32),
        ),
      ).pipe(
        Effect.mapError(
          () =>
            new ConfigMissing({
              message:
                "SESSION_SECRET must be at least 32 characters (it also encrypts the X tokens)",
            }),
        ),
        Effect.map(sealKey),
      );
      const sealed = (plain: string) => Effect.map(key, (aes) => seal(aes, plain));
      const opened = (value: string) => Effect.flatMap(key, (aes) => unseal(aes, value));
      const nowIso = Effect.map(Clock.currentTimeMillis, (now) => new Date(now).toISOString());

      const readStored = backend
        .query(api.kv.get, { k: TOKEN_KEY })
        .pipe(Effect.map((row) => (row === null ? Option.none() : decodeStoredToken(row.v))));

      const finishRefresh = (args: {
        readonly lease: string;
        readonly next?: Partial<StoredToken>;
        readonly reconnect?: string;
      }) => backend.mutation(api.kv.finishRefresh, args);

      const refreshWithLease = Effect.fnUntraced(function* (
        creds: ClientCreds,
        lease: string,
        stored: StoredToken,
      ) {
        const sealedRefresh = stored.refresh;
        if (sealedRefresh === null || sealedRefresh === "") {
          yield* finishRefresh({ lease });
          return yield* new XNotConnected({
            message:
              "The X token expired and there is no refresh token (offline.access missing): tap Connect X",
          });
        }
        const tokens = yield* opened(sealedRefresh).pipe(
          Effect.flatMap((refreshToken) =>
            refreshTokens({ base, creds, refreshToken }).pipe(
              Effect.provideService(Fetcher, fetcher),
            ),
          ),
          // Network trouble: release the lease and try again next run.
          Effect.tapError((failure) =>
            dead(failure) ? Effect.void : Effect.asVoid(finishRefresh({ lease })),
          ),
          // A dead refresh token: only a new Connect fixes it, so mark the account.
          Effect.catchIf(dead, (failure) =>
            finishRefresh({ lease, reconnect: failure.message }).pipe(
              Effect.andThen(
                Effect.fail(new XNotConnected({ message: `Connect X again: ${failure.message}` })),
              ),
            ),
          ),
        );
        const refresh =
          tokens.refreshToken === null ? sealedRefresh : yield* sealed(tokens.refreshToken);
        yield* finishRefresh({
          lease,
          next: {
            access: yield* sealed(tokens.accessToken),
            expiresAt: tokens.expiresAt,
            refresh,
            refreshedAt: yield* nowIso,
            scope: tokens.scope === "" ? stored.scope : tokens.scope,
          },
        });
        return tokens.accessToken;
      });

      /** One look at the lease: the token, or None while another run is refreshing. */
      const leaseStep = (creds: ClientCreds, first: StoredToken, force: boolean) =>
        backend
          .mutation(api.kv.beginRefresh, {
            force,
            marginMs: REFRESH_MARGIN_MS,
            staleAccess: first.access,
          })
          .pipe(
            Effect.flatMap((step): Effect.Effect<Option.Option<string>, XTokenFailure> => {
              if (step.state === "wait") {
                return Effect.succeedNone;
              }
              if (step.state === "missing") {
                return Effect.fail(new XNotConnected({ message: NOT_CONNECTED }));
              }
              if (step.state === "reconnect") {
                return Effect.fail(
                  new XNotConnected({ message: `Connect X again: ${step.reason}` }),
                );
              }
              const stored = decodeStoredToken(step.stored);
              if (Option.isNone(stored)) {
                return Effect.fail(new XNotConnected({ message: NOT_CONNECTED }));
              }
              // fresh: someone else refreshed while we waited; mine: refresh now, under our lease.
              return Effect.asSome(
                step.state === "fresh"
                  ? opened(stored.value.access)
                  : refreshWithLease(creds, step.lease, stored.value),
              );
            }),
          );

      const accessToken = Effect.fn("XTokens.accessToken")(function* ({
        force,
      }: {
        readonly force: boolean;
      }) {
        const first = yield* readStored;
        if (Option.isNone(first)) {
          return yield* new XNotConnected({ message: NOT_CONNECTED });
        }
        const stored = first.value;
        if (present(stored.needsReconnect)) {
          return yield* new XNotConnected({
            message: `Connect X again: ${stored.needsReconnect ?? ""}`,
          });
        }
        const now = yield* Clock.currentTimeMillis;
        if (!force && stored.expiresAt - now > REFRESH_MARGIN_MS) {
          return yield* opened(stored.access);
        }
        const creds = yield* Effect.fromOption(clientCreds(settings)).pipe(
          Effect.mapError(credsMissing),
        );
        // Another run holding the lease is refreshing right now: wait for its tokens.
        const token = yield* leaseStep(creds, stored, force).pipe(
          Effect.repeat({
            schedule: Schedule.spaced(LEASE_POLL),
            times: LEASE_POLLS - 1,
            until: Option.isSome,
          }),
        );
        return yield* Effect.fromOption(token).pipe(
          Effect.mapError(
            () =>
              new XTokenUnavailable({
                message: "Timed out waiting for another run to refresh the X token",
              }),
          ),
        );
      });

      const status = Effect.gen(function* () {
        const stored = Option.getOrNull(yield* readStored);
        const scopes = stored === null ? [] : scopeList(stored.scope);
        const answer: XStatus = {
          canRefresh: stored !== null && present(stored.refresh),
          canUploadMedia: hasMediaUploadScope(scopes),
          configured: Option.isSome(clientCreds(settings)),
          connected: stored !== null && !present(stored.needsReconnect),
          dryRun: settings.dryRun,
          expiresAt: stored === null ? null : new Date(stored.expiresAt).toISOString(),
          needsReconnect: stored?.needsReconnect ?? null,
          scopes,
          username: stored?.username ?? null,
        };
        return answer;
      });

      const saveConnection = Effect.fn("XTokens.saveConnection")(function* (
        tokens: TokenSet,
        user: { readonly id: string; readonly username: string },
      ) {
        const value: StoredToken = {
          access: yield* sealed(tokens.accessToken),
          connectedAt: yield* nowIso,
          expiresAt: tokens.expiresAt,
          needsReconnect: null,
          refresh: tokens.refreshToken === null ? null : yield* sealed(tokens.refreshToken),
          refreshedAt: null,
          scope: tokens.scope,
          userId: user.id,
          username: user.username,
        };
        yield* backend.mutation(api.kv.set, { k: TOKEN_KEY, v: value });
      });

      const disconnect = Effect.gen(function* () {
        const removed = yield* backend.mutation(api.kv.remove, { k: TOKEN_KEY });
        const stored = removed === null ? Option.none() : decodeStoredToken(removed);
        if (Option.isNone(stored)) {
          return Option.none();
        }
        const { access, refresh } = stored.value;
        return yield* Effect.all({
          access: opened(access),
          refresh: refresh === null || refresh === "" ? Effect.succeed(null) : opened(refresh),
        }).pipe(Effect.option);
      });

      const savePending = Effect.fn("XTokens.savePending")(function* (
        state: string,
        pending: PendingSignIn,
      ) {
        const verifier = yield* sealed(pending.verifier);
        yield* backend.mutation(api.kv.savePending, {
          state,
          value: { redirectUri: pending.redirectUri, verifier },
        });
      });

      const takePending = Effect.fn("XTokens.takePending")(function* (state: string) {
        if (!STATE.test(state)) {
          return Option.none();
        }
        const value = yield* backend.mutation(api.kv.takePending, { state });
        const pending = value === null ? Option.none() : decodePendingSignIn(value);
        if (Option.isNone(pending)) {
          return Option.none();
        }
        const verifier = yield* opened(pending.value.verifier);
        return Option.some({ redirectUri: pending.value.redirectUri, verifier });
      });

      return XTokens.of({
        accessToken,
        disconnect,
        saveConnection,
        savePending,
        status,
        takePending,
      });
    }),
  );
}
