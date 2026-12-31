import test from 'node:test';
import assert from 'node:assert/strict';
import { predict, mover, frameEvery, CAP } from '../js/motion.js';
import { dist } from '../js/geo.js';
const T = 1e12, P = (o = {}) => ({ hex: 'abc123', lat: 32, lon: 35, gs: 480, trk: 90, alt: 35000, vr: 0, ground: false, t: T, ...o }), d = (a, b) => dist(a.lat, a.lon, b.lat, b.lon);
test('מטוס שמור מתקדם לפי מהירות וכיוון, ומסומן משוער', () => { const p = P({ snap: true }), q = predict(p, T + 5 * 60e3); assert(Math.abs(d(p, q) - 40) < .1); assert.equal(q.est, true); assert.equal(q.old, false); });
test('אחרי התקרה עוצרים ומסמנים ישן', () => { const p = P({ snap: true }), a = predict(p, T + CAP), b = predict(p, T + CAP * 3); assert(d(a, b) < .01); assert.equal(b.old, true); });
test('קרקע, מהירות נמוכה או כיוון חסר: לא זזים', () => { for (const o of [{ ground: true }, { gs: 40 }, { gs: null }, { trk: null }]) assert.equal(d(P(), predict(P(o), T + 60e3)), 0); });
test('מטוס בהנמכה לא טס אחרי הנחיתה המשוערת', () => { const p = P({ alt: 3000, vr: -1000, gs: 150 }); assert(Math.abs(d(p, predict(p, T + 12 * 60e3)) - 7.5) < .1); });
test('נתון חדש: החלקה בלי קפיצה, ומגיעים למיקום המדויק', () => {
  const m = mover(); let last = m.at(P(), T), max = 0; for (let t = T; t <= T + 10e3; t += 50) last = m.at(P(), t);
  const n = P({ t: T + 9e3, lat: 32.03 }); let q; for (let t = T + 10050; t <= T + 14e3; t += 50) { q = m.at(n, t); max = Math.max(max, d(last, q)); last = q; } // תיקון של 1.8 מייל
  assert(max < .1, `step ${max}`); assert(d(q, predict(n, T + 14e3)) < .001);
});
test('מעבר משמור לחי אחרי 10 דקות, וחציית קו התאריך: בלי קפיצה', () => {
  const m = mover(), s = P({ snap: true, lon: 178.9 }); let last, max = 0; for (let t = T + 598e3; t <= T + 600e3; t += 50) last = m.at(s, t);
  const n = P({ t: T + 599e3, lat: 32.1, lon: last.lon }); for (let t = T + 600050; t < T + 603e3; t += 50) { const q = m.at(n, t); max = Math.max(max, d(last, q)); last = q; } assert(max < .4, `step ${max}`); assert(Math.abs(last.lon) <= 180);
});
test('קצב ציור: מהיר בקרוב, איטי ברחוק, ולא מעמיס כשיש אלפים', () => { assert(frameEvery(11, 32, 20) <= 100); assert(frameEvery(3, 32, 5000) >= 1500); assert(frameEvery(5, 32, 5000, .5) >= 500); assert(frameEvery(5, 32, 200, .01) > 800); assert(frameEvery(9, 32, 20, .05) <= 100); assert(frameEvery(11, 32, 20, 1, true) >= 1000); });
test('מסלול: נחיתה שלא נקלטה מפרידה בין שתי טיסות, והפסקה רגילה לא', async () => {
  const { currentLeg } = await import('../js/motion.js'), H = 3600e3, go = (t, lon, step, n, alt = 35000) => Array.from({ length: n }, (_, i) => [t + i * 120e3, 25, lon + i * step, alt]);
  const out = go(0, 40, .25, 10), land = [...out.slice(0, -1), [out.at(-1)[0], 25, 42.5, 8000]];
  assert.equal(currentLeg([...land, ...go(4 * H, 41, -.25, 5)]).pts.length, 5); // ירד לנחיתה ואז נקלט שוב באוויר
  assert.equal(currentLeg([...out, ...go(.8 * H, 42, -.25, 5)]).pts.length, 5); // חזר בכיוון ההפוך
  assert.equal(currentLeg([...out, ...go(1.3 * H, 49.5, .25, 5)], 'takeoff').pts.length, 15); // רק הפסקת קליטה
  assert.equal(currentLeg([...out, ...go(1.3 * H, 49.5, .25, 5)], 'takeoff').from, 'takeoff'); assert.deepEqual(currentLeg([]).pts, []);
});
