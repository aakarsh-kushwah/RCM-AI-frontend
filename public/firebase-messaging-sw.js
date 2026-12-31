// public/firebase-messaging-sw.js
const PUSH_CACHE = 'td-push-assets-v3';
const PUSH_ASSETS = [
  '/icons/maskable-192.png',
  '/apple-touch-icon.png',
  '/icons/td-badge-96.png',
  '/icons/club-diamond-192.png',
  '/icons/club-super-diamond-192.png',
  '/icons/club-star-diamond-192.png',
  '/icons/club-crown-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(PUSH_CACHE)
      .then((cache) => Promise.allSettled(PUSH_ASSETS.map((u) => cache.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('td-push-assets-') && k !== PUSH_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const isPushAsset =
    PUSH_ASSETS.includes(url.pathname) ||
    url.pathname === '/teamdekho-badge.png';
  if (!isPushAsset) return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(PUSH_CACHE).then((c) => c.put(event.request, copy));
        }
        return res;
      });
    })
  );
});

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json() || {};
    } catch (_) {
      payload = { data: { body: event.data.text() } };
    }
  }

  const data = payload.data || {};
  const notif = payload.notification || {};

  const title = String(data.title || notif.title || 'TeamDekho').trim();
  const body = String(data.body || notif.body || '').trim();
  const targetUrl =
    data.url ||
    data.route ||
    notif.click_action ||
    payload.fcmOptions?.link ||
    '/lifelines';

  const fallbackTag = data.buyerId
    ? 'td-' + data.buyerId + '-' + (data.clubTier || data.pv || 'alert')
    : 'teamdekho-alert';

  const options = {
    body,
    icon: data.icon || 'https://www.teamdekho.in/icons/maskable-192.png',
    badge: data.badge || 'https://www.teamdekho.in/teamdekho-badge.png',
    tag: data.tag || fallbackTag,
    renotify: true,
    requireInteraction: Boolean(data.clubTier || data.type === 'REPEAT_BILL'),
    vibrate: [100, 50, 100, 50, 250],
    actions: [{ action: 'view_report', title: 'View Report' }],
    data: {
      url: targetUrl,
      FCM_MSG: payload,
    },
  };

  // Only attach big banner if explicitly sent as an https URL
  const rawImg = data.image || data.imageUrl || notif.image || '';
  if (/^https:\/\//i.test(String(rawImg).trim())) {
    options.image = String(rawImg).trim();
  }

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const payloadData = event.notification.data || {};
  const fcmData = payloadData.FCM_MSG?.data || {};
  const fcmOptions = payloadData.FCM_MSG?.fcmOptions || {};
  let targetUrl =
    payloadData.url || fcmData.url || fcmOptions.link || '/lifelines';

  if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://')) {
    targetUrl = self.location.origin + targetUrl;
  }

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const origin = self.location.origin;
      for (const client of list) {
        try {
          if (new URL(client.url).origin === origin) {
            if ('navigate' in client) {
              return client.navigate(targetUrl).then(() => client.focus()).catch(() => client.focus());
            }
            return client.focus();
          }
        } catch (_) {}
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
