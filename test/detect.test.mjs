import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { prepZones, inZone, project, dist } from '../js/geo.js';
import { assessZones, detectFlight, gridDiff, measure, compareRoutes, mergeRoutes, recordRoutes } from '../js/detect.js';
import { compact } from '../scripts/collect.mjs';
import { explain, axes } from '../js/explain.js';
import { Sim } from '../js/sim.js';
import worker from '../worker/worker.js';
const zones = prepZones(JSON.parse(await readFile(new URL('../data/zones.json', import.meta.url))));
const find = id => zones.find(z => z.id === id), MIN = 60e3, H = 3600e3;
const plane = { kind: 'airliner', alt: 36000, trk: 90, vr: 0, sq: '1234', em: '', adsb: true, nacp: 9, nic: 8, ground: false };
const fly = (legs, step = 10) => { let la = 39, lo = 35, t = 0; const out = [[0, la, lo, 36000, legs[0][0]]]; for (const [b, min] of legs) for (let i = 0; i < min; i += step) { [la, lo] = project(la, lo, b, 460 * step / 60); t += step * MIN; out.push([t, la, lo, 36000, b]); } return out; };

test('גבולות', () => { assert(inZone(find('iran'), 35.7, 51.4)); assert(inZone(find('israel'), 31.8, 35)); assert(!inZone(find('iran'), 33.3, 44.4)); });
test('היפוך כיוון מזוהה, פנייה רגילה לא', () => {
  assert(detectFlight({ ...plane, trk: 270 }, fly([[90, 30], [270, 20]])).some(e => e.kind === 'turnback'));
  assert(!detectFlight({ ...plane, trk: 120 }, fly([[90, 30], [120, 20]])).length);
});
test('קפיצת מיקום וקוד חירום', () => {
  assert(detectFlight(plane, [[0, 32, 35, 36000, 90], [10e3, 34, 36, 36000, 90]]).some(e => e.kind === 'jump'));
  assert(detectFlight({ ...plane, sq: '7700' }, null).some(e => e.level === 3));
});
const hist = f => { const now = Date.UTC(2026, 5, 20, 12), r = []; for (let t = now - 10 * 24 * H; t <= now; t += 10 * MIN) r.push([t, { iraq: [20, 20, 0, 2, 2, 0, 20], saudi: [15, 15, 0, 3, 3, 0, 15] }, 200]); f(r); return assessZones(zones, r); };
test('שגרה: אין התראות', () => assert(hist(() => {}).zones.every(z => z.level === 0)));
test('התרוקנות והסטה', () => { const a = hist(r => r.slice(-4).forEach(x => (x[1] = { iraq: [1, 1, 0, 0, 0, 0, 1], saudi: [34, 34, 0, 4, 4, 0, 34] }))); assert.deepEqual(a.shift, { from: ['עיראק'], to: ['ערב הסעודית'] }); });
test('תקלת קליטה כללית אינה סגירה', () => { const a = hist(r => r.slice(-4).forEach(x => { x[1] = {}; x[2] = 5; })); assert.equal(a.coverage, 'outage'); assert(a.zones.every(z => z.level === 0)); });
test('דחיסת היסטוריה', () => { const now = Date.now(), r = []; for (let t = now - 5 * 24 * H; t <= now; t += 10 * MIN) r.push([t, { iraq: [2, 2, 0, 0, 0, 0, 2] }, 2]); const c = compact(r, now); assert(c.length < r.length / 1.5); assert.equal(c[0][1].iraq[0], 2); });
test('הדמיה: אין התראות לפני הסגירה, ויש אחריה', () => {
  const s = new Sim(zones); const lv = () => assessZones(zones, s.runs); let before = [], first = null, turns = new Set, falseTurns = 0, falseOff = 0;
  while (!s.done) { s.step(1); if (s.lastRun === s.t) { const c = compareRoutes(s.planes, s.trails, s.routes, zones, s.t); if (!s.closed) falseOff += c.dev.size; const a = mergeRoutes(lv(), c), up = a.zones.filter(z => z.level >= 2).map(z => z.id); if (!s.closed) before.push(...up); else if (up.includes('iran') && first === null) first = (s.t - s.closedAt) / MIN; }
    for (const p of s.planes) if (detectFlight(p, s.trails[p.hex]).some(e => e.kind === 'turnback')) s.closed ? turns.add(p.hex) : falseTurns++; }
  const c = compareRoutes(s.planes, s.trails, s.routes, zones, s.t); console.log({ falseOff, checked: c.checked, off: c.dev.size, avoid: c.avoid, via: c.via, before, first, turns: turns.size, falseTurns, diff: gridDiff(s.grid, s.t).cells.length, shift: lv().shift, lv: lv().zones.filter(z => z.level).map(z => [z.he, z.blind, ...z.reasons.map(r => r.text)]) });
  const he = id => find(id).he, A = mergeRoutes(lv(), c), ctx = { routes: s.routes, zones: A.zones, cmp: c, isoOf: () => '', heOf: he, now: s.t };
  const off = s.planes.filter(p => c.dev.get(p.hex)?.skip.includes('iran')).map(p => explain(p, { ...ctx, dev: c.dev.get(p.hex), trail: s.trails[p.hex], flags: [] }));
  assert(off.length > 10 && off.every(x => x.what.length >= 2 && /איראן/.test(x.why[0]?.text) && !x.why.some(w => /עוקפות עכשיו את טורקיה/.test(w.text))));
  const ax = axes(s.planes, s.routes, s.t); console.log({ flights: s.planes.length, axes: ax.length }); assert(ax.length <= 16);
  assert.equal(before.length, 0); assert.equal(falseTurns, 0); assert.equal(falseOff, 0); assert(c.dev.size > 20); assert(first !== null && first <= 60); assert(turns.size > 2);
});
test('המתווך דוחה נתיבים לא מוכרים', async () => { assert.equal((await worker.fetch(new Request('http://x/anything'))).status, 404); });
test('נתיב רגיל: סטייה מזוהה רק כשיש מספיק טיסות קודמות', () => {
  const R = {}, p = { ...plane, cs: 'ELY001', hex: 'a1', kind: 'airliner' }, day = 24 * H;
  const run = d => { for (let i = 0; i <= 6; i++) recordRoutes(R, [{ ...p, lat: 34, lon: 40 + i * 1.5 }], d * day + i * 10 * MIN); };
  run(1); run(2);
  const at = (lat, lon, d) => compareRoutes([{ ...p, lat, lon }], {}, R, zones, d * day);
  assert.equal(at(30, 44, 3).checked, 0);
  run(3);
  assert.equal(at(34.3, 44, 4).dev.size, 0); assert.equal(at(30, 44, 4).dev.size, 1);
  assert.equal(at(34, 55, 4).checked, 0); // מעבר לקצה הקטע שנקלט: אין מסקנה
});
test('סיבת מזג אוויר, וטיסה בלי סיבה ידועה', () => {
  const day = 24 * H, now = 5 * day, fl = [1, 2, 3].map(d => ({ a: d * day, b: d * day, p: [34, 40, 34, 43, 34, 46, 34, 49] })), p = { ...plane, cs: 'ELY001', kind: 'airliner', lat: 30, lon: 45 };
  const ctx = { dev: { km: 440, n: 3, skip: [], extra: [] }, trail: [[now - 1, 34, 42, 36000, 90], [now, 30, 45, 36000, 90]], routes: { ELY001: fl }, zones: [], cmp: { avoid: {} }, isoOf: () => '', heOf: x => x, flags: [], now };
  assert.equal(explain(p, ctx).why.length, 0);
  const sig = { h: 'TS', top: 45000, a: now - H, b: now + H, c: [[42, 33], [47, 33], [47, 35], [42, 35], [42, 33]] };
  assert.match(explain(p, { ...ctx, sigmets: [sig] }).why[0].text, /סופות רעמים/);
  assert.equal(explain(p, { ...ctx, sigmets: [{ ...sig, b: now - 1 }] }).why.length, 0);
});
