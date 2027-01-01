// 麻辣楼 POS 的离线程序：把 App 的文件存在平板里，断网也能打开。
// 每次放新版本上网时，VERSION 会自动换成新的日期时间。
const VERSION = '20270102-0220';
const CACHE = 'malalou-' + VERSION;
const FILES = [
  './',
  './index.html',
  './menu.js',
  './db.js',
  './xlsx.js',
  './sync.js',
  './print.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('malalou-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// 员工按“更新”时，才换成新版本（不会在点单中途自己换）
self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;   // 别的网站（以后的 Google Sheets）不管
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const page = await cache.match('./index.html');
      if (page) return page;
    }
    return fetch(req);
  })());
});
