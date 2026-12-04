// Service worker : met l'app en cache pour un fonctionnement 100 % hors ligne.
// Changer CACHE à chaque publication pour que les iPhone récupèrent la nouvelle version.
const CACHE = 'anchorwatch-web-v1.0.0';
const FILES = ['./', './index.html', './styles.css', './app.js', './core.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Cache d'abord (hors ligne garanti), mise à jour en arrière-plan quand le réseau est là.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(e.request, { ignoreSearch: true });
    const network = fetch(e.request).then((r) => { if (r.ok) cache.put(e.request, r.clone()); return r; }).catch(() => null);
    return cached || (await network) || cache.match('./index.html');
  }));
});
