// Vercel Blob: drafts' media, thumbnails and reference images, with BLOB_READ_WRITE_TOKEN. Convex keeps the index of
// stored keys (convex/media.ts); the bytes stay in Blob. Every call fails with a clear 503 when Blob is not connected.
import { get, head } from "@vercel/blob";
import type { GetBlobResult, HeadBlobResult } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken, handleUpload } from "@vercel/blob/client";
import type { HandleUploadBody } from "@vercel/blob/client";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { AppConfig } from "../../platform/config/app-config";
import { ConfigMissing } from "../../platform/http/errors";
import { BlobUnreadable } from "./errors";

export interface StoredMedia {
  readonly contentType: string;
  readonly data: Uint8Array;
}

/** Conditional and partial reads, passed through so videos seek and play on iOS. */
export interface BlobRead {
  readonly ifNoneMatch?: string;
  readonly range?: string;
}

/** What an upload token allows: one pathname, these types, up to this size, until then. */
export interface UploadRules {
  readonly allowOverwrite?: boolean;
  readonly allowedContentTypes: readonly string[];
  readonly maximumSizeInBytes: number;
  readonly validUntil: number;
}

export interface BlobStorage {
  readonly access: "private" | "public";
  /** Fails with ConfigMissing (503) when Blob is not connected to the project. */
  readonly connected: Effect.Effect<void, ConfigMissing>;
  /** A client token for one pathname (the agent CLI uploads straight to Blob). */
  readonly clientToken: (
    pathname: string,
    rules: UploadRules,
  ) => Effect.Effect<string, ConfigMissing>;
  /** The object as a streamable response, or null when it does not exist. */
  readonly get: (key: string, read: BlobRead) => Effect.Effect<GetBlobResult | null, ConfigMissing>;
  /** Browser uploads (the phone's reference images): the token exchange and the completion callback. */
  readonly handleUpload: (
    request: Request,
    body: HandleUploadBody,
    rules: UploadRules,
  ) => Effect.Effect<
    | { readonly clientToken: string; readonly type: "blob.generate-client-token" }
    | { readonly response: "ok"; readonly type: "blob.upload-completed" },
    ConfigMissing
  >;
  /** The object's metadata, or null when it is not stored. */
  readonly head: (key: string) => Effect.Effect<HeadBlobResult | null, ConfigMissing>;
  /** The whole object, for uploading it to X. */
  readonly read: (key: string) => Effect.Effect<StoredMedia, BlobUnreadable | ConfigMissing>;
}

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export class BlobStore extends Context.Service<BlobStore, BlobStorage>()(
  "swipe-feed/integrations/blob/BlobStore",
) {
  static readonly layer = Layer.effect(
    BlobStore,
    Effect.gen(function* () {
      const settings = yield* AppConfig;
      const access = settings.blobAccess;
      const token = Effect.fromOption(Option.map(settings.blobToken, Redacted.value)).pipe(
        Effect.mapError(
          () =>
            new ConfigMissing({
              message:
                "Vercel Blob is not connected: set BLOB_READ_WRITE_TOKEN (Storage > Blob > Connect to project)",
            }),
        ),
      );

      const read = Effect.fn("BlobStore.read")(function* (key: string) {
        const secret = yield* token;
        const result = yield* Effect.tryPromise({
          catch: (cause) => new BlobUnreadable({ key, message: messageOf(cause) }),
          try: () => get(key, { access, token: secret }),
        });
        if (result?.statusCode !== 200) {
          return yield* new BlobUnreadable({
            key,
            message: `media ${key} not found in Blob storage`,
          });
        }
        const data = yield* Effect.tryPromise({
          catch: (cause) => new BlobUnreadable({ key, message: messageOf(cause) }),
          try: () => new Response(result.stream).arrayBuffer(),
        });
        const stored: StoredMedia = {
          contentType:
            result.blob.contentType === "" ? "application/octet-stream" : result.blob.contentType,
          data: new Uint8Array(data),
        };
        return stored;
      });

      return BlobStore.of({
        access,
        clientToken: (pathname, rules) =>
          Effect.flatMap(token, (secret) =>
            Effect.promise(() =>
              generateClientTokenFromReadWriteToken({
                addRandomSuffix: false,
                allowOverwrite: rules.allowOverwrite ?? false,
                allowedContentTypes: [...rules.allowedContentTypes],
                maximumSizeInBytes: rules.maximumSizeInBytes,
                pathname,
                token: secret,
                validUntil: rules.validUntil,
              }),
            ),
          ),
        connected: Effect.asVoid(token),
        get: (key, { ifNoneMatch, range }) =>
          Effect.flatMap(token, (secret) =>
            Effect.promise(() =>
              get(key, {
                access,
                token: secret,
                ...(ifNoneMatch !== undefined && { ifNoneMatch }),
                ...(range !== undefined && { headers: { range } }),
              }),
            ),
          ),
        handleUpload: (request, body, rules) =>
          Effect.flatMap(token, (secret) =>
            Effect.promise(() =>
              handleUpload({
                body,
                onBeforeGenerateToken: () =>
                  Promise.resolve({
                    addRandomSuffix: false,
                    allowedContentTypes: [...rules.allowedContentTypes],
                    maximumSizeInBytes: rules.maximumSizeInBytes,
                    validUntil: rules.validUntil,
                  }),
                // Nothing to record when an upload finishes; keeping the hook makes Blob confirm completed uploads.
                onUploadCompleted: () => Promise.resolve(),
                request,
                token: secret,
              }),
            ),
          ),
        head: (key) =>
          Effect.flatMap(token, (secret) =>
            Effect.tryPromise(() => head(key, { token: secret })).pipe(
              Effect.orElseSucceed(() => null),
            ),
          ),
        read,
      });
    }),
  );
}
