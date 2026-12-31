const CACHE_NAME = 'smart-attendance-v3.10-shell';
const TIMETABLE_CACHE = 'smart-attendance-timetable-v1';
const SHELL_ASSETS = [
  '/login.html',
  '/student-login.html',
  '/teacher-login.html',
  '/parent-login.html',
  '/dashboard.html',
  '/attendance.html',
  '/marks.html',
  '/model-lab.html',
  '/analytics-lab.html',
  '/communications.html',
  '/templates.html',
  '/face-kiosk.html',
  '/privacy.html',
  '/planner.html',
  '/fraud-review.html',
  '/jobs.html',
  '/icons/icon-192.svg',
  '/icons/icon-512.svg',
  '/locales/en.json',
  '/locales/hi.json',
  '/locales/kn.json',
  '/css/style.css',
  '/css/tokens.css',
  '/css/base.css',
  '/css/layout.css',
  '/css/components.css',
  '/css/pages.css',
  '/css/mobile.css',
  '/css/print.css',
  '/js/core/theme-init.js',
  '/js/core/theme.js',
  '/js/core/utils.js',
  '/js/core/toast.js',
  '/js/core/modal.js',
  '/js/core/api.js',
  '/js/core/auth.js',
  '/js/core/webauthn.js',
  '/js/core/pwa-ux.js',
  '/js/core/capacitor-bridge.js',
  '/js/core/i18n.js',
  '/js/core/ai-assistant.js',
  '/js/core/nav.js',
  '/js/core/offline-sync.js',
  '/js/core/realtime.js',
  '/js/core/device-fingerprint.js',
  '/js/core/face-engine.js',
  '/js/pages/face-kiosk.js',
  '/js/pages/privacy.js',
  '/js/pages/planner.js',
  '/js/pages/marks.js',
  '/js/pages/model-lab.js',
  '/js/pages/analytics-lab.js',
  '/js/pages/communications.js',
  '/js/pages/templates.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const keep = new Set([CACHE_NAME, TIMETABLE_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) {
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((resp) => {
        if (resp && resp.status === 200 && url.origin === self.location.origin) {
          const clone = resp.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(event.request, clone))
            .catch(() => {});
        }
        return resp;
      })
      .catch(() => caches.match(event.request))
  );
});

// Background Sync API: wakes clients to flush offline attendance queue cleanly
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-offline-attendance') {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsArr) => {
        clientsArr.forEach((client) => {
          client.postMessage({ type: 'BACKGROUND_SYNC_FLUSH', tag: event.tag });
        });
      })
    );
  }
});

// Periodic Background Sync API: refreshes cached timetable metadata in background
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'refresh-timetable') {
    event.waitUntil(
      caches.open(TIMETABLE_CACHE).then((cache) =>
        fetch('/manifest.webmanifest')
          .then((resp) => {
            if (resp && resp.ok) cache.put('/timetable-sync-heartbeat', resp.clone());
          })
          .catch(() => {})
      )
    );
  }
});

// Real Web Push (VAPID) Service Worker Event Handlers
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Smart Attendance',
    body: 'You have a new academic notification.',
    url: '/communications.html',
    tag: 'smart-attendance'
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch (_err) {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag || 'smart-attendance',
      data: { url: payload.url || '/communications.html' },
      renotify: true
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && event.notification.data.url) || '/communications.html';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsArr) => {
      for (const client of clientsArr) {
        if (client.url.includes(targetUrl) && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
