// הדמיה: סגירה פתאומית של מרחב אווירי. כל הנתונים כאן מומצאים.
import { dist, bearing, project, inZone } from './geo.js';
import { measure, blockKey } from './detect.js';
import { classify } from './aircraft.js';

const IST = [41, 28.8], DXB = [25.2, 55.3], DOH = [25.3, 51.6], DEL = [28.6, 77.1], TLV = [32, 34.9], CAI = [30.1, 31.4], TAS = [41.3, 69.2], TBS = [41.7, 44.9], KWI = [29.2, 48];
const via = {
  iran: [IST, [38.9, 41.5], [36, 47.5], [31.2, 52.2], DXB], iranE: [IST, [40, 43], [36.7, 53.5], [33.8, 61], [31, 67], DEL],
  iraq: [IST, [37.4, 42.4], [33.5, 44.4], [30.2, 47.6], DOH], south: [CAI, [27.4, 36], [25.2, 45], [24.6, 52], DXB],
  levant: [TLV, [33.4, 33], [36.5, 30.5], IST], north: [TBS, [40.4, 49.8], [40.3, 57], TAS], gulf: [KWI, [27, 50.8], DXB],
  altSouth: [IST, [36.4, 31.5], [31.3, 31], [27.4, 36], [25.2, 45], [24.6, 52], DXB], altNorth: [IST, [41.5, 42.5], [40.4, 49.8], [39.6, 58], [37, 66.5], [33, 71], DEL],
};
const ROUTES = [['iran', 5, 'altSouth'], ['iranE', 4, 'altNorth'], ['iraq', 3], ['south', 3], ['levant', 2], ['north', 2], ['gulf', 2]];
const OPS = ['SMA', 'NVA', 'ORX', 'ZPH', 'KTE', 'LUM'], TYPES = [['B77W', 'A5'], ['A359', 'A5'], ['A20N', 'A3'], ['B738', 'A3'], ['A333', 'A5']];
const MIN = 60e3;

export class Sim {
  constructor(zones) {
    this.zones = zones; this.iran = zones.find(z => z.id === 'iran'); this.seed = 7; this.n = 0;
    this.planes = []; this.runs = []; this.grid = { blocks: [], recent: [] }; this.trails = {}; this.routes = {};
    this.start = Math.floor(Date.now() / 3600e3) * 3600e3; this.t = this.start - 420 * MIN; this.closedAt = this.start + 40 * MIN; this.closed = false;
    // חימום: 7 שעות של תנועה רגילה, ומהן קו בסיס ל-14 ימים קודמים
    const peace = [];
    while (this.t < this.start) { this.step(1); const el = Math.round((this.start - this.t) / MIN); if (el < 180 && el % 10 === 0) peace.push(measure(this.planes, zones)); }
    for (let d = 14; d >= 1; d--) for (let h = 0; h < 24; h++) {
      const m = peace[(d * 5 + h) % peace.length], t = this.start - d * 86400e3 + h * 3600e3;
      if (t < this.start - 4 * 3600e3) this.runs.push([t, m.z, m.total]);
    }
    for (let d = 14; d >= 1; d--) for (let q = 0; q < 4; q++) {
      const c = {}; for (const m of peace) for (const k in m.cells) c[k] = (c[k] || 0) + m.cells[k];
      this.grid.blocks.push({ k: blockKey(this.start - d * 86400e3).slice(0, 11) + q, n: peace.length, c });
    }
    peace.slice(-6).forEach((m, i, a) => { const t = this.start - (a.length - i) * 10 * MIN; this.runs.push([t, m.z, m.total]); this.grid.recent.push({ t, c: m.cells }); });
    this.lastRun = this.start;
  }
  rnd() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }
  spawn(name, usual) {
    const mk = r => via[r].map(p => [p[0] + (this.rnd() - .5) * .9, p[1] + (this.rnd() - .5) * .9]);
    let pts = mk(name); const back = this.rnd() < .5; if (back) pts = pts.reverse();
    const [type, cat] = TYPES[Math.floor(this.rnd() * TYPES.length)], cs = OPS[this.n % OPS.length] + (101 + this.n);
    const p = { hex: 'f' + (++this.n).toString(16).padStart(5, '0'), cs, reg: '', type, desc: 'מטוס מדומה', lat: pts[0][0], lon: pts[0][1], ground: false, alt: 3000, cruise: 31000 + 2000 * Math.floor(this.rnd() * 5), gs: 440 + this.rnd() * 60, trk: 0, vr: 0, sq: '2000', em: '', mil: false, cat, nic: 8, nacp: 9, adsb: true, country: '', route: name, pts: pts.slice(1) };
    p.kind = classify(p); this.planes.push(p);
    // ארבע טיסות קודמות מדומות באותו מספר, בנתיב הרגיל
    this.routes[cs] = [1, 2, 3, 4].map(d => { let q = mk(usual || name); if (back) q = q.reverse(); const t = this.t - d * 86400e3, o = []; q.forEach((a, i) => { const b = q[i + 1]; if (!b) return o.push(...a); const L = dist(...a, ...b), n = Math.ceil(L / 80); for (let k = 0; k < n; k++) o.push(...project(...a, bearing(...a, ...b), L * k / n)); }); return { a: t, b: t, p: o.map(v => +v.toFixed(2)) }; });
  }
  close() {
    this.closed = true;
    for (const p of this.planes) {
      if (p.route !== 'iran' && p.route !== 'iranE') continue;
      const dest = p.pts.at(-1);
      if (inZone(this.iran, p.lat, p.lon)) { const out = [[38.6, 43.5], [39.5, 48.5], [26, 53.6], [32, 63]].sort((a, b) => dist(p.lat, p.lon, ...a) - dist(p.lat, p.lon, ...b))[0]; p.pts = [out, dist(...out, ...DXB) < dist(...out, ...IST) ? DXB : IST]; continue; }
      let la = p.lat, lo = p.lon, ahead = null, run = 0;
      for (const q of p.pts) { const L = dist(la, lo, ...q), b = bearing(la, lo, ...q); for (let d = 0; d < L && ahead === null; d += 25) if (inZone(this.iran, ...project(la, lo, b, d))) ahead = run + d; run += L;[la, lo] = q; }
      if (ahead === null) continue;
      if (ahead < 260) p.pts = [dist(p.lat, p.lon, ...IST) < dist(p.lat, p.lon, ...DEL) ? (dist(p.lat, p.lon, ...IST) < dist(p.lat, p.lon, ...DXB) ? IST : DXB) : DEL];
      else p.pts = this.detour(p.route, dest, p);
    }
  }
  detour(route, dest, p) {
    let alt = via[route === 'iran' ? 'altSouth' : 'altNorth'];
    if (dist(...dest, ...IST) < 120) alt = [...alt].reverse();
    let i = 0, best = 1e9; alt.forEach((q, j) => { const d = dist(p.lat, p.lon, ...q); if (d < best) { best = d; i = j; } });
    return alt.slice(Math.min(i + 1, alt.length - 1));
  }
  step(min) {
    this.t += min * MIN;
    if (!this.closed && this.t >= this.closedAt) this.close();
    for (const [name, w, alt] of ROUTES) if (this.rnd() < w * min / 24) this.spawn(this.closed && alt ? alt : name, name);
    for (const p of this.planes) {
      p.gs2 = p.alt < 10000 ? 280 : p.gs; let go = p.gs2 * min / 60;
      while (go > 0 && p.pts.length) {
        const q = p.pts[0], d = dist(p.lat, p.lon, ...q); p.trk = bearing(p.lat, p.lon, ...q);
        if (d <= go) { [p.lat, p.lon] = q; p.pts.shift(); go -= d; } else { [p.lat, p.lon] = project(p.lat, p.lon, p.trk, go); go = 0; }
      }
      const left = p.pts.length === 1 ? dist(p.lat, p.lon, ...p.pts[0]) : 999, target = left < 110 ? Math.max(2000, left * 300) : p.cruise;
      p.vr = Math.max(-1800, Math.min(2200, (target - p.alt) / min)); p.alt = Math.round(p.alt + p.vr * min);
      p.ghost = inZone(this.iran, p.lat, p.lon); p.t = this.t;
      const near = this.closed && dist(p.lat, p.lon, 33.8, 44.2) < 210; p.nacp = near && parseInt(p.hex, 16) % 5 < 3 ? 4 : 9; p.nic = p.nacp < 8 ? 0 : 8;
      if (this.t >= this.start - 90 * MIN) { const tr = (this.trails[p.hex] ??= []); tr.push([this.t, p.lat, p.lon, p.alt, p.trk]); if (tr.length > 180) tr.shift(); }
    }
    const gone = this.planes.filter(p => !p.pts.length); for (const p of gone) delete this.trails[p.hex];
    this.planes = this.planes.filter(p => p.pts.length);
    if (this.lastRun && this.t - this.lastRun >= 10 * MIN) {
      this.lastRun = this.t; const m = measure(this.planes, this.zones);
      this.runs.push([this.t, m.z, m.total]); this.grid.recent = [...this.grid.recent, { t: this.t, c: m.cells }].slice(-6);
    }
  }
  get done() { return this.t >= this.start + 360 * MIN; }
}
