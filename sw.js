// 离线缓存：第一次打开后把页面和题库存到手机上，没网也能用。
// 每次打开先用缓存里的版本，同时在后台取新版本，下次打开就是新题库。
// 新增文件时，把它加进 FILES；改了这个文件的缓存策略时，把 CACHE 的版本号加 1。
const CACHE = 'cogquiz-v2';
const FILES = [
  './', './index.html', './sync.js', './manifest.json',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './icon-180.png',
  './data/_init.js', './data/ch1.js', './data/ch2.js', './data/ch3.js', './data/ch4.js',
  './data/ch5.js', './data/ch6.js', './data/ch7.js', './data/ch9.js', './data/essay.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(e.request, {ignoreSearch: true});
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
