import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { dryRunClient, makeXClient } from "@/server/integrations/x/client";
import type { TokenSource, XClientOptions } from "@/server/integrations/x/client";
import { quoteTweetId, quoteUrl, xLength } from "@/server/integrations/x/text";
import { fakeServer } from "./support/app";
import type { SeenRequest } from "./support/app";
import { must } from "./support/publish";
import { formBody, jsonBody, reply, runOver } from "./support/x";

type Answer = (request: SeenRequest) => Response;

/** A fake X answering with `answer`; `Error` answers fail the request like a network error. */
const xServer = (answer: Answer | (() => never)) => fakeServer((request) => answer(request));

const token: TokenSource = () => Effect.succeed("user-token");

/** Runs `use` with a client talking to `server` (STATUS waits return at once). */
const withClient = <A, E>(
  server: ReturnType<typeof fakeServer>,
  use: (client: Effect.Success<ReturnType<typeof makeXClient>>) => Effect.Effect<A, E>,
  options: Partial<XClientOptions> = {},
) => runOver(server.send)(Effect.flatMap(makeXClient({ token, ...options }), use));

/** initialize and finalize answer with the media id and no processing_info; append answers 204. */
const plainUpload =
  (id: string): Answer =>
  (request) =>
    request.url.endsWith("/initialize") || request.url.endsWith("/finalize")
      ? reply({ data: { id } })
      : new Response(null, { status: 204 });

/** The failure a post ends with (the test fails when it succeeds). */
const failedPost = (answer: Answer | (() => never)) =>
  withClient(xServer(answer), (client) => Effect.flip(client.createTweet({ text: "x" })));

const networkError = (message: string) => () => {
  throw new Error(message);
};

/** A token source that records whether each request asked for a refresh. */
const refreshingToken = () => {
  const asked: boolean[] = [];
  const source: TokenSource = ({ force }) => {
    asked.push(force);
    return Effect.succeed(force ? "new-token" : "old-token");
  };
  return { asked, source };
};

describe("X API v2 client", () => {
  it("posts text, quote and reply with the right v2 body", async () => {
    const server = xServer(() => reply({ data: { id: "1871", text: "hi" } }, 201));
    const posted = await withClient(server, (client) =>
      Effect.all([
        client.createTweet({ text: "hi" }),
        client.createTweet({ mediaIds: ["m1"], quoteTweetId: "42", text: "q" }),
        client.createTweet({ inReplyTo: "1871", text: "r" }),
      ]),
    );
    expect(posted[0]).toStrictEqual({ id: "1871", text: "hi" });
    expect(server.seen.map((call) => [call.method, call.url])).toStrictEqual(
      Array.from({ length: 3 }, () => ["POST", "https://api.x.com/2/tweets"]),
    );
    expect(server.seen.map(jsonBody)).toStrictEqual([
      { text: "hi" },
      { media: { media_ids: ["m1"] }, quote_tweet_id: "42", text: "q" },
      { reply: { in_reply_to_tweet_id: "1871" }, text: "r" },
    ]);
    const [first] = server.seen;
    expect({
      authorization: first?.headers.get("authorization"),
      type: first?.headers.get("content-type"),
    }).toStrictEqual({ authorization: "Bearer user-token", type: "application/json" });
  });

  it("uploads a video in chunks, then polls STATUS until it succeeds", async () => {
    let polls = 0;
    const server = xServer((request) => {
      if (request.url.endsWith("/2/media/upload/initialize")) {
        return reply({ data: { expires_after_secs: 86_400, id: "M1", media_key: "7_M1" } });
      }
      if (request.url.includes("/append")) {
        return new Response(null, { status: 204 });
      }
      if (request.url.endsWith("/finalize")) {
        return reply({
          data: { id: "M1", processing_info: { check_after_secs: 1, state: "pending" } },
        });
      }
      if (request.url.includes("command=STATUS")) {
        polls += 1;
        return reply({
          data: {
            id: "M1",
            processing_info:
              polls < 3 ? { check_after_secs: 2, state: "in_progress" } : { state: "succeeded" },
          },
        });
      }
      return new Response(null, { status: 404 });
    });
    const id = await withClient(
      server,
      (client) => client.uploadMedia({ contentType: "video/mp4", data: new Uint8Array(10) }),
      { chunkBytes: 4 },
    );
    expect(id).toBe("M1");
    expect(jsonBody(must(server.seen[0], "initialize"))).toStrictEqual({
      media_category: "tweet_video",
      media_type: "video/mp4",
      total_bytes: 10,
    });
    const appends = await Promise.all(
      server.seen.filter((call) => call.url.includes("/append")).map(formBody),
    );
    expect(appends.map((form) => form.get("segment_index"))).toStrictEqual(["0", "1", "2"]);
    const last = must(appends[2], "third segment").get("media");
    expect(last instanceof Blob ? last.size : null).toBe(2);
    const statusCalls = server.seen.filter((call) => call.url.includes("STATUS"));
    expect(statusCalls.map((call) => call.method)).toStrictEqual(["GET", "GET", "GET"]);
  });

  it("images skip polling when finalize has no processing_info", async () => {
    const server = xServer(plainUpload("I1"));
    await expect(
      withClient(server, (client) =>
        client.uploadMedia({ contentType: "image/png", data: new Uint8Array(3) }),
      ),
    ).resolves.toBe("I1");
    expect(jsonBody(must(server.seen[0], "initialize"))).toMatchObject({
      media_category: "tweet_image",
    });
    expect(server.seen.some((call) => call.url.includes("STATUS"))).toBeFalsy();
  });

  it("hands back the media id when processing outlasts the deadline", async () => {
    const server = xServer((request) => {
      if (request.url.endsWith("/initialize")) {
        return reply({ data: { id: "V9" } });
      }
      if (request.url.endsWith("/finalize")) {
        return reply({
          data: { id: "V9", processing_info: { check_after_secs: 60, state: "in_progress" } },
        });
      }
      return new Response(null, { status: 204 });
    });
    const failure = await withClient(server, (client) =>
      Effect.flip(
        client.uploadMedia({
          contentType: "video/mp4",
          data: new Uint8Array(3),
          deadline: Date.now() + 10_000,
        }),
      ),
    );
    expect(failure).toMatchObject({ _tag: "XMediaPending", mediaId: "V9" });
  });

  describe("classifies failures so a post is never retried blind", () => {
    it("a network error on a post is unknown", async () => {
      const failure = await failedPost(networkError("socket hang up"));
      expect(failure).toMatchObject({ _tag: "XApiError", kind: "unknown" });
    });

    it("a 5xx on a post is unknown", async () => {
      const failure = await failedPost(() => reply({ title: "Service Unavailable" }, 503));
      expect(failure).toMatchObject({ kind: "unknown" });
    });

    it("a duplicate-content 403 is definite", async () => {
      const failure = await failedPost(() =>
        reply({ detail: "You are not allowed to create a Tweet with duplicate content." }, 403),
      );
      expect(failure).toMatchObject({ kind: "definite", status: 403 });
      expect(failure.message).toContain("duplicate content");
    });

    it("a 429 is rate limited until the reset time", async () => {
      const failure = await failedPost(() =>
        reply({ title: "Too Many Requests" }, 429, { "x-rate-limit-reset": "1900000000" }),
      );
      expect(failure).toMatchObject({ kind: "rate_limited", retryAt: 1_900_000_000 * 1000 });
    });

    it("a network error on an upload is definite", async () => {
      const failure = await withClient(xServer(networkError("ECONNRESET")), (client) =>
        Effect.flip(client.uploadMedia({ contentType: "image/png", data: new Uint8Array(1) })),
      );
      // nothing is posted by an upload
      expect(failure).toMatchObject({ kind: "definite" });
    });

    it("a created post without an id is unknown", async () => {
      const failure = await failedPost(() => reply({ data: {} }, 201));
      expect(failure).toMatchObject({ kind: "unknown" });
    });
  });

  it("uses the user Bearer token on media upload too", async () => {
    const server = xServer(plainUpload("I1"));
    await withClient(server, (client) =>
      client.uploadMedia({ contentType: "image/png", data: new Uint8Array(3) }),
    );
    expect(server.seen.map((call) => call.headers.get("authorization"))).toStrictEqual(
      Array.from({ length: server.seen.length }, () => "Bearer user-token"),
    );
    expect(server.seen[0]?.url).toBe("https://api.x.com/2/media/upload/initialize");
  });

  describe("a 401 gets one retry with a refreshed token, then fails as definite", () => {
    it("retries once with a refreshed token", async () => {
      const { asked, source } = refreshingToken();
      const server = xServer((request) =>
        request.headers.get("authorization") === "Bearer old-token"
          ? reply({ title: "Unauthorized" }, 401)
          : reply({ data: { id: "7", text: "x" } }, 201),
      );
      const posted = await withClient(server, (client) => client.createTweet({ text: "x" }), {
        token: source,
      });
      expect(posted.id).toBe("7");
      expect(asked).toStrictEqual([false, true]);
      expect(server.seen.map((call) => call.headers.get("authorization"))).toStrictEqual([
        "Bearer old-token",
        "Bearer new-token",
      ]);
    });

    it("fails as definite when the refreshed token is also refused", async () => {
      const { source } = refreshingToken();
      const server = xServer(() => reply({ title: "Unauthorized" }, 401));
      const failure = await withClient(
        server,
        (client) => Effect.flip(client.createTweet({ text: "x" })),
        { token: source },
      );
      expect(failure).toMatchObject({ kind: "definite", status: 401 });
      expect(server.seen).toHaveLength(2);
    });
  });

  it("a 403 on media upload says the media scope is missing and to reconnect", async () => {
    const failure = await withClient(
      xServer(() => reply({ title: "Forbidden" }, 403)),
      (client) =>
        Effect.flip(client.uploadMedia({ contentType: "image/png", data: new Uint8Array(1) })),
    );
    expect(failure.message).toMatch(/media scope/u);
    expect(failure.message).toMatch(/Reconnect X/u);
  });

  it("PNG image upload uses tweet_image and initialize/append/finalize", async () => {
    const server = xServer((request) => {
      if (request.url.endsWith("/2/media/upload/initialize")) {
        return reply({ data: { id: "PNG1" } });
      }
      if (request.url.includes("/append")) {
        return new Response(null, { status: 204 });
      }
      if (request.url.endsWith("/finalize")) {
        return reply({ data: { id: "PNG1" } });
      }
      return new Response(null, { status: 404 });
    });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await expect(
      withClient(server, (client) => client.uploadMedia({ contentType: "image/png", data: png })),
    ).resolves.toBe("PNG1");
    expect(jsonBody(must(server.seen[0], "initialize"))).toStrictEqual({
      media_category: "tweet_image",
      media_type: "image/png",
      total_bytes: 8,
    });
    expect(server.seen.map((call) => call.url)).toStrictEqual([
      "https://api.x.com/2/media/upload/initialize",
      "https://api.x.com/2/media/upload/PNG1/append",
      "https://api.x.com/2/media/upload/PNG1/finalize",
    ]);
    expect(
      server.seen.every((call) => call.headers.get("authorization") === "Bearer user-token"),
    ).toBeTruthy();
  });

  it("dry run never calls fetch", async () => {
    const server = xServer(() => reply({}, 500));
    const [posted, media] = await runOver(server.send)(
      Effect.all([
        dryRunClient.createTweet({ text: "hello" }),
        dryRunClient.uploadMedia({ contentType: "image/png", data: new Uint8Array(2) }),
      ]),
    );
    expect(dryRunClient.dryRun).toBeTruthy();
    expect(posted.id).toMatch(/^dry-/u);
    expect(media).toMatch(/^dry-media-/u);
    expect(server.seen).toHaveLength(0);
  });
});

describe("text rules", () => {
  it("extracts quote ids from x.com and twitter.com links", () => {
    const scriptScheme = "javascript";
    expect(quoteTweetId("https://x.com/EffectTS_/status/1869999999999999999?s=20")).toBe(
      "1869999999999999999",
    );
    expect(quoteUrl("https://twitter.com/someone/status/123/photo/1")).toBe(
      "https://x.com/someone/status/123",
    );
    expect(quoteUrl("x.com/stefangarofalo/status/2135393022338855171")).toBe(
      "https://x.com/stefangarofalo/status/2135393022338855171",
    );
    expect(quoteUrl("https://evil.com/x.com/a/status/1")).toBeNull();
    expect(quoteTweetId(`${scriptScheme}:alert(1)`)).toBeNull();
  });

  it("counts like X: plain text 1 per character, URLs 23", () => {
    expect(xLength("hello")).toBe(5);
    expect(xLength("see https://effect.website/docs/a/very/long/path/indeed")).toBe(4 + 23);
    expect(xLength("é")).toBe(1);
  });

  it("counts like X: emoji 2, CJK 2", () => {
    expect(xLength("🚀")).toBe(2);
    expect(xLength("👩‍💻")).toBe(2);
    expect(xLength("日本")).toBe(4);
  });
});
