// Limestudio Portal – service worker: viser push-beskeder (også på iPhone, når portalen ligger på hjemmeskærmen)
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil((async () => {
    await self.registration.showNotification(d.title || 'Limestudio', { body: d.body || 'Der er nyt i portalen', tag: d.tag || undefined,
      icon: '/static/icon-180.png', badge: '/static/icon-180.png', data: { url: d.url || '/' } });
    try { if (self.navigator.setAppBadge) { const n = typeof d.badge === 'number' ? d.badge : (await self.registration.getNotifications()).length; n ? await self.navigator.setAppBadge(n) : await self.navigator.clearAppBadge(); } } catch (_) {}
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) if (new URL(c.url).origin === self.location.origin) { await c.focus(); c.postMessage({ type: 'notif-open', url }); return; }
    await self.clients.openWindow(url);
  })());
});
