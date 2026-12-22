// @ts-check
/// <reference lib="webworker" />
// Swipe Feed service worker: shows Web Push notifications and opens the app when one is tapped. A plain script served
// as is from /sw.js (no bundler), type-checked with public/tsconfig.json.

/**
 * What a push says. The server sends JSON `{ title, body, url }`; anything missing falls back to these.
 * @typedef {{ readonly body: string; readonly title: string; readonly url: string }} PushMessage
 */

/** @type {PushMessage} */
const DEFAULT_MESSAGE = { body: "Something new", title: "Swipe Feed", url: "/" };

/**
 * `self` is the service worker scope here; the check narrows its type without a cast.
 * @type {ServiceWorkerGlobalScope | null}
 */
const sw = self instanceof ServiceWorkerGlobalScope ? self : null;

/**
 * A string field of a decoded push payload, or the fallback.
 * @param {Map<string, string>} fields The payload's string fields.
 * @param {"body" | "title" | "url"} name The field to read.
 * @returns {string} The field, or its default.
 */
const field = (fields, name) => fields.get(name) ?? DEFAULT_MESSAGE[name];

/**
 * The string fields of a JSON object payload (other values are ignored).
 * @param {string} text The payload as text.
 * @returns {Map<string, string>} Its string fields by name.
 */
const stringFields = (text) => {
  /** @type {Map<string, string>} */
  const fields = new Map();
  /** @type {unknown} */
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // not JSON: the text itself is the body
    fields.set("body", text);
    return fields;
  }
  if (parsed instanceof Object && !Array.isArray(parsed)) {
    for (const [key, value] of Object.entries(parsed)) {
      if (Object.prototype.toString.call(value) === "[object String]") {
        fields.set(key, String(value));
      }
    }
  }
  return fields;
};

/**
 * @param {PushMessageData | null} data The push payload, if any.
 * @returns {PushMessage} What the notification shows.
 */
const messageOf = (data) => {
  if (data === null) {
    return DEFAULT_MESSAGE;
  }
  const fields = stringFields(data.text());
  return { body: field(fields, "body"), title: field(fields, "title"), url: field(fields, "url") };
};

/**
 * The same-origin path a notification opens ("/" for anything else).
 * @param {string} raw The URL the push carried.
 * @param {string} origin This app's origin.
 * @returns {string} The path to open.
 */
const pathOf = (raw, origin) => {
  if (!URL.canParse(raw, origin)) {
    return "/";
  }
  const url = new URL(raw, origin);
  if (url.origin !== origin) {
    return "/";
  }
  return `${url.pathname}${url.search}${url.hash}`;
};

/**
 * Focus the first open window of this app and send it to `path`; false when none could be used.
 * @param {ServiceWorkerGlobalScope} scope The service worker.
 * @param {string} path The path to open.
 * @returns {Promise<boolean>} Whether an open window was used.
 */
const focusExisting = async (scope, path) => {
  const windows = await scope.clients.matchAll({ includeUncontrolled: true, type: "window" });
  const own = windows.find(
    (client) =>
      client instanceof WindowClient &&
      URL.canParse(client.url) &&
      new URL(client.url).origin === scope.location.origin,
  );
  if (!(own instanceof WindowClient)) {
    return false;
  }
  try {
    const focused = await own.focus();
    await focused.navigate(path);
    return true;
  } catch {
    // focusing or navigating that window was refused: open a new one instead
    return false;
  }
};

/**
 * Open the app at `path`: an open window if there is one, else a new one.
 * @param {ServiceWorkerGlobalScope} scope The service worker.
 * @param {string} path The path to open.
 * @returns {Promise<void>} Done once the window shows the path.
 */
const openApp = async (scope, path) => {
  if (await focusExisting(scope, path)) {
    return;
  }
  await scope.clients.openWindow(path);
};

if (sw !== null) {
  sw.addEventListener("install", (event) => {
    event.waitUntil(sw.skipWaiting());
  });

  sw.addEventListener("activate", (event) => {
    event.waitUntil(sw.clients.claim());
  });

  sw.addEventListener("push", (event) => {
    const message = messageOf(event.data);
    /**
     * One notification for new drafts; a newer one replaces it and alerts again (`renotify` is not in the DOM lib).
     * @type {NotificationOptions & { readonly renotify: boolean }}
     */
    const options = {
      badge: "/icon",
      body: message.body,
      data: { url: message.url },
      icon: "/icon",
      renotify: true,
      tag: "swipe-feed-drafts",
    };
    event.waitUntil(sw.registration.showNotification(message.title, options));
  });

  sw.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const fields = stringFields(JSON.stringify(event.notification.data ?? {}));
    event.waitUntil(openApp(sw, pathOf(field(fields, "url"), sw.location.origin)));
  });
}
