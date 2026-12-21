import { describe, expect, it } from "vitest";
import type { Json } from "@/lib/json";
import { createDryRunClient, createXClient, XApiError, XMediaPending } from "@/lib/x/client";
import type { TokenSource, XClientOptions } from "@/lib/x/client";
import { quoteTweetId, quoteUrl, xLength } from "@/lib/x/text";
import { must } from "./helpers";

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: BodyInit | null | undefined;
}
interface Reply {
  status?: number;
  json?: Json;
  headers?: Record<string, string>;
}

const mockFetch = (handler: (c: Call) => Reply | Error) => {
  const calls: Call[] = [];
  const f: typeof fetch = (input, init) => {
    const c: Call = {
      body: init?.body,
      headers: Object.fromEntries(new Headers(init?.headers)),
      method: must(init?.method, "request method"),
      url: String(input),
    };
    calls.push(c);
    const r = handler(c);
    if (r instanceof Error) {
      return Promise.reject(r);
    }
    return Promise.resolve(
      new Response(r.json === undefined ? null : JSON.stringify(r.json), {
        headers: r.headers,
        status: r.status ?? 200,
      }),
    );
  };
  return { calls, f };
};
const client = (f: typeof fetch, extra: Partial<XClientOptions> = {}) =>
  createXClient({
    fetch: f,
    sleep: () => Promise.resolve(),
    token: () => Promise.resolve("user-token"),
    ...extra,
  });

/** The JSON body a call sent. */
const jsonBody = (c: Call) => JSON.parse(String(c.body));
/** The multipart body a call sent. */
const formBody = (c: Call) => {
  if (!(c.body instanceof FormData)) {
    throw new TypeError(`expected a multipart body for ${c.url}`);
  }
  return c.body;
};
const blobField = (form: FormData, name: string) => {
  const value = form.get(name);
  if (!(value instanceof Blob)) {
    throw new TypeError(`expected a file in form field ${name}`);
  }
  return value;
};
/** initialize and finalize answer with the media id and no processing_info; append answers 204. */
const plainUpload =
  (id: string) =>
  (c: Call): Reply => {
    if (c.url.endsWith("/initialize") || c.url.endsWith("/finalize")) {
      return { json: { data: { id } } };
    }
    return { status: 204 };
  };
/** The XApiError a post fails with; anything else (including success) fails the test. */
const failedPost = async (reply: Reply | Error): Promise<XApiError> => {
  try {
    await client(mockFetch(() => reply).f).createTweet({ text: "x" });
  } catch (error) {
    if (error instanceof XApiError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the post to fail");
};
/** A token source that records whether each request asked for a refresh. */
const refreshingToken = () => {
  const asked: boolean[] = [];
  const token: TokenSource = ({ force = false } = {}) => {
    asked.push(force);
    return Promise.resolve(force ? "new-token" : "old-token");
  };
  return { asked, token };
};

describe("X API v2 client", () => {
  it("posts text, quote and reply with the right v2 body", async () => {
    const { f, calls } = mockFetch(() => ({
      json: { data: { id: "1871", text: "hi" } },
      status: 201,
    }));
    const x = client(f);
    await expect(x.createTweet({ text: "hi" })).resolves.toStrictEqual({ id: "1871", text: "hi" });
    await x.createTweet({ mediaIds: ["m1"], quoteTweetId: "42", text: "q" });
    await x.createTweet({ inReplyTo: "1871", text: "r" });
    expect(calls.map((c) => [c.method, c.url])).toStrictEqual(
      Array.from({ length: 3 }, () => ["POST", "https://api.x.com/2/tweets"]),
    );
    expect(calls.map(jsonBody)).toStrictEqual([
      { text: "hi" },
      {
        media: { media_ids: ["m1"] },
        quote_tweet_id: "42",
        text: "q",
      },
      {
        reply: { in_reply_to_tweet_id: "1871" },
        text: "r",
      },
    ]);
    expect(calls[0].headers).toMatchObject({
      authorization: "Bearer user-token",
      "content-type": "application/json",
    });
  });

  it("uploads a video in chunks, then polls STATUS until it succeeds", async () => {
    let polls = 0;
    const { f, calls } = mockFetch((c) => {
      if (c.url.endsWith("/2/media/upload/initialize")) {
        return { json: { data: { expires_after_secs: 86_400, id: "M1", media_key: "7_M1" } } };
      }
      if (c.url.includes("/append")) {
        return { status: 204 };
      }
      if (c.url.endsWith("/finalize")) {
        return {
          json: { data: { id: "M1", processing_info: { check_after_secs: 1, state: "pending" } } },
        };
      }
      if (c.url.includes("command=STATUS")) {
        polls += 1;
        return {
          json: {
            data: {
              id: "M1",
              processing_info:
                polls < 3 ? { check_after_secs: 2, state: "in_progress" } : { state: "succeeded" },
            },
          },
        };
      }
      return { status: 404 };
    });
    const x = client(f, { chunkBytes: 4 });
    const id = await x.uploadMedia(new Uint8Array(10), "video/mp4");
    expect(id).toBe("M1");
    expect(jsonBody(calls[0])).toStrictEqual({
      media_category: "tweet_video",
      media_type: "video/mp4",
      total_bytes: 10,
    });
    const appends = calls.filter((c) => c.url.includes("/append"));
    expect(appends.map((c) => formBody(c).get("segment_index"))).toStrictEqual(["0", "1", "2"]);
    expect(blobField(formBody(appends[2]), "media").size).toBe(2);
    const statusCalls = calls.filter((c) => c.url.includes("STATUS"));
    expect(statusCalls.map((c) => c.method)).toStrictEqual(["GET", "GET", "GET"]);
  });

  it("images skip polling when finalize has no processing_info", async () => {
    const { f, calls } = mockFetch(plainUpload("I1"));
    await expect(client(f).uploadMedia(new Uint8Array(3), "image/png")).resolves.toBe("I1");
    expect(jsonBody(calls[0]).media_category).toBe("tweet_image");
    expect(calls.some((c) => c.url.includes("STATUS"))).toBeFalsy();
  });

  it("hands back the media id when processing outlasts the deadline", async () => {
    const { f } = mockFetch((c) => {
      if (c.url.endsWith("/initialize")) {
        return { json: { data: { id: "V9" } } };
      }
      if (c.url.endsWith("/finalize")) {
        return {
          json: {
            data: { id: "V9", processing_info: { check_after_secs: 60, state: "in_progress" } },
          },
        };
      }
      return { status: 204 };
    });
    const e = await client(f, { now: () => 0 })
      .uploadMedia(new Uint8Array(3), "video/mp4", { deadline: 10_000 })
      .catch((error) => error);
    expect(e).toBeInstanceOf(XMediaPending);
    expect(e.mediaId).toBe("V9");
  });

  describe("classifies failures so a post is never retried blind", () => {
    it("a network error on a post is unknown", async () => {
      const net = await failedPost(new Error("socket hang up"));
      expect(net).toBeInstanceOf(XApiError);
      expect(net.kind).toBe("unknown");
    });

    it("a 5xx on a post is unknown", async () => {
      const s5 = await failedPost({ json: { title: "Service Unavailable" }, status: 503 });
      expect(s5.kind).toBe("unknown");
    });

    it("a duplicate-content 403 is definite", async () => {
      const dup = await failedPost({
        json: { detail: "You are not allowed to create a Tweet with duplicate content." },
        status: 403,
      });
      expect(dup.kind).toBe("definite");
      expect(dup.status).toBe(403);
      expect(dup.message).toContain("duplicate content");
    });

    it("a 429 is rate limited until the reset time", async () => {
      const rl = await failedPost({
        headers: { "x-rate-limit-reset": "1900000000" },
        json: { title: "Too Many Requests" },
        status: 429,
      });
      expect(rl.kind).toBe("rate_limited");
      expect(rl.retryAt).toBe(1_900_000_000 * 1000);
    });

    it("a network error on an upload is definite", async () => {
      const upNet = await client(mockFetch(() => new Error("ECONNRESET")).f)
        .uploadMedia(new Uint8Array(1), "image/png")
        .catch((error) => error);
      // nothing is posted by an upload
      expect(upNet.kind).toBe("definite");
    });

    it("a created post without an id is unknown", async () => {
      const noId = await failedPost({ json: { data: {} }, status: 201 });
      expect(noId.kind).toBe("unknown");
    });
  });

  it("uses the user Bearer token on media upload too", async () => {
    const { f, calls } = mockFetch(plainUpload("I1"));
    await client(f).uploadMedia(new Uint8Array(3), "image/png");
    expect(calls.map((c) => c.headers.authorization)).toStrictEqual(
      Array.from({ length: calls.length }, () => "Bearer user-token"),
    );
    expect(calls[0].url).toBe("https://api.x.com/2/media/upload/initialize");
  });

  describe("a 401 gets one retry with a refreshed token, then fails as definite", () => {
    it("retries once with a refreshed token", async () => {
      const { asked, token } = refreshingToken();
      const ok = mockFetch((c) =>
        c.headers.authorization === "Bearer old-token"
          ? { json: { title: "Unauthorized" }, status: 401 }
          : { json: { data: { id: "7", text: "x" } }, status: 201 },
      );
      const posted = await createXClient({ fetch: ok.f, token }).createTweet({ text: "x" });
      expect(posted.id).toBe("7");
      expect(asked).toStrictEqual([false, true]);
      expect(ok.calls.map((c) => c.headers.authorization)).toStrictEqual([
        "Bearer old-token",
        "Bearer new-token",
      ]);
    });

    it("fails as definite when the refreshed token is also refused", async () => {
      const { token } = refreshingToken();
      const dead = mockFetch(() => ({ json: { title: "Unauthorized" }, status: 401 }));
      const e = await createXClient({ fetch: dead.f, token })
        .createTweet({ text: "x" })
        .catch((error) => error);
      expect(e.kind).toBe("definite");
      expect(e.status).toBe(401);
      expect(dead.calls).toHaveLength(2);
    });
  });

  it("a 403 on media upload says the media scope is missing and to reconnect", async () => {
    const e = await client(mockFetch(() => ({ json: { title: "Forbidden" }, status: 403 })).f)
      .uploadMedia(new Uint8Array(1), "image/png")
      .catch((error) => error);
    expect(e.message).toMatch(/media scope/u);
    expect(e.message).toMatch(/Reconnect X/u);
  });

  it("PNG image upload uses tweet_image and initialize/append/finalize", async () => {
    const { f, calls } = mockFetch((c) => {
      if (c.url.endsWith("/2/media/upload/initialize")) {
        return { json: { data: { id: "PNG1" } } };
      }
      if (c.url.includes("/append")) {
        return { status: 204 };
      }
      if (c.url.endsWith("/finalize")) {
        return { json: { data: { id: "PNG1" } } };
      }
      return { status: 404 };
    });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await expect(client(f).uploadMedia(png, "image/png")).resolves.toBe("PNG1");
    expect(jsonBody(calls[0])).toStrictEqual({
      media_category: "tweet_image",
      media_type: "image/png",
      total_bytes: 8,
    });
    expect(calls.map((c) => c.url)).toStrictEqual([
      "https://api.x.com/2/media/upload/initialize",
      "https://api.x.com/2/media/upload/PNG1/append",
      "https://api.x.com/2/media/upload/PNG1/finalize",
    ]);
    expect(calls.every((c) => c.headers.authorization === "Bearer user-token")).toBeTruthy();
  });

  it("dry run never calls fetch", async () => {
    const x = createDryRunClient();
    expect(x.dryRun).toBeTruthy();
    const posted = await x.createTweet({ text: "hello" });
    expect(posted.id).toMatch(/^dry-/u);
    await expect(x.uploadMedia(new Uint8Array(2), "image/png")).resolves.toMatch(/^dry-media-/u);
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
