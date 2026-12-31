const CACHE_NAME = 'musedesk-shell-v4';
const SHELL_ASSETS = [
  '/logo.svg',
  '/favicon.svg?v=2',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/manifest.webmanifest',
];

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
  // Only cache /app/* navigation responses under '/app' so public SEO/marketing pages never pollute the PWA shell cache.
  const isAppNavigation = url.pathname === '/app' || url.pathname.startsWith('/app/');
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && req.mode === 'navigate' && isAppNavigation) {
          const cp = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put('/app', cp));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (isAppNavigation) {
          const appShell = await caches.match('/app');
          if (appShell) return appShell;
        }
        return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }),
  );
});
