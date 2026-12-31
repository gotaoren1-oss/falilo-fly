import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker, { variants, advance, tick, onUpdate, lastLeg, observe, prepGeo, countryAt } from '../worker/worker.js';
const MIN = 60e3, S = (o = {}) => ({ hex: '738065', cs: 'ELY001', ground: false, alt: 35000, gs: 450, vr: 0, sq: '1234', lat: 32, lon: 34.9, ...o });
test('מספרי טיסה', () => { assert(variants('LY1').includes('ELY001')); assert(variants('ly 001').includes('ELY1')); assert.equal(variants('IZ101')[0], 'AIZ101'); assert.deepEqual(variants('UAE9H'), ['UAE9H']); });
test('המראה, נחיתה, ואובדן קליטה', () => {
  const run = xs => { const st = { s: '', alt: null, vr: 0, t: 0, em: '' }; return xs.map(([m, a]) => advance(st, a, m * MIN)); };
  assert.deepEqual(run([[0, S({ ground: true, alt: 0, gs: 10 })], [5, S({ alt: 2000, vr: 2000 })], [60, S()], [100, S({ ground: true, alt: 0, gs: 120 })], [101, S({ ground: true, alt: 0, gs: 5 })]]), [null, 'takeoff', null, 'landed', null]);
  assert.deepEqual(run([[0, S()], [30, S({ alt: 3000, vr: -900 })], [32, null], [40, null], [41, null]]), ['air', null, null, 'probably', null]);
  assert.deepEqual(run([[0, S()], [10, null], [60, null], [70, S()]]), ['air', null, null, null]); // חור קליטה בשיוט אינו נחיתה
  assert.deepEqual(run([[0, S({ alt: 4000, vr: 1800 })], [1, S({ sq: '7700' })], [2, S({ sq: '7700' })]]), ['takeoff', 'emergency', null]);
});
function world() {
  const kv = {}, sent = []; let ac = [], down = false;
  const env = { TELEGRAM_TOKEN: 't', WATCH: { get: async k => (kv[k] ? JSON.parse(kv[k]) : null), put: async (k, v) => { kv[k] = v; world.puts++; } } };
  globalThis.fetch = async (u, o) => { u = String(u);
    if (u.includes('telegram.org')) { const b = JSON.parse(o.body); if (u.endsWith('sendMessage')) sent.push(b); return Response.json({ ok: true, result: { username: 'x_bot' } }); }
    if (u.includes('raw.githubusercontent')) { const f = u.split('/').pop(); return f === 'flags.json' ? Response.json({ t: world.now, f: world.flags || {} }) : new Response(readFileSync(new URL('../data/' + f, import.meta.url))); }
    if (u.includes('adsbdb')) return Response.json({ response: { flightroute: { origin: { municipality: 'Tel Aviv', iata_code: 'TLV', latitude: 32.01, longitude: 34.88 }, destination: { municipality: 'New York', iata_code: 'JFK', latitude: 40.64, longitude: -73.78 } } } });
    if (down) return new Response('', { status: 503 });
    const k = u.split('/').pop().toLowerCase().split(','); return Response.json({ ac: ac.filter(a => k.includes(a.hex) || k.includes(a.flight.trim().toLowerCase()) || k.includes((a.r || '').toLowerCase())) }); };
  return { env, sent, kv, set: a => (ac = a), down: v => (down = v) };
}
const raw = o => ({ hex: '738065', flight: 'ELY001  ', r: '4X-EDA', alt_baro: 35000, gs: 450, baro_rate: 0, lat: 32.0, lon: 34.9, seen_pos: 1, ...o });
const msg = (text, chat = 5) => ({ message: { chat: { id: chat }, text } });
test('מעקב מלא דרך הבוט', async () => {
  const w = world(), T = Date.UTC(2026, 11, 30); await onUpdate(msg('/start cs_ELY001'), w.env);
  assert.match(w.sent.at(-1).text, /עוקב אחרי ELY001.*לא נקלט/s);
  w.set([raw({ alt_baro: 'ground', gs: 5 })]); await tick(w.env, T, 0);
  w.set([raw({ alt_baro: 3000, baro_rate: 2200 })]); await tick(w.env, T + 5 * MIN, 0); assert.match(w.sent.at(-1).text, /ELY001 המריא מ-Tel Aviv \(TLV\)/);
  w.down(true); const n = w.sent.length; for (let i = 6; i < 40; i++) await tick(w.env, T + i * MIN, 0); assert.equal(w.sent.length, n); w.down(false); // תקלה במקור אינה נחיתה
  w.set([raw({ alt_baro: 2000, baro_rate: -800, lat: 40.7, lon: -73.8 })]); await tick(w.env, T + 600 * MIN, 0);
  w.set([raw({ alt_baro: 'ground', gs: 60, lat: 40.64, lon: -73.78 })]); await tick(w.env, T + 604 * MIN, 0); assert.match(w.sent.at(-1).text, /ELY001 נחת ב-New York \(JFK\)/);
  const id = JSON.parse(w.kv.list).watches[0].id; await onUpdate({ callback_query: { id: 'q', data: 'del:' + id, message: { chat: { id: 5 } } } }, w.env); assert.equal(JSON.parse(w.kv.list).watches.length, 0);
});
test('הבוט פרטי, וה-webhook מאומת', async () => {
  const w = world(); await onUpdate(msg('/start', 5), w.env); await onUpdate(msg('LY001', 9), w.env); assert.match(w.sent.at(-1).text, /פרטי/); assert.equal(JSON.parse(w.kv.list).watches.length, 0);
  assert.equal((await worker.fetch(new Request('https://x/telegram/hook', { method: 'POST', body: '{}' }), w.env)).status, 403);
});
test('מעט כתיבות ל-KV בזמן שיוט', async () => { const w = world(); w.set([raw()]); await onUpdate(msg('LY001'), w.env); world.puts = 0; for (let i = 0; i < 1440; i++) await tick(w.env, Date.UTC(2026, 0, 1) + i * MIN, 0); assert(world.puts < 200, String(world.puts)); });

test('מסלול: רק הטיסה האחרונה, מההמראה', () => {
  const P = (t, la, alt, f = 0) => [t, la, 35, alt, 300, 0, f];
  const a = lastLeg({ timestamp: 1000, trace: [P(0, 30, 30000), P(60, 31, 'ground'), P(500, 31, 'ground'), P(560, 31.1, 1500), P(900, 32, 30000)] }); assert.equal(a.from, 'takeoff'); assert.deepEqual(a.points.map(q => q[1]), [31, 31.1, 32]); assert.equal(a.points[0][0], 1500000);
  assert.equal(lastLeg({ timestamp: 1, trace: [P(0, 30, 30000), P(60, 31, 30000)] }).from, 'tracked');
  assert.equal(lastLeg({ timestamp: 1, trace: [P(0, 30, 'ground'), P(60, 31, 2000), P(90, 32, 'ground'), P(99, 32, 'ground')] }).points.length, 3);
  const g = lastLeg({ timestamp: 1, trace: [P(0, 30, 30000), P(3000, 31, 3000), P(9000, 31, 2500), P(9500, 32, 30000)] }); assert.deepEqual([g.from, g.points.length], ['takeoff', 2]); // נחיתה בלי קליטת קרקע
  assert.deepEqual(lastLeg({}).points, []); assert(lastLeg({ timestamp: 1, trace: Array.from({ length: 5000 }, (_, i) => P(i, 30 + i / 1000, 30000)) }).points.length <= 402);
});
test('עדכונים משולבים: מדינה, GPS, שינוי נתיב ועצירה בנחיתה', async () => {
  const w = world(), T = Date.UTC(2026, 11, 30); world.now = T; world.flags = {}; await onUpdate(msg('/start cs_ELY001_lcgru'), w.env); assert.deepEqual([JSON.parse(w.kv.list).watches[0].opts, JSON.parse(w.kv.list).watches[0].until], ['lcgr', 1]);
  const texts = () => w.sent.map(x => x.text).join('\n'); const at = async (m, o) => { w.set([raw({ type: 'adsb_icao', nic: 8, nac_p: 9, ...o })]); world.now = T + m * MIN; await tick(w.env, T + m * MIN, 0); };
  await at(0, { lat: 31.8, lon: 35 }); await at(1, { lat: 31.9, lon: 36.5 }); assert.match(texts(), /עבר מישראל אל ירדן/);
  await at(2, { lat: 31.9, lon: 36.6, nac_p: 2 }); assert.doesNotMatch(texts(), /שיבוש GPS/); await at(3, { lat: 31.9, lon: 36.7, nac_p: 2 }); assert.match(texts(), /שיבוש GPS/);
  world.flags = { 738065: 'סוטה 300 ק"מ' }; await at(4, { lat: 31.9, lon: 37 }); assert.match(texts(), /שינוי נתיב. סוטה 300/); const n = w.sent.length; await at(5, { lat: 31.9, lon: 37.1 }); assert.equal(w.sent.length, n);
  await at(9, { alt_baro: 'ground', gs: 20, lat: 31.9, lon: 37.2 }); assert.match(texts(), /הסתיים עם הנחיתה/); const k = w.sent.length; await at(20, { alt_baro: 3000, baro_rate: 2000 }); assert.equal(w.sent.length, k);
  await onUpdate(msg('/list'), w.env); assert.match(w.sent.at(-1).text, /אין מעקבים/);
});
test('בחירת עדכונים בכפתורים: מקבלים רק מה שסומן', async () => {
  const w = world(), T = Date.UTC(2026, 11, 30); world.now = T; await onUpdate(msg('LY001'), w.env); const id = JSON.parse(w.kv.list).watches[0].id, tap = d => onUpdate({ callback_query: { id: 'q', data: d, message: { message_id: 1, chat: { id: 5 } } } }, w.env);
  await tap(`o:${id}:l`); await tap(`o:${id}:c`); assert.equal(JSON.parse(w.kv.list).watches[0].opts, 'c'); const n = w.sent.length;
  w.set([raw({ lat: 31.8, lon: 35 })]); await tick(w.env, T, 0); assert.equal(w.sent.length, n); w.set([raw({ lat: 31.9, lon: 36.5 })]); await tick(w.env, T + MIN, 0); assert.equal(w.sent.length, n + 1);
  await onUpdate(msg('/start cs_ELY001_gr'), w.env); assert.equal(JSON.parse(w.kv.list).watches.length, 1); assert.equal(JSON.parse(w.kv.list).watches[0].opts, 'gr');
});
