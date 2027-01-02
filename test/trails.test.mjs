import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'fs';
import { tail, pieces, fade, overLand } from '../js/trails.js'; import { track, landIndex, SHIP_TRAIL } from '../scripts/intel.mjs';
const M = 60e3, line = (n, step, d = .1) => Array.from({ length: n }, (_, i) => [i * step * M, 30 + i * d, 50]);
test('שובל נקטע בפער זמן, ונשאר רק הקטע שמחובר לראש', () => { const p = line(4, 2); const q = [...p, [40 * M, 30.5, 50], [42 * M, 30.6, 50]]; assert.deepEqual(tail(q).map(x => x[0] / M), [40, 42]); });
test('שובל נקטע בקפיצת מרחק או במהירות לא אפשרית', () => { assert.equal(tail([[0, 30, 50], [10 * M, 33, 50]]).length, 1); assert.equal(tail([[0, 30, 50], [1 * M, 31, 50]]).length, 1); assert.equal(tail([[0, 30, 50], [10 * M, 31, 50]]).length, 2); });
test('נקודות ישנות מהמגבלה נמחקות, והשקיפות יורדת עם הגיל', () => { const t = tail(line(61, 1, .05), { max: 45 * M }); assert.equal(t.length, 46); assert.equal(t[0][0], 15 * M); assert.ok(fade(0, 45) > fade(20, 45) && fade(20, 45) > fade(44, 45)); });
test('מסלול מלא מתפצל בפערים, בלי קו ביניהם', () => assert.deepEqual(pieces([...line(3, 2), [60 * M, 31, 50], [62 * M, 31.1, 50]]).map(x => x.length), [3, 2]));
const land = landIndex(JSON.parse(readFileSync(new URL('../data/land.json', import.meta.url))));
test('קו ישר מעל חצי האי מוסנדם נחסם, וקו בים הפתוח עובר', () => { const x = overLand(land); assert.ok(land(23.0, 57.5)); assert.ok(!land(24.5, 58.5)); assert.ok(x([0, 25.6, 55.7], [0, 25.6, 56.7])); assert.ok(!x([0, 24.3, 58.3], [0, 24.5, 58.7])); });
test('ספינה: שובל רק מתנועה אמיתית, מסתיים במיקום שלה, ונמחק כשהיא קופאת או חוצה יבשה', () => {
  const s = (la, lo, speed = 12) => [{ mmsi: 1, name: 'A', ship_category: '', latitude: la, longitude: lo, speed, course: 90 }], x = overLand(land); let g = {};
  for (let i = 0; i < 9; i++) g = track(g, s(24.3, 58.3 + i * .1), i * 30 * M, x); const a = Object.values(g)[0]; assert.deepEqual(a.tr.at(-1).slice(1), [a.la, a.lo]); assert.ok(a.tr[0][0] >= 8 * 30 * M - SHIP_TRAIL.max);
  let f = g; for (let i = 9; i < 12; i++) f = track(f, s(24.3, 59.1), i * 30 * M, x); assert.equal(Object.values(f)[0].tr, undefined, 'קפואה'); assert.equal(Object.values(track(g, s(24.3, 59.1, 0), 270 * M, x))[0].tr, undefined, 'עוגנת');
  let h = track({}, s(25.75, 56.0), 0, x); h = track(h, s(25.75, 56.45), 50 * M, x); assert.equal(Object.values(h)[0].tr.length, 1, 'יבשה');
});
