// Service worker : met l'app en cache pour un fonctionnement 100 % hors ligne.
// Changer CACHE à chaque publication pour que les iPhone récupèrent la nouvelle version.
const CACHE = 'vigie-v1.10.0';
// Tuiles de carte : cache séparé, conservé d'une version à l'autre.
const TILES = 'anchorwatch-tiles'; // nom gardé : les tuiles déjà téléchargées restent
const SHARE = 'vigie-share'; // fichier partagé depuis une autre app (Android)
const TILE_HOSTS = ['tile.openstreetmap.org', 'server.arcgisonline.com', 'tiles.openseamap.org'];
const MAX_TILES = 3000;
const LANGS = ['fr', 'en', 'es', 'pt', 'nl', 'it', 'da', 'fi', 'sv', 'ja', 'zh'];
const FILES = ['./', './index.html', './styles.css', './app.js', './core.js', './memo.js', './boats.js', './routeimport.js', './i18n.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png',
  ...LANGS.map((l) => `./lang/${l}.js`)];

self.addEventListener('install', (e) => {
  // cache: 'reload' contourne le cache HTTP du navigateur, sinon une version périmée peut être reprise.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== TILES && k !== SHARE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

let puts = 0;
async function trimTiles(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await cache.delete(keys[i]); // les plus anciennes d'abord
}
// Tuiles : cache d'abord (hors ligne), sinon réseau puis mise en cache.
async function tileFetch(req) {
  const cache = await caches.open(TILES);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const r = await fetch(req);
    if (r.ok || r.type === 'opaque') {
      await cache.put(req, r.clone());
      if (++puts % 100 === 0) trimTiles(cache);
    }
    return r;
  } catch {
    return new Response('', { status: 504 });
  }
}

// Cache d'abord (hors ligne garanti), mise à jour en arrière-plan quand le réseau est là.
// Partage vers l'app (Android, app installée) : le fichier est gardé en cache, puis l'app l'importe.
async function shareTarget(req) {
  try {
    const f = (await req.formData()).get('file');
    if (f && typeof f !== 'string') {
      const c = await caches.open(SHARE);
      await c.put('./shared-file', new Response(f, { headers: { 'x-name': encodeURIComponent(f.name || 'route.gpx') } }));
    }
  } catch { /* rien à importer */ }
  return Response.redirect(new URL('./?share=1', self.registration.scope).href, 303);
}

self.addEventListener('fetch', (e) => {
  if (e.request.method === 'POST' && new URL(e.request.url).pathname.endsWith('/share-target')) { e.respondWith(shareTarget(e.request)); return; }
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (TILE_HOSTS.includes(url.hostname)) { e.respondWith(tileFetch(e.request)); return; }
  if (url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(e.request, { ignoreSearch: true });
    const network = fetch(e.request).then((r) => { if (r.ok) cache.put(e.request, r.clone()); return r; }).catch(() => null);
    return cached || (await network) || cache.match('./index.html');
  }));
});
