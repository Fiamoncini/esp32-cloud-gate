// Service worker: only here to receive push notifications.
// No offline cache on purpose: the gate state must always be live.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data.json(); } catch { /* empty or malformed payload */ }
  event.waitUntil(self.registration.showNotification(data.title || 'Portão', {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: 'gate', // a new alert replaces the previous one instead of piling up
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((windows) => (windows.length ? windows[0].focus() : self.clients.openWindow('/'))));
});
