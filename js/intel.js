// מנוע ההצלבה. קוד טהור, משותף לאתר ולאוסף. מקבל סימנים מתחומים שונים ומחזיר ציון, תרחישים והתראות.
// זו אינדיקציה ולא תחזית: ציון עובר "שגרה" רק כששלושה תחומים שונים מצביעים על אותו אזור באותו חלון זמן
const HOUR = 3600e3, DAY = 86400e3;
// counts: האם התחום נספר כאחד משלושת התחומים. חדשות ושוק הם הצלבה בלבד. cap: התרומה המרבית לציון
export const DOMAINS = [
  { id: 'alert', he: 'אזעקות', cap: 24, counts: true },
  { id: 'gps', he: 'שיבוש GPS', cap: 18, counts: true }, { id: 'civil', he: 'הימנעות אזרחית', cap: 24, counts: true }, { id: 'airspace', he: 'סגירת מרחב', cap: 18, counts: true },
  { id: 'mil', he: 'דפוס צבאי', cap: 20, counts: true }, { id: 'sea', he: 'ים ואוניות', cap: 14, counts: true }, { id: 'fire', he: 'שריפות ופיצוצים', cap: 12, counts: true },
  { id: 'ground', he: 'שינוי קרקע', cap: 12, counts: true }, { id: 'net', he: 'אינטרנט', cap: 14, counts: true }, { id: 'quake', he: 'רעידות', cap: 5, counts: true },
  { id: 'gov', he: 'חברות ואזהרות', cap: 14, counts: true }, { id: 'news', he: 'אירועי סכסוך', cap: 6, counts: false }, { id: 'market', he: 'שוק', cap: 3, counts: false },
];
export const DOM = Object.fromEntries(DOMAINS.map(d => [d.id, d]));
export const LEVELS = [[70, 'חריג', 3], [45, 'מתוח', 2], [25, 'ערנות', 1], [0, 'שגרה', 0]];
export const NEED = 3, WINDOW = 24 * HOUR, CAP = 24, BUDGET = 3, COOL = 12 * HOUR;
// כמה כל תחום תורם לתרחיש. הסכום של כל תרחיש הוא 1
export const SCEN = [
  { id: 'build', he: 'בניין כוח', w: { mil: .5, airspace: .15, ground: .15, sea: .1, gov: .1 } },
  { id: 'strike', he: 'תקיפה קרובה', w: { alert: .25, airspace: .2, civil: .2, mil: .15, gps: .1, gov: .1 } },
  { id: 'evac', he: 'פינוי', w: { gov: .45, civil: .35, airspace: .2 } },
  { id: 'naval', he: 'הסלמה ימית', w: { sea: .55, mil: .2, gps: .15, market: .1 } },
  { id: 'ew', he: 'שיבוש אלקטרוני', w: { gps: .55, net: .3, sea: .15 } },
];
export const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/**
 * חריגה מול ימים קודמים. floor: הפיזור הקטן ביותר שמאמינים לו, כדי שסדרה שטוחה לא תייצר חריגה מכל תזוזה.
 * מחזיר null כשאין מספיק ימים
 */
export function anomaly(now, past, { min = 7, floor = 1, poisson = false } = {}) {
  const v = past.filter(x => x !== null && x !== undefined && isFinite(x)); if (v.length < min) return null;
  const usual = median(v), mad = 1.4826 * median(v.map(x => Math.abs(x - usual))), sd = Math.max(mad, floor, poisson ? Math.sqrt(Math.max(usual, 1)) : 0);
  return { now, usual, z: (now - usual) / sd, n: v.length };
}
/** עוצמת סימן בין 0 ל-1 לפי החריגה: 2.5 סטיות הוא הסף, 8 הוא המקסימום */
export const strength = z => (z < 2.5 ? 0 : Math.min(1, .35 + (z - 2.5) / 5.5 * .65));
/** סימן: { z: אזור, dom, text, s: עוצמה 0..1, conf, src, url, t, base: הרגיל } */
export function judge(zone, sigs, cov, now) {
  const live = sigs.filter(s => s.z === zone.id && s.s > 0 && now - s.t < (s.win || WINDOW) && s.t <= now + HOUR), best = {};
  for (const s of live) { const c = { 'ודאי': 1, 'סביר': .85, 'חשוד': .5 }[s.conf] ?? .5, p = DOM[s.dom].cap * s.s * c; s.pts = Math.max(1, Math.round(p)); if (!best[s.dom] || p > best[s.dom]) best[s.dom] = p; }
  const doms = Object.keys(best).filter(d => DOM[d].counts && best[d] >= 2), raw = Math.min(100, Math.round(Object.values(best).reduce((a, b) => a + b, 0) * (1 + Math.max(0, doms.length - NEED) * .12)));
  const score = doms.length < NEED ? Math.min(raw, CAP) : raw, seen = DOMAINS.filter(d => d.counts && ['ok', 'learn'].includes(cov[d.id]?.[0])), blind = seen.length < NEED;
  // ציון נמוך אינו אישור שרגוע. יש סימן אחד או שניים: אומרים שיש. אין אף סימן: אומרים רק שלא נמצא במה שנבדק
  const [, name, lv] = LEVELS.find(x => score >= x[0]), siren = !!best.alert, level = siren ? Math.max(2, lv) : lv, label = siren ? 'אזעקות' : lv ? name : doms.length ? 'יש סימנים' : 'לא נמצאו סימנים'; // אזעקה היא הודעה רשמית: הרמה עולה גם בלי שלושה תחומים, והציון לא משתנה
  const scen = SCEN.map(c => { let m = 0, miss = 0; const hit = []; for (const d in c.w) { if (best[d]) { m += c.w[d] * Math.min(1, best[d] / DOM[d].cap * 1.25); hit.push(d); } else if (!['ok', 'learn'].includes(cov[d]?.[0])) miss += c.w[d]; } return { id: c.id, he: c.he, pct: Math.round(m * 100), hit, miss: Math.round(miss * 100) }; }).filter(c => c.hit.length >= 2 && c.pct >= 25).sort((a, b) => b.pct - a.pct).slice(0, 3);
  // מגבלה אחת נשארת תמיד: פחות משלושה תחומים נקלטים = אין ציון, ולא "רגוע"
  return { id: zone.id, he: zone.he, score: blind && !doms.length ? null : score, raw, label: blind && !doms.length ? 'חסר כיסוי' : label, level: blind && !doms.length ? 0 : level, doms, sig: live.sort((a, b) => b.pts - a.pts), cov, scen };
}
/**
 * אירוע אזורי. מלחמה מתפזרת בין מדינות, ולכן כלל שלושת התחומים לכל מדינה לבדה עלול לפספס אותה.
 * מזוהה כשאותו תחום חריג ב-3 מדינות לפחות, ועוד שני תחומים אחרים חריגים באזור באותן 24 שעות.
 * החמרה רשמית של אזהרות מסע ב-3 מדינות ביממה מוצגת גם לבדה, כי היא הודעה רשמית ולא הסקה
 */
export function regional(zones, now) {
  const by = {}; for (const z of zones) for (const s of z.sig) if (DOM[s.dom].counts && s.pts >= 5 && now - s.t < WINDOW) (by[s.dom] ??= new Map()).set(z.id, z.he);
  const wide = Object.keys(by).filter(d => by[d].size >= 3).sort((a, b) => by[b].size - by[a].size), doms = Object.keys(by), off = new Set(zones.filter(z => z.sig.some(s => s.dom === 'gov' && s.conf === 'ודאי' && now - s.t < WINDOW)).map(z => z.he)), all = new Set(doms.flatMap(d => [...by[d].keys()]));
  if (wide.length && doms.length >= NEED) return { kind: 'cross', level: 3, doms, n: all.size, zones: [...by[wide[0]].values()], off: off.size, text: `${doms.map(d => `${DOM[d].he} (${by[d].size})`).join(', ')}` };
  return off.size >= 3 ? { kind: 'official', level: 2, doms: ['gov'], n: off.size, zones: [...off], off: off.size, text: `אזהרות מסע רשמיות הוחמרו ב-${off.size} מדינות` } : null;
}
/** התראה: רמה 2 ומעלה בשני מחזורים רצופים, פעם ב-12 שעות לאזור, ועד 3 ביממה. מה שנחסם נספר, לא נעלם */
export function alerts(book, zones, now) {
  const b = { list: [], prev: {}, held: 0, ...book }; b.list = b.list.filter(a => now - a.t < 30 * DAY);
  const next = {}; for (const z of zones) {
    next[z.id] = z.level; if (z.level < 2 || (b.prev[z.id] ?? 0) < 2) continue;
    const last = b.list.filter(a => a.z === z.id).at(-1); if (last && now - last.t < COOL && last.level >= z.level) continue;
    if (b.list.filter(a => now - a.t < DAY).length >= BUDGET && z.level < 3) { b.held++; continue; }
    b.list.push({ t: now, z: z.id, he: z.he, level: z.level, label: z.label, score: z.score, doms: z.doms, text: z.sig.slice(0, 3).map(s => s.text).join('. '), scen: z.scen[0]?.he || '' });
  }
  b.prev = next; return b;
}
