// כללי שובל, אחידים למטוסים ולספינות: רק מה שנקלט ברצף עד המיקום הנוכחי, קצר ודוהה
import { dist } from './geo.js';
const MIN = 60e3;
/**
 * pts: [זמן, רוחב, אורך, ...] מהישן לחדש. מחזיר רק את הקטע הרצוף שמסתיים בנקודה האחרונה.
 * gap: פער זמן מרבי. far: מרחק מרבי במייל ימי. max: אורך השובל בזמן. kn: מהירות שאי אפשר לעבור. blocked: האם הקו חוצה אזור אסור
 */
export function tail(pts, { gap = 16 * MIN, far = 140, max = 45 * MIN, kn = 750, blocked } = {}) {
  const end = pts.at(-1); if (!end) return []; const out = [end];
  for (let i = pts.length - 2; i >= 0; i--) { const a = pts[i], b = out[0], dt = b[0] - a[0]; if (end[0] - a[0] > max || dt < 0 || dt > gap) break; const d = dist(a[1], a[2], b[1], b[2]); if (d > far || d > kn * Math.max(dt, 20e3) / 3600e3 + 1 || blocked?.(a, b)) break; out.unshift(a); }
  return out;
}
/** פיצול מסלול ארוך לקטעים רצופים. אין קו בין קטע לקטע */
export function pieces(pts, { gap = 16 * MIN, far = 140 } = {}) { const out = []; let run = []; for (const q of pts) { const a = run.at(-1); if (a && (q[0] - a[0] > gap || dist(a[1], a[2], q[1], q[2]) > far)) { out.push(run); run = []; } run.push(q); } if (run.length) out.push(run); return out; }
/** שקיפות לפי גיל: הראש בהיר, הזנב כמעט נעלם */
export const fade = (age, max, top = .9) => +(top * Math.max(.08, 1 - age / max)).toFixed(2);
/** האם קו ישר בים עובר מעל יבשה. שתי דגימות רצופות, כדי שנמל או חוף לא מדויק לא יספיקו */
export const overLand = isLand => (a, b) => { const d = dist(a[1], a[2], b[1], b[2]); if (d < 1.5) return false; const n = Math.min(40, Math.max(6, Math.ceil(d / .6))); let hit = 0; for (let i = 1; i < n; i++) { hit = isLand(a[1] + (b[1] - a[1]) * i / n, a[2] + (b[2] - a[2]) * i / n) ? hit + 1 : 0; if (hit >= 2) return true; } return false; };
