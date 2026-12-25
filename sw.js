const CACHE_NAME = 'budget-app-shell-v24';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css?v=24',
  './firebase-config.js',
  './charts.js',
  './js/core.js',
  './js/gemini.js?v=24',
  './js/sync.js',
  './js/insights.js?v=23',
  './js/month-close.js?v=24',
  './js/loans.js',
  './js/general-notes.js',
  './js/simulator.js?v=23',
  './app.js',
  './manifest.json',
  './icons/favicon.svg?v=2',
  './icons/icon-192.png?v=2',
  './icons/icon-512.png?v=2',
  './icons/icon-maskable-512.png?v=2',
  './icons/apple-touch-icon.png?v=2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Only cache same-origin app shell files; let Firebase / Google Auth bypass SW completely
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(req).then((exactCached) => {
        const fallbackPromise = exactCached
          ? Promise.resolve(exactCached)
          : (req.mode === 'navigate' ? cache.match('./index.html') : Promise.resolve(undefined));

        return fallbackPromise.then((cached) => {
          const networkFetch = fetch(req)
            .then((res) => {
              if (res && res.status === 200 && res.type === 'basic') {
                cache.put(req, res.clone()).catch(() => {});
              }
              return res;
            })
            .catch(() => cached || cache.match('./index.html'));

          if (cached) {
            // Serve instantaneously from cache; silently revalidate in background
            event.waitUntil(networkFetch.catch(() => {}));
            return cached;
          }
          return networkFetch;
        });
      })
    )
  );
});
