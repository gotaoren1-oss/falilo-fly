// תנועת המטוסים בין עדכון לעדכון. בלי גישה לדף, כדי שאפשר יהיה לבדוק כל חלק לבד
import { project, dist, bearing, angDiff } from './geo.js';
export const CAP = 20 * 60e3;      // מעבר לזה לא מנחשים: המטוס נעצר ודוהה. מחזור איסוף כל 10 דקות, ועוד כ-3 דקות איסוף ועד 5 דקות מטמון של GitHub
export const FRESH = 60e3;         // עד כאן המיקום נחשב חי
export const GLIDE = 2000;         // משך המעבר החלק ממיקום מוערך למיקום חדש
/** המיקום המוערך לפי מהירות וכיוון. est: משוער ולא חי. old: ישן מדי מכדי להעריך */
export function predict(p, now, cap = CAP) {
  const age = Math.max(0, now - p.t), est = !!p.snap || age > FRESH, old = age > cap;
  if (p.ground || !(p.gs > 50) || p.trk === null || p.trk === undefined) return { lat: p.lat, lon: p.lon, est, old };
  // מטוס בהנמכה לא ממשיך לטוס אחרי הזמן שבו היה אמור להגיע לקרקע
  const down = p.alt !== null && p.alt < 15000 && p.vr < -300 ? p.alt / -p.vr * 60e3 : Infinity;
  const [lat, lon] = project(p.lat, p.lon, p.trk, p.gs * Math.min(age, cap, down) / 3600e3); return { lat, lon, est, old };
}
const wrap = x => ((x + 540) % 360) - 180;
/** זוכר איפה כל מטוס צויר, ומחליק ממנו אל המיקום החדש במקום לקפוץ */
export function mover(glide = GLIDE) {
  const seen = new Map(); let gap = 0;
  return {
    at(p, now) {
      const t = predict(p, now), k = p.t + '|' + p.lat + '|' + p.lon; let d = seen.get(p.hex);
      if (!d) seen.set(p.hex, d = { k, a: 0, o: 0, t0: 0 });
      else if (d.k !== k) { // הגיע נתון חדש. אם המטוס צויר עכשיו, מתחילים מהמקום שבו רואים אותו
        const far = now - d.now > 5000 || dist(d.lat, d.lon, t.lat, t.lon) > 100; d.k = k; d.a = far ? 0 : d.lat - t.lat; d.o = far ? 0 : wrap(d.lon - t.lon); d.t0 = now;
      }
      if (d.a || d.o) { const x = (now - d.t0) / glide, f = x >= 1 ? 0 : 1 - x * x * (3 - 2 * x); if (!f) d.a = d.o = 0; else { t.lat += d.a * f; t.lon = wrap(t.lon + d.o * f); gap = Math.max(gap, Math.hypot(d.a, d.o)); } }
      d.lat = t.lat; d.lon = t.lon; d.now = now; return t;
    },
    /** התיקון הגדול ביותר שמוחלק עכשיו, במעלות. נקרא פעם אחת בכל ציור */
    take() { const g = gap; gap = 0; return g; },
    prune(has) { for (const h of seen.keys()) if (!has(h)) seen.delete(h); },
  };
}
/** כל כמה זמן לצייר: כך שבכל ציור התנועה קטנה מחצי פיקסל. בזום רחוק היא איטית, ולכן מספיק לעיתים רחוקות. gap: תיקון שמוחלק עכשיו, במעלות */
export function frameEvery(zoom, lat, n, gap = 0, calm = false) {
  const m = 78271.5 * Math.cos(lat * Math.PI / 180) / 2 ** zoom, px = 257 / m + gap * 111e3 / m / (GLIDE / 1000) * 1.5; // פיקסלים בשנייה: מטוס ב-500 קשר, ועוד ההחלקה
  return Math.max(calm ? 1000 : n > 3000 ? 500 : n > 1200 ? 250 : 60, Math.min(2000, 450 / px));
}
/** חותך מסלול [[זמן, רוחב, אורך, גובה]] לטיסה הנוכחית. הפסקת קליטה שבה כנראה היתה נחיתה מתחילה טיסה חדשה */
export function currentLeg(pts, from = 'tracked') {
  const low = q => typeof q[3] === 'number' && q[3] < 12000, course = (i, d) => { let j = i; while (pts[j + d] && dist(pts[i][1], pts[i][2], pts[j][1], pts[j][2]) < 15) j += d; return j === i ? null : d < 0 ? bearing(pts[j][1], pts[j][2], pts[i][1], pts[i][2]) : bearing(pts[i][1], pts[i][2], pts[j][1], pts[j][2]); };
  for (let i = pts.length - 1; i > 0; i--) {
    const a = pts[i - 1], b = pts[i], h = (b[0] - a[0]) / 3600e3; if (h < 1 / 3) continue;
    let cut = (h > .75 && (low(a) || low(b))) || (h > 1 && dist(a[1], a[2], b[1], b[2]) / h < 200); // ירד או עלה בזמן ההפסקה, או התקדם לאט מדי
    if (!cut) { const x = course(i - 1, -1), y = course(i, 1); cut = x !== null && y !== null && Math.abs(angDiff(x, y)) > 120; } // חזר בכיוון ההפוך
    if (cut) return { pts: pts.slice(i), from: low(b) ? 'takeoff' : 'tracked' };
  }
  return { pts, from };
}
