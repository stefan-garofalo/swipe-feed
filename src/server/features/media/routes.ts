// Media routes: serving stored files to the owner or the agent, the phone's reference uploads, and the agent CLI's
// two-step upload (a client token, then a commit that records the stored object in Convex).
import { api } from "@convex/_generated/api";
import * as Clock from "effect/Clock";
import type { HandleUploadBody } from "@vercel/blob/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ConvexBackend } from "../../integrations/convex/backend";
import { BlobStore } from "../../integrations/blob/store";
import { BadRequest, NotFound, Unauthorized } from "../../platform/http/errors";
import { decodeBody, readJsonBody } from "../../platform/http/request";
import type { JsonBody } from "../../platform/http/request";
import { json } from "../../platform/http/response";
import { agentRoute, ownerOrAgentRoute, publicRoute } from "../../platform/http/route";
import { Auth, sameOrigin } from "../auth/service";
import { MEDIA_TYPES, REF_TYPES, UPLOAD_PATH, validKey } from "./contract";
import { MediaKeyBody, UploadEvent } from "./schemas";

const PASSED_HEADERS = ["content-type", "content-length", "content-range", "etag", "last-modified"];
const MEDIA_CONTENT_TYPES: readonly string[] = Object.values(MEDIA_TYPES);

const decodeUploadEvent = Schema.decodeUnknownOption(UploadEvent);

/**
 * The body as @vercel/blob/client sent it. The SDK gets this very object: it checks Blob's signature on the
 * completion callback against `JSON.stringify(body)`, so a decoded (re-ordered, trimmed) copy would not verify.
 */
const isUploadEvent = (body: JsonBody): body is HandleUploadBody & JsonBody =>
  Option.isSome(decodeUploadEvent(body));

const pathKey = (path: readonly string[]) =>
  Effect.try({
    catch: () => new BadRequest({ message: "bad media path" }),
    try: () => path.map(decodeURIComponent).join("/"),
  }).pipe(Effect.filterOrFail(validKey, () => new BadRequest({ message: "bad media path" })));

/**
 * Draft media, thumbnails and reference images, for the signed-in owner or the agent. The Blob store can stay
 * private. Range requests are passed through so videos seek and play on iOS.
 */
export const mediaFileRoute = ownerOrAgentRoute(
  (request: Request, params: { readonly path: readonly string[] }) =>
    Effect.gen(function* () {
      const key = yield* pathKey(params.path);
      const blob = yield* BlobStore;
      const range = request.headers.get("range");
      const ifNoneMatch = request.headers.get("if-none-match");
      const found = yield* blob.get(key, {
        ...(ifNoneMatch !== null && ifNoneMatch !== "" && { ifNoneMatch }),
        ...(range !== null && range !== "" && { range }),
      });
      if (found === null) {
        return new Response("not found", { status: 404 });
      }
      const headers = new Headers({
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      });
      for (const name of PASSED_HEADERS) {
        const value = found.headers.get(name);
        if (value !== null && value !== "") {
          headers.set(name, value);
        }
      }
      if (found.statusCode === 304) {
        return new Response(null, { headers, status: 304 });
      }
      return new Response(found.stream, {
        headers,
        status: found.headers.get("content-range") === null ? 200 : 206,
      });
    }),
);

/**
 * Reference images from the phone go straight from the browser to Vercel Blob (no 4.5 MB function body limit). This
 * route only hands out a short-lived upload token, and only to the signed-in owner; Blob's completion callback is
 * verified by @vercel/blob itself.
 */
export const uploadRoute = publicRoute((request: Request) =>
  Effect.gen(function* () {
    const blob = yield* BlobStore;
    const auth = yield* Auth;
    yield* blob.connected;
    const event = yield* readJsonBody(request);
    if (!isUploadEvent(event)) {
      return yield* new BadRequest({ message: "not a Blob upload event" });
    }
    if (event.type === "blob.generate-client-token") {
      if (!((yield* auth.isOwner(request)) && sameOrigin(request))) {
        return yield* new Unauthorized({ message: "sign in required" });
      }
      if (!UPLOAD_PATH.test(event.payload.pathname)) {
        return yield* new BadRequest({ message: "bad upload path" });
      }
    }
    const now = yield* Clock.currentTimeMillis;
    const result = yield* blob.handleUpload(request, event, {
      allowedContentTypes: REF_TYPES,
      maximumSizeInBytes: 15 * 1024 * 1024,
      validUntil: now + 10 * 60_000,
    });
    return json(result);
  }),
);

/**
 * Step 1 of a media upload: a client token scoped to one Blob pathname. The CLI then uploads straight to Blob
 * (multipart for big videos), so file size isn't capped by the function body limit.
 */
export const mediaTokenRoute = agentRoute((request: Request) =>
  Effect.gen(function* () {
    const blob = yield* BlobStore;
    yield* blob.connected;
    const { contentType, key } = yield* decodeBody(MediaKeyBody, request);
    if (!validKey(key) || key.startsWith("refs/")) {
      return yield* new BadRequest({
        message: "key must look like m/<name>.<ext> or t/<name>.<ext>",
      });
    }
    if (!MEDIA_CONTENT_TYPES.includes(contentType)) {
      return yield* new BadRequest({ message: `unsupported content type ${contentType}` });
    }
    const now = yield* Clock.currentTimeMillis;
    const token = yield* blob.clientToken(key, {
      allowOverwrite: true,
      allowedContentTypes: [contentType],
      maximumSizeInBytes: 1024 * 1024 * 1024,
      validUntil: now + 60 * 60_000,
    });
    return json({ access: blob.access, ok: true, pathname: key, token });
  }),
);

/** Step 2 of a media upload: record the stored object (checked against Blob) so drafts can point at it. */
export const mediaCommitRoute = agentRoute((request: Request) =>
  Effect.gen(function* () {
    const blob = yield* BlobStore;
    const backend = yield* ConvexBackend;
    yield* blob.connected;
    const { key } = yield* decodeBody(MediaKeyBody, request);
    if (!validKey(key)) {
      return yield* new BadRequest({ message: "bad key" });
    }
    const stored = yield* blob.head(key);
    if (stored === null) {
      return yield* new NotFound({ message: "not found in Blob storage; upload it first" });
    }
    const contentType = stored.contentType === "" ? "application/octet-stream" : stored.contentType;
    yield* backend.mutation(api.media.commit, {
      contentType,
      etag: stored.etag === "" ? null : stored.etag,
      key,
      size: stored.size,
      url: stored.url,
    });
    return json({ contentType, key, ok: true, size: stored.size });
  }),
);

/** Every stored media key, so the CLI uploads only what changed. */
export const mediaKeysRoute = agentRoute(() =>
  Effect.gen(function* () {
    const backend = yield* ConvexBackend;
    return json({ keys: yield* backend.query(api.media.keys, {}) });
  }),
);
