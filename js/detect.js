// מנוע הזיהוי. אותו קוד רץ בדפדפן, באוסף ובהדמיה.
import { dist, project, angDiff, inZone } from './geo.js';

const HIGH = 24500;            // מעל הגובה הזה הטיסה נחשבת "חולפת"
const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
const civil = p => p.kind !== 'mil' && p.kind !== 'heli' && p.kind !== 'light';
export const cellKey = (lat, lon) => Math.floor(lat) + ',' + Math.floor(lon);

/** האם דיוק המיקום שהמטוס משדר ירוד: סימן עקיף להפרעות GPS */
export const gpsBad = p => p.adsb && !p.ground && ((p.nacp !== null && p.nacp < 8) || (p.nic !== null && p.nic < 7));

/* ---------- מדדים לתמונת מצב אחת ---------- */
// לכל אזור: [n, גבוהים אזרחיים, צבאיים, שער-כניסה, שער-יציאה, GPS ירוד, נבדקו ל-GPS]
export function measure(planes, zones) {
  const z = {}, cells = {}, jam = {};
  let total = 0;
  const row = id => (z[id] ??= [0, 0, 0, 0, 0, 0, 0]);
  for (const p of planes) {
    if (p.ghost || p.ground) continue;
    total++;
    const hi = civil(p) && p.alt >= HIGH;
    const home = zones.find(q => inZone(q, p.lat, p.lon));
    const bad = gpsBad(p), checked = p.adsb && p.nacp !== null;
    if (home) {
      const r = row(home.id);
      r[0]++; if (hi) r[1]++; if (p.mil) r[2]++;
      if (checked) { r[6]++; if (bad) r[5]++; }
    }
    if (checked) { const c = (jam[cellKey(p.lat, p.lon)] ??= [0, 0]); c[1]++; if (bad) c[0]++; }
    if (!hi) continue;
    const k = cellKey(p.lat, p.lon); cells[k] = (cells[k] || 0) + 1;
    if (p.trk === null) continue;
    // "שערים": מי עומד להיכנס לאזור או יצא ממנו זה עתה, לפי הקרנת הכיוון עד 200 מייל.
    // כך אפשר למדוד גם מדינה שאין בה מקלטים.
    for (const [dir, idx] of [[0, 3], [180, 4]]) {
      const seen = new Set(home ? [home.id] : []);
      for (let d = 40; d <= 200; d += 40) {
        const [la, lo] = project(p.lat, p.lon, p.trk + dir, d);
        for (const q of zones) if (!seen.has(q.id) && inZone(q, la, lo)) { seen.add(q.id); row(q.id)[idx]++; }
      }
    }
  }
  return { z, cells, jam, total };
}

/* ---------- השוואה לקו בסיס ---------- */
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;

const LEARN_DAYS = 7;
const isWeekend = t => [5, 6].includes(new Date(t).getUTCDay()); // שישי ושבת
/** runs: [[t, {zone:[...]}, total], ...] ממוין לפי זמן. מחזיר חציון, ופיזור (MAD) בין הימים */
export function baselineFor(runs, pick, now) {
  const hr = (now % DAY) / HOUR, days = new Map();
  for (const r of runs) {
    if (now - r[0] < 12 * HOUR) continue;
    let dh = Math.abs((r[0] % DAY) / HOUR - hr); dh = Math.min(dh, 24 - dh);
    if (dh > 1) continue;
    const d = Math.round((now - r[0]) / DAY);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(pick(r));
  }
  let use = [...days]; const n = use.length;
  // אחרי שבועיים משווים סוף שבוע לסוף שבוע ויום חול ליום חול
  if (n >= 14) { const same = use.filter(([d]) => isWeekend(now - d * DAY) === isWeekend(now)); if (same.length >= 4) use = same; }
  const v = use.map(([, x]) => mean(x)), value = median(v);
  return { days: n, value, mad: value === null ? 0 : median(v.map(x => Math.abs(x - value))) };
}
// פער מינימלי: גדול גם מהרעש הסטטיסטי של ספירה קטנה וגם מהשונות הרגילה בין ימים
const noise = (b, k) => Math.max(k * Math.sqrt(Math.max(b.value, 1)), 3 * 1.4826 * b.mad);
const low = (x, b) => b.value !== null && x < b.value * 0.45 && b.value - x > noise(b, 2);
const high = (x, b) => b.value !== null && x >= 6 && x > b.value * 1.6 && x - b.value > noise(b, 2.5);
// last: שני המחזורים האחרונים. שניהם צריכים להראות את השינוי, כדי שקליטה רגעית לא תיצור התראה
const drop = b => b.value >= 5 && b.last.length >= 2 && low(b.now, b) && b.last.every(x => low(x, b));
const surge = b => b.last.length >= 2 && high(b.now, b) && b.last.every(x => high(x, b));
const pct = (now, base) => Math.round((now / base - 1) * 100);

export function assessZones(zones, runs) {
  if (!runs.length) return { zones: [], total: null, coverage: 'none' };
  const now = runs.at(-1)[0];
  const recent = runs.filter(r => now - r[0] <= 35 * MIN).slice(-3);
  const totalNow = mean(recent.map(r => r[2])), tb = baselineFor(runs, r => r[2], now);
  const outage = tb.days >= LEARN_DAYS && tb.value >= 20 && totalNow < tb.value * 0.35;
  const stat = pick => { const v = recent.map(pick); return { now: mean(v), last: v.slice(-2), ...baselineFor(runs, pick, now) }; };
  const out = zones.map(zone => {
    const get = i => r => r[1][zone.id]?.[i] ?? 0;
    const val = pick => mean(recent.map(pick));
    const gatePick = r => get(3)(r) + get(4)(r);
    const hi = stat(get(1));
    const gate = stat(gatePick);
    const mil = stat(get(2));
    const jn = val(get(6)), jb = val(get(5)), jam = jn >= 4 ? Math.max(0, jb - 1) / jn : null;
    const learning = hi.days < LEARN_DAYS;
    // אזור שהמקלטים כמעט לא רואים בו מטוסים, גם ביום רגיל
    const everHi = Math.max(0, ...runs.map(get(1)));
    const blind = everHi < 3 || (!learning && hi.value < 1.5);
    const reasons = []; let level = 0;
    const add = (l, kind, text) => { level = Math.max(level, l); reasons.push({ level: l, kind, text }); };
    if (!learning && !outage) {
      // מטוסים ממשיכים להיכנס ולצאת בגבולות כרגיל, אבל לא נראים בפנים: מקלטים נפלו, לא השמיים
      const deaf = !blind && drop(hi) && gate.value >= 5 && gate.now >= gate.value * 0.75;
      if (deaf) add(0, 'coverage', 'ירידה בקליטה: התנועה בגבולות רגילה, ולכן סביר שמקלטים נפלו ולא שהשמיים התרוקנו');
      else if (!blind && drop(hi)) add(hi.now < hi.value * 0.2 ? 3 : 2, 'drop', `טיסות חולפות ירדו ב-${-pct(hi.now, hi.value)}% מהרגיל לשעה זו`);
      if (drop(gate)) add(gate.now < gate.value * 0.2 ? 3 : 2, 'drop', `כניסות ויציאות בגבולות ירדו ב-${-pct(gate.now, gate.value)}%`);
      if (!blind && surge(hi)) add(1, 'surge', `עומס חריג: ${hi.now.toFixed(0)} טיסות חולפות לעומת ${hi.value.toFixed(0)} בדרך כלל`);
      if (surge(mil)) add(1, 'mil', `פעילות צבאית גלויה מעל הרגיל: ${mil.now.toFixed(0)} מטוסים`);
    } else if (learning && !outage) {
      // לפני שיש קו בסיס יומי: רק נפילה חדה מול השעות האחרונות
      const prev = runs.filter(r => now - r[0] > 45 * MIN && now - r[0] <= 4 * HOUR);
      const src = blind ? gatePick : get(1), cur = blind ? gate.now : hi.now;
      if (prev.length >= 6) { const b = mean(prev.map(src)); if (b >= 10 && cur < b * 0.25) add(2, 'drop', `נפילה חדה מול השעות האחרונות (${b.toFixed(0)} ← ${cur.toFixed(0)})`); }
    }
    if (jam !== null && jam >= 0.1) add(jam >= 0.3 ? 2 : 1, 'jam', `דיוק GPS ירוד אצל ${Math.round(jb / jn * 100)}% מהמטוסים (מתוך ${jn.toFixed(0)})`);
    return { id: zone.id, he: zone.he, level, reasons, blind, learning, days: hi.days, hi, gate, mil, jam, series: blind ? 'gate' : 'hi' };
  });
  // הסטת נתיבים: אזור אחד מתרוקן ואחר מתמלא באותו זמן
  const empty = out.filter(z => z.reasons.some(r => r.kind === 'drop')), full = out.filter(z => z.reasons.some(r => r.kind === 'surge'));
  const shift = empty.length && full.length ? { from: empty.map(z => z.he), to: full.map(z => z.he) } : null;
  out.sort((a, b) => b.level - a.level || (b.hi.now + b.gate.now) - (a.hi.now + a.gate.now));
  return { zones: out, shift, now, coverage: outage ? 'outage' : 'ok', totalNow, totalBase: tb.value };
}

/* ---------- מפת שינוי נתיבים (תאים של מעלה) ---------- */
export const blockKey = t => new Date(t).toISOString().slice(0, 10) + '/' + Math.floor(new Date(t).getUTCHours() / 6);
/** grid: {blocks:[{k,n,c}], recent:[{t,c}]} */
export function gridDiff(grid, now) {
  if (!grid?.recent?.length) return { days: 0, cells: [] };
  const q = blockKey(now).slice(-1), today = blockKey(now);
  const base = grid.blocks.filter(b => b.k !== today && b.k.slice(-1) === q && b.n >= 3);
  if (base.length < LEARN_DAYS) return { days: base.length, cells: [] };
  const rec = {}, bas = {};
  for (const r of grid.recent) for (const k in r.c) rec[k] = (rec[k] || 0) + r.c[k] / grid.recent.length;
  for (const b of base) for (const k in b.c) bas[k] = (bas[k] || 0) + b.c[k] / b.n / base.length;
  const cells = [];
  for (const k of new Set([...Object.keys(rec), ...Object.keys(bas)])) {
    const d = (rec[k] || 0) - (bas[k] || 0);
    if (Math.abs(d) >= 0.4) { const [la, lo] = k.split(',').map(Number); cells.push({ la, lo, d, now: rec[k] || 0, base: bas[k] || 0 }); }
  }
  return { days: base.length, cells };
}

/* ---------- חריגות של מטוס בודד ---------- */
// trail: [[t, lat, lon, alt, trk], ...]
export function detectFlight(p, trail) {
  const ev = [];
  const push = (kind, level, text) => ev.push({ kind, level, text });
  if (p.sq === '7700' || /general|lifeguard|minfuel|downed/.test(p.em)) push('emergency', 3, p.em === 'lifeguard' ? 'טיסה רפואית' : 'מצוקה כללית (7700)');
  if (p.sq === '7600' || p.em === 'nordo') push('emergency', 2, 'תקלת קשר (7600)');
  if (p.sq === '7500' || p.em === 'unlawful') push('emergency', 3, 'קוד 7500 (הפרעה בלתי חוקית). לעתים נבחר בטעות');
  if (p.vr !== null && p.vr < -5500 && p.alt > 15000 && p.kind !== 'mil') push('descent', 2, `הנמכה מהירה: ${Math.abs(p.vr).toLocaleString('en')} רגל לדקה`);
  if (gpsBad(p)) push('gps', 1, 'דיוק מיקום ירוד, ייתכן שיבוש GPS');
  if (!trail || trail.length < 2) return ev;
  const last = trail.at(-1);
  // קפיצה בלתי אפשרית במיקום
  for (let i = Math.max(1, trail.length - 6); i < trail.length; i++) {
    const a = trail[i - 1], b = trail[i], d = dist(a[1], a[2], b[1], b[2]), h = Math.max(b[0] - a[0], 5000) / HOUR;
    if (d > 15 && d / h > 1300) { push('jump', 2, `קפיצת מיקום של ${d.toFixed(0)} מייל, ייתכן זיוף GPS`); return ev; }
  }
  if (!['airliner', 'cargo', 'biz'].includes(p.kind) || p.alt < 12000) return ev;
  const win = trail.filter(q => last[0] - q[0] <= 75 * MIN && q[4] !== null);
  if (win.length < 2) return ev;
  let turn = 0, maxGap = 0;
  for (let i = 1; i < win.length; i++) { turn += angDiff(win[i - 1][4], win[i][4]); maxGap = Math.max(maxGap, win[i][0] - win[i - 1][0]); }
  if (maxGap < 90e3 && Math.abs(turn) > 500) { push('hold', 1, 'ממתין באוויר (מעגלי המתנה)'); return ev; }
  // חזרה לאחור: היפוך כיוון בגובה שיוט, אחרי טיסה משמעותית בכיוון הקודם
  const legs = [0]; for (let i = 1; i < win.length; i++) legs.push(legs[i - 1] + dist(win[i - 1][1], win[i - 1][2], win[i][1], win[i][2]));
  for (let i = 0; i < win.length - 1; i++) {
    const q = win[i], path = legs.at(-1) - legs[i], net = dist(q[1], q[2], last[1], last[2]);
    if (q[3] >= 20000 && Math.abs(angDiff(q[4], last[4])) >= 140 && path >= 40 && net < path * 0.75) {
      push('turnback', 2, 'הסתובב לאחור באמצע הטיסה'); break;
    }
  }
  return ev;
}
/** פנייה חדה בגובה שיוט: שינוי נתיב שאינו היפוך */
export function detectReroute(p, trail) {
  if (!trail || !['airliner', 'cargo', 'biz'].includes(p.kind) || p.alt < 25000) return null;
  const last = trail.at(-1), q = trail.filter(x => last[0] - x[0] <= 30 * MIN && x[3] >= 25000 && x[4] !== null)[0];
  if (!q || last[0] - q[0] < 4 * MIN) return null;
  const a = Math.abs(angDiff(q[4], last[4]));
  return a >= 55 && a < 140 ? { kind: 'reroute', level: 1, text: `שינה כיוון ב-${a.toFixed(0)}° בגובה שיוט` } : null;
}
export const inspect = (p, trail) => { const e = detectFlight(p, trail), r = detectReroute(p, trail); return r && !e.some(x => x.kind === 'turnback' || x.kind === 'hold' || x.kind === 'jump') ? [...e, r] : e; };

/* ---------- הנתיב הרגיל של כל טיסה ---------- */
// routes: { "ELY001": [ {a, b, p:[lat,lon,lat,lon,...], g:[דקות בין נקודות]} , ...] }  עד 8 טיסות קודמות
export const OFF_NM = 100, MIN_FLIGHTS = 3;
const FRESH = 3 * HOUR;
export const routable = p => (p.kind === 'airliner' || p.kind === 'cargo') && /^[A-Z]{3}\d/.test(p.cs) && !p.ground;
const segs = f => { const o = []; for (let i = 0; i + 3 < f.p.length; i += 2) if (!(f.g?.[i / 2] > 150)) o.push([f.p[i], f.p[i + 1], f.p[i + 2], f.p[i + 3], i === 0, i + 5 > f.p.length]); return o; };
/** מרחק הנקודה מהנתיב. null אם הנתיב הקודם לא נקלט בקטע הזה של הדרך */
export function offTrack(lat, lon, f) {
  let best = Infinity, end = true; const k = Math.cos(lat * Math.PI / 180);
  for (const [a, b, c, d, first, last] of segs(f)) {
    const x = (d - b) * k, y = c - a, L = x * x + y * y, u = L ? ((lon - b) * k * x + (lat - a) * y) / L : 0, t = Math.max(0, Math.min(1, u));
    const e = Math.hypot((lon - b) * k - t * x, lat - a - t * y) * 60;
    if (e < best) { best = e; end = (first && u < 0) || (last && u > 1); }
  }
  return best === Infinity || end ? null : best;
}
export const pastFlights = (routes, cs, now) => (routes?.[cs] || []).filter(f => now - f.b > FRESH);
/** משווה כל טיסה לטיסות קודמות עם אותו מספר, ומסכם מאילו מדינות נמנעים */
export function compareRoutes(planes, trails, routes, zones, now) {
  const dev = new Map(), avoid = {}, via = {}; let checked = 0;
  for (const p of planes) {
    if (!routable(p) || !(p.alt >= 20000)) continue;
    const past = pastFlights(routes, p.cs, now); if (past.length < MIN_FLIGHTS) continue;
    const ds = past.map(f => offTrack(p.lat, p.lon, f)).filter(d => d !== null); if (ds.length < MIN_FLIGHTS) continue;
    checked++;
    const km = Math.min(...ds) * 1.852; if (Math.min(...ds) < OFF_NM) continue;
    const usual = {}; for (const f of past) for (const id of zonesOf(f, zones, p.lat, p.lon, 160)) usual[id] = (usual[id] || 0) + 1;
    const here = new Set(), tr = [...(trails[p.hex] || []).map(q => [q[1], q[2]]), [p.lat, p.lon]];
    for (const [la, lo] of tr) for (const z of zones) if (!here.has(z.id) && inZone(z, la, lo)) here.add(z.id);
    const next = new Set(); if (p.trk !== null) for (let d = 40; d <= 240; d += 40) { const [la, lo] = project(p.lat, p.lon, p.trk, d); for (const z of zones) if (!next.has(z.id) && inZone(z, la, lo)) next.add(z.id); }
    const skip = Object.keys(usual).filter(id => usual[id] > past.length / 2 && !here.has(id) && !next.has(id)), full = new Set(past.flatMap(f => [...zonesOf(f, zones, f.p.at(-2), f.p.at(-1))])), extra = [...here].filter(id => !full.has(id));
    for (const id of skip) avoid[id] = (avoid[id] || 0) + 1; for (const id of extra) via[id] = (via[id] || 0) + 1;
    dev.set(p.hex, { km: Math.round(km / 10) * 10, n: ds.length, skip, extra, left: [...here].filter(id => full.has(id) && !inZone(zones.find(z => z.id === id), p.lat, p.lon)), ahead: [...full].filter(id => !here.has(id) && !skip.includes(id)) });
  }
  return { dev, avoid, via, checked };
}
// המדינות שהטיסה הקודמת כבר עברה עד לנקודה הקרובה למיקום הנוכחי. וגם 160 מייל קדימה, אם הכיוון הנוכחי כבר לא מוביל לשם. יעד רחוק יותר לא נחשב "נעקף"
function zonesOf(f, zones, lat, lon, ahead = 0) {
  const pts = [];
  for (const [a, b, c, d] of segs(f)) { const n = Math.max(1, Math.ceil(dist(a, b, c, d) / 40)); for (let i = 0; i <= n; i++) pts.push([a + (c - a) * i / n, b + (d - b) * i / n]); }
  let best = Infinity, at = 0; pts.forEach((q, i) => { const d = dist(lat, lon, ...q); if (d < best) { best = d; at = i; } });
  const s = new Set(); for (const [la, lo] of pts.slice(0, at + 1 + Math.round(ahead / 40))) for (const z of zones) if (!s.has(z.id) && inZone(z, la, lo)) s.add(z.id);
  return s;
}
export const devText = d => `סוטה ${d.km.toLocaleString('en')} ק"מ מהנתיב הרגיל שלה (לפי ${d.n} טיסות קודמות)`;
/** מוסיף את ההשוואה לסיכום האזורים */
export function mergeRoutes(A, cmp) {
  if (!A.zones?.length || A.coverage === 'outage') return A;
  for (const z of A.zones) {
    const a = cmp.avoid[z.id] || 0, v = cmp.via[z.id] || 0;
    const add = (l, kind, text) => { z.level = Math.max(z.level, l); z.reasons.push({ level: l, kind, text }); };
    if (a >= 4) add(a >= 10 ? 3 : 2, 'drop', `${a} טיסות שעוברות כאן בדרך כלל עוקפות עכשיו`);
    if (v >= 4 && a < v) add(1, 'surge', `${v} טיסות עוברות כאן במקום בנתיב הרגיל שלהן`);
    z.reasons.sort((x, y) => y.level - x.level);
  }
  const he = k => A.zones.filter(z => z.reasons.some(r => r.kind === k)), from = he('drop').map(z => z.he), to = he('surge').filter(z => !he('drop').includes(z)).map(z => z.he);
  A.shift = from.length && to.length ? { from, to } : null;
  A.zones.sort((x, y) => y.level - x.level || (y.hi.now + y.gate.now) - (x.hi.now + x.gate.now));
  return A;
}
/** רישום הנקלט לנתיבי הטיסות. נקודה בכל איסוף */
export function recordRoutes(routes, planes, now) {
  for (const p of planes) {
    if (!routable(p) || !(p.alt >= 20000)) continue;
    const L = (routes[p.cs] ??= []), la = +p.lat.toFixed(2), lo = +p.lon.toFixed(2); let f = L.at(-1);
    if (!f || now - f.b > FRESH) L.push(f = { a: now, b: now, p: [], g: [] }); else f.g.push(Math.round((now - f.b) / MIN));
    f.b = now; f.p.push(la, lo);
  }
  for (const cs in routes) { routes[cs] = routes[cs].filter(f => now - f.b < 10 * DAY && (f.p.length >= 4 || now - f.b < FRESH)).slice(-8); if (!routes[cs].length) delete routes[cs]; }
  return routes;
}
