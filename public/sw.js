/* Swipe Feed service worker: Web Push + open the app on notification click. */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = { body: "Something new", title: "Swipe Feed", url: "/" };
  try {
    if (event.data) {
      data = { ...data, ...event.data.json() };
    }
  } catch {
    try {
      data.body = event.data ? event.data.text() : data.body;
    } catch {
      /* ignore */
    }
  }
  const title = String(data.title || "Swipe Feed");
  const options = {
    badge: "/icon",
    body: String(data.body || ""),
    data: { url: String(data.url || "/") },
    icon: "/icon",
    renotify: true,
    tag: "swipe-feed-drafts",
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

/** Focus the first open window of this app (from `index` on) and send it to `path`; false when none could be used. */
const focusExisting = async (windows, index, path) => {
  if (index >= windows.length) {
    return false;
  }
  const client = windows[index];
  if ("focus" in client) {
    try {
      if (client.url && new URL(client.url).origin === self.location.origin) {
        await client.focus();
        if ("navigate" in client) {
          await client.navigate(path);
        }
        return true;
      }
    } catch {
      /* try next */
    }
  }
  return focusExisting(windows, index + 1, path);
};

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || "/";
  let path = "/";
  try {
    path = new URL(raw, self.location.origin).pathname || "/";
  } catch {
    path = "/";
  }
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ includeUncontrolled: true, type: "window" });
      const focused = await focusExisting(all, 0, path);
      if (focused) {
        return;
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(path);
      }
    })(),
  );
});
