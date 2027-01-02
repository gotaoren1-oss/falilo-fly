// מפה בלי כרטיס גרפי: מציירת באותן שכבות ובאותן פקודות של המפה הרגילה, על קנבס רגיל.
// נכנסת לפעולה רק כשהדפדפן חוסם WebGL, ולכן שאר האתר לא צריך לדעת מי מצייר.
const mx = lng => (lng + 180) / 360, my = lat => .5 - Math.log(Math.tan(Math.PI / 4 + Math.min(85.05, Math.max(-85.05, lat)) * Math.PI / 360)) / (2 * Math.PI);
const lngOf = x => x * 360 - 180, latOf = y => 360 / Math.PI * Math.atan(Math.exp((.5 - y) * 2 * Math.PI)) - 90;
const isNum = v => typeof v === 'number';
/** הופך ביטוי סגנון לפונקציה (c: z זום, p מאפיינים, s מצב). רק הפעולות שהאתר משתמש בהן */
export function compile(e) {
  if (!Array.isArray(e)) return () => e; const [op, ...a] = e;
  if (typeof op !== 'string') return () => e;
  const f = a.map(compile), ease = (t, x, b) => (b === 1 ? t / x : (b ** t - 1) / (b ** x - 1));
  switch (op) {
    case 'literal': return () => a[0];
    case 'get': return c => c.p[a[0]];
    case 'has': return c => c.p[a[0]] !== undefined;
    case 'feature-state': return c => c.s?.[a[0]];
    case 'zoom': return c => c.z;
    case 'geometry-type': return c => c.g;
    case 'coalesce': return c => { for (const q of f) { const v = q(c); if (v !== undefined && v !== null) return v; } };
    case '==': return c => f[0](c) === f[1](c); case '!=': return c => f[0](c) !== f[1](c); case '>': return c => f[0](c) > f[1](c); case '<': return c => f[0](c) < f[1](c);
    case 'all': return c => f.every(q => q(c)); case 'any': return c => f.some(q => q(c)); case '!': return c => !f[0](c);
    case '*': return c => f.reduce((s, q) => s * q(c), 1); case '+': return c => f.reduce((s, q) => s + q(c), 0);
    case '-': return c => (f.length === 1 ? -f[0](c) : f[0](c) - f[1](c)); case '/': return c => f[0](c) / f[1](c);
    case 'concat': return c => f.map(q => q(c) ?? '').join('');
    case 'case': return c => { let i = 0; for (; i + 1 < f.length; i += 2) if (f[i](c)) return f[i + 1](c); return f[i](c); };
    case 'match': return c => { const v = f[0](c); let i = 1; for (; i + 1 < f.length; i += 2) if (Array.isArray(a[i]) ? a[i].includes(v) : a[i] === v) return f[i + 1](c); return f[i](c); };
    case 'step': return c => { const v = f[0](c); let r = f[1](c); for (let i = 2; i < f.length; i += 2) if (v >= a[i]) r = f[i + 1](c); return r; };
    case 'interpolate': { const base = a[0][0] === 'exponential' ? a[0][1] : 1, st = []; for (let i = 2; i < a.length; i += 2) st.push([a[i], f[i + 1]]);
      return c => { const v = f[1](c); if (v <= st[0][0]) return st[0][1](c); for (let i = 1; i < st.length; i++) if (v <= st[i][0]) { const [x0, y0] = st[i - 1], [x1, y1] = st[i], A = y0(c), B = y1(c); return A + (B - A) * ease(v - x0, x1 - x0, base); } return st.at(-1)[1](c); }; }
    default: return () => undefined; // כולל מערכים רגילים כמו שמות גופנים
  }
}
const CITIES = [['ירושלים', 31.78, 35.22, 1], ['תל אביב', 32.08, 34.78, 1], ['חיפה', 32.8, 34.99, 2], ['באר שבע', 31.25, 34.79, 2], ['אילת', 29.56, 34.95, 2], ['ביירות', 33.89, 35.5, 1], ['דמשק', 33.51, 36.29, 1], ['חאלב', 36.2, 37.13, 2], ['עמאן', 31.95, 35.93, 1], ['קהיר', 30.04, 31.24, 1], ['אלכסנדריה', 31.2, 29.92, 2], ['בגדד', 33.31, 44.37, 1], ['בצרה', 30.51, 47.78, 2], ['טהראן', 35.69, 51.39, 1], ['אספהאן', 32.65, 51.67, 2], ['תבריז', 38.08, 46.29, 2], ['ריאד', 24.71, 46.68, 1], ['ג׳דה', 21.49, 39.19, 2], ['דוחא', 25.29, 51.53, 1], ['דובאי', 25.2, 55.27, 1], ['כווית', 29.38, 47.99, 2], ['מסקט', 23.59, 58.41, 2], ['צנעא', 15.37, 44.19, 2], ['ניקוסיה', 35.17, 33.36, 2], ['איסטנבול', 41.01, 28.98, 1], ['אנקרה', 39.93, 32.86, 2], ['אתונה', 37.98, 23.73, 1], ['רומא', 41.9, 12.5, 1], ['פריז', 48.86, 2.35, 1], ['לונדון', 51.51, -.13, 1], ['ברלין', 52.52, 13.4, 1], ['פרנקפורט', 50.11, 8.68, 2], ['מדריד', 40.42, -3.7, 1], ['וינה', 48.21, 16.37, 2], ['ורשה', 52.23, 21.01, 1], ['קייב', 50.45, 30.52, 1], ['מוסקבה', 55.76, 37.62, 1], ['בוקרשט', 44.43, 26.1, 2], ['סטוקהולם', 59.33, 18.07, 1], ['ניו יורק', 40.71, -74.01, 1], ['וושינגטון', 38.91, -77.04, 1], ['שיקגו', 41.88, -87.63, 1], ['מיאמי', 25.76, -80.19, 2], ['לוס אנג׳לס', 34.05, -118.24, 1], ['טורונטו', 43.65, -79.38, 2], ['מקסיקו סיטי', 19.43, -99.13, 1], ['סאו פאולו', -23.55, -46.63, 1], ['בואנוס איירס', -34.6, -58.38, 1], ['לאגוס', 6.52, 3.38, 1], ['ניירובי', -1.29, 36.82, 1], ['אדיס אבבה', 9.03, 38.74, 2], ['יוהנסבורג', -26.2, 28.05, 1], ['מומבאי', 19.08, 72.88, 1], ['דלהי', 28.61, 77.21, 1], ['קראצ׳י', 24.86, 67.01, 2], ['בנגקוק', 13.76, 100.5, 1], ['סינגפור', 1.35, 103.82, 1], ['הונג קונג', 22.32, 114.17, 1], ['בייג׳ינג', 39.9, 116.41, 1], ['שנגחאי', 31.23, 121.47, 2], ['סיאול', 37.57, 126.98, 1], ['טוקיו', 35.68, 139.69, 1], ['סידני', -33.87, 151.21, 1]];
const FONT = 'px "IBM Plex Sans Hebrew", "Segoe UI", Arial, sans-serif';

/** רצף נקודות שלא קופץ מצד לצד בקו התאריך */
export const unwrapLine = l => { let p = null; return l.map(([x, y]) => { if (p !== null) x += Math.round((p - x) / 360) * 360; p = x; return [x, y]; }); };
/** קובץ היבשות שומר כל גבול פעם אחת, ולכן אין קווים כפולים. מחזיר שטחים וקווים במסגרת [0..1] */
export function decodeLand(t) {
  const arcs = t.arcs.map(a => { let x = 0, y = 0; return a.map(([dx, dy]) => { x += dx; y += dy; return [x * t.scale[0] + t.translate[0], y * t.scale[1] + t.translate[1]]; }); });
  return { arcs: arcs.map(unwrapLine), areas: t.land.map(c => c.map(ring => unwrapLine(ring.flatMap((i, n) => { const a = i < 0 ? [...arcs[~i]].reverse() : arcs[i]; return n ? a.slice(1) : a; })))) };
}
const bounds = rings => { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const r of rings) for (const q of r) { const x = mx(q[0]), y = my(q[1]); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return { x0, x1, y0, y1 }; };
const pathOf = (rings, close) => { const p = new Path2D(); for (const r of rings) { r.forEach((q, n) => (n ? p.lineTo(mx(q[0]), my(q[1])) : p.moveTo(mx(q[0]), my(q[1])))); if (close) p.closePath(); } return p; };
/** הטבעת הגדולה של מדינה, מיושרת סביב קו התאריך: שם נכתב השם שלה */
function labelOf(b) {
  let best = null, top = -1; for (const r of b.rings) { let A = 0, sx = 0, sy = 0, x0 = 1e9, x1 = -1e9, pr = null, pl = null; for (const q of r) { let lo = q[0]; if (pl !== null) lo += Math.round((pl - lo) / 360) * 360; pl = lo; const x = mx(lo), y = my(q[1]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); if (pr) { const c = pr[0] * y - x * pr[1]; A += c; sx += (pr[0] + x) * c; sy += (pr[1] + y) * c; } pr = [x, y]; } if (Math.abs(A) > top && A) { top = Math.abs(A); best = { cx: sx / (3 * A), cy: sy / (3 * A), lx0: x0, lx1: x1 }; } } return best && { name: b.name, area: top, ...best };
}
export function flatMap(el, { center, zoom, minZoom, borders, shapes, labels }) {
  const MAX = 11; let low = minZoom, cx = mx(center[0]), cy = my(center[1]), z = zoom, W = 1, H = 1, R = 1;
  const cv = document.createElement('canvas'), g = cv.getContext('2d'), base = document.createElement('canvas'), bg = base.getContext('2d'); let land = [], tags = [], baseKey = '';
  el.classList.add('maplibregl-map'); cv.className = 'maplibregl-canvas flat'; cv.tabIndex = 0; cv.setAttribute('role', 'region'); cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab'; el.append(cv);
  const sources = {}, images = {}, order = ['water', 'city', 'town', 'country'].map(id => ({ id, type: 'anchor', layout: {}, paint: {}, fn: {} })), states = {}, hs = [];
  const layer = id => order.find(l => l.id === id), scale = () => 512 * 2 ** z, on = (e, l, f) => { hs.push(typeof l === 'function' ? { e, f: l } : { e, l, f }); return map; };
  const fire = (e, data = {}) => { for (const h of [...hs]) if (h.e === e && !h.l) h.f(data); };
  function clamp() { z = Math.min(MAX, Math.max(low, z)); const h = H / scale(); cy = h >= 1 ? .5 : Math.min(1 - h / 2, Math.max(h / 2, cy)); cx = ((cx % 1) + 1) % 1; }

  /* ---------- ציור ---------- */
  let due = 0, cost = 0, last = 0;
  const later = () => { if (due) return; due = 1; const wait = Math.max(0, last + cost * 2 - performance.now()); setTimeout(() => requestAnimationFrame(() => { due = 0; paint(); }), wait); };
  const now = () => { due = 0; paint(); };
  function size() { const w = el.clientWidth || innerWidth, h = el.clientHeight || innerHeight, r = Math.min(devicePixelRatio || 1, 1.5); if (w === W && h === H && r === R) return; W = w; H = h; R = r; cv.width = base.width = Math.round(W * R); cv.height = base.height = Math.round(H * R); baseKey = ''; }
  /** לכל עותק של העולם שנראה במסך */
  const copies = (a, b) => { const k = scale(), l = cx - W / 2 / k, r = cx + W / 2 / k, out = []; for (let i = Math.ceil(l - b); i <= Math.floor(r - a); i++) out.push(i); return out; };
  const px = x => (x - cx) * scale() + W / 2, py = y => (y - cy) * scale() + H / 2;
  function paintBase() {
    const key = [cx, cy, z, W, H, land.length].join(); if (key === baseKey) return; baseKey = key; const k = scale();
    bg.setTransform(R, 0, 0, R, 0, 0); bg.fillStyle = '#07121f'; bg.fillRect(0, 0, W, H); bg.fillStyle = '#1f3447'; bg.strokeStyle = '#87a3bd'; bg.lineJoin = 'round'; bg.lineWidth = (z < 4 ? .8 : 1.3) / k;
    for (const what of ['fill', 'stroke']) for (const c of land) { if (c.what !== what || py(c.y1) < 0 || py(c.y0) > H) continue; for (const i of copies(c.x0, c.x1)) { bg.setTransform(R * k, 0, 0, R * k, R * px(i), R * py(0)); what === 'fill' ? bg.fill(c.path, 'evenodd') : bg.stroke(c.path); } }
  }
  let boxes = [];
  const free = (x0, y0, x1, y1) => { for (const b of boxes) if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return false; boxes.push([x0, y0, x1, y1]); return true; };
  function word(s, x, y, px_, color, halo = '#07121f', hw = 1.6, force) { g.font = px_ + FONT; const w = g.measureText(s).width / 2; if (!force && !free(x - w, y - px_ / 2, x + w, y + px_ / 2)) return false; g.strokeStyle = halo; g.lineWidth = hw * 2; g.strokeText(s, x, y); g.fillStyle = color; g.fillText(s, x, y); return true; }
  function names() {
    const c = { z, p: {} }, s = +(layer('country').fn['text-size']?.(c) ?? 14), t = +(layer('city').fn['text-size']?.(c) ?? 12);
    if (z < 8) for (const q of tags) { const wide = (q.lx1 - q.lx0) * scale(); if (wide < (z < 3 ? 46 : 26)) continue; for (const i of copies(q.cx, q.cx)) { const x = px(q.cx + i), y = py(q.cy); if (y > 0 && y < H) word(q.name, x, y, s, '#e4ecea'); } }
    if (z >= 4.2) for (const [n, la, lo, r] of CITIES) { if (r > 1 && z < 5.8) continue; for (const i of copies(mx(lo), mx(lo))) { const x = px(mx(lo) + i), y = py(my(la)); if (y > 0 && y < H && word(n, x, y - 9, t, '#b3c4c6')) { g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill(); } } }
  }
  const shownAt = l => l.layout.visibility !== 'none' && !(l.minzoom > z) && !(l.maxzoom <= z);
  const trace = (pts, i, close) => { g.beginPath(); for (const ring of pts) { ring.forEach((q, n) => (n ? g.lineTo(px(q[0] + i), py(q[1])) : g.moveTo(px(q[0] + i), py(q[1])))); if (close) g.closePath(); } };
  function paintLayer(l) {
    if (!shownAt(l)) return; if (l.type === 'anchor') { if (l.id === 'country') names(); return; } if (l.id.startsWith('fb-')) return;
    const src = sources[l.source]; if (!src) return; if (l.type === 'raster') { if (src.im) { g.globalAlpha = l.paint['raster-opacity'] ?? 1; const [a, b, c, d] = src.box; for (const i of copies(a, c)) g.drawImage(src.im, px(a + i), py(b), (c - a) * scale(), (d - b) * scale()); g.globalAlpha = 1; } return; } const F = l.fn, c = { z }, val = (k, d) => { const v = F[k]?.(c); return v === undefined || v === null ? d : v; }; let list = src.list;
    if (F['symbol-sort-key'] || F['circle-sort-key']) { const key = F['symbol-sort-key'] || F['circle-sort-key']; list = list.map(f => { c.p = f.p; return [key(c), f]; }).sort((a, b) => a[0] - b[0]).map(q => q[1]); }
    for (const f of list) {
      c.p = f.p; c.g = f.type; c.s = states[l.source]?.[f.id]; if (F.filter && !F.filter(c)) continue; if (py(f.y1) < -60 || py(f.y0) > H + 60) continue;
      for (const i of copies(f.x0 - 40 / scale(), f.x1 + 40 / scale())) {
        if (l.type === 'fill') { const o = val('fill-opacity', 1); if (!o) continue; g.globalAlpha = o; g.fillStyle = val('fill-color', '#000'); trace(f.lines, i, true); g.fill('evenodd'); }
        else if (l.type === 'line') { const o = val('line-opacity', 1); if (!o) continue; const w = val('line-width', 1), d = l.paint['line-dasharray']; g.globalAlpha = o; g.strokeStyle = val('line-color', '#000'); g.lineWidth = w; g.lineCap = l.layout['line-cap'] || 'butt'; g.lineJoin = 'round'; g.setLineDash(Array.isArray(d) ? d.map(q => q * w) : []); trace(f.lines, i, f.poly); g.stroke(); g.setLineDash([]); }
        else { const x = px(f.x0 + i), y = py(f.y0); if (y < -40 || y > H + 40) continue;
          if (l.type === 'circle') { const r = val('circle-radius', 5), o = val('circle-opacity', 1), sw = val('circle-stroke-width', 0); g.beginPath(); g.arc(x, y, r, 0, 6.2832); if (o) { g.globalAlpha = o; g.fillStyle = val('circle-color', '#000'); g.fill(); } if (sw) { g.globalAlpha = val('circle-stroke-opacity', 1); g.strokeStyle = val('circle-stroke-color', '#000'); g.lineWidth = sw; g.stroke(); } }
          else { const img = images[val('icon-image')], t = val('text-field'); let ok = true;
            if (img) { const s = val('icon-size', 1), w = img.w * s, h = img.h * s, off = val('icon-offset') || [0, 0]; ok = val('icon-allow-overlap', false) || free(x - w / 2, y - h / 2, x + w / 2, y + h / 2); if (ok) { g.globalAlpha = val('icon-opacity', 1); g.save(); g.translate(x, y); g.rotate(val('icon-rotate', 0) * Math.PI / 180); g.drawImage(img.cv, -w / 2 + off[0] * s, -h / 2 + off[1] * s, w, h); g.restore(); } }
            if (t && ok) { const s = val('text-size', 12), off = l.layout['text-offset'] || [0, 0]; g.globalAlpha = val('text-opacity', 1); word(String(t), x, y + off[1] * s + (l.layout['text-anchor'] === 'top' ? s / 2 : 0), s, val('text-color', '#fff'), '#07121f', val('text-halo-width', 1.5), val('text-allow-overlap', false)); } } }
      }
    }
    g.globalAlpha = 1;
  }
  function paint() { const t = performance.now(); size(); clamp(); paintBase(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(base, 0, 0); g.setTransform(R, 0, 0, R, 0, 0); g.textAlign = 'center'; g.textBaseline = 'middle'; boxes = []; for (const l of order) paintLayer(l); last = performance.now(); cost = last - t; api.cost = cost; }

  /* ---------- נתונים ---------- */
  function prep(data) {
    const out = []; (data.features || []).forEach((f, n) => { const q = f.geometry; if (!q) return; const P = ([a, b]) => [mx(a), my(b)], t = q.type, poly = /Polygon/.test(t), lines = t === 'Point' ? [[P(q.coordinates)]] : t === 'LineString' ? [q.coordinates.map(P)] : t === 'Polygon' || t === 'MultiLineString' ? q.coordinates.map(r => r.map(P)) : q.coordinates.flatMap(p => p.map(r => r.map(P)));
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const r of lines) for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } out.push({ id: f.id ?? n, p: f.properties || {}, raw: f, type: t.replace('Multi', ''), poly, lines, x0, x1, y0, y1 }); }); return out;
  }
  /* ---------- מה נמצא תחת הסמן ---------- */
  const seg = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); };
  function query(at, { layers } = {}) {
    const isBox = Array.isArray(at) && Array.isArray(at[0]), x = isBox ? (at[0][0] + at[1][0]) / 2 : at?.x ?? W / 2, y = isBox ? (at[0][1] + at[1][1]) / 2 : at?.y ?? H / 2, r = isBox ? Math.abs(at[1][0] - at[0][0]) / 2 : at ? 1 : 1e5, out = [];
    for (const l of [...order].reverse()) { if (layers && !layers.includes(l.id) || !shownAt(l) || !sources[l.source]) continue; const c = { z }; for (const f of sources[l.source].list) { c.p = f.p; if (l.fn.filter && !l.fn.filter(c)) continue; let d = Infinity;
      for (const i of copies(f.x0 - r / scale(), f.x1 + r / scale())) { if (f.type === 'Point') { const a = px(f.x0 + i), b = py(f.y0); d = Math.min(d, Math.max(0, Math.hypot(a - x, b - y) - (l.type === 'circle' ? l.fn['circle-radius']?.(c) || 0 : 6))); } else if (f.poly) { let io = false; for (const ring of f.lines) for (let n = 0, m = ring.length - 1; n < ring.length; m = n++) { const ax = px(ring[n][0] + i), ay = py(ring[n][1]), bx = px(ring[m][0] + i), by = py(ring[m][1]); if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) io = !io; } if (io) d = 0; } else for (const ln of f.lines) for (let n = 1; n < ln.length; n++) d = Math.min(d, seg(x, y, [px(ln[n - 1][0] + i), py(ln[n - 1][1])], [px(ln[n][0] + i), py(ln[n][1])])); }
      if (d <= r) out.push([d, { ...f.raw, layer: { id: l.id }, properties: f.p }]); } }
    return out.sort((a, b) => a[0] - b[0]).map(q => q[1]);
  }

  /* ---------- תנועה ---------- */
  let anim = 0; const stop = () => { if (anim) { cancelAnimationFrame(anim); anim = 0; } };
  const moved = () => { later(); fire('move'); };
  function zoomAt(nz, x, y) { nz = Math.min(MAX, Math.max(low, nz)); const k = scale(), wx = cx + (x - W / 2) / k, wy = cy + (y - H / 2) / k; z = nz; const n = scale(); cx = wx - (x - W / 2) / n; cy = wy - (y - H / 2) / n; clamp(); moved(); }
  function target(o) { const nz = Math.min(MAX, Math.max(low, o.zoom ?? z)), q = o.center, k = 512 * 2 ** nz, p = o.padding && typeof o.padding === 'object' ? o.padding : {}; let x = cx, y = cy; if (q) { x = mx(Array.isArray(q) ? q[0] : q.lng) - ((p.left || 0) - (p.right || 0)) / 2 / k; y = my(Array.isArray(q) ? q[1] : q.lat) - ((p.top || 0) - (p.bottom || 0)) / 2 / k; } return { x, y, z: nz }; }
  function jump(o) { stop(); size(); ({ x: cx, y: cy, z } = target(o)); clamp(); moved(); fire('moveend'); return map; }
  function ease(o) { const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, ms = o.duration ?? 500; if (calm || ms < 20 || document.hidden) return jump(o); stop(); size(); const a = { x: cx, y: cy, z }, b = target(o), t0 = performance.now(), E = o.easing || (t => t * (2 - t)); let dx = b.x - a.x; dx -= Math.round(dx); const tick = t => { const k = E(Math.min(1, Math.max(0, (t - t0) / ms))); cx = a.x + dx * k; cy = a.y + (b.y - a.y) * k; z = a.z + (b.z - a.z) * k; clamp(); moved(); if (t - t0 < ms) anim = requestAnimationFrame(tick); else { anim = 0; fire('moveend'); } }; anim = requestAnimationFrame(tick); return map; }
  function fit(b, o = {}) { const q = Array.isArray(b[0]) ? [...b[0], ...b[1]] : b, p = isNum(o.padding) ? { top: o.padding, bottom: o.padding, left: o.padding, right: o.padding } : { top: 0, bottom: 0, left: 0, right: 0, ...o.padding }, x0 = mx(q[0]), x1 = mx(q[2]), y0 = my(q[3]), y1 = my(q[1]); size(); const w = Math.max(40, W - p.left - p.right), h = Math.max(40, H - p.top - p.bottom), nz = Math.min(o.maxZoom ?? MAX, Math.log2(Math.min(w / (x1 - x0 || 1e-6), h / (y1 - y0 || 1e-6)) / 512)); return ease({ center: [lngOf((x0 + x1) / 2), latOf((y0 + y1) / 2)], zoom: nz, padding: p, duration: o.duration }); }
  const pts = new Map(); let drag = null, pinch = null, settle = 0; const at = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.x, y: e.clientY - r.y }; }, ended = () => { clearTimeout(settle); settle = setTimeout(() => fire('moveend'), 180); };
  cv.addEventListener('pointerdown', e => { if (e.button > 0) return; stop(); cv.setPointerCapture?.(e.pointerId); pts.set(e.pointerId, at(e)); if (pts.size === 1) drag = { ...at(e), sx: at(e).x, sy: at(e).y, on: false }; else { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z }; if (drag) drag.on = true; fire('dragstart'); } });
  cv.addEventListener('pointermove', e => { const p = at(e); if (!pts.has(e.pointerId)) return hover(p); pts.set(e.pointerId, p);
    if (pts.size > 1 && pinch) { const [a, b] = [...pts.values()]; return zoomAt(pinch.z + Math.log2(Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(10, pinch.d)), (a.x + b.x) / 2, (a.y + b.y) / 2); }
    if (!drag) return; if (!drag.on) { if (Math.hypot(p.x - drag.sx, p.y - drag.sy) < (e.pointerType === 'mouse' ? 3 : 8)) return; drag.on = true; cv.style.cursor = 'grabbing'; fire('dragstart'); } cx -= (p.x - drag.x) / scale(); cy -= (p.y - drag.y) / scale(); drag.x = p.x; drag.y = p.y; clamp(); moved(); });
  const up = e => { if (!pts.delete(e.pointerId)) return; const d = drag; if (pts.size) { const [a] = pts.values(); pinch = null; drag = { ...a, sx: a.x, sy: a.y, on: true }; return; } drag = pinch = null; cv.style.cursor = 'grab'; if (d && !d.on && e.type === 'pointerup') fire('click', { point: at(e), lngLat: map.unproject(at(e)) }); else ended(); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); stop(); const p = at(e), d = e.deltaY * (e.deltaMode === 1 ? 16 : 1); zoomAt(z - Math.max(-1, Math.min(1, d / (e.ctrlKey ? 80 : 320))), p.x, p.y); ended(); }, { passive: false });
  const step = (d, p) => { const k = 2 ** d, x = p ? p.x : W / 2, y = p ? p.y : H / 2, s = scale(), q = { lng: lngOf(cx + (x - W / 2) * (1 - 1 / k) / s), lat: latOf(cy + (y - H / 2) * (1 - 1 / k) / s) }; ease({ center: q, zoom: z + d, duration: 220 }); };
  cv.addEventListener('dblclick', e => step(1, at(e)));
  cv.addEventListener('keydown', e => { const m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (m) { fire('dragstart'); ease({ center: { lng: lngOf(cx + m[0] * 120 / scale()), lat: latOf(cy + m[1] * 120 / scale()) }, duration: 160 }); } else if (e.key === '+' || e.key === '=') step(1); else if (e.key === '-') step(-1); else return; e.preventDefault(); });
  let over = new Set(), hoverAt = 0; function hover(p) { const t = Date.now(); if (t - hoverAt < 80) return; hoverAt = t; for (const l of new Set(hs.filter(h => h.l).map(h => h.l))) { const hit = query([[p.x - 4, p.y - 4], [p.x + 4, p.y + 4]], { layers: [l] }).length > 0, was = over.has(l); if (hit) { over.add(l); hs.filter(h => h.l === l && h.e === 'mousemove').forEach(h => h.f({ point: p })); } else if (was) { over.delete(l); hs.filter(h => h.l === l && h.e === 'mouseleave').forEach(h => h.f({})); } } if (!over.size && !drag) cv.style.cursor = 'grab'; }
  if (window.ResizeObserver) new ResizeObserver(() => later()).observe(el); else addEventListener('resize', later);

  /* ---------- כפתורים ומקורות ---------- */
  const ctl = document.createElement('div'); ctl.className = 'maplibregl-ctrl-bottom-left'; ctl.innerHTML = `<div class="maplibregl-ctrl maplibregl-ctrl-group"><button type="button" class="maplibregl-ctrl-zoom-in" title="${labels.zoomIn}" aria-label="${labels.zoomIn}"><span class="maplibregl-ctrl-icon" aria-hidden="true"></span></button><button type="button" class="maplibregl-ctrl-zoom-out" title="${labels.zoomOut}" aria-label="${labels.zoomOut}"><span class="maplibregl-ctrl-icon" aria-hidden="true"></span></button></div><div class="maplibregl-ctrl maplibregl-ctrl-attrib"><div class="maplibregl-ctrl-attrib-inner">${labels.credit}</div></div>`; el.append(ctl);
  const [bi, bo] = ctl.querySelectorAll('button'); bi.onclick = () => step(1); bo.onclick = () => step(-1); const edge = () => { bi.disabled = z >= MAX - .01; bo.disabled = z <= low + .01; }; hs.push({ e: 'move', f: edge });

  const setFn = (l, k, v) => { if (v === undefined) delete l.fn[k]; else l.fn[k] = compile(v); };
  const api = { cost: 0 }, map = {
    flat: api, loaded: () => land.length > 0, on, once: (e, f) => { if (e === 'style.load') return void setTimeout(f); const h = { e, f: d => { hs.splice(hs.indexOf(h), 1); f(d); } }; hs.push(h); },
    addSource: (id, o) => { if (o.type === 'image') { const s = sources[id] = { list: [], updateImage({ url, coordinates: c }) { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => { s.im = im; s.box = [mx(c[0][0]), my(c[0][1]), mx(c[2][0]), my(c[2][1])]; later(); }; im.src = url; } }; s.updateImage(o); return; } sources[id] = { list: prep(o.data), setData(d) { this.list = prep(d); later(); } }; }, getSource: id => sources[id], getLayer: id => layer(id),
    addLayer(d, before) { const l = { ...d, layout: { ...d.layout }, paint: { ...d.paint }, fn: {} }; for (const q of [l.layout, l.paint]) for (const k in q) setFn(l, k, q[k]); if (d.filter) setFn(l, 'filter', d.filter); const i = before ? order.findIndex(q => q.id === before) : -1; i < 0 ? order.push(l) : order.splice(i, 0, l); later(); },
    setLayoutProperty(id, k, v) { const l = layer(id); if (l) { l.layout[k] = v; setFn(l, k, v); later(); } }, setPaintProperty(id, k, v) { const l = layer(id); if (l) { l.paint[k] = v; setFn(l, k, v); later(); } },
    setFeatureState({ source, id }, s) { const m = (states[source] ??= {}); m[id] = { ...m[id], ...s }; later(); },
    addImage(id, d, o = {}) { const c = document.createElement('canvas'); c.width = d.width; c.height = d.height; c.getContext('2d').putImageData(d, 0, 0); images[id] = { cv: c, w: d.width / (o.pixelRatio || 1), h: d.height / (o.pixelRatio || 1) }; }, hasImage: id => !!images[id],
    getCanvas: () => cv, getZoom: () => z, getCenter: () => ({ lng: lngOf(cx), lat: latOf(cy), toString: () => `${cx},${cy}` }), setZoom: v => jump({ zoom: v }), setMinZoom: v => { low = v; clamp(); later(); }, getMinZoom: () => low, getMaxZoom: () => MAX, getPitch: () => 0, getBearing: () => 0, isZooming: () => !!pinch, setPadding() {}, resize: now, addControl() {}, touchZoomRotate: { disableRotation() {} },
    jumpTo: jump, easeTo: ease, flyTo: ease, fitBounds: fit, zoomIn: () => step(1), zoomOut: () => step(-1),
    getBounds: () => { size(); const k = scale(), w = W / 2 / k, h = H / 2 / k; return { getWest: () => lngOf(cx - w), getEast: () => lngOf(cx + w), getNorth: () => latOf(Math.max(0, cy - h)), getSouth: () => latOf(Math.min(1, cy + h)) }; },
    project: q => { const x = mx(Array.isArray(q) ? q[0] : q.lng); return { x: px(x - Math.round(x - cx)), y: py(my(Array.isArray(q) ? q[1] : q.lat)) }; }, unproject: p => ({ lng: lngOf(cx + (p.x - W / 2) / scale()), lat: latOf(cy + (p.y - H / 2) / scale()) }), queryRenderedFeatures: (a, o) => (a?.layers ? query(null, a) : query(a, o)),
  };
  size(); clamp(); edge(); later();
  shapes.then(t => { const d = decodeLand(t), cut = a => a.every(q => Math.abs(Math.abs(q[0]) - 180) < .01); land = [...d.areas.map(c => ({ what: 'fill', path: pathOf(c, true), ...bounds(c) })), ...d.arcs.filter(a => !cut(a)).map(a => ({ what: 'stroke', path: pathOf([a]), ...bounds([a]) }))]; later(); }).catch(() => {});
  borders.then(list => { tags = list.map(labelOf).filter(Boolean).sort((a, b) => b.area - a.area); later(); }).catch(() => {});
  return map;
}
