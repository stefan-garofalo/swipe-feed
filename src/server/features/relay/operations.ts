// Optional: tell the content pipeline about an edit or batch request the moment the owner sends it
// (PIPELINE_WEBHOOK_URL). Without a webhook, the agent polls GET /api/agent/pending. The body matches what the old Mac
// agent sent to the T3 Code webhook, plus image URLs the agent can fetch with its token. The signed, retried agent
// webhooks (AGENT_WEBHOOK_URL) are separate and run in Convex, see convex/webhooks.ts.
import { api } from "@convex/_generated/api";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { ConvexBackend } from "../../integrations/convex/backend";
import { Fetcher } from "../../integrations/http/fetcher";
import { AppConfig } from "../../platform/config/app-config";
import { decodeRelayPayload } from "./schemas";
import type { RelayPayload } from "./schemas";

/** Links the agent fetches reference images from (with its token), one per stored key. */
export const refUrls = (appUrl: string, keys: readonly string[]) =>
  keys.map((key) => `${appUrl}/api/media/${key.split("/").map(encodeURIComponent).join("/")}`);

/** Relays one queued edit or batch request; true when the webhook took it. */
export const relay = Effect.fn("Relay.relay")(function* (id: string) {
  const settings = yield* AppConfig;
  const backend = yield* ConvexBackend;
  const fetcher = yield* Fetcher;
  if (settings.webhookUrl === "") {
    return false;
  }
  const request = yield* backend.query(api.requests.forRelay, { id });
  if (request === null) {
    return false;
  }
  const payload = Option.getOrElse(decodeRelayPayload(request.payload), (): RelayPayload => ({
    images: [],
  }));
  const images = refUrls(settings.appUrl, payload.images);
  const thread = payload.thread ?? "";
  const threadNote =
    thread === ""
      ? ""
      : `\n\nThis edit is for the whole drafted thread "${payload.title ?? ""}" (id ${thread}). Run \`node scripts/feed.mjs thread get ${thread}\` for its current text and order, keep the owner's own edits, make the change, then save with \`node scripts/feed.mjs thread put ${thread} <file.json>\`.`;
  const imageNote =
    images.length === 0
      ? ""
      : `\n\nReference images (fetch with the agent token, or run \`node scripts/feed.mjs refs ${request.id}\`): ${images.join(" , ")}`;
  const body = {
    count: request.kind === "batch" ? (payload.count ?? "10") : "",
    id: request.id,
    images,
    kind: request.kind,
    piece: request.num ?? (thread === "" ? "" : "thread"),
    text: (payload.text ?? "") + threadNote + imageNote,
    title: request.title ?? payload.title ?? "",
  };
  const headers = new Headers({ "content-type": "application/json" });
  if (Option.isSome(settings.webhookToken)) {
    headers.set("authorization", `Bearer ${Redacted.value(settings.webhookToken.value)}`);
  }
  const failure = yield* fetcher
    .fetch({
      init: { body: JSON.stringify(body), headers, method: "POST" },
      timeout: Duration.seconds(20),
      url: settings.webhookUrl,
    })
    .pipe(
      Effect.map((response) =>
        response.ok ? Option.none() : Option.some(`webhook ${response.status}`),
      ),
      Effect.catchTag("FetchFailed", (failed) => Effect.succeedSome(failed.message)),
    );
  yield* backend.mutation(
    api.requests.relayed,
    Option.match(failure, { onNone: () => ({ id }), onSome: (error) => ({ error, id }) }),
  );
  return Option.isNone(failure);
});

/** Cron: retries relays that failed or never ran, one webhook call at a time; how many went through. */
export const relayPending = Effect.gen(function* () {
  const settings = yield* AppConfig;
  const backend = yield* ConvexBackend;
  if (settings.webhookUrl === "") {
    return 0;
  }
  const ids = yield* backend.query(api.requests.unrelayed, {});
  const sent = yield* Effect.forEach(ids, relay);
  return sent.filter(Boolean).length;
});
