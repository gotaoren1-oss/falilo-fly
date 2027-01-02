// פתיחה גם בלי רשת. תמיד מנסים קודם את הרשת, ולכן גרסה חדשה מופיעה מיד. העותק השמור משמש רק כשאין חיבור
const NAME = 'skywatch-6', SHELL = ['./', 'index.html', 'css/app.css', 'vendor/maplibre-gl.css', 'vendor/maplibre-gl.js', 'vendor/rtl-text.js', 'js/app.js', 'js/aircraft.js', 'js/config.js', 'js/country.js', 'js/detect.js', 'js/explain.js', 'js/flat.js', 'js/trails.js', 'js/geo.js', 'js/motion.js', 'js/mil.js', 'js/intel.js', 'js/intelui.js', 'js/milui.js', 'data/bases.json', 'js/risk.js', 'js/sim.js', 'worker/worker.js', 'data/zones.json', 'data/borders.json', 'data/land.json', 'data/world.json', 'manifest.webmanifest', 'img/emblem.webp', 'img/icon-192.png', 'img/favicon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => Promise.allSettled(SHELL.map(u => c.add(u)))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('skywatch-') && x !== NAME).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), own = u.origin === location.origin && !u.pathname.includes('/api/'), data = u.hostname === 'raw.githubusercontent.com' && /\/(data|intel)\//.test(u.pathname);
  if (e.request.method !== 'GET' || !(own || data)) return; // נתונים חיים, תמונות ואריחי מפה לא נשמרים כאן
  e.respondWith(fetch(e.request).then(r => { if (r.ok && r.status === 200) { const c = r.clone(); e.waitUntil(caches.open(NAME).then(x => x.put(u.origin + u.pathname, c)).catch(() => {})); } return r; }).catch(async err => (await caches.match(u.origin + u.pathname)) || (e.request.mode === 'navigate' && await caches.match('index.html')) || Promise.reject(err)));
});
