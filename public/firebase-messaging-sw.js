// public/firebase-messaging-sw.js

self.addEventListener('notificationclick', function(event) {
  console.log('[firebase-messaging-sw.js] Notification click Received.', event);

  event.notification.close(); 

  if (event.action === "dismiss") {
    return;
  }

  const payloadData = event.notification.data || {};
  const fcmMessageData = payloadData.FCM_MSG?.data || {};
  const fcmOptions = payloadData.FCM_MSG?.fcmOptions || {};

  let targetUrl = payloadData.url || fcmMessageData.url || fcmOptions.link || "/dashboard";

  if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://')) {
    targetUrl = self.location.origin + targetUrl;
  }

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(clientList) {
      const currentOrigin = new URL(self.location.origin).origin;
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if (new URL(client.url).origin === currentOrigin) {
          return client.focus().then(() => client.navigate(targetUrl));
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});

importScripts('https://www.gstatic.com/firebasejs/9.0.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/9.0.0/firebase-messaging-compat.js');

const firebaseConfig = {
  apiKey: "AIzaSyC9SKf-0yr2ROl5rN0xOGY8lfn_HBBZZ9o",
  authDomain: "a-b-teamdekho.firebaseapp.com",
  projectId: "a-b-teamdekho",
  storageBucket: "a-b-teamdekho.firebasestorage.app",
  messagingSenderId: "952427097308",
  appId: "1:952427097308:web:ef02981317ffef0b179819",
  measurementId: "G-5JS6KXEM0S"
};

firebase.initializeApp(firebaseConfig);
const messaging = firebase.messaging();

self.addEventListener('install', function(event) {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', function(event) {
  event.waitUntil(self.clients.claim());
});

messaging.onBackgroundMessage(function(payload) {
  const data = payload.data || {};
  const notificationTitle = data.title || payload.notification?.title || 'TeamDekho';
  const targetUrl = data.url || data.route || payload.notification?.click_action || '/lifelines';

  const notificationOptions = {
    body: data.body || payload.notification?.body || '',
    icon: data.icon || 'https://www.teamdekho.in/icons/maskable-192.png',
    badge: data.badge || 'https://www.teamdekho.in/icons/maskable-192.png',
    ...(function() {
      const rawImg = data.image || data.imageUrl || payload.notification?.image || '';
      return /^https:\/\//i.test(String(rawImg).trim()) ? { image: String(rawImg).trim() } : {};
    })(),
    tag: data.tag || 'teamdekho-alert',
    renotify: true,
    requireInteraction: Boolean(data.clubTier),
    vibrate: [100, 50, 100, 50, 250],
    actions: [
      { action: 'view_report', title: 'View Report' }
    ],
    data: {
      url: targetUrl,
      FCM_MSG: payload
    }
  };

  return self.registration.showNotification(notificationTitle, notificationOptions);
});

self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || '/lifelines';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(clientList) {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
