/**
 * Osteon OS — Offline Service Worker (Final Unified v1.4.0)
 * Path: sw.js
 */

const CACHE_NAME = 'osteon-pwa-v1.4.0';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './assets/osteon-logo.svg',
  './css/app.css',
  './js/app.js',
  './js/core/taxonomy.js',
  './js/core/phi-guard.js',
  './js/core/crypto.js',
  './js/core/db.js',
  './js/core/merge.js',
  './js/data/pocket-cards.js',
  './js/modules/fanout.js',
  './js/modules/er-tools.js',
  './js/modules/competency.js',
  './js/modules/osce-basic.js',
  './js/modules/stat-picker.js',
  './js/modules/patient-edu.js',
  './js/modules/goniometer.js',
  './js/modules/implants-bailout.js',
  './js/modules/command-palette.js',
  './tests/merge-tests.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('osteon-pwa-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() =>
        caches.match(event.request).then((cached) => {
          if (cached) return cached;
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('Offline', { status: 503 });
        })
      )
  );
});
