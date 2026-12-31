// גאומטריה כדורית. מרחקים במיילים ימיים (nm), זוויות במעלות.
const R = 3440.065, D = Math.PI / 180;
export const dist = (a, b, c, d) => {
  const x = Math.sin((c - a) * D / 2), y = Math.sin((d - b) * D / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x * x + Math.cos(a * D) * Math.cos(c * D) * y * y)));
};
export const bearing = (a, b, c, d) => {
  const y = Math.sin((d - b) * D) * Math.cos(c * D);
  const x = Math.cos(a * D) * Math.sin(c * D) - Math.sin(a * D) * Math.cos(c * D) * Math.cos((d - b) * D);
  return (Math.atan2(y, x) / D + 360) % 360;
};
export const project = (lat, lon, brg, nm) => {
  const s = nm / R, p = lat * D, t = brg * D;
  const q = Math.asin(Math.sin(p) * Math.cos(s) + Math.cos(p) * Math.sin(s) * Math.cos(t));
  const l = lon * D + Math.atan2(Math.sin(t) * Math.sin(s) * Math.cos(p), Math.cos(s) - Math.sin(p) * Math.sin(q));
  return [q / D, ((l / D + 540) % 360) - 180];
};
export const angDiff = (a, b) => ((b - a + 540) % 360) - 180;
/** מסלול מעגל גדול כרשימת [lon,lat] */
export const greatCircle = (a, b, c, d, n = 64) => {
  const total = dist(a, b, c, d), out = [];
  let la = a, lo = b;
  for (let i = 0; i <= n; i++) {
    out.push([lo, la]);
    if (i < n) [la, lo] = project(la, lo, bearing(la, lo, c, d), total / n);
  }
  return out;
};
/** מרחק צד מהקו הישר בין a ל-b */
export const crossTrack = (p, a, b) =>
  Math.abs(Math.asin(Math.sin(dist(a[0], a[1], p[0], p[1]) / R) *
    Math.sin((bearing(a[0], a[1], p[0], p[1]) - bearing(a[0], a[1], b[0], b[1])) * D)) * R);

export function prepZones(fc) {
  return fc.features.map(f => {
    const rings = f.geometry.coordinates.map(p => p[0]);
    const bb = [180, 90, -180, -90];
    for (const r of rings) for (const [x, y] of r) {
      bb[0] = Math.min(bb[0], x); bb[1] = Math.min(bb[1], y); bb[2] = Math.max(bb[2], x); bb[3] = Math.max(bb[3], y);
    }
    return { ...f.properties, rings, bb };
  });
}
export function inZone(z, lat, lon) {
  const b = z.bb;
  if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) return false;
  for (const r of z.rings) {
    let hit = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if (yi > lat !== yj > lat && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) hit = !hit;
    }
    if (hit) return true;
  }
  return false;
}
