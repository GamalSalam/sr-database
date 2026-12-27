/* SR Database — Service Worker for offline field access.
 * Caches the app shell and keeps the latest ENCRYPTED snapshot.enc available
 * offline. Plaintext well data is never written to cache or disk.
 */
const SHELL_CACHE = 'sr-db-shell-v2';
const DATA_CACHE = 'sr-db-data-v1';

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/viewer.css',
  '/viewer.js',
  '/manifest.webmanifest',
  '/kpc_logo.png',
  '/icons/pwa-192x192.png',
  '/icons/pwa-512x512.png',
  '/icons/pwa-maskable-512x512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-32x32.png',
  '/icons/favicon-16x16.png',
];

const DATA_PATHS = new Set(['/snapshot.enc', '/meta.json']);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      Promise.allSettled(
        SHELL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== DATA_CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Encrypted snapshot & metadata: network-first so updates land immediately,
  // falling back to cached copy when offline in the field.
  if (DATA_PATHS.has(url.pathname)) {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(DATA_CACHE).then((cache) => cache.put(url.pathname, copy));
          }
          return response;
        })
        .catch(() => caches.open(DATA_CACHE).then((cache) => cache.match(url.pathname)))
    );
    return;
  }

  // HTML navigations: network-first with cached shell fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('/index.html').then((cached) => cached || caches.match('/')))
    );
    return;
  }

  // Static assets: stale-while-revalidate.
  event.respondWith(
    caches.open(SHELL_CACHE).then((cache) =>
      cache.match(url.pathname).then((cached) => {
        const fetched = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              cache.put(url.pathname, response.clone());
            }
            return response;
          })
          .catch(() => cached);
        return cached || fetched;
      })
    )
  );
});
