import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { variants, advance, tick, onUpdate } from '../worker/worker.js';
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
