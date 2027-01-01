import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile, decodeLand, unwrapLine } from '../js/flat.js';
const run = (e, c = {}) => compile(e)({ z: 5, p: {}, ...c });
test('ביטויי סגנון: אותן תוצאות כמו במפה הרגילה', () => {
  assert.equal(run(['interpolate', ['linear'], ['zoom'], 0, 0, 10, 100]), 50); assert.equal(run(['interpolate', ['linear'], ['zoom'], 6, 3, 10, 9]), 3); assert.equal(run(['interpolate', ['linear'], ['zoom'], 0, 1, 4, 9]), 9);
  assert.equal(Math.round(run(['interpolate', ['exponential', 2], ['zoom'], 4, 0, 6, 30])), 10);
  assert.equal(run(['step', ['zoom'], 'a', 5, 'b', 9, 'c']), 'b'); assert.equal(run(['match', ['get', 'k'], 'x', 1, ['y', 'w'], 2, 3], { p: { k: 'w' } }), 2); assert.equal(run(['match', ['coalesce', ['feature-state', 'k'], 'none'], 'drop', 7, 0]), 0);
  assert.equal(run(['case', ['==', ['get', 'c'], 1], 'yes', 'no'], { p: { c: 1 } }), 'yes'); assert.equal(run(['*', .5, ['get', 's']], { p: { s: 4 } }), 2); assert.equal(run(['-', 9, ['get', 'z']], { p: { z: 2 } }), 7); assert.equal(run(['has', 'so']), false); assert.equal(run(['concat', ['get', 'l'], ['get', 'h']], { p: { l: 'A' } }), 'A');
});
test('יבשות: כל הטבעות סגורות, בלי קפיצה בקו התאריך', () => {
  assert.deepEqual(unwrapLine([[179, 1], [-179, 2], [178, 3]]), [[179, 1], [181, 2], [178, 3]]);
  const d = decodeLand(JSON.parse(readFileSync(new URL('../data/land.json', import.meta.url)))); assert.ok(d.areas.length > 200);
  for (const c of d.areas) for (const r of c) { assert.deepEqual(r[0], r.at(-1)); for (let i = 1; i < r.length; i++) assert.ok(Math.abs(r[i][0] - r[i - 1][0]) < 90); }
});
