const CACHE_NAME = 'musedesk-shell-v3';
const SHELL_ASSETS = ['/logo.svg', '/favicon.svg?v=2', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never intercept live API, WS, health, or SEO/GEO crawler files
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/ws/') ||
    url.pathname.startsWith('/downloads/') ||
    url.pathname === '/healthz' ||
    url.pathname === '/robots.txt' ||
    url.pathname === '/sitemap.xml' ||
    url.pathname === '/llms.txt' ||
    url.pathname === '/llms-full.txt'
  ) {
    return;
  }

  // Immutable hashed Vite assets: cache-first
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const cp = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, cp));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Navigation & manifest: network-first with cache fallback
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && req.mode === 'navigate') {
          const cp = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put('/app', cp));
        }
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('/app'))),
  );
});
