/* Swipe Feed service worker: Web Push + open the app on notification click. */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = { title: 'Swipe Feed', body: 'Something new', url: '/' };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    try { data.body = event.data ? event.data.text() : data.body; } catch { /* ignore */ }
  }
  const title = String(data.title || 'Swipe Feed');
  const options = {
    body: String(data.body || ''),
    data: { url: String(data.url || '/') },
    icon: '/icon',
    badge: '/icon',
    tag: 'swipe-feed-drafts',
    renotify: true,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || '/';
  let path = '/';
  try {
    path = new URL(raw, self.location.origin).pathname || '/';
  } catch { path = '/'; }
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of all) {
      if ('focus' in client) {
        try {
          if (client.url && new URL(client.url).origin === self.location.origin) {
            await client.focus();
            if ('navigate' in client) await client.navigate(path);
            return;
          }
        } catch { /* try next */ }
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(path);
  })());
});
