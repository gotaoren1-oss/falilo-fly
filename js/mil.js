// ניתוח צבאי. קוד אחד לאתר ולאוסף, בלי גישה לדף. כל זיהוי מחזיר סיבה ורמת ביטחון: ודאי, סביר או חשוד.
// הכול נשען על שידורים פומביים. תפקיד ומשימה הם הסקה, לא ידיעה
import { dist, bearing, angDiff, inZone } from './geo.js';
import { role, ROLES } from './aircraft.js';
const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
// בסיס: [מזהה, שם, שם עברי, ICAO, מדינה, רוחב, אורך, אורך מסלול במטרים, גובה ברגל]
export const B = { id: 0, name: 1, he: 2, icao: 3, iso: 4, lat: 5, lon: 6, len: 7, el: 8 };
const many = n => (n === 1 ? 'מטוס צבאי אחד' : `${n} מטוסים צבאיים`);
export const baseName = b => b[B.he] || b[B.name];
export function baseIndex(list) { const g = new Map(), id = new Map(); for (const b of list) { const k = Math.floor(b[5] / 2) + ',' + Math.floor(b[6] / 2); if (!g.has(k)) g.set(k, []); g.get(k).push(b); id.set(b[0], b); } return { g, id, list }; }
/** הבסיס הקרוב ביותר, עד r מייל ימי */
export function nearBase(ix, lat, lon, r = 8) { let best = null, bd = r; const a = Math.floor(lat / 2), o = Math.floor(lon / 2); for (let i = a - 1; i <= a + 1; i++) for (let j = o - 1; j <= o + 1; j++) for (const b of ix.g.get(i + ',' + j) || []) { const d = dist(lat, lon, b[5], b[6]); if (d < bd) { bd = d; best = b; } } return best && { b: best, d: bd }; }
export const STATES = { ground: 'על הקרקע', land: 'מתקרב לנחיתה', take: 'ממריא', near: 'טס נמוך ליד הבסיס' };
/** מה המטוס עושה ליד הבסיס. null: עובר מעל בגובה */
export function baseState(p, b) { if (p.ground) return 'ground'; if (p.alt === null || p.alt > (b[B.el] || 0) + 6000) return null; return p.vr < -300 ? 'land' : p.vr > 300 ? 'take' : 'near'; }

/* ---------- שהייה: מעגל תדלוק, סיור מודיעין, כלי לא מאויש ---------- */
/** המטוס נשאר באזור קטן הרבה זמן: טס לפחות פי 2.5 מרוחב האזור, 40 דקות ומעלה. trail: [[זמן, רוחב, אורך, גובה, כיוון]] */
export function loiter(p, trail) {
  const r = role(p); if (p.ground || !(p.gs > 90) || !trail?.length || r === 'heli' || p.kind !== 'mil') return null;
  const last = trail.at(-1), win = []; for (let i = trail.length - 1; i >= 0; i--) { const q = trail[i]; if (last[0] - q[0] > 4 * HOUR || (win.length && win[0][0] - q[0] > 25 * MIN) || (q[3] !== null && q[3] < 5000)) break; if (win.some(w => dist(w[1], w[2], q[1], q[2]) > 130)) break; win.unshift(q); }
  const dur = last[0] - win[0]?.[0]; if (win.length < 4 || dur < 40 * MIN) return null;
  const k = Math.cos(last[1] * Math.PI / 180), x = win.map(q => [(q[2] - last[2]) * k * 60, (q[1] - last[1]) * 60]), cx = x.reduce((s, q) => s + q[0], 0) / x.length, cy = x.reduce((s, q) => s + q[1], 0) / x.length;
  let wide = 0; for (const a of x) for (const b of x) wide = Math.max(wide, Math.hypot(a[0] - b[0], a[1] - b[1])); const flown = p.gs * dur / HOUR; if (wide < 4 || flown / wide < 2.5) return null;
  let a = 0, b = 0, c = 0; for (const [u, v] of x) { a += (u - cx) ** 2; b += (v - cy) ** 2; c += (u - cx) * (v - cy); } const m = Math.sqrt(((a - b) / 2) ** 2 + c * c), e1 = (a + b) / 2 + m, e2 = Math.max(.01, (a + b) / 2 - m), long = Math.sqrt(e1 / e2) > 3;
  const [kind, text, conf] = r === 'tanker' ? ['tanker', 'מעגל תדלוק', 'סביר'] : r === 'isr' ? ['isr', 'סיור מודיעין', 'סביר'] : r === 'drone' ? ['drone', 'שהייה של כלי לא מאויש', 'סביר'] : ['stay', 'שהייה ממושכת', 'חשוד'];
  return { kind, conf, mins: Math.round(dur / MIN), wide: Math.round(wide * 1.852), lat: last[1] + cy / 60, lon: last[2] + cx / 60 / k, text: `${text}: ${Math.round(dur / MIN)} דקות בתוך ${Math.round(wide * 1.852)} ק"מ${long ? ', במסלול הלוך ושוב' : ''}` };
}
/** מבנה: שני מטוסים צבאיים או יותר, קרובים, באותו כיוון, גובה ומהירות */
export function formations(planes) {
  const m = planes.filter(p => p.kind === 'mil' && !p.ground && p.alt > 3000 && p.trk !== null && p.gs > 100), used = new Set(), out = [];
  for (const p of m) { if (used.has(p.hex)) continue; const g = m.filter(q => q !== p && !used.has(q.hex) && Math.abs(q.t - p.t) < MIN && Math.abs(q.lat - p.lat) < .15 && dist(p.lat, p.lon, q.lat, q.lon) < 4 && Math.abs(angDiff(p.trk, q.trk)) < 15 && Math.abs(p.alt - q.alt) < 2500 && Math.abs(p.gs - q.gs) < 45); if (!g.length) continue; for (const q of [p, ...g]) used.add(q.hex); out.push({ hex: [p, ...g].map(q => q.hex), cs: [p, ...g].map(q => q.cs || q.reg || q.hex), lat: p.lat, lon: p.lon, conf: 'סביר', text: `${g.length + 1} מטוסים צבאיים טסים צמוד` }); }
  return out;
}
/* ---------- בסיסים ---------- */
// ביקור: [זמן, בסיס, hex, אירוע, תפקיד, אות קריאה, דגם]
export function visits(planes, ix, log, now) {
  const fresh = []; for (const p of planes) { if (p.kind !== 'mil') continue; const n = nearBase(ix, p.lat, p.lon); if (!n) continue; const s = baseState(p, n.b); if (!s) continue; if (log.some(v => v[2] === p.hex && v[1] === n.b[0] && (v[3] === s || s === 'near' || (s === 'ground' && v[3] === 'land')) && now - v[0] < 2 * HOUR)) continue; const v = [now, n.b[0], p.hex, s, role(p), p.cs || p.reg || '', p.type]; log.push(v); fresh.push(v); } return fresh;
}
/** דופק: 24 השעות האחרונות מול החציון של הימים הקודמים. עד 7 ימים: לומד */
export function pulse(id, log, days, now) {
  const n = new Set(log.filter(v => v[1] === id && now - v[0] < DAY).map(v => v[2])).size, today = Math.floor(now / DAY), first = Math.min(...Object.keys(days).map(Number), today), age = today - first, old = []; for (let d = today - 1; d >= Math.max(first, today - 28); d--) old.push(days[d]?.[id] || 0);
  if (age < 7) return { n, level: 0, learning: true, days: age, text: n ? `${many(n)} ב-24 שעות. לומד מה רגיל כאן: יום ${Math.min(7, age + 1)} מתוך 7` : `אין תנועה צבאית שנקלטה ב-24 שעות. לומד: יום ${Math.min(7, age + 1)} מתוך 7` };
  old.sort((a, b) => a - b); const med = old[old.length >> 1], level = n >= 4 && n > med * 2.5 + 2 ? 2 : n >= 3 && n > med * 1.6 + 1 ? 1 : 0; return { n, med, level, text: `${many(n)} ב-24 שעות, הרגיל הוא ${med}` };
}
export function countDay(days, fresh, log, now) { const d = Math.floor(now / DAY), t = (days[d] ??= {}); for (const v of fresh) { const same = log.filter(x => x[1] === v[1] && x[2] === v[2] && Math.floor(x[0] / DAY) === d); if (same[0] === v || same.length === 1) t[v[1]] = (t[v[1]] || 0) + 1; } for (const k in days) if (d - k > 28) delete days[k]; }
/** גשר אווירי: 4 מטוסי תובלה או תדלוק שונים לפחות נחתו באותו בסיס ב-12 שעות */
export function airbridges(log, ix, days, now) {
  const at = new Map(); for (const v of log) if (now - v[0] < 12 * HOUR && ['land', 'ground'].includes(v[3]) && ['lift', 'tanker'].includes(v[4])) { if (!at.has(v[1])) at.set(v[1], new Map()); at.get(v[1]).set(v[2], v); }
  return [...at].filter(([, m]) => m.size >= 4).map(([id, m]) => { const b = ix.id.get(id), q = pulse(id, log, days, now), known = !q.learning; return b && (!known || q.level) ? { id, n: m.size, lat: b[5], lon: b[6], iso: b[4], conf: known ? 'סביר' : 'חשוד', text: `${m.size} מטוסי תובלה ותדלוק הגיעו ל${baseName(b)} ב-12 שעות${known ? ', יותר מהרגיל' : '. עדיין לא ידוע אם זה רגיל כאן'}` } : null; }).filter(Boolean).sort((a, b) => b.n - a.n);
}
/* ---------- היעלמות ---------- */
/** מטוס שטס גבוה ונעלם בין שני מחזורים, בזמן שמטוסים אחרים לידו כן נקלטים. לבד זה חלש, ולכן מתריעים רק על קבוצה או על צבאי */
export function vanished(prev, cur, now) {
  const have = new Set(cur.map(p => p.hex)), up = cur.filter(p => !p.ground && p.alt > 12000), gone = prev.filter(p => !have.has(p.hex) && !p.ground && p.alt > 24000 && p.gs > 250 && p.trk !== null && now - p.t < 16 * MIN).map(p => { const nm = p.gs * (now - p.t) / HOUR, r = Math.PI / 180, lat = p.lat + nm / 60 * Math.cos(p.trk * r), lon = p.lon + nm / 60 * Math.sin(p.trk * r) / Math.cos(p.lat * r); return { hex: p.hex, cs: p.cs || p.reg || p.hex, mil: p.kind === 'mil', lat, lon, near: up.filter(q => dist(lat, lon, q.lat, q.lon) < 45 && q.alt < p.alt + 3000).length }; }).filter(x => x.near >= 4);
  const out = [], used = new Set(); for (const g of gone) { if (used.has(g.hex)) continue; const c = gone.filter(q => dist(g.lat, g.lon, q.lat, q.lon) < 80); if (c.length >= 3) { c.forEach(q => used.add(q.hex)); out.push({ lat: g.lat, lon: g.lon, n: c.length, conf: 'חשוד', cs: c.map(q => q.cs), text: `${c.length} מטוסים הפסיקו להיקלט יחד, בזמן שאחרים באזור נקלטים` }); } else if (g.mil) { used.add(g.hex); out.push({ lat: g.lat, lon: g.lon, n: 1, conf: 'חשוד', cs: [g.cs], text: `${g.cs}, צבאי, הפסיק להיקלט בגובה שיוט` }); } } return out;
}
/* ---------- גבול ---------- */
const box = (z, lat, lon) => { const [w, s, e, n] = z.bb; return dist(lat, lon, Math.min(n, Math.max(s, lat)), Math.min(e, Math.max(w, lon))); };
/** המרחק מגבול של מדינה אחרת, עד 40 ק"מ */
export function border(p, zones) {
  if (p.ground) return null; const home = zones.find(z => inZone(z, p.lat, p.lon)); let best = null;
  for (const z of zones) { if (z === home || box(z, p.lat, p.lon) > 25) continue; for (let b = 0; b < 360; b += 30) for (const d of [5, 11, 16, 21.6]) { const la = p.lat + d / 60 * Math.cos(b * Math.PI / 180), lo = p.lon + d / 60 * Math.sin(b * Math.PI / 180) / Math.cos(p.lat * Math.PI / 180); if (inZone(z, la, lo)) { if (!best || d < best.d) best = { d, z }; break; } } }
  return best && { he: best.z.he, km: Math.round(best.d * 1.852 / 5) * 5, text: `עד כ-${Math.round(best.d * 1.852 / 5) * 5} ק"מ מגבול ${best.z.he}` };
}
/* ---------- ציון מתיחות לאזור ---------- */
export const LEVELS = [[70, 'חריג', 3], [45, 'מתוח', 2], [25, 'ערנות', 1], [0, 'מתחת לסף', 0]];
/**
 * סימנים ממשפחות שונות, עם משקל, מקור וביטחון. משפחה אחת לבד לא עוברת "ערנות", כי אין לה אישור ממקור אחר.
 * זו אינדיקציה, לא תחזית. c: { air, mil, loit, bridge, hot, risk, cross, storm, covered, now }
 */
export function tension(z, c) {
  const parts = [], add = (fam, text, pts, conf, src, t) => { if (pts > 0) parts.push({ fam, text, pts: Math.round(pts), conf, src, t: t || 0 }); }, near = q => inZone(z, q.lat, q.lon) || box(z, q.lat, q.lon) < 60;
  const a = c.air, rs = a?.reasons || [], drop = rs.filter(r => r.kind === 'drop').sort((x, y) => y.level - x.level)[0], jam = rs.find(r => r.kind === 'jam');
  if (drop) add('air', drop.text, [0, 12, 26, 34][drop.level] * (c.storm ? .5 : 1), a.learning ? 'חשוד' : 'סביר', 'ADS-B');
  if (jam) add('gps', jam.text, jam.level >= 2 ? 15 : 8, 'סביר', 'ADS-B');
  const m = c.mil.filter(near), n = r => m.filter(p => role(p) === r).length, l = c.loit.filter(near);
  if (l.some(x => x.kind === 'tanker')) add('mil', 'מעגל תדלוק פעיל', 10, 'סביר', 'ADS-B'); else if (n('tanker')) add('mil', n('tanker') > 1 ? `${n('tanker')} מטוסי תדלוק באוויר` : 'מטוס תדלוק באוויר', Math.min(9, 4 * n('tanker')), 'סביר', 'ADS-B');
  if (l.some(x => x.kind === 'isr')) add('mil', 'סיור מודיעין פעיל', 10, 'סביר', 'ADS-B'); else if (n('isr')) add('mil', n('isr') > 1 ? `${n('isr')} מטוסי מודיעין באוויר` : 'מטוס מודיעין באוויר', Math.min(9, 5 * n('isr')), 'סביר', 'ADS-B');
  if (l.some(x => x.kind === 'drone')) add('mil', 'כלי לא מאויש שוהה באזור', 5, 'סביר', 'ADS-B');
  for (const b of c.bridge.filter(near).slice(0, 1)) add('log', b.text, b.conf === 'סביר' ? 16 : 6, b.conf, 'ADS-B');
  for (const h of c.hot.filter(near).slice(0, 2)) add('log', h.text, h.level * 6, 'סביר', 'ADS-B');
  const r = c.risk || {}; if (r.easa) add('off', 'אזהרת EASA פעילה לטיסה באזור', 8, 'ודאי', 'EASA'); if (r.us?.[0] >= 4) add('off', 'ארה"ב: לא לנסוע', 5, 'ודאי', 'מחלקת המדינה', Date.parse(r.us[1]) || 0);
  const net = c.cross?.net?.[z.iso]; if (net) add('net', 'ירידה חדה בתנועת האינטרנט במדינה', 12, 'סביר', 'IODA', net);
  const qk = (c.cross?.quakes || []).filter(q => q[1] >= 4 && q[4] <= 15 && c.now - q[0] < DAY && inZone(z, q[2], q[3])); if (qk.length) add('geo', `רעידת אדמה רדודה בעוצמה ${Math.max(...qk.map(q => q[1])).toFixed(1)}. בדרך כלל טבעית`, 2, 'ודאי', 'USGS', qk[0][0]);
  const fams = new Set(parts.filter(x => x.fam !== 'off' && x.pts >= 5).map(x => x.fam)); let score = Math.min(100, parts.reduce((s, x) => s + x.pts, 0)); if (fams.size < 2) score = Math.min(score, 40);
  const blind = (!c.covered || a?.blind) && !fams.size, [, label, level] = LEVELS.find(x => score >= x[0]);
  return { id: z.id, he: z.he, score: blind ? null : score, label: blind ? 'אין מספיק כיסוי' : label, level: blind ? 0 : level, fams: fams.size, parts: parts.sort((x, y) => y.pts - x.pts), storm: !!c.storm, learning: !!a?.learning };
}
export const ROLE_HE = ROLES;
