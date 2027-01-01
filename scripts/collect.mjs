// אוסף תמונת מצב אזורית ומעדכן היסטוריה. שימוש: node scripts/collect.mjs [תיקיית פלט]
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { lolHeaders } from '../worker/worker.js';
import { prepZones } from '../js/geo.js';
import { normalize, pack, unpack, role } from '../js/aircraft.js';
import { isoOf, heOf } from '../js/country.js';
import { ukLevel } from '../js/risk.js';
import { parseSigmets } from '../js/explain.js';
import { baseIndex, visits, countDay, airbridges, formations, vanished, loiter } from '../js/mil.js';
import { measure, assessZones, inspect, blockKey, compareRoutes, mergeRoutes, recordRoutes, devText } from '../js/detect.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// מרכזי מעגלים ברדיוס 250 מייל. אפשר להוסיף או להחליף אזורים כאן.
const AREAS = [[32, 36], [33.5, 43.5], [34.5, 49.5], [30.5, 54], [34, 59], [25, 53], [25.5, 44], [27.5, 32], [39, 37], [41, 46], [40.5, 57], [31, 66], [21, 57]];
// שאר העולם: לתצוגה בלבד. נשמר בקובץ נפרד ולא משפיע על הניתוח.
// כל כדור הארץ מחולק לתאים. תא עמוס נבדק בכל מחזור, תא דליל פחות, ותא ריק פעם ב-6 שעות, למקרה שנפתחה בו קליטה
export const CELLS = []; for (let la = -54; la <= 72; la += 6) { const k = Math.ceil(360 / (6 / Math.cos(la * Math.PI / 180))); for (let i = 0; i < k; i++) CELLS.push([la, +(-180 + 360 * (i + .5) / k).toFixed(1)]); }
/** כל כמה דקות לחזור לתא, לפי מספר המטוסים שנראו בו */
const every = n => (n === undefined ? 60 : n >= 5 ? 9 : n >= 2 ? 18 : n >= 1 ? 20 : 360);
/** התאים הבאים בתור: קודם התאים העמוסים, מהישן לחדש, ואחריהם כל השאר. מינימום 12 מקומות לשאר, כדי שאף אזור לא יישכח */
export function nextCells(state, now, max) {
  const due = CELLS.map(c => { const x = state[c.join()] || {}; return { c, n: x.n, w: (now - (x.t || 0)) / 60e3 / every(x.n) }; }).filter(x => x.w >= 1), busy = due.filter(x => x.n >= 5).sort((a, b) => b.w - a.w), other = due.filter(x => !(x.n >= 5)).sort((a, b) => (b.n > 0) - (a.n > 0) || b.w - a.w), few = Math.min(12, other.length);
  const a = busy.slice(0, max - few); return [...a, ...other.slice(0, max - a.length)].map(x => x.c);
}
const UA = { 'User-Agent': 'skywatch-map/1.0 (personal, non-commercial)' };
const VERSION_DATA = 1, PER_RUN = 95, GAP = 1250; // בקשה אחת לכל היותר ב-1.25 שניות. המגבלה של adsb.fi היא אחת בשנייה
// תקציב יומי. adsb.fi: אין מכסה יומית מפורסמת, רק קצב, ולכן זו תקרה שלנו. adsb.lol: 500 לכל IP, 1,000 עם מפתח
const CAPS = { 'adsb.fi': 32000, 'adsb.lol': process.env.ADSBLOL_KEY ? 1000 : 500 }, ENV = { ADSBLOL_KEY: process.env.ADSBLOL_KEY };
const KEEP = 28 * 86400e3, HOUR = 3600e3, sleep = ms => new Promise(r => setTimeout(r, ms));

const BACKED = ['history.json', 'routes.json', 'grid.json'];
function files(dir) {
  const load = async (f, d) => { try { return JSON.parse(await readFile(path.join(dir, f), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return d; if (BACKED.includes(f)) try { const b = JSON.parse(await readFile(path.join(dir, 'backup-' + f), 'utf8')); console.error(`${f} פגום, שוחזר מהגיבוי`); return b; } catch {} throw e; } };
  const save = async (f, d) => { const p = path.join(dir, f); await writeFile(p + '.tmp', JSON.stringify(d)); await rename(p + '.tmp', p); };
  return { load, save };
}
/** דוח מצב: מחזורים, מקורות ותקציב. נקרא על ידי האתר ועל ידי מתג המוות */
async function healthBook({ load, save }) {
  const h = await load('health.json', { v: VERSION_DATA, t: 0, cycles: [], sources: {} }), day = new Date().toISOString().slice(0, 10);
  for (const n in CAPS) { const x = (h.sources[n] ??= {}); if (x.day !== day) { x.day = day; x.today = 0; } x.cap = CAPS[n]; }
  const count = (n, ok, err) => { const x = h.sources[n]; if (!x) return; x.today++; if (ok) x.okAt = Date.now(); else { x.failAt = Date.now(); x.err = err; } };
  return { h, count, left: (n, part = 1) => h.sources[n].today < CAPS[n] * part, save: () => save('health.json', h) };
}
/** בקשה אחת, עם רישום בתקציב. adsb.fi ראשי. adsb.lol רק כגיבוי, ועד 80% מהמכסה */
async function ask(p, book, { backup = false } = {}) {
  const [la, lo] = Array.isArray(p) ? p : [], tries = Array.isArray(p) ? [['adsb.fi', `https://opendata.adsb.fi/api/v3/lat/${la}/lon/${lo}/dist/250`], ...(backup ? [['adsb.lol', `https://api.adsb.lol/v2/point/${la}/${lo}/250`]] : [])] : [['adsb.lol', 'https://api.adsb.lol/v2' + p], ['adsb.fi', 'https://opendata.adsb.fi/api/v2' + p]];
  for (const [n, u] of tries) {
    if (!book.left(n, n === 'adsb.lol' ? .8 : 1)) continue;
    try { const r = await fetch(u, { headers: n === 'adsb.lol' ? lolHeaders(ENV) : UA, signal: AbortSignal.timeout(15000) }); if (!r.ok) { book.count(n, false, String(r.status)); continue; } const j = await r.json(); book.count(n, true); return { ac: j.ac || [], src: n }; } catch (e) { book.count(n, false, e.name === 'TimeoutError' ? 'אין תשובה' : 'שגיאת רשת'); }
  }
  return null;
}
export async function collect(dir) {
  await mkdir(dir, { recursive: true });
  const { load, save } = files(dir);
  const zones = prepZones(JSON.parse(await readFile(path.join(ROOT, 'data/zones.json'), 'utf8')));

  const book = await healthBook({ load, save }), t0 = Date.now();
  if (!process.env.FORCE && t0 - book.h.t < 6 * 60e3) return { skipped: 'נאסף לפני פחות מ-6 דקות' };
  const planes = new Map(), sources = new Set(); let failed = 0;
  for (const [la, lo] of AREAS) {
    let ok = false;
    for (let i = 0; i < 3 && !ok; i++) {
      const r = await ask([la, lo], book, { backup: i > 0 });
      if (r) { for (const a of r.ac) { const p = normalize(a); if (p && Date.now() - p.t < 90e3) planes.set(p.hex, p); } sources.add(r.src); ok = true; }
      await sleep(ok ? 1500 : 32e3); // חסימה נמשכת חצי דקה
    }
    if (!ok) failed++;
  }
  const list = [...planes.values()], now = Date.now();
  if (failed === AREAS.length) { await book.save(); throw new Error('כל המקורות נכשלו'); }

  const live = await load('live.json', {}), hist = await load('history.json', { runs: [] }), grid = await load('grid.json', { blocks: [], recent: [] }), log = await load('events.json', { events: [], zones: {} });
  const routes = await load('routes.json', {});
  const trails = {}, seenNow = new Set(list.map(p => p.hex));
  // המסלול נשמר מאז ההמראה, גם אם הקליטה נקטעה באמצע
  for (const h in live.trails || {}) if (!seenNow.has(h) && now - live.trails[h].at(-1)[0] < 2.5 * HOUR) trails[h] = live.trails[h];
  for (const p of list) { const old = live.trails?.[p.hex] || [], ok = !p.ground && old.length && now - old.at(-1)[0] < 2.5 * HOUR; trails[p.hex] = [...(ok ? old.slice(-110) : []), [Math.round(p.t), +p.lat.toFixed(3), +p.lon.toFixed(3), p.alt, p.trk === null ? null : Math.round(p.trk)]]; }

  if (!failed) { // ריצה חלקית אינה נכנסת להיסטוריה, כדי לא לייצר "נפילות" מדומות
    const m = measure(list, zones);
    hist.runs.push([now, m.z, m.total]);
    hist.runs = compact(hist.runs, now);
    grid.recent = [...grid.recent.filter(r => now - r.t < 90 * 60e3), { t: now, c: m.cells }].slice(-6);
    const k = blockKey(now); let b = grid.blocks.find(x => x.k === k);
    if (!b) grid.blocks.push(b = { k, n: 0, c: {} });
    b.n++; for (const c in m.cells) b.c[c] = (b.c[c] || 0) + m.cells[c];
    grid.blocks = grid.blocks.slice(-4 * 15);
  }
  const cmp = compareRoutes(list, trails, routes, zones, now);
  recordRoutes(routes, list, now);
  // יומן אירועים
  const known = new Set(log.events.filter(e => now - e.t < 3 * HOUR).map(e => e.key));
  for (const p of list) for (const e of [...inspect(p, trails[p.hex]), ...(cmp.dev.has(p.hex) ? [{ kind: 'offroute', level: 2, text: devText(cmp.dev.get(p.hex)) }] : [])]) {
    const key = p.hex + e.kind; if (e.level < 2 || known.has(key)) continue;
    log.events.push({ t: now, key, kind: e.kind, level: e.level, text: e.text, hex: p.hex, cs: p.cs || p.reg || p.hex, lat: +p.lat.toFixed(2), lon: +p.lon.toFixed(2) });
  }
  // חריגות נתיב לשימוש הבוט
  const flags = {}; for (const p of list) { const d = cmp.dev.get(p.hex), e = inspect(p, trails[p.hex]).find(x => ['turnback', 'reroute', 'jump', 'hold'].includes(x.kind)), t = d ? devText(d) : e?.text; if (t) flags[p.hex] = t; }
  await save('flags.json', { t: now, f: flags });
  const a = mergeRoutes(assessZones(zones, hist.runs), cmp);
  for (const z of a.zones) {
    const was = log.zones[z.id] || 0;
    if (z.level >= 2 && was < 2) log.events.push({ t: now, key: 'z' + z.id, kind: 'zone', level: z.level, zone: z.id, cs: z.he, text: z.reasons.map(r => r.text).join('; ') });
    if (z.level < 2 && was >= 2) log.events.push({ t: now, key: 'z' + z.id, kind: 'zone', level: 0, zone: z.id, cs: z.he, text: 'חזרה לטווח הרגיל' });
    log.zones[z.id] = z.level;
  }
  log.events = log.events.filter(e => now - e.t < 7 * 86400e3).slice(-400);

  // אזהרות מסע ומרחב אווירי: פעם ב-3 שעות
  const risk = await load('risk.json', { t: 0, countries: {}, changes: [] });
  if (now - risk.t > 3 * HOUR) await advisories(risk, zones, now);
  await save('risk.json', risk); await save('routes.json', routes);

  // מזג אוויר לתעופה: פעם בחצי שעה
  const wx = await load('sigmets.json', { t: 0, items: [] });
  if (now - wx.t > 25 * 60e3) try { wx.items = parseSigmets(await get('https://aviationweather.gov/api/data/isigmet?format=json'), now); wx.t = now; } catch (e) { console.error('sigmet:', e.message); }
  await save('sigmets.json', wx);
  // מטוסים צבאיים בכל העולם: לתצוגה בלבד, אחרי שחושבו המדדים
  const r = await ask('/mil', book); let mil = 0;
  if (r) for (const x of r.ac) { const p = normalize(x); if (p && !planes.has(p.hex) && Date.now() - p.t < 180e3) { planes.set(p.hex, p); list.push(p); mil++; } }
  try { await collectMil({ load, save }, list, live, failed, now); } catch (e) { console.error('mil:', e.message); } // הניתוח הצבאי לא עוצר את האיסוף
  await save('live.json', { t: now, src: [...sources], failed, planes: list.map(pack), trails });
  await save('history.json', hist); await save('grid.json', grid); await save('events.json', log);
  // גיבוי יומי של מה שאי אפשר לאסוף מחדש
  if (book.h.backupDay !== new Date(now).toISOString().slice(0, 10)) { await save('backup-history.json', hist); await save('backup-routes.json', routes); await save('backup-grid.json', grid); book.h.backupDay = new Date(now).toISOString().slice(0, 10); }
  book.h.t = now; book.h.cycles = [...book.h.cycles.filter(t => now - t < 7 * 86400e3), now]; book.h.failedAreas = failed; book.h.seconds = Math.round((Date.now() - t0) / 1000); await book.save();
  return { planes: list.length, failed, runs: hist.runs.length, worldMilitary: mil, sigmets: wx.items.length, checkedRoutes: cmp.checked, offRoute: cmp.dev.size, countries: Object.keys(risk.countries).length, errors: risk.errors, alerts: a.zones.filter(z => z.level).map(z => z.id) };
}
/** תמונה צבאית: מסלולי 24 שעות (גם לשחזור), ביקורים בבסיסים, דפוסים והצלבות */
export async function collectMil({ load, save }, list, prevLive, failed, now) {
  const ix = baseIndex(JSON.parse(await readFile(path.join(ROOT, 'data/bases.json'), 'utf8'))), M = await load('mil.json', { ac: {}, visits: [], days: {}, gone: [] }), seen = new Set(list.map(p => p.hex)), far = (await load('world-planes.json', { planes: [] })).planes.map(unpack).filter(p => p.kind === 'mil' && !seen.has(p.hex) && now - p.t < 14 * 60e3), mil = [...list.filter(p => p.kind === 'mil'), ...far]; // גם מה שהסריקה העולמית מצאה
  for (const p of mil) { const a = (M.ac[p.hex] ??= { tr: [] }), l = a.tr.at(-1); Object.assign(a, { cs: p.cs || a.cs || '', type: p.type || a.type || '', reg: p.reg || a.reg || '', role: role(p), country: p.country, gs: p.gs && Math.round(p.gs) }); if (!l || p.t - l[0] > 3 * 60e3) a.tr.push([Math.round(p.t), +p.lat.toFixed(3), +p.lon.toFixed(3), p.alt, p.trk === null ? null : Math.round(p.trk)]); }
  for (const h in M.ac) { M.ac[h].tr = M.ac[h].tr.filter(q => now - q[0] < 24 * HOUR); if (!M.ac[h].tr.length) delete M.ac[h]; }
  const fresh = visits(mil, ix, M.visits, now); countDay(M.days, fresh, M.visits, now); M.visits = M.visits.filter(v => now - v[0] < 72 * HOUR).slice(-4000);
  M.bridge = airbridges(M.visits, ix, M.days, now); M.form = formations(mil);
  M.loit = mil.map(p => { const x = loiter(p, M.ac[p.hex].tr); return x && { hex: p.hex, cs: p.cs || p.reg || p.hex, type: p.type, ...x }; }).filter(Boolean);
  const gone = failed || !prevLive.t || now - prevLive.t > 15 * 60e3 ? [] : vanished((prevLive.planes || []).map(unpack), list, now); M.gone = [...(M.gone || []).filter(g => now - g.t < 12 * HOUR), ...gone.map(g => ({ t: now, ...g }))].slice(-60);
  M.t = now; await save('mil.json', M); await cross(load, save, now);
}
/** הצלבות: רעידות, אינטרנט, שיגורים, חדשות ולוויינים. כל מקור נשמר עם הזמן שלו, ומקור שנפל לא מוחק את הקודם */
async function cross(load, save, now) {
  const X = await load('cross.json', { at: {}, err: {} }), every = async (k, min, f) => { if (now - (X.at[k] || 0) < min * 60e3) return; try { await f(); X.at[k] = now; delete X.err[k]; } catch (e) { X.err[k] = [now, String(e.message).slice(0, 60)]; if (min > 50) X.at[k] = now - Math.max(0, min - 180) * 60e3; /* מקור שסירב לא נשאל שוב בכל מחזור */ } };
  await every('quakes', 18, async () => { X.quakes = (await get('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson')).features.map(f => [f.properties.time, f.properties.mag, +f.geometry.coordinates[1].toFixed(2), +f.geometry.coordinates[0].toFixed(2), Math.round(f.geometry.coordinates[2]), String(f.properties.place || '').slice(0, 80)]); });
  await every('net', 28, async () => { const t = Math.floor(now / 1000), j = await get(`https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts?entityType=country&from=${t - 6 * 3600}&until=${t}`), last = {}; for (const a of j.data || []) { const k = a.entity.code + a.datasource; if (!last[k] || a.time > last[k].time) last[k] = a; } X.net = {}; for (const a of Object.values(last)) if (a.level === 'critical') X.net[a.entity.code] = a.time * 1000; });
  await every('launch', 170, async () => { X.launch = (await get('https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=10&mode=normal')).results.map(l => ({ name: String(l.name).slice(0, 80), t: Date.parse(l.net), st: l.status?.abbrev, pad: String(l.pad?.location?.name || l.pad?.name || '').slice(0, 70), lat: +l.pad?.latitude || null, lon: +l.pad?.longitude || null })); });
  await every('news', 55, async () => { const j = await get('https://api.gdeltproject.org/api/v2/doc/doc?query=(%22airspace%20closed%22%20OR%20%22airspace%20closure%22%20OR%20%22flights%20suspended%22%20OR%20%22close%20airspace%22)&mode=artlist&maxrecords=60&format=json&timespan=24h&sort=datedesc'); X.news = (j.articles || []).filter(a => /^https?:/.test(a.url) && /air\s?space|no.fly|flights? (suspend|cancel|halt|divert)|suspend\w* flights?|air\s?base|air\s?strike/i.test(a.title)).filter((a, i, l) => l.findIndex(b => b.title.slice(0, 40) === a.title.slice(0, 40)) === i).slice(0, 8).map(a => ({ title: String(a.title).slice(0, 110), url: a.url, dom: a.domain, t: Date.parse(String(a.seendate).replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d).*/, '$1-$2-$3T$4:$5:00Z')) || now })); });
  await every('sat', 23 * 60, async () => { const out = []; for (const g of ['resource', 'military', 'stations']) { for (const s of await get(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${g}&FORMAT=json`)) out.push({ g, ...s }); await sleep(1500); } if (out.length < 30) throw new Error('short'); await save('satellites.json', { t: now, list: out }); });
  await save('cross.json', X);
}
/** מנה אחת של תאים מכל העולם. כל מחזור מריץ שתי מנות, ומפרסם אחרי כל אחת */
export async function collectWorld(dir, max = PER_RUN) {
  const io = files(dir), book = await healthBook(io), t0 = Date.now(), have = new Set((await io.load('live.json', { planes: [] })).planes.map(r => r[0]));
  const seed = JSON.parse(await readFile(path.join(ROOT, 'data/cells-seed.json'), 'utf8').catch(() => '{}')), cells = await io.load('world-cells.json', Object.fromEntries(Object.entries(seed).map(([k, n]) => [k, { t: 0, n }])));
  const all = new Map((await io.load('world-planes.json', { planes: [] })).planes.map(r => [r[0], r])), list = nextCells(cells, t0, max); let bad = 0, done = 0;
  for (const c of list) {
    if (Date.now() - t0 > 170e3) break; const t = Date.now(), r = await ask(c, book);
    if (!r) { if (++bad > 2) break; await sleep(32e3); continue; }
    let n = 0; for (const x of r.ac) { const q = normalize(x); if (!q || (q.ground && !q.mil) || Date.now() - q.t > 90e3) continue; n++; const old = all.get(q.hex); if (!old || old[19] < q.t) { q.desc = ''; all.set(q.hex, pack(q)); } }
    const k = c.join(); cells[k] = { t, n: Math.max(n, Math.floor((cells[k]?.n || 0) * .93)) }; done++; await sleep(Math.max(50, GAP - (Date.now() - t))); // ירידה הדרגתית: אזור שמתרוקן בלילה לא נשכח
  }
  const now = Date.now(), planes = [...all.values()].filter(r => now - r[19] < 25 * 60e3 && !have.has(r[0]));
  await io.save('world-planes.json', { t: now, planes }); await io.save('world-cells.json', cells);
  book.h.world = { t: now, planes: planes.length, fresh: planes.filter(r => now - r[19] < 12 * 60e3).length, cells: Object.values(cells).filter(x => x.n > 0).length, done, bad }; await book.save();
  return { asked: list.length, done, bad, world: planes.length, fresh: book.h.world.fresh, seconds: Math.round((now - t0) / 1000) };
}
/** אחרי 48 שעות שומרים ממוצע שעתי בלבד */
export function compact(runs, now) {
  const out = [], hours = new Map();
  for (const r of runs) {
    if (now - r[0] > KEEP) continue;
    if (now - r[0] < 48 * HOUR) { out.push(r); continue; }
    const h = Math.floor(r[0] / HOUR); if (!hours.has(h)) hours.set(h, []); hours.get(h).push(r);
  }
  const old = [...hours.values()].map(g => {
    if (g.length === 1) return g[0];
    const ids = new Set(g.flatMap(r => Object.keys(r[1]))), z = {};
    for (const id of ids) z[id] = [0, 1, 2, 3, 4, 5, 6].map(i => +(g.reduce((s, r) => s + (r[1][id]?.[i] || 0), 0) / g.length).toFixed(1));
    return [g[g.length >> 1][0], z, Math.round(g.reduce((s, r) => s + r[2], 0) / g.length)];
  });
  return [...old, ...out];
}
const get = async u => { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(25000) }); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.json(); };
/** מקור שנכשל משאיר את הערכים הקודמים, ושינוי ברמה נרשם ביומן */
async function advisories(risk, zones, now) {
  const C = risk.countries, first = !risk.t, errors = [];
  const change = (iso, src, from, to) => { if (!first && from !== null && from !== undefined && to !== null && from !== to) risk.changes.push({ t: now, iso, src, from, to }); };
  try {
    const got = parseState(await get('https://cadataapi.state.gov/api/TravelAdvisories')); if (Object.keys(got).length < 100) throw new Error('US: short list');
    for (const iso in got) { C[iso] ??= {}; change(iso, 'ארה"ב', C[iso].us?.[0], got[iso][0]); C[iso].us = got[iso]; }
  } catch (e) { errors.push(String(e.message)); }
  try {
    const idx = await get('https://www.gov.uk/api/content/foreign-travel-advice'), mon = new Set(zones.map(z => z.iso));
    for (const c of idx.links.children) {
      const iso = isoOf(c.details.country.name); if (!iso) continue;
      if (!(mon.has(iso) || (C[iso]?.us?.[0] ?? 0) >= 2)) continue;
      try { const d = (await get('https://www.gov.uk/api/content/foreign-travel-advice/' + c.details.country.slug)).details.alert_status || []; C[iso] ??= {}; change(iso, 'בריטניה', C[iso].uk ? ukLevel(C[iso].uk[0]) : null, ukLevel(d)); C[iso].uk = [d, c.details.country.slug]; } catch (e) { errors.push(String(e.message)); }
      await sleep(150);
    }
  } catch (e) { errors.push(String(e.message)); }
  try {
    const j = await get('https://www.easa.europa.eu/en/domains/air-operations/czibs/export-json?page&_format=json'), act = (j.conflict_zones || []).filter(x => x.status === 'Active'); if (!act.length) throw new Error('EASA: empty');
    const on = {}; for (const x of act) for (const n of String(x.country).split(',')) { const iso = isoOf(n); if (iso) on[iso] = String(x.valid_until_date); }
    for (const z of zones) if (act.some(x => `${x.name} ${x.country}`.toLowerCase().includes(z.en.toLowerCase()) && !/gulf of/i.test(x.name))) on[z.iso] ??= String(act.find(x => `${x.name} ${x.country}`.toLowerCase().includes(z.en.toLowerCase())).valid_until_date);
    for (const iso in C) if (C[iso].easa && !on[iso]) delete C[iso].easa;
    for (const iso in on) { C[iso] ??= {}; C[iso].easa = on[iso]; }
  } catch (e) { errors.push(String(e.message)); }
  for (const iso in C) C[iso].he = heOf(iso);
  risk.changes = risk.changes.filter(x => now - x.t < 90 * 86400e3); risk.errors = errors; if (errors.length < 3) risk.t = now;
}
export function parseState(list) {
  const out = {};
  for (const x of list) { const m = /^(.*?)\s+-\s+Level\s+(\d)/.exec(x.Title), iso = m && isoOf(m[1].replace(/ Travel Advisory$/, '')); if (iso) out[iso] = [+m[2], String(x.Updated).slice(0, 10), /^https:\/\/travel\.state\.gov\//.test(x.Link) ? x.Link : '']; }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  (process.argv[3] === 'world' ? collectWorld : collect)(path.resolve(process.argv[2] || path.join(ROOT, 'data'))).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exit(1); });
