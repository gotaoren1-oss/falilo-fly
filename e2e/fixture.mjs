import { existsSync } from 'node:fs';
// נתוני בדיקה קבועים, כולל שמות ארוכים ומספרים גדולים. לא נתוני אמת
export const WIDTHS = [320, 360, 390, 430, 768, 1024, 1280, 1440, 1920];
export function aircraft(n = 300) {
  const T = [['B77W', 'A5', 'BOEING 777-300ER'], ['A20N', 'A3', 'AIRBUS A-320neo'], ['C17', 'A5', 'BOEING C-17 Globemaster 3'], ['EC45', 'A7', 'AIRBUS HELICOPTERS EC-145 with a very long description that never ends']];
  return Array.from({ length: n }, (_, i) => { const [t, category, desc] = T[i % 4]; return { hex: (0x738000 + i * (i % 5 ? 977 : 1)).toString(16), flight: i % 9 ? `ELY${100 + i}` : 'WWWWWWWW', r: i % 7 ? `4X-E${i}` : undefined, t, desc, category, type: 'adsb_icao', dbFlags: i % 4 === 2 ? 1 : 0, alt_baro: i % 11 ? 5000 + (i * 137) % 36000 : 'ground', gs: 120 + (i * 7) % 420, track: (i * 37) % 360, baro_rate: (i % 3 - 1) * 1200, squawk: i === 5 ? '7700' : '2154', nic: i % 13 ? 8 : 0, nac_p: i % 13 ? 9 : 2, lat: 27 + (i * 7919 % 1200) / 100, lon: 32 + (i * 104729 % 2400) / 100, seen_pos: 1 }; });
}
export async function mock(page, { mode = 'ok', n = 300, bot = 'demo_bot', tiles = true, seed = false, health = { version: '3.1.0', clock: true } } = {}) {
  // שרת המפות חינמי, ולכן הבדיקות לא פונות אליו: מוחזרים אריחים ריקים תקינים
  if (tiles) await page.route('https://tiles.openfreemap.org/**', r => { const u = r.request().url(), headers = { 'access-control-allow-origin': '*' }; return u.endsWith('/planet') ? r.fulfill({ headers, json: { tilejson: '3.1.0', tiles: ['https://tiles.openfreemap.org/planet/20261227_test/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 14 } }) : r.fulfill({ headers, body: '', contentType: 'application/x-protobuf' }); });
  await page.route('**/data/world-planes.json', r => r.fulfill({ json: { t: Date.now(), planes: [] } })); await page.route('**/api/trace/*', r => r.fulfill({ json: { from: 'tracked', points: [] } }));
  await page.route('**/data/health.json', r => r.fulfill({ json: { t: Date.now() - 4 * 60e3, world: { t: Date.now() - 3 * 60e3, planes: 12345, fresh: 11800 }, cycles: Array.from({ length: 140 }, (_, i) => Date.now() - i * 600e3), sources: { 'adsb.fi': { today: 900, cap: 8000, okAt: Date.now() }, 'adsb.lol': { today: 60, cap: 500, okAt: Date.now() - 9e5, failAt: Date.now() - 6e5, err: '429' } } } }));
  // כך הבדיקות זהות גם במאגר נקי, שעוד לא נאספו בו נתונים
  for (const f of ['history', 'grid', 'events', 'risk', 'routes', 'sigmets', 'mil', 'cross', 'satellites', 'world-cells']) await page.route(`**/data/${f}.json`, r => existsSync(new URL(`../data/${f}.json`, import.meta.url)) ? r.fallback() : r.fulfill({ body: 'null', contentType: 'application/json' }));
  await page.route('**/data/{intel,intel-hist}.json', r => r.fulfill({ body: 'null', contentType: 'application/json' })); await page.route('**/data/fires.json', r => r.fulfill({ json: { t: Date.now(), list: [] } }));
  if (!seed) await page.route('**/data/live.json', r => r.fulfill({ json: { t: Date.now(), src: [], planes: [], trails: {} } }));
  await page.route('**/api/**', async r => {
    const p = new URL(r.request().url()).pathname; if (p.endsWith('/health')) return r.fulfill({ json: { version: health.version, clock: health.clock, sources: {} } }); if (p.endsWith('/telegram/info')) return r.fulfill({ json: { bot } });
    if (p.includes('/trace/')) return r.fulfill({ json: { from: 'tracked', points: [] } }); if (p.includes('/photo/')) return r.fulfill({ json: { photos: [] } });
    if (mode === 'down') return r.fulfill({ status: 503, json: { error: 'upstream' } }); if (mode === 'offline') return r.abort();
    if (mode === 'garbage') return r.fulfill({ body: '<html>oops', contentType: 'text/html' }); if (mode === 'empty') return r.fulfill({ json: { ac: [] } });
    if (mode === 'partial') return r.fulfill({ json: { ac: [{ hex: 'abc123', lat: 32, lon: 40 }, { hex: 'abc124' }, { hex: 'abc125', lat: 31, lon: 41, flight: null, alt_baro: null, seen_pos: 0 }, {}] } });
    if (mode === 'slow') await new Promise(x => setTimeout(x, 4000));
    const all = aircraft(n), last = decodeURIComponent(p.split('/').pop()).toLowerCase();
    await r.fulfill({ json: { ac: p.includes('/point/') ? all : p.endsWith('/mil') ? all.filter(a => a.dbFlags) : all.filter(a => [a.hex, a.flight, a.r].some(v => v && v.toLowerCase() === last)) } }).catch(() => {});
  });
  await page.route('https://commons.wikimedia.org/**', r => r.fulfill({ json: { query: {} } }));
  await page.route('https://api.adsbdb.com/**', r => r.fulfill({ json: { response: { flightroute: { origin: { iata_code: 'TLV', municipality: 'Tel Aviv', latitude: 32, longitude: 34.9 }, destination: { iata_code: 'JFK', municipality: 'New York', latitude: 40.6, longitude: -73.8 } } } } }));
}
// 2152398850: טעינת גופן ש-Firefox ביטל כי הבדיקה עברה לדף אחר
/** אוסף כל שגיאת קונסול, חריגה ובקשה שנכשלה */
export function watch(page, allow = []) {
  allow = [...allow, /2152398850|NS_BINDING_ABORTED/]; const bad = [], ok = t => allow.some(a => a.test(t));
  page.on('console', m => { if (m.type() === 'error' && !ok(m.text() + ' ' + m.location().url)) bad.push('console: ' + m.text().slice(0, 200) + ' ' + m.location().url); });
  page.on('pageerror', e => bad.push('exception: ' + e.message.slice(0, 200)));
  page.on('requestfailed', r => { const t = r.failure()?.errorText || ''; if (!/abort|cancel|NS_BINDING/i.test(t) && !ok(r.url())) bad.push(`network: ${t} ${r.url()}`); });
  return bad;
}
