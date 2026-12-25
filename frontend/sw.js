// Church 2.0 - service worker.
//
// Makes the Church Connect member app installable on phones and keeps it usable offline:
//   - API calls are never intercepted (they must always hit the network).
//   - Page navigations: network-first, falling back to the cached app shell.
//   - Static assets: network-first with a cached fallback when offline.
//     Versioned URLs (?v=...) get fresh cache entries for free.
const CACHE_NAME = 'churchconnect-v24';

// The first page load that registers this worker is not controlled by it yet,
// so its scripts and styles would otherwise be missing until a second online
// visit. Pre-cache the complete shell during install.
const CORE_ASSETS = [
  './',
  './index.html',
  './member.html',
  './styles.css?v=35',
  './app.js?v=51',
  './js/brand.js?v=7',
  './js/config.js?v=6',
  './js/api.js?v=7',
  './shared/ai-engine.js?v=12',
  './vendor/chart.umd.js?v=5',
  './manifest.json?v=6',
  './member-manifest.json?v=1',
  './icons/logo-emblem-128.png?v=5',
  './icons/favicon-32.png?v=5',
  './icons/apple-touch-icon.png?v=5'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then((c) => Promise.all(CORE_ASSETS.map((url) => c.add(url).catch(() => null))))
      .then((results) => {
        const failed = results.filter((result) => !result);
        if (failed.length) console.warn('[sw] some core assets were not pre-cached', failed.length);
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // never cache API traffic

  // Navigation: try the network, fall back to the cached shell when offline.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit
          || caches.match(url.pathname.endsWith('member.html') ? './member.html' : './index.html')
          || caches.match('./index.html')))
    );
    return;
  }

  // Static assets: always try the network first so the browser can never be
  // stuck on a stale app.js/styles.css from an older cache. The cached copy is
  // only a fallback for when the server is unreachable (offline).
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
