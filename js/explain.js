// מה שונה בטיסה, ולמה. כל סיבה נשענת על נתון שיש לנו, ומדורגת לפי כמה היא מסבירה את השינוי
import { offTrack, pastFlights, gpsBad } from './detect.js';
import { dist } from './geo.js';
const HAZ = { TS: 'סופות רעמים', TURB: 'מערבולות', ICE: 'התקרחות', VA: 'אפר געשי', MTW: 'גלי הר', TC: 'ציקלון', DS: 'סופת אבק', SS: 'סופת חול' };
const FIR = 'https://aviationweather.gov/gfa/#sigmet';
const inside = (ring, lat, lon) => { let h = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if (yi > lat !== yj > lat && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) h = !h; } return h; };
export const parseSigmets = (list, now = Date.now()) => (Array.isArray(list) ? list : []).filter(s => Array.isArray(s.coords) && s.coords.length > 3 && s.validTimeTo * 1000 > now && s.coords.every(c => isFinite(c.lat) && isFinite(c.lon)))
  .map(s => ({ h: String(s.hazard), q: String(s.qualifier || ''), top: +s.top || null, a: s.validTimeFrom * 1000, b: s.validTimeTo * 1000, fir: String(s.firName || ''), c: s.coords.map(c => [+c.lon.toFixed(2), +c.lat.toFixed(2)]) }));

/** ctx: {dev, trail, routes, zones: סיכום אזורים, cmp, risk, isoOf(zoneId), heOf(zoneId), sigmets, flags, now} */
export function explain(p, ctx) {
  const what = [], why = [], d = ctx.dev, past = pastFlights(ctx.routes, p.cs, ctx.now), names = ids => ids.map(ctx.heOf).join(', ');
  if (!d) return { state: past.length >= 3 ? 'normal' : 'unknown', n: past.length, what, why };
  what.push(`נמצאת ${d.km.toLocaleString('en')} ק"מ מהנתיב הקרוב ביותר שבו טסה ב-${d.n} הטיסות הקודמות.`);
  if (d.skip.length) what.push(`בדרך כלל עוברת מעל ${names(d.skip)}, והפעם לא.`);
  if (d.extra.length) what.push(`הפעם עוברת מעל ${names(d.extra)}, שאינה בנתיב הרגיל.`);
  const t = ctx.trail || [], off = t.findIndex((q, i) => t.slice(i).every(r => isOff(r, past)));
  if (off > 0) what.push(`הסטייה התחילה בערך ב-${new Date(t[off][0]).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}.`);

  const add = (score, text, url) => why.push({ score, text, url });
  for (const f of ctx.flags || []) if (f.kind === 'emergency') add(100, `המטוס משדר: ${f.text}.`);
  // מדינה שמעט טיסות עוקפות לעומת המוקד היא תוצאה של העקיפה, לא הסיבה שלה
  const top = Math.max(0, ...d.skip.map(id => ctx.cmp.avoid[id] || 0)), core = d.skip.filter(id => (ctx.cmp.avoid[id] || 0) >= top * .5);
  for (const id of core) {
    const others = (ctx.cmp.avoid[id] || 0) - 1, z = ctx.zones.find(x => x.id === id), c = ctx.risk?.countries?.[ctx.isoOf(id)], he = ctx.heOf(id);
    if (others >= 3) add(90, `עוד ${others} טיסות עוקפות עכשיו את ${he}. כשרבות עוקפות יחד, סביר שיש שם סגירה או הגבלה.`);
    const r = z?.reasons.find(x => x.kind === 'drop' && !/עוקפות/.test(x.text)); if (r) add(80, `${he}: ${r.text}.`);
    const ch = ctx.risk?.changes?.filter(x => x.iso === ctx.isoOf(id) && x.to > x.from && ctx.now - x.t < 7 * 86400e3).at(-1); if (ch) add(70, `אזהרת המסע ל${he} הוחמרה בשבוע האחרון (${ch.src}).`);
    if (z?.jam >= .1) add(55, `ב${he} יש שיבושי GPS: ${Math.round(z.jam * 100)}% מהמטוסים.`);
    if (c?.easa) add(40, `על ${he} חלה אזהרת EASA לחברות תעופה, בתוקף עד ${c.easa}.`, 'https://www.easa.europa.eu/en/domains/air-operations/czibs');
  }
  // הטיסה כבר היתה בתוך המדינה הבעייתית ויצאה ממנה
  for (const id of d.left || []) { const z = ctx.zones.find(x => x.id === id), r = z?.reasons.find(x => x.kind === 'drop'); if (r && !core.includes(id)) add(88, `הטיסה כבר היתה מעל ${ctx.heOf(id)} ויצאה משם. עכשיו ב${ctx.heOf(id)}: ${r.text}.`); }
  // המדינה הבעייתית עוד לפנינו: הטיסה סטתה מראש
  if (!core.length || why.length === 0) for (const id of d.ahead || []) {
    const z = ctx.zones.find(x => x.id === id), n = ctx.cmp.avoid[id] || 0; if (n < 3 && !z?.reasons.some(r => r.kind === 'drop')) continue;
    add(85, n >= 3 ? `המשך הנתיב הרגיל עובר מעל ${ctx.heOf(id)}, ש-${n} טיסות עוקפות עכשיו.` : `המשך הנתיב הרגיל עובר מעל ${ctx.heOf(id)}, שבה התנועה ירדה בחדות.`);
  }
  // מזג אוויר על הנתיב הרגיל, בקרבת המטוס
  const seen = new Set();
  for (const s of ctx.sigmets || []) {
    if (s.b < ctx.now || s.a > ctx.now + 3600e3 || seen.has(s.h) || (s.top && s.top < 20000)) continue;
    const hit = past.some(f => { for (let i = 0; i + 1 < f.p.length; i += 2) if (inside(s.c, f.p[i], f.p[i + 1]) && dist(p.lat, p.lon, f.p[i], f.p[i + 1]) < 700) return true; return false; });
    if (hit && !inside(s.c, p.lat, p.lon)) { seen.add(s.h); add(75, `אזהרת מזג אוויר (SIGMET) על הנתיב הרגיל: ${HAZ[s.h] || s.h}.`, FIR); }
  }
  if (gpsBad(p)) add(50, 'המטוס עצמו משדר דיוק GPS ירוד, וייתכן שהמיקום המוצג שגוי.');
  why.sort((a, b) => b.score - a.score);
  return { state: 'off', n: d.n, what, why };
}
/** האם נקודת שובל מחוץ לנתיב הרגיל. נשמר על הנקודה כדי לא לחשב שוב */
export function isOff(q, past) {
  if (q[5] !== undefined) return q[5];
  let m = Infinity, n = 0; for (const f of past) { const d = offTrack(q[1], q[2], f); if (d !== null) { n++; if (d < m) m = d; } }
  return (q[5] = n >= 3 && m >= 60);
}

/* ---------- צירי נתיב: קו אחד לכל קבוצת טיסות שטסות באותה דרך ---------- */
const near = (la, lo, f) => { let b = Infinity; const k = Math.cos(la * Math.PI / 180), P = f.p; for (let i = 0; i + 3 < P.length; i += 2) { const x = (P[i + 3] - P[i + 1]) * k, y = P[i + 2] - P[i], L = x * x + y * y, u = L ? Math.max(0, Math.min(1, ((lo - P[i + 1]) * k * x + (la - P[i]) * y) / L)) : 0; b = Math.min(b, Math.hypot((lo - P[i + 1]) * k - u * x, la - P[i] - u * y)); } return b * 60; };
const gap = (a, b) => { const n = a.p.length / 2, s = Math.max(1, Math.floor(n / 10)); let t = 0, c = 0; for (let i = 0; i < n; i += s) { t += near(a.p[2 * i], a.p[2 * i + 1], b); c++; } return t / c; };
/** הטיסה המייצגת: הקרובה ביותר לכל השאר */
export const typical = past => { const ok = past.filter(f => f.p.length >= 4); let best = null, bs = Infinity; for (const f of ok) { const s = ok.reduce((t, g) => t + (g === f ? 0 : gap(f, g) + gap(g, f)), 0) - f.p.length * .01; if (s < bs) { bs = s; best = f; } } return best; };
export function axes(planes, routes, now) {
  const groups = [];
  for (const p of planes) {
    const past = pastFlights(routes, p.cs, now); if (past.length < 3) continue;
    const f = typical(past); if (!f) continue;
    const g = groups.find(x => gap(f, x.f) < 45 && gap(x.f, f) < 45);
    if (g) { g.hex.push(p.hex); if (f.p.length > g.f.p.length * 1.2) g.f = f; } else groups.push({ f, hex: [p.hex] });
  }
  return groups;
}
export const line = f => { const c = []; for (let i = 0; i < f.p.length; i += 2) c.push([f.p[i + 1], f.p[i]]); return c; };
