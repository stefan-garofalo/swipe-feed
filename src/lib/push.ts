// Web Push for the owner: store subscriptions (in Convex), send when new or regenerated drafts land. Failures never
// break publishing.
import { createRequire } from "node:module";
import type * as WebPush from "web-push";
import { api } from "../../convex/_generated/api";
import type { Backend } from "./backend";
import { env } from "./env";
import { bad, json } from "./http";

// web-push is CJS; createRequire keeps it working under Next's ESM/serverless bundle.
// SAFETY: this is the web-push module's own type.
const webpush = createRequire(import.meta.url)("web-push") as typeof WebPush;

export interface PushKeys {
  privateKey: string;
  publicKey: string;
  subject: string;
}

/** All three VAPID values present and usable. Missing keys → push is a no-op. */
export const vapidConfig = (): PushKeys | null => {
  const publicKey = env.vapidPublicKey;
  const privateKey = env.vapidPrivateKey;
  const subject = env.vapidSubject;
  if (!publicKey || !privateKey) {
    return null;
  }
  if (!/^mailto:.+|^https?:\/\//iu.test(subject)) {
    return null;
  }
  return { privateKey, publicKey, subject };
};

export const pushConfigured = () => Boolean(vapidConfig());

const ENDPOINT = /^https:\/\/\S{10,2000}$/u;
const B64 = /^[A-Za-z0-9_\-+/=]{10,200}$/u;

export interface SubInput {
  endpoint?: unknown;
  keys?: { auth?: unknown; p256dh?: unknown };
  userAgent?: unknown;
}

interface CleanSub {
  auth: string;
  endpoint: string;
  p256dh: string;
  userAgent: string | null;
}

const cleanSub = (body: SubInput): CleanSub | { error: string } => {
  const endpoint = String(body.endpoint ?? "").trim();
  const p256dh = String(body.keys?.p256dh ?? "").trim();
  const auth = String(body.keys?.auth ?? "").trim();
  if (!ENDPOINT.test(endpoint)) {
    return { error: "bad endpoint" };
  }
  if (!B64.test(p256dh) || !B64.test(auth)) {
    return { error: "bad subscription keys" };
  }
  const userAgent = String(body.userAgent ?? "").slice(0, 400) || null;
  return { auth, endpoint, p256dh, userAgent };
};

export const pushStatus = async (backend: Backend, endpoint?: string | null) => {
  const configured = pushConfigured();
  const subscribed =
    endpoint && ENDPOINT.test(endpoint) ? await backend.query(api.push.has, { endpoint }) : false;
  return json({
    configured,
    ok: true,
    publicKey: configured ? env.vapidPublicKey : null,
    subscribed,
  });
};

export const pushSubscribe = async (backend: Backend, body: SubInput) => {
  if (!pushConfigured()) {
    return bad(
      "Web Push is not configured (set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT)",
      503,
    );
  }
  const sub = cleanSub(body);
  if ("error" in sub) {
    return bad(sub.error);
  }
  await backend.mutation(api.push.subscribe, sub);
  return json({ ok: true, subscribed: true });
};

export const pushUnsubscribe = async (backend: Backend, body: { endpoint?: unknown }) => {
  const endpoint = String(body.endpoint ?? "").trim();
  if (!ENDPOINT.test(endpoint)) {
    return bad("bad endpoint");
  }
  await backend.mutation(api.push.unsubscribe, { endpoint });
  return json({ ok: true, subscribed: false });
};

export interface PushPayload {
  body: string;
  title: string;
  url?: string;
}
export type PushSend = typeof webpush.sendNotification;

const defaultSend: PushSend = (...args) => webpush.sendNotification(...args);
/** Overridable sender for tests (web-push CJS exports are not spy-able under Vitest ESM). */
let pushSend: PushSend = defaultSend;
export const setPushSender = (send: PushSend | null) => {
  pushSend = send ?? defaultSend;
};

/** The HTTP status web-push attaches to a failed send (`statusCode`), if any. */
const statusOf = (cause: unknown) => {
  const box = new Object(cause);
  return "statusCode" in box && Number.isFinite(box.statusCode)
    ? Number(box.statusCode)
    : undefined;
};

/** Send to every stored subscription. Drops 404/410 endpoints. Never throws. */
export const sendPush = async (
  backend: Backend,
  payload: PushPayload,
  send: PushSend = pushSend,
): Promise<{ removed: number; sent: number; skipped: boolean }> => {
  const config = vapidConfig();
  if (!config) {
    console.info(JSON.stringify({ msg: "web-push skipped: VAPID not configured" }));
    return { removed: 0, sent: 0, skipped: true };
  }
  webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  const rows = await backend.query(api.push.list, {});
  if (!rows.length) {
    return { removed: 0, sent: 0, skipped: false };
  }
  const body = JSON.stringify({
    body: payload.body,
    title: payload.title,
    url: payload.url ?? "/",
  });
  const outcomes = await Promise.all(
    rows.map(async (row) => {
      try {
        await send({ endpoint: row.endpoint, keys: { auth: row.auth, p256dh: row.p256dh } }, body, {
          TTL: 60 * 60 * 12,
          urgency: "normal",
        });
        return "sent";
      } catch (error) {
        const status = statusOf(error);
        if (status === 404 || status === 410) {
          await backend.mutation(api.push.unsubscribe, { endpoint: row.endpoint });
          console.info(
            JSON.stringify({
              endpoint: row.endpoint.slice(0, 80),
              msg: "web-push removed expired subscription",
              status,
            }),
          );
          return "removed";
        }
        console.error(
          "web-push send failed",
          status ?? (error instanceof Error ? error.message : undefined) ?? error,
        );
        return "failed";
      }
    }),
  );
  return {
    removed: outcomes.filter((outcome) => outcome === "removed").length,
    sent: outcomes.filter((outcome) => outcome === "sent").length,
    skipped: false,
  };
};

const notify = async (backend: Backend, payload: PushPayload) => {
  try {
    return await sendPush(backend, payload);
  } catch (error) {
    console.error("web-push notify failed", error);
    return { removed: 0, sent: 0, skipped: true };
  }
};

/** Notify the owner that new drafts are ready. Safe to call from item upsert; never throws. */
export const notifyNewDrafts = (backend: Backend, added: number) => {
  if (added <= 0) {
    return Promise.resolve({ removed: 0, sent: 0, skipped: true });
  }
  return notify(backend, {
    body: `${added} new post${added === 1 ? "" : "s"} ready to swipe`,
    title: "New drafts ready",
    url: "/",
  });
};

/** Notify the owner that cards sent back for regeneration are back in the feed. Never throws. */
export const notifyRevisions = (backend: Backend, landed: number) => {
  if (landed <= 0) {
    return Promise.resolve({ removed: 0, sent: 0, skipped: true });
  }
  return notify(backend, {
    body: `${landed} regenerated card${landed === 1 ? " is" : "s are"} back at the top of your feed`,
    title: "Revised drafts ready",
    url: "/",
  });
};
