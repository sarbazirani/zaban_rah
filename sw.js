const CACHE = 'vazherah-shell-v11';
const FILES = ['./', './index.html', './styles.css', './app.js', './core.js', './db.js', './github-sync.js', './grammar-questions.js', './content.json', './astra-content.json', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('vazherah-shell-') && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cached = await caches.match(event.request);
    if (cached) return cached;
    try { return await fetch(event.request); } catch { return new Response('این بخش هنوز برای استفادهٔ آفلاین ذخیره نشده است.', { status: 503 }); }
  })());
});
