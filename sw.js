/* SR Database — Service Worker for offline field access.
 * Caches the app shell and keeps the latest ENCRYPTED snapshot.enc available
 * offline. Plaintext well data is never written to cache or disk.
 * Works on both root domains (/) and subpaths (e.g. /sr-database/).
 */
const SHELL_CACHE = 'sr-db-shell-v6';
const DATA_CACHE = 'sr-db-data-v1';

const BASE = self.registration.scope;
const resolve = (rel) => new URL(rel, BASE).toString();

const SHELL_ASSETS = [
  './',
  'index.html',
  'viewer.css',
  'viewer.js',
  'manifest.webmanifest',
  'kpc_logo.png',
  'icons/pwa-192x192.png',
  'icons/pwa-512x512.png',
  'icons/pwa-maskable-512x512.png',
  'icons/apple-touch-icon.png',
  'icons/favicon-32x32.png',
  'icons/favicon-16x16.png',
].map(resolve);

const DATA_ASSETS = ['meta.json', 'snapshot.enc'].map(resolve);
const DATA_URLS = new Set(DATA_ASSETS);
const INDEX_URL = resolve('index.html');
const ROOT_URL = resolve('./');

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(SHELL_CACHE).then((cache) =>
        Promise.allSettled(
          SHELL_ASSETS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
          )
        )
      ),
      caches.open(DATA_CACHE).then((cache) =>
        Promise.allSettled(
          DATA_ASSETS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
          )
        )
      ),
    ]).then(() => self.skipWaiting())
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
  const fullUrl = url.origin + url.pathname;

  // Encrypted snapshot & metadata: network-first so updates land immediately,
  // falling back to cached copy when offline in the field.
  if (DATA_URLS.has(fullUrl)) {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(DATA_CACHE).then((cache) => cache.put(fullUrl, copy));
          }
          return response;
        })
        .catch(() => caches.open(DATA_CACHE).then((cache) => cache.match(fullUrl)))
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
            caches.open(SHELL_CACHE).then((cache) => cache.put(INDEX_URL, copy));
          }
          return response;
        })
        .catch(() => caches.match(INDEX_URL).then((cached) => cached || caches.match(ROOT_URL)))
    );
    return;
  }

  // Static assets: network-first so HTML, CSS, and JS always stay in sync
  // when online, falling back seamlessly to cache when offline.
  event.respondWith(
    fetch(request, { cache: 'no-store' })
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(fullUrl, copy));
        }
        return response;
      })
      .catch(() => caches.open(SHELL_CACHE).then((cache) => cache.match(fullUrl)))
  );
});
