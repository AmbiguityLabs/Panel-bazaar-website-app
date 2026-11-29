const CACHE = 'panelbd-v1';
const SHELL = ['/', '/index.html'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  // Skip Supabase, backend API, and OAuth callback calls — always network
  if (
    url.hostname.includes('supabase.co') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/auth/callback')
  ) {
    return;
  }
  e.respondWith(
    caches.match(e.request).then(cached => {
      const fresh = fetch(e.request).then(res => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
        }
        return res;
      });
      return cached || fresh;
    })
  );
});

// Push notification handler
self.addEventListener('push', e => {
  let data = {};
  try {
    data = e.data ? e.data.json() : {};
  } catch {
    data = { body: e.data ? e.data.text() : '' };
  }
  const rawUrl = typeof data.url === 'string' ? data.url.trim() : '/';
  const safePath =
    rawUrl.startsWith('/') && !rawUrl.startsWith('//') && !rawUrl.includes('..') ? rawUrl : '/';
  const isUrgent = data.channel === 'pb_urgent';
  const options = {
    body: data.body || 'নতুন আপডেট আছে!',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: data.tag || 'panelbazaar-push',
    renotify: true,
    requireInteraction: isUrgent,
    data: { url: safePath },
    vibrate: isUrgent ? [300, 120, 300] : [200, 100, 200],
    actions: [{ action: 'open', title: 'Open App' }],
  };
  if (typeof data.image === 'string' && data.image.startsWith('https://')) {
    options.image = data.image;
  }

  const badgeTask =
    self.registration && typeof self.registration.setAppBadge === 'function'
      ? self.registration.setAppBadge().catch(() => {})
      : Promise.resolve();

  e.waitUntil(
    Promise.all([
      self.registration.showNotification(data.title || 'Panel Bazaar BD', options),
      badgeTask,
    ])
  );
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const rawUrl = e.notification.data && typeof e.notification.data.url === 'string'
    ? e.notification.data.url.trim()
    : '/';
  const safePath =
    rawUrl.startsWith('/') && !rawUrl.startsWith('//') && !rawUrl.includes('..') ? rawUrl : '/';
  const targetUrl = new URL(safePath, self.location.origin).href;

  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          if ('navigate' in client) {
            return client.navigate(targetUrl).then(() => client.focus());
          }
          return client.focus();
        }
      }
      return clients.openWindow(targetUrl);
    })
  );
});
