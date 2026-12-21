import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Json } from "@/lib/json";
import type { Backend } from "@/lib/backend";
import {
  authorizeUrl,
  hasMediaUploadScope,
  MEDIA_UPLOAD_SCOPE,
  pkcePair,
  SCOPES,
} from "@/lib/x/oauth2";
import {
  connectionStatus,
  getAccessToken,
  saveConnection,
  seal,
  unseal,
  XNotConnected,
} from "@/lib/x/token-store";
import { finishConnect, startConnect } from "@/lib/x/connect";
import { createXClient } from "@/lib/x/client";
import { decide, upsertItems } from "@/lib/feed/items";
import { publishDue } from "@/lib/publish/publisher";
import { clock, must, requestRow, rows, testBackend } from "./helpers";
import type { TestConvex } from "./helpers";

const ENV = {
  SESSION_SECRET: "s".repeat(40),
  X_CLIENT_ID: "client-id",
  X_CLIENT_SECRET: "client-secret",
  X_HANDLE: "stefangarofalo",
  X_REDIRECT_URI: "",
};
const saved = new Map<string, string | undefined>();
let db: Backend;
let t: TestConvex;
const tokenRow = async () => {
  const kv = await rows(t, "kv");
  return must(
    kv.find((r) => r.k === "x_oauth"),
    "stored x_oauth row",
  );
};

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}
const ok = (j: Json) => Response.json(j, { status: 200 });
/** A fake X: token endpoint and /2/users/me. Each refresh rotates both tokens; an old refresh token is rejected. */
const fakeX = (opts: { username?: string; scope?: string; refreshDelayMs?: number } = {}) => {
  const calls: Call[] = [];
  let liveRefresh = "refresh-0";
  let n = 0;
  const f: typeof fetch = async (input, init) => {
    const url = String(input);
    const c: Call = {
      body: String(init?.body ?? ""),
      headers: Object.fromEntries(new Headers(init?.headers)),
      method: init?.method || "GET",
      url,
    };
    calls.push(c);
    if (url.endsWith("/2/oauth2/token")) {
      const form = new URLSearchParams(c.body);
      if (form.get("grant_type") === "authorization_code") {
        return ok({
          access_token: "access-0",
          expires_in: 7200,
          refresh_token: "refresh-0",
          scope: opts.scope ?? SCOPES.join(" "),
          token_type: "bearer",
        });
      }
      if (opts.refreshDelayMs) {
        await delay(opts.refreshDelayMs);
      }
      if (form.get("refresh_token") !== liveRefresh) {
        return Response.json(
          {
            error: "invalid_request",
            error_description: "Value passed for the token was invalid.",
          },
          { status: 400 },
        );
      }
      n += 1;
      liveRefresh = `refresh-${n}`;
      return ok({
        access_token: `access-${n}`,
        expires_in: 7200,
        refresh_token: liveRefresh,
        scope: SCOPES.join(" "),
        token_type: "bearer",
      });
    }
    if (url.endsWith("/2/users/me")) {
      return ok({
        data: { id: "42", name: "Stefan", username: opts.username ?? "stefangarofalo" },
      });
    }
    return new Response("{}", { status: 404 });
  };
  return { calls, f, refreshes: () => n };
};

/** The authorize URL startConnect handed back (fails the test on a config error). */
const authorizeUrlOf = (s: Awaited<ReturnType<typeof startConnect>>) => {
  if ("error" in s) {
    throw new Error(s.error);
  }
  return new URL(must(s.url, "authorize url"));
};
const stateOf = (u: URL) => must(u.searchParams.get("state"), "state in authorize url");

const connect = async (x = fakeX()) => {
  const req = new Request("https://feed.example.com/api/x/connect");
  const u = authorizeUrlOf(await startConnect(db, req));
  const r = await finishConnect(db, new URLSearchParams({ code: "the-code", state: stateOf(u) }), {
    fetch: x.f,
  });
  return { r, u, x };
};

const saveWithScope = (scope: string) =>
  saveConnection(
    db,
    {
      accessToken: "a",
      expiresAt: Date.now() + 3600e3,
      refreshToken: "r",
      scope,
    },
    { id: "1", username: "stefangarofalo" },
  );

describe("X OAuth 2.0", () => {
  beforeEach(() => {
    for (const [k, v] of Object.entries(ENV)) {
      saved.set(k, process.env[k]);
      process.env[k] = v;
    }
    clock.set(Date.parse("2026-12-21T10:00:00Z"));
    ({ backend: db, t } = testBackend());
  });
  afterEach(async () => {
    await t.finishInProgressScheduledFunctions();
    clock.reset();
    for (const k of Object.keys(ENV)) {
      const before = saved.get(k);
      if (before === undefined) {
        Reflect.deleteProperty(process.env, k);
      } else {
        process.env[k] = before;
      }
    }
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

    it("seals tokens so the database never holds them in plain text", () => {
      const s = seal("secret-token");
      expect(s).not.toContain("secret-token");
      expect(unseal(s)).toBe("secret-token");
    });
  });

  describe("Connect X", () => {
    it("exchanges the code with Basic auth and the verifier", async () => {
      const { u, x } = await connect();
      expect(u.searchParams.get("redirect_uri")).toBe("https://feed.example.com/api/x/callback");
      const tok = must(
        x.calls.find((c) => c.url.endsWith("/2/oauth2/token")),
        "token request",
      );
      expect(tok.headers.authorization).toBe(
        `Basic ${Buffer.from("client-id:client-secret").toString("base64")}`,
      );
      const form = new URLSearchParams(tok.body);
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
        x.calls.find((c) => c.url.endsWith("/2/users/me")),
        "users/me request",
      );
      expect(me.headers.authorization).toBe("Bearer access-0");
      const st = await connectionStatus(db);
      expect(st).toMatchObject({
        canRefresh: true,
        canUploadMedia: true,
        connected: true,
        username: "stefangarofalo",
      });
      const row = await tokenRow();
      expect(JSON.stringify(row.v)).not.toContain("access-0");
      await expect(getAccessToken(db)).resolves.toBe("access-0");
    });

    it("a state can be used once, and only for 10 minutes", async () => {
      const s = await startConnect(db, new Request("https://feed.example.com/api/x/connect"));
      const state = stateOf(authorizeUrlOf(s));
      clock.advance(11 * 60_000);
      await expect(
        finishConnect(db, new URLSearchParams({ code: "c", state }), { fetch: fakeX().f }),
      ).resolves.toMatchObject({ error: expect.stringMatching(/expired/u) });
      const again = await connect();
      expect(again.r).toStrictEqual({ username: "stefangarofalo" });
      await expect(
        finishConnect(db, new URLSearchParams({ code: "c", state: stateOf(again.u) }), {
          fetch: fakeX().f,
        }),
      ).resolves.toMatchObject({ error: expect.stringMatching(/already used/u) });
    });

    it("refuses a different X account than X_HANDLE, and a cancelled consent", async () => {
      const { r } = await connect(fakeX({ username: "someone_else" }));
      expect(r).toMatchObject({ error: expect.stringMatching(/as @someone_else/u) });
      const st = await connectionStatus(db);
      expect(st.connected).toBeFalsy();
      await expect(
        finishConnect(db, new URLSearchParams({ error: "access_denied", state: "x" })),
      ).resolves.toStrictEqual({ error: "You cancelled on X" });
    });

    it("uses X_REDIRECT_URI when set", async () => {
      process.env.X_REDIRECT_URI = "https://stefan.example/api/x/callback";
      const s = await startConnect(db, new Request("https://preview-123.vercel.app/api/x/connect"));
      expect(authorizeUrlOf(s).searchParams.get("redirect_uri")).toBe(
        "https://stefan.example/api/x/callback",
      );
    });

    it("refuses a token that lacks the media upload scope", async () => {
      const { r } = await connect(
        fakeX({ scope: "tweet.read tweet.write users.read offline.access" }),
      );
      expect(r).toMatchObject({ error: expect.stringMatching(/media/u) });
      const st = await connectionStatus(db);
      expect(st.connected).toBeFalsy();
    });

    it("canUploadMedia is true for media and for legacy media.write tokens", async () => {
      await saveWithScope("tweet.read tweet.write users.read media offline.access");
      const media = await connectionStatus(db);
      expect(media.canUploadMedia).toBeTruthy();
      await saveWithScope("tweet.read tweet.write users.read media.write offline.access");
      const legacy = await connectionStatus(db);
      expect(legacy.canUploadMedia).toBeTruthy();
      await saveWithScope("tweet.read tweet.write users.read offline.access");
      const none = await connectionStatus(db);
      expect(none.canUploadMedia).toBeFalsy();
    });

    it("stores the scope X returns (media), even when authorize asked for media.write historically", async () => {
      // Live X tokens echo the canonical `media` scope after consent.
      const { r } = await connect(
        fakeX({ scope: "offline.access tweet.write media users.read tweet.read" }),
      );
      expect(r).toStrictEqual({ username: "stefangarofalo" });
      const st = await connectionStatus(db);
      expect(st.scopes).toStrictEqual(expect.arrayContaining(["media", "tweet.write"]));
      expect(st.canUploadMedia).toBeTruthy();
    });
  });

  describe("token refresh", () => {
    it("refreshes 5 minutes before expiry and stores the rotated tokens", async () => {
      const { x } = await connect();
      clock.advance(2 * 3600e3 - 4 * 60_000);
      await expect(getAccessToken(db, { http: { fetch: x.f } })).resolves.toBe("access-1");
      await expect(getAccessToken(db, { http: { fetch: x.f } })).resolves.toBe("access-1");
      expect(x.refreshes()).toBe(1);
      clock.advance(2 * 3600e3);
      // used refresh-1, the rotated one
      await expect(getAccessToken(db, { http: { fetch: x.f } })).resolves.toBe("access-2");
    });

    it("concurrent runs refresh once and all get the new token", async () => {
      const { x } = await connect(fakeX({ refreshDelayMs: 30 }));
      clock.advance(3 * 3600e3);
      const got = await Promise.all(
        [1, 2, 3, 4].map(() => getAccessToken(db, { http: { fetch: x.f } })),
      );
      expect(got).toStrictEqual(["access-1", "access-1", "access-1", "access-1"]);
      expect(x.refreshes()).toBe(1);
    });

    it("force refreshes after a 401 even while the token looks fresh", async () => {
      const { x } = await connect();
      await expect(getAccessToken(db, { force: true, http: { fetch: x.f } })).resolves.toBe(
        "access-1",
      );
    });

    it("a revoked refresh token marks the account for reconnecting", async () => {
      const { x } = await connect();
      const stored = await tokenRow();
      await t.run(async (ctx) => {
        await ctx.db.patch(stored._id, { v: { ...stored.v, refresh: seal("stale") } });
      });
      clock.advance(3 * 3600e3);
      const e = await getAccessToken(db, { http: { fetch: x.f } }).catch((error) => error);
      expect(e).toBeInstanceOf(XNotConnected);
      const st = await connectionStatus(db);
      expect(st.connected).toBeFalsy();
      expect(st.needsReconnect).toMatch(/invalid/u);
      expect(st.username).toBe("stefangarofalo");
    });

    it("nothing connected is XNotConnected", async () => {
      await expect(getAccessToken(db).catch((error) => error)).resolves.toBeInstanceOf(
        XNotConnected,
      );
    });
  });

  describe("publishing with OAuth 2.0", () => {
    it("posts with the connected Bearer token; with no account it waits without spending attempts", async () => {
      await upsertItems(db, [{ caption: "hello", id: "p1", kind: "text", num: 1, version: 1 }]);
      const decided = await decide(db, { action: "post", caption: "hello", id: "p1", when: "now" });
      const r = await decided.json();
      clock.advance(31_000);
      const posts: Call[] = [];
      const api: typeof fetch = (input, init) => {
        posts.push({
          body: String(init?.body),
          headers: Object.fromEntries(new Headers(init?.headers)),
          method: must(init?.method, "request method"),
          url: String(input),
        });
        return Promise.resolve(
          Response.json({ data: { id: "1900", text: "hello" } }, { status: 201 }),
        );
      };
      const x = createXClient({
        fetch: api,
        token: ({ force } = {}) => getAccessToken(db, { force }),
      });
      const deps = {
        backend: db,
        handle: "stefangarofalo",
        readMedia: () => Promise.resolve({ contentType: "image/png", data: new Uint8Array() }),
        x,
      };

      await publishDue(deps);
      const waiting = must(await requestRow(t, r.requestId), "request row");
      expect(waiting).toMatchObject({
        attempts: 0,
        result: expect.stringMatching(/Connect X/u),
        status: "queued",
      });
      expect(posts).toHaveLength(0);

      await saveConnection(
        db,
        {
          accessToken: "live-token",
          expiresAt: Date.now() + 3600e3 * 100,
          refreshToken: "r",
          scope: SCOPES.join(" "),
        },
        { id: "42", username: "stefangarofalo" },
      );
      clock.advance(5 * 60_000 + 1);
      await publishDue(deps);
      const posted = must(await requestRow(t, r.requestId), "request row");
      expect(posted.status).toBe("posted");
      expect(posts[0]).toMatchObject({
        headers: { authorization: "Bearer live-token" },
        url: "https://api.x.com/2/tweets",
      });
    });
  });
});
