// אוסף תמונת מצב אזורית ומעדכן היסטוריה. שימוש: node scripts/collect.mjs [תיקיית פלט]
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { lolHeaders } from '../worker/worker.js';
import { prepZones } from '../js/geo.js';
import { normalize, pack } from '../js/aircraft.js';
import { isoOf, heOf } from '../js/country.js';
import { ukLevel } from '../js/risk.js';
import { parseSigmets } from '../js/explain.js';
import { measure, assessZones, inspect, blockKey, compareRoutes, mergeRoutes, recordRoutes, devText } from '../js/detect.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// מרכזי מעגלים ברדיוס 250 מייל. אפשר להוסיף או להחליף אזורים כאן.
const AREAS = [[32, 36], [33.5, 43.5], [34.5, 49.5], [30.5, 54], [34, 59], [25, 53], [25.5, 44], [27.5, 32], [39, 37], [41, 46], [40.5, 57], [31, 66], [21, 57]];
// שאר העולם: לתצוגה בלבד. נשמר בקובץ נפרד ולא משפיע על הניתוח. קצב הפניות מתחת למגבלה של המקור (אחת לשנייה)
const box = (la0, la1, lo0, lo1) => { const o = []; for (let la = la0; la <= la1; la += 6) for (let lo = lo0, st = 6 / Math.cos(la * Math.PI / 180); lo <= lo1; lo += st) o.push([la, +lo.toFixed(1)]); return o; };
const WORLD = [...box(38, 62, -8, 40), ...box(27, 51, -122, -68), ...box(20, 26, -106, -78), ...box(10, 28, 70, 90), ...box(1, 19, 98, 122), ...box(24, 42, 104, 142), ...box(-36, -24, 138, 153), ...box(-30, -6, -60, -38), ...box(-34, -26, 20, 32), [-32, 116], [6, 3], [9, 39], [-1, 37], [34, -6], [36, 5], [36, 10], [51, 71], [43, 77], [56, 61], [55, 83], [64, -20], [5, -74], [-12, -77], [-33, -70], [9, -80], [21, -157], [61, -150], [-37, 175]];
// העולם מחולק ל-6 פרוסות, ובכל מחזור נאספת אחת. כך הכול מתעדכן פעם בשעה, בלי להעמיס ובלי ריצה ארוכה
const UA = { 'User-Agent': 'skywatch-map/1.0 (personal, non-commercial)' };
const SLICES = 6, VERSION_DATA = 1;
// תקציב יומי. adsb.fi: אין מכסה יומית מפורסמת, רק קצב, ולכן זו תקרה שלנו. adsb.lol: 500 לכל IP, 1,000 עם מפתח
const CAPS = { 'adsb.fi': 8000, 'adsb.lol': process.env.ADSBLOL_KEY ? 1000 : 500 }, ENV = { ADSBLOL_KEY: process.env.ADSBLOL_KEY };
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
  await save('live.json', { t: now, src: [...sources], failed, planes: list.map(pack), trails });
  await save('history.json', hist); await save('grid.json', grid); await save('events.json', log);
  // גיבוי יומי של מה שאי אפשר לאסוף מחדש
  if (book.h.backupDay !== new Date(now).toISOString().slice(0, 10)) { await save('backup-history.json', hist); await save('backup-routes.json', routes); await save('backup-grid.json', grid); book.h.backupDay = new Date(now).toISOString().slice(0, 10); }
  book.h.t = now; book.h.cycles = [...book.h.cycles.filter(t => now - t < 7 * 86400e3), now]; book.h.failedAreas = failed; book.h.seconds = Math.round((Date.now() - t0) / 1000); await book.save();
  return { planes: list.length, failed, runs: hist.runs.length, worldMilitary: mil, sigmets: wx.items.length, checkedRoutes: cmp.checked, offRoute: cmp.dev.size, countries: Object.keys(risk.countries).length, errors: risk.errors, alerts: a.zones.filter(z => z.level).map(z => z.id) };
}
/** פרוסה אחת מתוך 6. כל פרוסה נשמרת עם הזמן שלה */
export async function collectWorld(dir) {
  const io = files(dir), book = await healthBook(io), have = new Set((await io.load('live.json', { planes: [] })).planes.map(r => r[0]));
  const w = { slices: await io.load('world-slices.json', {}) }, now = Date.now();
  const n = [...Array(SLICES).keys()].sort((a, b) => (w.slices[a]?.t || 0) - (w.slices[b]?.t || 0))[0], got = new Map(); let bad = 0; // תמיד הפרוסה הישנה ביותר
  for (const p of WORLD.filter((_, i) => i % SLICES === n)) {
    const r = await ask(p, book); if (r) { for (const x of r.ac) { const q = normalize(x); if (q && !q.ground && Date.now() - q.t < 90e3) got.set(q.hex, q); } await sleep(1600); } else { if (++bad > 2) break; await sleep(32e3); }
  }
  if (got.size) w.slices[n] = { t: Date.now(), planes: [...got.values()].map(p => { p.desc = ''; return pack(p); }) };
  const all = new Map(); for (const s of Object.values(w.slices).sort((a, b) => a.t - b.t)) if (now - s.t < 100 * 60e3) for (const r of s.planes) if (!have.has(r[0])) all.set(r[0], r);
  w.t = Date.now(); w.planes = [...all.values()]; await io.save('world-planes.json', { t: w.t, planes: w.planes }); await io.save('world-slices.json', w.slices); await book.save();
  return { slice: n, got: got.size, world: w.planes.length, bad };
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
