// שעון, מתג מוות, מטמון, תקציב, גיבוי וספי זיהוי מחמירים
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import worker, * as mod from '../worker/worker.js';
const { clock, deadman } = mod, VERSION = mod.workerVersion();
test('Cloudflare מקבל רק ייצוא של פונקציות', () => { for (const [k, v] of Object.entries(mod)) if (k !== 'default') assert.equal(typeof v, 'function', k); });
import { prepZones } from '../js/geo.js';
import { assessZones, baselineFor } from '../js/detect.js';
const MIN = 60e3, H = 3600e3, DAY = 24 * H, real = globalThis.fetch, zones = prepZones(JSON.parse(await readFile(new URL('../data/zones.json', import.meta.url))));
const at = m => Date.UTC(2026, 11, 31, 10, m);
test.afterEach(() => { globalThis.fetch = real; delete globalThis.caches; });

test('גרסה ובריאות: מזדהה, ולא חושף סודות', async () => {
  const env = { GITHUB_TOKEN: 'ghp_secret', TELEGRAM_TOKEN: '123:secret', ADSBLOL_KEY: 'k_secret', WATCH: {} };
  assert.equal((await (await worker.fetch(new Request('https://x/version'), env)).json()).version, VERSION);
  const t = await (await worker.fetch(new Request('https://x/health'), env)).text(); assert.doesNotMatch(t, /secret/); assert.equal(JSON.parse(t).clock, true);
});
test('שעון: פעם ב-10 דקות, ורק כשיש טוקן', async () => {
  const calls = []; globalThis.fetch = async (u, o) => { calls.push([String(u), o.headers.Authorization, o.body]); return new Response(null, { status: 204 }); };
  for (let m = 0; m < 60; m++) await clock({ GITHUB_TOKEN: 't' }, at(m)); assert.equal(calls.length, 6); assert.match(calls[0][0], /falilo-fly\/actions\/workflows\/collect\.yml\/dispatches$/); assert.equal(calls[0][1], 'Bearer t');
  await clock({}, at(3)); assert.equal(calls.length, 6);
});
test('מתג מוות: הודעה אחת בנפילה, אחת בחזרה, ושתיקה כשלא יודעים', async () => {
  const kv = { list: { owner: 5 } }, sent = []; let last = at(0), up = true, puts = 0;
  globalThis.fetch = async (u, o) => (String(u).includes('telegram') ? (sent.push(JSON.parse(o.body)), Response.json({ ok: true })) : up ? Response.json({ t: last }) : new Response('', { status: 500 }));
  const env = { TELEGRAM_TOKEN: 't', WATCH: { get: async k => kv[k] ?? null, put: async (k, v) => { puts++; kv[k] = JSON.parse(v); } } };
  for (let m = 8; m <= 58; m += 10) await deadman(env, at(m)); assert.equal(sent.length, 0);
  for (let m = 68; m <= 200; m += 10) await deadman(env, at(m)); assert.equal(sent.length, 1); assert.match(sent[0].text, /נעצר.*68 דקות/s); assert.equal(sent[0].chat_id, 5);
  up = false; await deadman(env, at(208)); assert.equal(sent.length, 1); up = true; last = at(215); await deadman(env, at(218)); assert.equal(sent.length, 2); assert.match(sent[1].text, /חזר/); assert.equal(puts, 2);
});
test('מקור חסום: חוזר הנתון האחרון עם גילו', async () => {
  const store = new Map(); globalThis.caches = { default: { match: async k => store.get(k.url)?.clone(), put: async (k, v) => { store.set(k.url, v); } } };
  let ok = true; globalThis.fetch = async () => (ok ? new Response('{"ac":[{"hex":"abc123"}],"now":1}') : new Response('', { status: 429 })); const wait = [], ctx = { waitUntil: p => wait.push(p) }, go = () => worker.fetch(new Request('https://x/point/32.0/35.0/250'), {}, ctx);
  const a = await go(); await Promise.all(wait); assert.equal(a.headers.get('X-Stale'), null); ok = false; for (const k of [...store.keys()]) if (!k.includes('/last/')) store.delete(k);
  const b = await go(); assert.equal(b.status, 200); assert.notEqual(b.headers.get('X-Stale'), null); assert.match(await b.text(), /abc123/); store.clear(); assert.equal((await go()).status, 429);
});

const now = Date.UTC(2026, 5, 17, 12); // יום רביעי
const build = (days, f) => { const r = []; for (let t = now - days * DAY; t <= now; t += 10 * MIN) r.push([t, { iraq: f(t) }, 200]); return r; }, row = (hi, gate = 6) => [hi, hi, 0, gate / 2, gate / 2, 0, hi];
const iraq = r => assessZones(zones, r).zones.find(z => z.id === 'iraq'), kinds = r => iraq(r).reasons.map(x => x.kind);
test('לומדים 7 ימים לפני שמתריעים', () => { assert.equal(iraq(build(5, () => row(20))).learning, true); assert.equal(iraq(build(8, () => row(20))).learning, false); });
test('מחזור חריג אחד לא מספיק, שניים כן', () => {
  const r = build(10, () => row(20)); r.at(-1)[1].iraq = row(0, 0); assert.deepEqual(kinds(r), []); r.at(-2)[1].iraq = row(0, 0); r.at(-3)[1].iraq = row(1, 0); assert(kinds(r).includes('drop'));
});
test('אזור קטן לא מקפיץ התראות', () => { const r = build(10, () => row(4, 2)); r.slice(-3).forEach(x => (x[1].iraq = row(0, 0))); assert.deepEqual(kinds(r), []); });
test('אזור עם שונות גבוהה בין ימים לא מקפיץ התראה', () => { const r = build(12, t => row(Math.floor(t / DAY) % 2 ? 30 : 8)); r.slice(-3).forEach(x => (x[1].iraq = row(7))); assert(!kinds(r).includes('drop')); });
test('מקלטים נפלו: התנועה בגבולות רגילה, ולכן זו לא התרוקנות', () => {
  const r = build(10, () => row(20, 10)); r.slice(-3).forEach(x => (x[1].iraq = row(1, 10))); const z = iraq(r); assert.deepEqual(z.reasons.map(x => x.kind), ['coverage']); assert.equal(z.level, 0);
});
test('אחרי שבועיים: סוף שבוע מושווה לסוף שבוע', () => {
  const f = t => row([5, 6].includes(new Date(t).getUTCDay()) ? 6 : 20), r = build(21, f), pick = x => x[1].iraq[1]; assert.equal(baselineFor(r, pick, now).value, 20); const fri = now + 2 * DAY; assert.equal(baselineFor(build(21, f).map(x => [x[0] + 0, x[1], x[2]]), pick, fri).value, 6);
});
test('אוסף: תקציב, דילוג על ריצה כפולה, גיבוי ושחזור מקובץ פגום', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sky-')), hit = {}; process.env.ADSBLOL_KEY = '';
  globalThis.setTimeout = (f => (cb, ms, ...a) => f(cb, 0, ...a))(globalThis.setTimeout);
  globalThis.fetch = async u => { u = String(u); const h = new URL(u).host; hit[h] = (hit[h] || 0) + 1; return /adsb/.test(h) ? Response.json({ ac: [{ hex: '738001', flight: 'ELY1', t: 'B738', category: 'A3', alt_baro: 30000, gs: 400, track: 90, lat: 32, lon: 35, seen_pos: 1 }] }) : new Response('', { status: 500 }); };
  const { collect } = await import('../scripts/collect.mjs'), J = async f => JSON.parse(await readFile(path.join(dir, f))); 
  const a = await collect(dir); assert.equal(a.runs, 1); let h = await J('health.json'); assert.equal(h.cycles.length, 1); assert.equal(h.sources['adsb.fi'].today, 13); assert.equal(h.sources['adsb.lol'].today, 1);
  assert.match((await collect(dir)).skipped, /6 דקות/);
  await writeFile(path.join(dir, 'history.json'), '{"runs":[[1,'); h.t = 0; await writeFile(path.join(dir, 'health.json'), JSON.stringify(h)); const b = await collect(dir); assert.equal(b.runs, 2); // הגיבוי ועוד הריצה החדשה
  h = await J('health.json'); h.t = 0; h.sources['adsb.lol'].today = 400; await writeFile(path.join(dir, 'health.json'), JSON.stringify(h)); const n = hit['api.adsb.lol']; await collect(dir); assert.equal(hit['api.adsb.lol'], n); // ב-80% מהמכסה מפסיקים
});
test('מקורות: מפתח אישי קודם, סירוב לא חוזר, ותקציב חודשי נעצר ב-95%', async () => {
  const hosts = [], env = { FLYITALY_KEY: 'k_secret' }, get = (p, e = env) => worker.fetch(new Request('https://x' + p), e); let used = 100, code = 200;
  globalThis.fetch = async (u, o) => { const h = new URL(u).host; hosts.push(h); if (/italy/.test(h)) { assert.equal(o.headers['X-Api-Key'], 'k_secret'); assert.match(String(u), /\/api\/aircraft\/v2\//); return new Response('{"ac":[{"hex":"a"}]}', { status: code, headers: { 'X-FIA-Used-Month': String(used), 'X-FIA-Quota-Month': '300000' } }); } return new Response('{"ac":[]}', { status: 403 }); };
  let r = await get('/point/32/35/250'); assert.equal(r.headers.get('X-Source'), 'FlyItalyADSB'); assert.equal(r.headers.get('X-Next'), '5'); assert.match(r.headers.get('Cache-Control'), /max-age=4$/); assert.deepEqual(hosts, ['api.flyitalyadsb.com']);
  used = 299000; await get('/point/33/35/250'); hosts.length = 0; r = await get('/point/34/35/250'); assert(!hosts.includes('api.flyitalyadsb.com')); assert.notEqual(r.status, 200);
  assert.doesNotMatch(await (await get('/health')).text(), /k_secret/); hosts.length = 0; await get('/point/35/35/250'); assert(!hosts.includes('opendata.adsb.fi'), 'refused source must rest');
});
test('עולם: תאים עמוסים בכל מחזור, ריקים לא נשכחים, וכל כדור הארץ מכוסה', async () => {
  const { nextCells, CELLS } = await import('../scripts/collect.mjs'), { dist } = await import('../js/geo.js'), T = 1e12, st = Object.fromEntries(CELLS.map((c, i) => [c.join(), { t: T - 10 * MIN, n: i < 120 ? 20 : i < 160 ? 1 : 0 }]));
  const a = nextCells(st, T, 190); assert.equal(a.length, 120); assert(a.every(c => st[c.join()].n === 20)); // ריקים וחלשים עוד לא בתור
  const b = nextCells(Object.fromEntries(Object.entries(st).map(([k, v]) => [k, { ...v, t: T - 400 * MIN }])), T, 95); assert.equal(b.length, 95); assert.equal(b.filter(c => st[c.join()].n === 20).length, 83);
  for (let la = -55; la <= 74; la += 7) for (let lo = -180; lo < 180; lo += 7) assert(CELLS.some(c => dist(la, lo, c[0], c[1]) <= 255), `${la},${lo}`);
});
