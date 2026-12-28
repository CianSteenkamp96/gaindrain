// gain/drain service worker.
// Bump CACHE on each deploy so clients drop the old precache and pick up new assets.
// GitHub Pages sends max-age=600, so every fetch here skips the browser's HTTP cache:
// otherwise a new version could precache the old files.
const CACHE = 'gaindrain-v10';

const ASSETS = [
  './',
  './index.html',
  './css/app.css',
  './js/app.js',
  './js/model.js',
  './js/store.js',
  './js/sync.js',
  './js/charts.js',
  './js/config.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png', './icons/qr.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  // Cross-origin (Google sign-in, Drive API, etc.) goes straight to the network.
  if (new URL(req.url).origin !== self.location.origin) return;

  // Stale-while-revalidate.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true });

    const network = fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) return cache.put(req, res.clone()).then(() => res);
        return res;
      });

    if (cached) {
      // Refresh in the background; swallow errors (offline) since we already have a response.
      event.waitUntil(network.catch(() => {}));
      return cached;
    }

    try {
      return await network;
    } catch (err) {
      const fallback = await cache.match(req, { ignoreSearch: true });
      if (fallback) return fallback;
      throw err;
    }
  })());
});
