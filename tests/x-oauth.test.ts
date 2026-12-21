import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api } from "../convex/_generated/api";
import { finishConnect, startConnect } from "@/server/features/x-account/connect";
import { decodeStoredToken } from "@/server/features/x-account/schemas";
import { seal, sealKey, unseal } from "@/server/features/x-account/seal";
import { XTokens } from "@/server/features/x-account/tokens";
import { xApiLayer } from "@/server/features/x-account/x-api";
import { publishDue } from "@/server/features/publish/publisher";
import {
  authorizeUrl,
  hasMediaUploadScope,
  MEDIA_UPLOAD_SCOPE,
  pkcePair,
  SCOPES,
} from "@/server/integrations/x/oauth";
import type { TokenSet } from "@/server/integrations/x/oauth";
import type { AppSettings } from "@/server/platform/config/app-config";
import { runWith, SERVER_SECRET, testApp } from "./support/app";
import type { TestApp, TestConvex, TestServices } from "./support/app";
import { clock, rows } from "./support/convex";
import { decide, fakeBlob, must, requestIdOf, requestRow } from "./support/publish";
import { fakeXAccount, swappable } from "./support/x";
import type { FakeXAccount } from "./support/x";

const SECRET = "s".repeat(40);
const SETTINGS: Partial<AppSettings> = {
  sessionSecret: Option.some(Redacted.make(SECRET)),
  xClientId: "client-id",
  xClientSecret: Option.some(Redacted.make("client-secret")),
  xHandle: "stefangarofalo",
  xRedirectUri: "",
};

let app: TestApp;
let t: TestConvex;
let outgoing: ReturnType<typeof swappable>;

const newApp = (settings: Partial<AppSettings> = {}) => {
  outgoing = swappable();
  app = testApp({ fetch: outgoing.send, settings: { ...SETTINGS, ...settings } });
  ({ t } = app);
};

/** Runs a program with the token store on the test app. */
const run = <A, E>(program: Effect.Effect<A, E, TestServices | XTokens>) =>
  runWith(app)(program.pipe(Effect.provide(XTokens.layer)));

const withTokens = <A, E>(use: (tokens: XTokens["Service"]) => Effect.Effect<A, E>) =>
  run(
    Effect.gen(function* () {
      const tokens = yield* XTokens;
      return yield* use(tokens);
    }),
  );

const accessToken = (force = false) => withTokens((tokens) => tokens.accessToken({ force }));
const status = () => withTokens((tokens) => tokens.status);

const tokenRow = async () => {
  const kv = await rows(t, "kv");
  return must(
    kv.find((row) => row.k === "x_oauth"),
    "stored x_oauth row",
  );
};

/** What the callback shows: the connected username, or the refusal's message. */
interface Connected {
  readonly error?: string;
  readonly username?: string;
}

const finish = (query: Record<string, string>) =>
  run(
    finishConnect(new URLSearchParams(query)).pipe(
      Effect.map((username): Connected => ({ username })),
      Effect.catchTag("ConnectRefused", (refused) =>
        Effect.succeed<Connected>({ error: refused.message }),
      ),
    ),
  );

const start = (url = "https://feed.example.com/api/x/connect") =>
  run(startConnect(new Request(url))).then((authorize) => new URL(authorize));

const stateOf = (url: URL) => must(url.searchParams.get("state"), "state in authorize url");

const connect = async (x: FakeXAccount = fakeXAccount()) => {
  outgoing.use(x.send);
  const u = await start();
  const r = await finish({ code: "the-code", state: stateOf(u) });
  return { r, u, x };
};

const saveWithScope = (scope: string) => {
  const tokens: TokenSet = {
    accessToken: "a",
    expiresAt: Date.now() + 3600e3,
    refreshToken: "r",
    scope,
  };
  return withTokens((store) =>
    store.saveConnection(tokens, { id: "1", username: "stefangarofalo" }),
  );
};

/** A connection with a long-lived access token and every posting scope. */
const saveWithScopeAndToken = (accessTokenValue: string) => {
  const tokens: TokenSet = {
    accessToken: accessTokenValue,
    expiresAt: Date.now() + 3600e3 * 100,
    refreshToken: "r",
    scope: SCOPES.join(" "),
  };
  return withTokens((store) =>
    store.saveConnection(tokens, { id: "42", username: "stefangarofalo" }),
  );
};

/** One publisher run with the real X client (the connected account's token) and the fake Blob. */
const publish = () =>
  runWith(app)(
    publishDue().pipe(
      Effect.provide(Layer.mergeAll(xApiLayer, fakeBlob).pipe(Layer.provideMerge(XTokens.layer))),
    ),
  );

describe("X OAuth 2.0", () => {
  beforeEach(() => {
    clock.set(Date.parse("2026-12-21T10:00:00Z"));
    newApp();
  });
  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
  });

  describe("PKCE and the authorize URL", () => {
    it("matches the RFC 7636 example", () => {
      expect(pkcePair("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk").challenge).toBe(
        "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      );
      expect(pkcePair().verifier).toMatch(/^[\w-]{43}$/u);
    });

    it("asks for the posting scopes with S256, including canonical media", () => {
      const u = new URL(
        authorizeUrl({
          challenge: "ch",
          clientId: "cid",
          redirectUri: "https://a.b/api/x/callback",
          state: "st",
        }),
      );
      expect(u.origin + u.pathname).toBe("https://x.com/i/oauth2/authorize");
      expect(SCOPES).toStrictEqual([
        "tweet.read",
        "tweet.write",
        "users.read",
        "media",
        "offline.access",
      ]);
      expect(MEDIA_UPLOAD_SCOPE).toBe("media");
      expect(Object.fromEntries(u.searchParams)).toStrictEqual({
        client_id: "cid",
        code_challenge: "ch",
        code_challenge_method: "S256",
        redirect_uri: "https://a.b/api/x/callback",
        response_type: "code",
        scope: "tweet.read tweet.write users.read media offline.access",
        state: "st",
      });
    });

    it("treats media and legacy media.write as upload-capable", () => {
      expect(hasMediaUploadScope(["tweet.read", "media"])).toBeTruthy();
      expect(hasMediaUploadScope("tweet.write media.write offline.access")).toBeTruthy();
      expect(
        hasMediaUploadScope(["tweet.read", "tweet.write", "users.read", "offline.access"]),
      ).toBeFalsy();
      expect(hasMediaUploadScope("")).toBeFalsy();
    });

    it("seals tokens so the database never holds them in plain text", async () => {
      const key = sealKey(SECRET);
      const sealed = seal(key, "secret-token");
      expect(sealed).not.toContain("secret-token");
      await expect(Effect.runPromise(unseal(key, sealed))).resolves.toBe("secret-token");
    });
  });

  describe("Connect X", () => {
    it("exchanges the code with Basic auth and the verifier", async () => {
      const { u, x } = await connect();
      expect(u.searchParams.get("redirect_uri")).toBe("https://feed.example.com/api/x/callback");
      const exchange = must(
        x.seen.find((call) => call.url.endsWith("/2/oauth2/token")),
        "token request",
      );
      expect(exchange.headers.get("authorization")).toBe(
        `Basic ${Buffer.from("client-id:client-secret").toString("base64")}`,
      );
      const form = new URLSearchParams(exchange.body);
      expect({
        code: form.get("code"),
        grant_type: form.get("grant_type"),
        redirect_uri: form.get("redirect_uri"),
      }).toStrictEqual({
        code: "the-code",
        grant_type: "authorization_code",
        redirect_uri: "https://feed.example.com/api/x/callback",
      });
      expect(pkcePair(must(form.get("code_verifier"), "code_verifier")).challenge).toBe(
        u.searchParams.get("code_challenge"),
      );
    });

    it("looks up the account with the new access token, then stores it sealed", async () => {
      const { r, x } = await connect();
      expect(r).toStrictEqual({ username: "stefangarofalo" });
      const me = must(
        x.seen.find((call) => call.url.endsWith("/2/users/me")),
        "users/me request",
      );
      expect(me.headers.get("authorization")).toBe("Bearer access-0");
      await expect(status()).resolves.toMatchObject({
        canRefresh: true,
        canUploadMedia: true,
        connected: true,
        username: "stefangarofalo",
      });
      const row = await tokenRow();
      expect(JSON.stringify(row.v)).not.toContain("access-0");
      await expect(accessToken()).resolves.toBe("access-0");
    });

    it("a state can be used once, and only for 10 minutes", async () => {
      outgoing.use(fakeXAccount().send);
      const state = stateOf(await start());
      clock.advance(11 * 60_000);
      const expired = await finish({ code: "c", state });
      expect(expired.error).toMatch(/expired/u);
      const again = await connect();
      expect(again.r).toStrictEqual({ username: "stefangarofalo" });
      const reused = await finish({ code: "c", state: stateOf(again.u) });
      expect(reused.error).toMatch(/already used/u);
    });

    it("refuses a different X account than X_HANDLE, and a cancelled consent", async () => {
      const { r } = await connect(fakeXAccount({ username: "someone_else" }));
      expect(r.error).toMatch(/as @someone_else/u);
      const st = await status();
      expect(st.connected).toBeFalsy();
      await expect(finish({ error: "access_denied", state: "x" })).resolves.toStrictEqual({
        error: "You cancelled on X",
      });
    });

    it("uses X_REDIRECT_URI when set", async () => {
      newApp({ xRedirectUri: "https://stefan.example/api/x/callback" });
      const u = await start("https://preview-123.vercel.app/api/x/connect");
      expect(u.searchParams.get("redirect_uri")).toBe("https://stefan.example/api/x/callback");
    });

    it("refuses a token that lacks the media upload scope", async () => {
      const { r } = await connect(
        fakeXAccount({ scope: "tweet.read tweet.write users.read offline.access" }),
      );
      expect(r.error).toMatch(/media/u);
      const st = await status();
      expect(st.connected).toBeFalsy();
    });

    it("canUploadMedia is true for media and for legacy media.write tokens", async () => {
      await saveWithScope("tweet.read tweet.write users.read media offline.access");
      const media = await status();
      expect(media.canUploadMedia).toBeTruthy();
      await saveWithScope("tweet.read tweet.write users.read media.write offline.access");
      const legacy = await status();
      expect(legacy.canUploadMedia).toBeTruthy();
      await saveWithScope("tweet.read tweet.write users.read offline.access");
      const none = await status();
      expect(none.canUploadMedia).toBeFalsy();
    });

    it("stores the scope X returns (media), even when authorize asked for media.write historically", async () => {
      // Live X tokens echo the canonical `media` scope after consent.
      const { r } = await connect(
        fakeXAccount({ scope: "offline.access tweet.write media users.read tweet.read" }),
      );
      expect(r).toStrictEqual({ username: "stefangarofalo" });
      const st = await status();
      expect(st.scopes).toStrictEqual(expect.arrayContaining(["media", "tweet.write"]));
      expect(st.canUploadMedia).toBeTruthy();
    });
  });

  describe("token refresh", () => {
    it("refreshes 5 minutes before expiry and stores the rotated tokens", async () => {
      const { x } = await connect();
      clock.advance(2 * 3600e3 - 4 * 60_000);
      await expect(accessToken()).resolves.toBe("access-1");
      await expect(accessToken()).resolves.toBe("access-1");
      expect(x.refreshes()).toBe(1);
      clock.advance(2 * 3600e3);
      // used refresh-1, the rotated one
      await expect(accessToken()).resolves.toBe("access-2");
    });

    it("concurrent runs refresh once and all get the new token", async () => {
      const { x } = await connect(fakeXAccount({ refreshDelayMs: 30 }));
      clock.advance(3 * 3600e3);
      const got = await Promise.all([1, 2, 3, 4].map(() => accessToken()));
      expect(got).toStrictEqual(["access-1", "access-1", "access-1", "access-1"]);
      expect(x.refreshes()).toBe(1);
    });

    it("force refreshes after a 401 even while the token looks fresh", async () => {
      await connect();
      await expect(accessToken(true)).resolves.toBe("access-1");
    });

    it("a revoked refresh token marks the account for reconnecting", async () => {
      await connect();
      const stored = await tokenRow();
      const value = must(Option.getOrNull(decodeStoredToken(stored.v)), "stored token");
      await t.run(async (ctx) => {
        await ctx.db.patch(stored._id, {
          v: { ...value, refresh: seal(sealKey(SECRET), "stale") },
        });
      });
      clock.advance(3 * 3600e3);
      const failure = await withTokens((tokens) =>
        Effect.flip(tokens.accessToken({ force: false })),
      );
      expect(failure._tag).toBe("XNotConnected");
      const st = await status();
      expect(st.connected).toBeFalsy();
      expect(st.needsReconnect).toMatch(/invalid/u);
      expect(st.username).toBe("stefangarofalo");
    });

    it("nothing connected is XNotConnected", async () => {
      const failure = await withTokens((tokens) =>
        Effect.flip(tokens.accessToken({ force: false })),
      );
      expect(failure._tag).toBe("XNotConnected");
    });
  });

  describe("publishing with OAuth 2.0", () => {
    it("posts with the connected Bearer token; with no account it waits without spending attempts", async () => {
      await t.mutation(api.feed.upsert, {
        items: [{ caption: "hello", id: "p1", kind: "text", num: 1, version: 1 }],
        secret: SERVER_SECRET,
      });
      const rid = requestIdOf(
        await decide(t, { action: "post", caption: "hello", id: "p1", when: "now" }),
      );
      clock.advance(31_000);
      const x = fakeXAccount();
      outgoing.use(x.send);
      const posts = () => x.seen.filter((call) => call.url.endsWith("/2/tweets"));

      await publish();
      const waiting = must(await requestRow(t, rid), "request row");
      expect(waiting).toMatchObject({ attempts: 0, status: "queued" });
      expect(waiting.result).toMatch(/Connect X/u);
      expect(posts()).toHaveLength(0);

      await saveWithScopeAndToken("live-token");
      clock.advance(5 * 60_000 + 1);
      await publish();
      const posted = must(await requestRow(t, rid), "request row");
      expect(posted.status).toBe("posted");
      const [first] = posts();
      expect({
        authorization: first?.headers.get("authorization"),
        url: first?.url,
      }).toStrictEqual({ authorization: "Bearer live-token", url: "https://api.x.com/2/tweets" });
    });
  });
});
