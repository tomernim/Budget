const CACHE_NAME = 'budget-app-shell-v35';
const SHELL_ASSETS = [
  './',
  './index.html',
  './js/theme-init.js?v=27',
  './styles.css?v=35',
  './firebase-config.js?v=30',
  './js/escape.js?v=35',
  './js/error-boundary.js?v=35',
  './charts.js?v=35',
  './js/money.js?v=32',
  './js/schema.js?v=32',
  './js/core.js?v=35',
  './js/ai-logic.js?v=30',
  './js/gemini.js?v=35',
  './js/sync.js?v=35',
  './js/insights.js?v=35',
  './js/month-close.js?v=35',
  './js/loans.js?v=35',
  './js/general-notes.js?v=35',
  './js/simulator.js?v=35',
  './js/recurring.js?v=35',
  './app.js?v=35',
  './manifest.json',
  './icons/favicon.svg?v=2',
  './icons/icon-192.png?v=2',
  './icons/icon-512.png?v=2',
  './icons/icon-maskable-512.png?v=2',
  './icons/apple-touch-icon.png?v=2'
];

// Pinned Firebase SDK scripts cached best-effort so Firestore IndexedDB offline persistence works offline
const PINNED_SDK_ASSETS = [
  'https://www.gstatic.com/firebasejs/13.4.0/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore-compat.js'
];

// Lazy-loaded modular Firebase AI Logic + App Check SDKs (runtime-cached only, never fetched on install)
const RUNTIME_SDK_ASSETS = [
  'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js',
  'https://www.gstatic.com/firebasejs/13.4.0/firebase-ai.js',
  'https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Force fresh network copies during install (bypass stale browser HTTP cache).
      // Do NOT swallow core app-shell install failures so a broken install never deletes the previous working cache.
      await Promise.all(
        SHELL_ASSETS.map(async (url) => {
          const req = new Request(url, { cache: 'reload' });
          const res = await fetch(req);
          if (!res || !res.ok) throw new Error('Failed to cache ' + url);
          await cache.put(url, res);
        })
      );
      // Best-effort precache of pinned Firebase SDKs for offline launch
      await Promise.all(
        PINNED_SDK_ASSETS.map(async (url) => {
          try {
            const res = await fetch(url, { mode: 'cors' });
            if (res && res.ok) await cache.put(url, res);
          } catch (_) {}
        })
      );
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Cache-first with background revalidation for pinned Firebase SDK scripts (compat + lazy AI Logic modular)
  if (PINNED_SDK_ASSETS.includes(req.url) || RUNTIME_SDK_ASSETS.includes(req.url)) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(req.url).then((cached) => {
          const net = fetch(req).then((res) => {
            if (res && res.ok) cache.put(req.url, res.clone()).catch(() => {});
            return res;
          }).catch(() => cached);
          return cached || net;
        })
      )
    );
    return;
  }

  // Only cache same-origin app shell files; let Firebase API / Gemini API / Google Auth bypass SW completely
  if (url.origin !== self.location.origin) return;

  // Network-First for HTML navigations so users always receive matching index.html + versioned JS/CSS
  if (req.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        fetch(req)
          .then((res) => {
            if (res && res.status === 200 && res.type === 'basic') {
              cache.put('./index.html', res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => cache.match('./index.html'))
      )
    );
    return;
  }

  // Stale-While-Revalidate for versioned static assets (NEVER return HTML fallback for JS/CSS/icons!)
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            if (res && res.status === 200 && res.type === 'basic') {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => cached || new Response('', { status: 504, statusText: 'Offline' }));

        if (cached) {
          event.waitUntil(networkFetch.catch(() => {}));
          return cached;
        }
        return networkFetch;
      })
    )
  );
});
