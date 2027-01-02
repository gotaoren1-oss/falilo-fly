import cfg from './config.js';
import { dist, greatCircle, crossTrack, project, prepZones } from './geo.js';
import { normalize, unpack, KINDS, role, ROLES, bulk, SRC_HE } from './aircraft.js';
import { gpsBad, measure, assessZones, gridDiff, inspect, compareRoutes, mergeRoutes, pastFlights, devText } from './detect.js';
import { countryRisk, LEVELS } from './risk.js';
import { heOf } from './country.js';
import { explain, isOff, axes, typical, line } from './explain.js';
import { variants, workerVersion, observe, wanted, eventText, prepGeo, countryAt, alertOptions } from '../worker/worker.js';
import { Sim } from './sim.js';
import { initMil } from './milui.js';
import { tail, pieces, fade } from './trails.js';
import { flatMap, unwrapLine } from './flat.js';
import { predict, mover, frameEvery, currentLeg, CAP, FRESH } from './motion.js';
const VERSION = workerVersion(), OPTS = alertOptions();

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/* עדכון במקום: רכיב קיים נשאר, ורק מה שהשתנה מוחלף. כך לחיצה, פוקוס וגלילה לא הולכים לאיבוד ברענון */
function morph(el, html) { if (el._html === html) return; el._html = html; const t = document.createElement('template'); t.innerHTML = html; sync(el, t.content); }
function sync(a, b) {
  const keyed = new Map(); for (const c of a.children) if (c.dataset.k) keyed.set(c.dataset.k, c);
  const want = [...b.childNodes]; want.forEach((n, i) => {
    const cur = a.childNodes[i], k = n.dataset?.k, old = k && keyed.get(k);
    if (old) { if (old !== cur) a.insertBefore(old, cur || null); one(old, n); }
    else if (cur && !k && !cur.dataset?.k && cur.nodeType === n.nodeType && cur.nodeName === n.nodeName && (cur.id || '') === (n.id || '')) one(cur, n); else a.insertBefore(n, cur || null);
  });
  while (a.childNodes.length > want.length) a.lastChild.remove();
}
function one(o, n) {
  if (o.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; return; }
  if ('keep' in o.dataset) { if (o.className !== n.className) o.className = n.className; return; } // תוכן ומצב שמנוהלים בנפרד
  for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) o.removeAttribute(name);
  for (const { name, value } of n.attributes) if (o.getAttribute(name) !== value) o.setAttribute(name, value);
  if (!('keep' in o.dataset)) sync(o, n);
}
const store = { get(k) { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const nf = n => Math.round(n).toLocaleString('en');
const hhmm = t => new Date(t).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
const ago = ms => { const m = Math.round(ms / 60e3); return m < 1 ? 'עכשיו' : m === 1 ? 'לפני דקה' : m < 90 ? `לפני ${m} דקות` : `לפני ${Math.round(m / 60)} שעות`; };

const S = { mode: 'snap', planes: new Map(), trails: {}, flags: new Map(), runs: [], grid: null, events: [], risk: null, routes: {}, cmp: { dev: new Map(), avoid: {}, via: {}, checked: 0 }, axes: [], axisSel: null, sigmets: [], bot: undefined, follow: false, trace: new Map(), saved: new Map(), snapT: 0, air: { zones: [] }, sel: null, sim: null, zones: [], err: '', liveErr: '', partial: false, route: new Map(), lastLive: 0, prevLevels: null };
const L = { axes: true, diff: false, gps: false, zones: true, trails: false, risk: false, focus: false, bases: true, cover: false, quakes: false, sats: false, fires: false, airspace: false, ships: false, alarms: false, bolts: false }; let mil = null;
const UI = { country: 1, city: 1, plane: 1, ...(() => { try { return JSON.parse(store.get('sw-ui') || '{}'); } catch { return {}; } })() };
const F = { q: '', kinds: new Set(Object.keys(KINDS)) };
const proxyUrl = () => (store.get('sw-proxy') || (LOCAL ? '/api' : cfg.proxy) || '').replace(/\/$/, '');
const dataBase = () => {
  if (LOCAL) return 'data/';
  let repo = cfg.repo;
  if (!repo && location.hostname.endsWith('.github.io')) repo = location.hostname.split('.')[0] + '/' + (location.pathname.split('/').filter(Boolean)[0] || location.hostname);
  return repo ? `https://raw.githubusercontent.com/${repo}/data/` : 'data/';
};

/* ================= מפה ================= */
// צבעי המפה. ירוק ואדום שמורים לנתיבים, כתום וכחול לזהות המטוס
const COL = { normal: '#35d07f', changed: '#ff4d4d', mil: '#ff9a1f', isr: '#4aa3ff', other: '#ffffff', more: '#ffd84d', less: '#8fa3a8', jam: '#c792ff' };
const label = ['coalesce', ['get', 'name:he'], ['get', 'name:en'], ['get', 'name']];
const text = (id, layer, filter, size, color, min, max, extra = {}) => ({ id, type: 'symbol', source: 'omt', 'source-layer': layer, filter, minzoom: min, maxzoom: max, layout: { 'text-field': label, 'text-font': ['Noto Sans Regular'], 'text-size': size, 'text-max-width': 8, ...extra }, paint: { 'text-color': color, 'text-halo-color': '#07121f', 'text-halo-width': 1.6 } });
if (window.maplibregl) maplibregl.setRTLTextPlugin(new URL('vendor/rtl-text.js', location.href).href, false).catch(() => {});
const noMap = msg => { const d = document.createElement('div'); d.id = 'nomap'; d.innerHTML = `<p>${msg}</p>`; $('#map').append(d); };
const hasGL = (() => { try { const c = document.createElement('canvas'); return !!window.maplibregl && !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } })();
// בלי WebGL עולה מפה פשוטה שלא צריכה כרטיס גרפי. מטוסים, תנועה, זום, לחיצה ושכבות עובדים גם בה
const CREDIT = '<a href="https://adsb.fi">adsb.fi</a>, <a href="https://adsb.lol">adsb.lol</a>, <a href="https://flyitalyadsb.com">FlyItalyADSB</a> (CC BY-SA 4.0)';
function simpleMap() {
  noMap('מפה פשוטה: הדפדפן חסם את הגרפיקה. סגירה מלאה ופתיחה מחדש של הדפדפן אמורות להחזיר את המפה המלאה.'); const d = $('#nomap'), x = document.createElement('button'); x.type = 'button'; x.textContent = '✕'; x.setAttribute('aria-label', 'סגירת ההודעה'); x.onclick = () => d.remove(); d.append(x);
  return flatMap($('#map'), { ...cfg.start, minZoom: minZoom(), borders: fetch('data/borders.json').then(r => r.json()), shapes: fetch('data/land.json').then(r => r.json()), labels: { zoomIn: 'הגדלת המפה', zoomOut: 'הקטנת המפה', credit: CREDIT } });
}
// טלפון או טאבלט: פחות זיכרון, כדי שהדפדפן לא יסגור את הדף
const PHONE = matchMedia('(pointer: coarse)').matches || innerWidth <= 800; if (PHONE && window.maplibregl) maplibregl.setWorkerCount?.(1);
// הזום הרחוק ביותר מראה את כל העולם במסך אחד, גם בטלפון עומד. בלי זה הספרייה חותכת את העולם כדי למלא את הגובה
const box0 = () => { const e = $('#map'); return [e.clientWidth || innerWidth, e.clientHeight || innerHeight]; }, minZoom = () => Math.max(-1.2, Math.log2(Math.min(...box0()) / 512) - .02);
function keepInside(c, zoom) {
  const z = Math.min(18, Math.max(minZoom(), zoom)), h = box0()[1] / (512 * 2 ** z), M = la => .5 - Math.log(Math.tan(Math.PI / 4 + Math.min(85, Math.max(-85, la)) * Math.PI / 360)) / (2 * Math.PI), y = h >= 1 ? .5 : Math.min(1 - h / 2, Math.max(h / 2, M(c.lat)));
  return { center: new maplibregl.LngLat(c.lng, 360 / Math.PI * Math.atan(Math.exp((.5 - y) * 2 * Math.PI)) - 90), zoom: z };
}
const map = !hasGL ? simpleMap() : new maplibregl.Map({
  container: 'map', ...cfg.start, minZoom: minZoom(), maxZoom: 18, transformConstrain: keepInside, locale: { 'NavigationControl.ZoomIn': 'הגדלת המפה', 'NavigationControl.ZoomOut': 'הקטנת המפה', 'NavigationControl.ResetBearing': 'יישור המפה לצפון. גרירה עם כפתור ימני, או שתי אצבעות, מסובבת ומטה', 'AttributionControl.ToggleAttribution': 'מקורות המפה והנתונים', 'Map.Title': 'מפת מטוסים' }, attributionControl: false, maxPitch: 65, ...(PHONE && { pixelRatio: Math.min(devicePixelRatio, 2), maxTileCacheSize: 12, maxTileCacheZoomLevels: 1, maxPitch: 55 }), fadeDuration: PHONE ? 0 : 300,
  style: {
    version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#1f3447' } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': '#07121f' } },
      { id: 'aero', type: 'fill', source: 'omt', 'source-layer': 'aeroway', minzoom: 10, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#2c4258' } },
      { id: 'streets', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 12, filter: ['in', 'class', 'secondary', 'tertiary', 'minor', 'service'], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#3d5f82', 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 12, .5, 15, 2, 18, 11] } },
      { id: 'roads', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 8, filter: ['in', 'class', 'motorway', 'trunk', 'primary'], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#4a7099', 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 8, 1, 13, 2.2, 18, 18] } },
      { id: 'houses', type: 'fill-extrusion', source: 'omt', 'source-layer': 'building', minzoom: 14.5, paint: { 'fill-extrusion-color': '#3d5a76', 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': .8 } },
      { id: 'taxi', type: 'line', source: 'omt', 'source-layer': 'aeroway', minzoom: 11, filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'class'], 'runway']], paint: { 'line-color': '#5d7486', 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 11, .6, 14, 3, 18, 22] } },
      { id: 'runway', type: 'line', source: 'omt', 'source-layer': 'aeroway', minzoom: 9, filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'runway']], paint: { 'line-color': '#9fb4bd', 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 9, 1.2, 14, 7, 18, 60] } },
      { id: 'border', type: 'line', source: 'omt', 'source-layer': 'boundary', filter: ['all', ['==', 'admin_level', 2], ['!=', 'maritime', 1]], paint: { 'line-color': '#87a3bd', 'line-width': ['interpolate', ['linear'], ['zoom'], 2, .8, 7, 1.8] } },
      text('city', 'place', ['all', ['==', 'class', 'city'], ['<=', 'rank', 6]], 12, '#b3c4c6', 4.5, 19),
      text('town', 'place', ['==', 'class', 'town'], 11, '#9db0b2', 8, 19),
      text('quarter', 'place', ['in', 'class', 'suburb', 'village', 'neighbourhood'], 11, '#9db0b2', 12, 19),
      text('street', 'transportation_name', ['has', 'name'], 11, '#a9bccb', 14, 19, { 'symbol-placement': 'line' }),
      text('airport', 'aerodrome_label', ['has', 'iata'], 12, '#ecc97e', 8, 19, { 'text-field': ['step', ['zoom'], ['get', 'iata'], 11, ['concat', label, ' ', ['get', 'iata']]], 'text-offset': [0, .8], 'text-anchor': 'top' }),
      text('country', 'place', ['==', 'class', 'country'], 13, '#e4ecea', 0, 9),
    ],
  },
});
map.getCanvas().setAttribute('aria-label', 'מפת מטוסים. חצים להזזה, פלוס ומינוס לזום. כל המטוסים מופיעים גם ברשימה');
// כשל באריחי המפה: הודעה אחת ברורה, והמטוסים ממשיכים לעבוד
map.on('error', e => { if (e.sourceId === 'omt' || /openfreemap/.test(e.error?.url || e.error?.message || '')) { if (S.mapErr) return; S.mapErr = true; S.fallback?.(true); notice(); } });
map.on('sourcedata', e => { if (e.sourceId === 'omt' && e.tile && e.isSourceLoaded && S.mapErr) { S.mapErr = false; S.fallback?.(false); notice(); } });
if (hasGL) {
  map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: CREDIT }), 'bottom-left');
  map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'bottom-left');
  // הגרפיקה נלקחה ולא חזרה תוך 8 שניות: טעינה מחדש, שעולה במפה הפשוטה אם צריך. לא יותר מפעם בדקה
  let gone = 0; map.on('webglcontextlost', () => { clearTimeout(gone); const check = () => { if (document.hidden) return void (gone = setTimeout(check, 3000)); let t = 0; try { t = +sessionStorage.getItem('sw-gl') || 0; if (Date.now() - t < 60e3) return; sessionStorage.setItem('sw-gl', Date.now()); } catch { return; } location.reload(); }; gone = setTimeout(check, 8000); }); map.on('webglcontextrestored', () => clearTimeout(gone));
}

const SHAPES = {
  airliner: 'M16 2c1.3 0 2 1.6 2 3.6V12l11 6.6v2.6L18 18v6.4l3.4 2.6v2L16 27.6 10.6 29v-2l3.4-2.6V18L3 21.2v-2.6L14 12V5.6C14 3.6 14.7 2 16 2z',
  cargo: 'M16 2c1.8 0 2.8 1.6 2.8 3.8V11l10.7 5.6v4L18.8 18.2v6l4 2.8v2.2L16 27.8l-6.800 1.400V27l4-2.800v-6L2.500 20.600v-4L13.200 11V5.800C13.200 3.600 14.200 2 16 2z',
  biz: 'M16 3c1 0 1.500 1.500 1.500 3.500V15l8.500 5v2l-8.500-2v3l4 2.500V27.500L16 26.500l-5.500 1V25.500l4-2.500v-3L6 22v-2l8.500-5V6.500C14.500 4.500 15 3 16 3z',
  light: 'M16 5c1.200 0 1.800 1 1.800 2.500V11H29v3.600l-11.200 1L17.300 23l4 1.500v2h-10.600v-2l4-1.500-.5-7.400L3 14.600V11h11.200V7.500C14.200 6 14.800 5 16 5z',
  heli: 'M7 5.600 14.300 13c.4-.6 1-1 1.700-1s1.300.4 1.700 1L25 5.600 26.400 7 18.500 15v3l7.900 7.800-1.400 1.400-7-7-.7 8h-2.600l-.7-8-7 7L5.600 25.800 13.500 18v-3L5.600 7z',
  mil: 'M16 2.500l10 24-10-5.500-10 5.500z', // צבאי שתפקידו לא ידוע: חץ פשוט, כדי לא להיראות כמו קרב
  other: 'M16 8l7 14-7-3.500L9 22z',
  // תפקידים צבאיים
  fighter: 'M16 1l1.700 7.500 2 5.500L29 22v2.500l-7.500-1 2 4.500v1.500l-4.500-1.500L16 26l-3 2-4.500 1.500V28l2-4.500-7.500 1V22l9.300-8 2-5.500z',
  lift: 'M16 2c1.700 0 2.400 1.500 2.400 3.500V10.500H21V9h2v1.500h3V9h2v1.500h2.500V14.500l-12.100 1.500v8l5 2v2.300L16 27.500l-7.400.800V26l5-2v-8L1.500 14.500V10.500H4V9h2v1.500h3V9h2v1.500h2.600V5.500C13.600 3.500 14.300 2 16 2z',
  tanker: 'M16 1c1.500 0 2.300 1.500 2.300 3.500V10l11.200 6.500v2.800l-11.200-3V21l3.700 2.500v2L17 24.500V29h1.800v2.500h-5.600V29H15v-4.500l-5 1v-2L13.700 21v-4.700l-11.200 3v-2.800L13.700 10V4.500C13.700 2.500 14.500 1 16 1z',
  isr: 'M16 1.500c1.300 0 2 1.500 2 3.500v6.500l11.500 6v2.500L21 18.500a5.500 5.500 0 0 1-3 4.300v2l3.500 2.500v2L16 28l-5.500 1.300v-2L14 24.800v-2a5.500 5.500 0 0 1-3-4.300L2.500 20v-2.500l11.500-6V5c0-2 .7-3.500 2-3.500zM16 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  drone: 'M16 4c1.400 0 2 1.300 2 3v5h13v2.300l-13 1.200V23l4.500 4.500-1.300 1.300L16 24.500l-5.200 4.300-1.300-1.300L14 23v-7.500L1 14.300V12h13V7c0-1.700.6-3 2-3z',
};
// לכל זהות: מילוי וקו מתאר. צבאי ישראלי: כחול עם מסגרת כתומה
const LOOK = { other: [COL.other, '#07121f', 2.6], mil: [COL.mil, '#07121f', 2.6], isr: [COL.isr, '#07121f', 2.6], both: [COL.isr, COL.mil, 5] };
const isIsr = p => p.country === 'ישראל', look = p => (p.kind === 'mil' ? isIsr(p) ? 'both' : 'mil' : isIsr(p) ? 'isr' : 'other');
function addIcons() {
  for (const k in SHAPES) { const cv = document.createElement('canvas'); cv.width = cv.height = 108; const g = cv.getContext('2d'); g.scale(3, 3); g.translate(2, 2); g.fillStyle = '#000'; g.fill(new Path2D(SHAPES[k])); map.addImage(k + '-shade', g.getImageData(0, 0, 108, 108), { pixelRatio: 3 }); }
  for (const k in SHAPES) for (const v in LOOK) {
    if (ROLES[k] && k !== 'heli' && (v === 'other' || v === 'isr')) continue; // תפקיד צבאי תמיד בצבע צבאי
    const [fill, edge, w] = LOOK[v], cv = document.createElement('canvas'); cv.width = cv.height = 108; const g = cv.getContext('2d'); g.scale(3, 3); g.translate(2, 2);
    const p = new Path2D(SHAPES[k]); g.lineJoin = 'round'; if (v === 'both') { g.strokeStyle = '#07121f'; g.lineWidth = 7; g.stroke(p); } g.strokeStyle = edge; g.lineWidth = w; g.stroke(p); g.fillStyle = fill; g.fill(p);
    map.addImage(k + '-' + v, g.getImageData(0, 0, 108, 108), { pixelRatio: 3 });
  }
}
function applyUI() {
  if (!alive()) return;
  const z = (a, b) => ['interpolate', ['linear'], ['zoom'], 0, a * .78, 2, a, 6, b], P = UI.plane;
  map.setLayoutProperty('country', 'text-size', z(12 * UI.country, 17 * UI.country)); map.setLayoutProperty('country', 'text-padding', UI.country > 1.3 ? 0 : 2);
  map.setLayoutProperty('city', 'text-size', 12 * UI.city); map.setLayoutProperty('town', 'text-size', 11 * UI.city);
  for (const id of ['planes', 'shade']) map.setLayoutProperty(id, 'icon-size', ['interpolate', ['linear'], ['zoom'], 0, ['*', .14 * P, ['get', 's']], 2, ['*', .3 * P, ['get', 's']], 4, ['*', .5 * P, ['get', 's']], 6, ['*', .72 * P, ['get', 's']], 10, ['*', 1.05 * P, ['get', 's']], 16, ['*', 1.7 * P, ['get', 's']]]);
  map.setLayoutProperty('plane-names', 'text-size', 11 * Math.sqrt(P));
}
const fc = (features = []) => ({ type: 'FeatureCollection', features });
// הטלפון לוקח לפעמים את הגרפיקה מהדף (נעילת מסך, אפליקציה אחרת). עד שהיא חוזרת אין למפה סגנון, וכל פנייה אליו זורקת שגיאה
const alive = () => !hasGL || !!map.style; const src = id => (alive() ? map.getSource(id) : undefined);
if (hasGL) map.on('webglcontextrestored', () => { const again = () => { for (const k in filled) filled[k] = 1; if (mil) mil.D.drawn = mil.D.hunt = ''; if (src('planes')) { applyUI(); drawLayers(); renderPlanes(); } }; setTimeout(again, 300); setTimeout(again, 2000); });
const box = (la, lo, s) => ({ type: 'Polygon', coordinates: [[[lo, la], [lo + s, la], [lo + s, la + s], [lo, la + s], [lo, la]]] });

const ready = Promise.all([new Promise(r => map.once('style.load', r)), fetch('data/zones.json').then(r => { if (!r.ok) throw 0; return r.json(); }).catch(() => { S.zoneErr = true; return { type: 'FeatureCollection', features: [] }; }), fetch('data/world.json').then(r => { if (!r.ok) throw 0; return r.json(); }).catch(() => ({ type: 'FeatureCollection', features: [] }))]).then(([, z, w]) => {
  S.zones = prepZones(z); S.zoneFC = z; addIcons();
  const turn = r => unwrapLine(r), flat = { ...w, features: w.features.map(f => ({ ...f, geometry: { ...f.geometry, coordinates: f.geometry.type === 'Polygon' ? f.geometry.coordinates.map(turn) : f.geometry.coordinates.map(p => p.map(turn)) } })) }; map.addSource('world', { type: 'geojson', data: flat }); // מדינה שחוצה את קו התאריך לא נמרחת לרוחב המפה
  S.world = w;
  // מפת גיבוי מקובץ מקומי, מוצגת רק כשהרקע המקוון לא נטען
  map.addLayer({ id: 'fb-sea', type: 'background', layout: { visibility: 'none' }, paint: { 'background-color': '#07121f' } }, 'water');
  map.addLayer({ id: 'fb-land', type: 'fill', source: 'world', layout: { visibility: 'none' }, paint: { 'fill-color': '#1f3447' } }, 'water');
  map.addLayer({ id: 'fb-line', type: 'line', source: 'world', layout: { visibility: 'none' }, paint: { 'line-color': '#87a3bd', 'line-width': 1 } }, 'city');
  S.fallback = on => ['fb-sea', 'fb-land', 'fb-line'].forEach(l => map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none')); if (S.mapErr) S.fallback(true);
  map.addLayer({ id: 'risk', type: 'fill', source: 'world', layout: { visibility: 'none' }, paint: { 'fill-color': ['match', ['coalesce', ['feature-state', 'l'], 0], 1, '#4f8f8a', 2, '#d9b860', 3, '#e08a4a', 4, '#d6455f', '#000'], 'fill-opacity': ['case', ['>', ['coalesce', ['feature-state', 'l'], 0], 0], .42, 0] } }, 'city');
  for (const id of ['diff', 'gps', 'usual', 'trails', 'sel', 'ends', 'lead', 'rings', 'planes']) map.addSource(id, { type: 'geojson', data: fc() });
  map.addSource('zones', { type: 'geojson', data: z });
  const zf = ['match', ['coalesce', ['feature-state', 'k'], 'none'], 'drop', COL.changed, 'surge', COL.more, 'jam', COL.jam, '#000'];
  map.addLayer({ id: 'zones-f', type: 'fill', source: 'zones', paint: { 'fill-color': zf, 'fill-opacity': ['match', ['coalesce', ['feature-state', 'k'], 'none'], 'drop', .13, 'surge', .05, 'jam', .07, 0] } }, 'city');
  map.addLayer({ id: 'zones-l', type: 'line', source: 'zones', paint: { 'line-color': zf, 'line-width': 1.6, 'line-opacity': ['match', ['coalesce', ['feature-state', 'k'], 'none'], 'none', 0, .55] } }, 'city');
  const heat = (id, a, b) => map.addLayer({ id, type: 'fill', source: id, paint: { 'fill-antialias': false, 'fill-color': ['get', 'c'], 'fill-opacity': ['interpolate', ['linear'], ['get', 'v'], 0, a, 1, b] } }, 'city');
  heat('diff', .14, .78); heat('gps', .15, .65);
  const round = { 'line-cap': 'round', 'line-join': 'round' }, casing = (id, extra) => map.addLayer({ id: id + '-c', type: 'line', source: id, layout: round, paint: { 'line-color': '#07121f', 'line-width': ['+', ['get', 'w'], extra], 'line-opacity': ['*', .7, ['get', 'o']] } });
  casing('usual', 2); map.addLayer({ id: 'usual', type: 'line', source: 'usual', layout: round, paint: { 'line-color': COL.normal, 'line-width': ['get', 'w'], 'line-opacity': ['get', 'o'] } });
  casing('trails', 2.5); map.addLayer({ id: 'trails', type: 'line', source: 'trails', layout: round, paint: { 'line-color': ['get', 'c'], 'line-width': ['get', 'w'], 'line-opacity': ['get', 'o'] } });
  map.addLayer({ id: 'trails-x', type: 'line', source: 'trails', filter: ['==', ['get', 'c'], COL.changed], paint: { 'line-color': '#fff', 'line-width': 1, 'line-opacity': ['*', .85, ['get', 'o']], 'line-dasharray': [4, 6] } });
  map.addLayer({ id: 'sel', type: 'line', source: 'sel', paint: { 'line-color': '#ecc97e', 'line-width': 2, 'line-dasharray': [1.5, 2.5] } });
  map.addLayer({ id: 'rings', type: 'circle', source: 'rings', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 8, 8, 17], 'circle-color': ['get', 'c'], 'circle-opacity': .16, 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': 1.8 } });
  map.addLayer({ id: 'sos', type: 'circle', source: 'rings', filter: ['==', ['get', 'sos'], 1], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 13, 8, 26], 'circle-opacity': 0, 'circle-stroke-color': COL.changed, 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'ends', type: 'circle', source: 'ends', paint: { 'circle-radius': 5, 'circle-color': '#07121f', 'circle-stroke-color': '#ecc97e', 'circle-stroke-width': 2.5 } });
  map.addLayer({ id: 'ends-t', type: 'symbol', source: 'ends', layout: { 'text-field': ['get', 'l'], 'text-font': ['Noto Sans Regular'], 'text-size': 13, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-allow-overlap': true }, paint: { 'text-color': '#ecc97e', 'text-halo-color': '#07121f', 'text-halo-width': 1.8 } });
  map.addLayer({ id: 'lead', type: 'line', source: 'lead', paint: { 'line-color': ['get', 'c'], 'line-width': 3, 'line-opacity': .8, 'line-dasharray': [1, 1.6] } });
  // צל: ככל שהמטוס גבוה, הצל רחוק ובהיר יותר
  map.addLayer({ id: 'shade', type: 'symbol', source: 'planes', minzoom: 6, filter: ['has', 'so'], layout: { 'icon-image': ['get', 'sh'], 'icon-rotate': ['get', 'r'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-offset': ['get', 'so'] }, paint: { 'icon-opacity': ['*', ['get', 'sa'], ['get', 'o']] } });
  // במבט רחוק: נקודות וצבעים בלבד
  map.addLayer({ id: 'dots', type: 'circle', source: 'planes', maxzoom: 3.2, layout: { 'circle-sort-key': ['get', 'z'] }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, ['case', ['==', ['get', 'c'], COL.other], 1.1, 2.4], 3.2, ['case', ['==', ['get', 'c'], COL.other], 1.9, 3.8]], 'circle-color': ['get', 'c'], 'circle-opacity': ['get', 'o'], 'circle-stroke-color': '#07121f', 'circle-stroke-width': ['case', ['==', ['get', 'c'], COL.other], 0, 1] } });
  for (const id of ['planes']) map.addLayer({
    id, type: 'symbol', source: id, minzoom: 3.2,
    layout: { 'icon-image': ['get', 'i'], 'icon-rotate': ['get', 'r'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['get', 'z'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 3, ['*', .42, ['get', 's']], 6, ['*', .68, ['get', 's']], 10, ['*', 1, ['get', 's']]] },
    paint: { 'icon-opacity': ['get', 'o'] },
  });
  // השמות בשכבה נפרדת: אם הגופן של המפה לא נטען, המטוסים עדיין מופיעים
  map.addLayer({
    id: 'plane-names', type: 'symbol', source: 'planes',
    layout: { 'text-field': ['step', ['zoom'], ['case', ['==', ['get', 'sel'], 1], ['get', 'l'], ''], 6.5, ['get', 'l'], 9, ['concat', ['get', 'l'], ['get', 'h']]], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-offset': [0, 1.5], 'text-anchor': 'top', 'symbol-sort-key': ['-', 9, ['get', 'z']] },
    paint: { 'text-color': '#e9eee9', 'text-halo-color': '#07121f', 'text-halo-width': 1.4, 'text-opacity': ['get', 'o'] },
  });
  mil?.layers(); applyUI();
  map.on('click', e => { if (mil?.replaying()) return;
    const at = (r, layers) => map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers })[0], f = at(9, ['planes', 'dots']); if (f) return select(f.properties.hex); if (mil?.hit(at)) return;
    const t = at(5, ['trails']); if (t) return select(t.properties.hex);
    const u = at(5, ['usual']); if (u) return u.properties.hex ? select(u.properties.hex) : pickAxis(u.properties.a);
    if (L.risk) { const c = map.queryRenderedFeatures(e.point, { layers: ['risk'] })[0]; if (c?.properties.iso) return openCountry(c.properties.iso); }
    pickAxis(null); select(null);
  });
  for (const id of ['trails', 'usual']) { map.on('mousemove', id, () => (map.getCanvas().style.cursor = 'pointer')); map.on('mouseleave', id, () => (map.getCanvas().style.cursor = '')); }
  map.on('dragstart', () => setFollow(false));
  map.on('mousemove', 'planes', () => (map.getCanvas().style.cursor = 'pointer')); map.on('mouseleave', 'planes', () => (map.getCanvas().style.cursor = ''));
});

const say = t => { const el = $('#live'); if (el.textContent !== t) el.textContent = t; };
function notice() {
  const m = [S.zoneErr && 'קובץ המדינות לא נטען, ולכן ניתוח המרחב האווירי כבוי. רענון הדף אמור לפתור.', S.mapErr && 'רקע המפה לא נטען, ומוצגת מפה פשוטה. המטוסים עדיין מתעדכנים.', S.mode === 'live' && dark() && `${S.liveErr || 'המקור החי לא עונה'}.${S.lastLive ? ` נתון חי אחרון ${since(S.lastLive)}.` : ''}${snapN() ? ` המטוסים זזים לפי הערכה, מנתונים שנאספו ב-${hhmm(S.snapT)}.` : ''}`, S.mode === 'snap' && S.snapT && Date.now() - S.snapT > 45 * 60e3 && `הנתונים לא התעדכנו ${ago(Date.now() - S.snapT).replace('לפני ', 'כבר ')}. ייתכן שהאוסף ב-GitHub נעצר.`].filter(Boolean).join(' ');
  const el = $('#notice'); if (el.textContent !== m) el.textContent = m; el.hidden = !m; el.classList.toggle('soft', !!m && !S.zoneErr && !S.mapErr && S.planes.size > 0);
}

/* ================= סינון וציור ================= */
const val = id => { const v = $(id).value; return v === '' ? null : +v; };
const maxLevel = hex => Math.max(0, ...(S.flags.get(hex) || []).map(e => e.level));
function passes(p, skipKind) {
  if (!skipKind && !F.kinds.has(p.kind)) return false;
  if (p.ground && $('#hide-ground').checked && !W.has(p.hex)) return false;
  const a0 = val('#alt0'), a1 = val('#alt1'), s0 = val('#spd0'), c = $('#country').value;
  if (a0 !== null && !(p.alt * .3048 >= a0)) return false; if (a1 !== null && !(p.alt !== null && p.alt * .3048 <= a1)) return false;
  if (s0 !== null && !(p.gs * 1.852 >= s0)) return false; if (c && p.country !== c) return false;
  if ($('#only-alert').checked && !maxLevel(p.hex)) return false;
  return !F.q || (iata && iata.includes(p.cs)) || F.q.split(/\s+/).every(w => `${p.cs} ${p.reg} ${p.hex} ${p.type} ${p.desc} ${p.country} ${KINDS[p.kind]} ${ROLES[role(p)] || ''} ${p.sq}`.toLowerCase().includes(w));
}
let shown = [], iata = null, order = { sig: '', ids: [] };
const feature = (p, q) => { if (map.getZoom() < 3.1 && p.hex !== S.sel) return { type: 'Feature', geometry: { type: 'Point', coordinates: [Math.round(q.lon * 100) / 100, Math.round(q.lat * 100) / 100] }, properties: { hex: p.hex, z: 0, c: p.kind === 'mil' ? COL.mil : isIsr(p) ? COL.isr : COL.other, o: q.old ? .34 : q.est ? .64 : 1 } }; // במבט רחוק מצוירות רק נקודות, ולכן מספיק המינימום
  const lv = maxLevel(p.hex), sel = p.hex === S.sel, k = role(p) || p.kind, hi = map.getZoom() < 5.8 || p.ground || !(p.alt > 500) ? 0 : 3 + Math.min(40, p.alt / 1000) * .5, a = (p.trk ?? 0) * Math.PI / 180; return { type: 'Feature', geometry: { type: 'Point', coordinates: [q.lon, q.lat] }, properties: { hex: p.hex, i: k + '-' + look(p), c: p.kind === 'mil' ? COL.mil : isIsr(p) ? COL.isr : COL.other, ...(hi && { sh: k + '-shade', so: [hi * (Math.cos(a) + Math.sin(a)), hi * (Math.cos(a) - Math.sin(a))], sa: .5 - Math.min(40, p.alt / 1000) * .008 }), h: p.ground || p.alt === null ? '' : `\n${(p.alt * .0003048).toFixed(1)} ק"מ`, r: p.trk ?? 0, l: (q.est ? '≈ ' : '') + (p.cs || p.reg || p.hex), s: bulk(p) * (sel ? 1.45 : p.ground ? .75 : 1), z: sel ? 9 : lv * 2 + (look(p) !== 'other'), o: p.ghost ? .35 : L.focus && lv < 2 && !sel ? .16 : sel ? 1 : q.old ? .34 : q.est ? .64 : p.ground ? .6 : 1, sel: +sel } }; };
const calm = matchMedia('(prefers-reduced-motion: reduce)'), move = mover(calm.matches ? 1 : undefined);
let inView = 0, camAt = 0, drawnAt = 0, glide = 0; const filled = {}, fill = (id, list) => { if (list.length || filled[id]) src(id).setData(fc(list)); filled[id] = list.length; };
/** מצייר את המטוסים במיקומם ברגע זה. רק מה שבתוך המסך וסביבו, ולכן אפשר לצייר לעיתים קרובות */
function drawPlanes() {
  if (!src('planes')) return;
  const now = Date.now(), sim = S.mode === 'sim', out = [], rings = [], b = map.getBounds(), py = (b.getNorth() - b.getSouth()) * .4, px = (b.getEast() - b.getWest()) * .4, n = b.getNorth() + py, s = b.getSouth() - py, w = b.getWest() - px, wide = b.getEast() + px - w; let me = null;
  for (const p of shown) {
    const sel = p.hex === S.sel; if (!sel && (p.lat > n + 3 || p.lat < s - 3 || (wide < 350 && (((p.lon - w + 3) % 360) + 360) % 360 > wide + 6))) continue;
    const q = sim ? { lat: p.lat, lon: p.lon } : move.at(p, now), f = feature(p, q), lv = maxLevel(p.hex); out.push(f); if (sel) me = [p, q];
    const hot = !!p.em || /^7[567]00$/.test(p.sq || ''); if (sel || lv >= 2 || hot) rings.push({ type: 'Feature', geometry: f.geometry, properties: { sos: +hot, c: lv >= 2 ? COL.changed : COL.other } });
  }
  inView = out.length; drawnAt = now; glide = move.take(); src('planes').setData(fc(out)); fill('rings', rings); hotNow = rings.some(r => r.properties.sos);
  // הקטע מהקליטה האחרונה ועד המיקום המוערך, מקווקו
  fill('lead', me && !sim ? [{ type: 'Feature', properties: { c: me[0].kind === 'mil' ? COL.mil : isIsr(me[0]) ? COL.isr : COL.other }, geometry: { type: 'LineString', coordinates: [[me[0].lon, me[0].lat], [unwrap(me[0].lon, me[1].lon), me[1].lat]] } }] : []);
  if (S.follow && me && (sim || now - camAt > 950) && !map.isZooming?.()) { camAt = now; const to = sim ? me[1] : predict(me[0], now + 1000); map.easeTo({ center: [to.lon, to.lat], duration: sim ? 240 : 1000, easing: t => t, padding: followPad() }); }
}
// חירום (7500, 7600, 7700): טבעת אדומה מהבהבת, פחות מפעם בשנייה. עם תנועה מופחתת היא קבועה
let blink = true, hotNow = false; setInterval(() => { if (!calm.matches && !document.hidden && hotNow && alive() && map.getLayer?.('sos')) map.setPaintProperty('sos', 'circle-stroke-opacity', (blink = !blink) ? 1 : .15); }, 700);
/** לולאת הציור: מהירה כשמתקרבים, איטית כשרחוקים, ועוצרת כשהלשונית מוסתרת */
function animate() {
  try { if (S.mode !== 'sim' && !document.hidden) drawPlanes(); } catch (e) { console.warn('draw', e); } // שגיאה בציור אחד לא עוצרת את התנועה
  setTimeout(() => (document.hidden ? animate() : requestAnimationFrame(animate)), document.hidden ? 1000 : frameEvery(map.getZoom(), map.getCenter().lat, inView, glide, calm.matches));
}
if (PHONE) { let tall = null; const houses = () => { const v = map.getPitch?.() > 12 && map.getZoom() >= 14.5; if (v !== tall && map.getLayer?.('houses')) map.setLayoutProperty('houses', 'visibility', (tall = v) ? 'visible' : 'none'); }; ready.then(houses); map.on('moveend', houses); }
map.on('move', () => { if (S.mode !== 'sim' && Date.now() - drawnAt > 200 && !S.follow) drawPlanes(); });
const followPad = () => (innerWidth <= 800 ? { top: 50, bottom: innerHeight * .4, left: 0, right: 0 } : { top: 0, bottom: 0, left: 320, right: 0 });
function drawLines() {
  if (!src('trails')) return;
  const T = S.mode === 'sim' ? S.sim.t : Date.now(), out = [], us = [], pin = S.axisSel !== null && S.axes[S.axisSel];
  for (const p of shown) {
    const sel = p.hex === S.sel, dev = S.cmp.dev.has(p.hex); if (!(sel || L.trails || dev || maxLevel(p.hex) >= 2)) continue;
    // שובל קצר ודוהה שמסתיים במטוס. מטוס שלא נקלט לאחרונה זז לפי הערכה, והשובל שלו היה נשאר מנותק מאחור, ולכן נמחק
    const head = [p.t, p.lat, p.lon, p.alt, p.trk, dev || undefined], MAX = 45 * 60e3; if (!sel && T - p.t > 3 * 60e3) continue;
    const all = sel ? track(p).pts : S.trails[p.hex]; if (!all?.length) continue; const full = [...all.filter(q => q[0] < p.t), head], parts = sel ? pieces(full) : [tail(full, { max: MAX })], span = sel ? Math.max(MAX, p.t - full[0][0]) : MAX;
    // ירוק כל עוד הטיסה בנתיב הרגיל שלה, אדום מהנקודה שבה יצאה ממנו, לבן כשאין למה להשוות
    const past = pastFlights(S.routes, p.cs, T), known = past.length >= 3, base = known ? COL.normal : p.kind === 'mil' ? COL.mil : isIsr(p) ? COL.isr : COL.other;
    let run = [], off = null, age = 0; const flush = () => { if (run.length > 1 && (off || sel || L.trails || !known)) out.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: run }, properties: { hex: p.hex, c: off ? COL.changed : base, w: sel ? 4 : off ? 3 : 1.6, o: sel ? Math.max(.35, fade(age, span, 1)) : fade(age, span, S.sel ? .35 : off ? 1 : .7) } }); };
    for (const part of parts) { run = []; off = null; let from = part[0]?.[0]; for (const q of part) { const o = known && isOff(q, past), xy = [run.length ? unwrap(run.at(-1)[0], q[2]) : q[2], q[1]]; run.push(xy); age = p.t - q[0]; if (off !== null && (o !== off || q[0] - from > span / 9)) { flush(); run = [xy]; from = q[0]; } off = o; } flush(); }
  }
  const p = selected(), f = p && typical(pastFlights(S.routes, p.cs, T));
  if (L.axes) S.axes.forEach((g, i) => us.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: line(g.f) }, properties: { a: i, w: Math.min(6, 1.6 + Math.sqrt(g.hex.length) * .7) + (pin === g ? 1.5 : 0), o: pin ? (pin === g ? 1 : .2) : p ? .2 : .8 } }));
  if (f) us.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: line(f) }, properties: { hex: p.hex, w: 4, o: 1 } });
  src('trails').setData(fc(out)); src('usual').setData(fc(us));
  // מקווקו: רק מה שנשאר עד היעד. קטע שלא נקלט בדרך לא מצויר בכלל
  const est = [], ends = [];
  if (p) { const k = track(p), r = goodRoute(p), a = k.pts[0], gc = (a, b, c, d) => est.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: smooth(greatCircle(a, b, c, d)) } }), end = (o, l) => ends.push({ type: 'Feature', properties: { l }, geometry: { type: 'Point', coordinates: [o.lon, o.lat] } });
    if (r) { if (dist(p.lat, p.lon, r.b.lat, r.b.lon) > 15) gc(p.lat, p.lon, r.b.lat, r.b.lon); end(r.a, r.a.code); end(r.b, r.b.code); }
    else if (a && k.from === 'takeoff') end({ lon: a[2], lat: a[1] }, 'המראה'); }
  src('sel').setData(fc(est)); src('ends').setData(fc(ends));
}
const unwrap = (prev, lon) => (lon - prev > 180 ? lon - 360 : lon - prev < -180 ? lon + 360 : lon), smooth = c => c.map((q, i) => (i ? (c[i] = [unwrap(c[i - 1][0], q[0]), q[1]]) : q));
/** המסלול של הטיסה הנוכחית: המלא מהשרת אם יש, ואחריו הנקודות שנקלטו כאן */
function track(p) {
  const own = S.trails[p.hex] || [], f = S.trace.get(p.hex); if (!f?.pts?.length) { const first = own[0]; return { pts: own, from: first && first[3] !== null && first[3] < 4000 ? 'takeoff' : 'tracked' }; }
  const last = f.pts.at(-1)[0]; return currentLeg([...f.pts, ...own.filter(q => q[0] > last + 5000)], f.from);
}
/** הנתיב הרשום, רק אם הוא מתאים למיקום בפועל */
function goodRoute(p) { const r = S.route.get(p.cs); if (!r?.a) return null; const D = dist(r.a.lat, r.a.lon, r.b.lat, r.b.lon), x = dist(r.a.lat, r.a.lon, p.lat, p.lon) + dist(p.lat, p.lon, r.b.lat, r.b.lon) - D; return x > D * .6 && x > 300 ? null : r; }
async function loadTrace(p) {
  if (S.mode === 'sim' || !proxyUrl() || !/^[0-9a-f]{6}$/.test(p.hex)) return; const c = S.trace.get(p.hex); if (c && Date.now() - c.at < (c.pts ? 600e3 : 120e3)) return;
  S.trace.set(p.hex, { ...c, at: Date.now() });
  try { const r = await fetch(proxyUrl() + '/trace/' + p.hex); if (!r.ok) return; const j = await r.json(); if (!Array.isArray(j.points) || j.points.length < 2) return;
    const z = j.points.at(-1), h = Math.max(.3, (p.t - z[0]) / 3600e3); if (h > 5 || dist(z[1], z[2], p.lat, p.lon) > h * 640) return; /* מסלול של טיסה קודמת */ S.trace.set(p.hex, { at: Date.now(), from: j.from, pts: j.points.map((q, i, a) => [q[0], q[1], q[2], q[3], null]) }); if (S.sel === p.hex) { drawLines(); card(); } } catch {}
}
let axesAt = 0;
function buildAxes(force) { const T = S.mode === 'sim' ? S.sim.t : Date.now(); if (!force && T - axesAt < (S.mode === 'sim' ? 600e3 : 60e3)) return; axesAt = T; const keep = S.axes[S.axisSel]?.f; S.axes = axes([...S.planes.values()].filter(p => p.alt >= 20000), S.routes, T); const i = S.axes.findIndex(g => g.f === keep); S.axisSel = keep && i >= 0 ? i : null; }
let legendOpen = innerWidth >= 1280 && innerHeight >= 780;
function drawLayers() {
  if (!src('diff')) return;
  const now = S.runs.at(-1)?.[0], g = L.diff && now ? gridDiff(S.grid, now) : { cells: [] }; S.diffDays = g.days;
  src('diff').setData(fc(g.cells.map(c => ({ type: 'Feature', geometry: box(c.la, c.lo, 1), properties: { c: c.d < 0 ? COL.less : COL.more, v: Math.min(1, Math.abs(c.d) / 2) } }))));
  const jam = {}; if (L.gps) for (const [k, [b, n]] of Object.entries(measure(S.planes.values(), []).jam)) { const [a, o] = k.split(',').map(x => Math.floor(x / 2) * 2), r = (jam[a + ',' + o] ??= [0, 0]); r[0] += b; r[1] += n; }
  src('gps').setData(fc(Object.entries(jam).filter(([, [b]]) => b >= 2).map(([k, [b, n]]) => { const [a, o] = k.split(',').map(Number); return { type: 'Feature', geometry: box(a, o, 2), properties: { c: COL.jam, v: b / n } }; })));
  S.zoneFC.features.forEach(f => {
    const z = S.air.zones.find(x => x.id === f.properties.id), kinds = z?.reasons.map(r => r.kind) || [];
    map.setFeatureState({ source: 'zones', id: f.id }, { k: !L.zones ? 'none' : ['drop', 'surge', 'jam'].find(k => kinds.includes(k)) || 'none' });
  });
  map.setLayoutProperty('risk', 'visibility', L.risk ? 'visible' : 'none');
  if (L.risk) S.world.features.forEach(f => map.setFeatureState({ source: 'world', id: f.id }, { l: riskOf(f.properties.iso)?.level || 0 }));
  const ln = c => `<i class="ln" style="background:${c}"></i>`, sq = c => `<i style="background:${c}"></i>`, dot = (c, e) => `<i style="background:${c};border-radius:50%${e ? `;box-shadow:0 0 0 2px ${e}` : ''}"></i>`;
  const sh = (k, t, c = COL.other) => `<span><svg viewBox="0 0 32 32" aria-hidden="true"><path d="${SHAPES[k]}" fill="${c}"/></svg>${t}</span>`;
  $('#legend').innerHTML = `${S.mode === 'live' ? '<div id="age"></div>' : ''}<div>${dot(COL.mil)}צבאי ${dot(COL.isr)}ישראלי ${dot(COL.isr, COL.mil)}צבאי ישראלי ${dot(COL.other)}אחר</div>
    <details id="lg-more" ${legendOpen ? 'open' : ''}><summary>צורות המטוסים</summary><div class="shapes">${sh('airliner', 'נוסעים')}${sh('cargo', 'מטען')}${sh('biz', 'מנהלים')}${sh('light', 'קל')}${sh('heli', 'מסוק')}${sh('other', 'לא מזוהה')}${sh('fighter', 'קרב', COL.mil)}${sh('lift', 'תובלה', COL.mil)}${sh('tanker', 'תדלוק', COL.mil)}${sh('isr', 'מודיעין', COL.mil)}${sh('drone', 'לא מאויש', COL.mil)}${sh('mil', 'צבאי לא ידוע', COL.mil)}</div><div>צל רחוק: מטוס גבוה. טבעת אדומה מהבהבת: קוד חירום</div></details>
    <div>${ln(COL.normal)}נתיב רגיל <i class="ln chg"></i>שינוי מהנתיב (מקווקו)</div>${L.bases && S.mode !== 'sim' ? '<div><i class="bs"></i>בסיס צבאי <i class="bs on"></i>נקלטה בו תנועה ב-24 שעות</div>' : ''}`
    + (S.mode === 'live' && snapN() ? `<div>${dot('#ffffff8c')}חיוור עם ≈: מיקום משוער, לא חי</div>` : '') + (S.mode === 'sim' ? `<div>${dot('#ffffff59')}באזור בלי מקלטים</div>` : !S.axes.length && L.axes ? '<div>הנתיבים הירוקים יופיעו אחרי 3 טיסות קודמות באותו מספר</div>' : '')
    + (L.diff ? g.cells.length || g.days >= 7 ? `<div>${sq(COL.more)}יותר תנועה מהרגיל ${sq(COL.less)}פחות</div>` : `<div>צפיפות: נלמדו ${g.days || 0} מתוך 7 ימים</div>` : '')
    + (L.risk ? '<div><i style="background:#4f8f8a"></i>שגרה <i style="background:#d9b860"></i>זהירות <i style="background:#e08a4a"></i>לשקול מחדש <i style="background:#d6455f"></i>לא לנסוע</div>' : '')
    + (L.gps ? `<div>${sq(COL.jam)}שיעור מטוסים עם דיוק GPS ירוד</div>` : '') + (L.cover ? `<div>${sq('#0a0f16')}כהה: אין קליטה, לא שמיים ריקים</div>` : '') + (L.sats ? `<div>${dot('#9be7ff')}לוויין צילום ומיפוי ${dot('#8f9bff')}צבאי ${dot('#fff')}תחנת חלל</div>` : '') + (L.quakes ? `<div>${dot('#c9a27a')}רעידת אדמה, 24 שעות</div>` : '') + (L.fires ? `<div>${dot('#ff6a3d')}מוקד חום חדש ${dot('#b98a5a')}שריפת שדה</div>` : '') + (L.alarms ? `<div>${dot('#ff5d6c', '#ffd9a0')}אזור עם אזעקות, 24 שעות. באיחור, לא להתרעה</div>` : '') + (L.bolts ? `<div>${sq('#fef9bd')}ברקים, 10 הדקות האחרונות. EUMETSAT</div>` : '') + (L.airspace ? `<div>${sq('#ff5d6c')}איסור טיסה ${sq('#ffb454')}אזהרה</div>` : '') + (L.ships ? `<div>${sq('#5fd0c5')}ספינה מפליגה ${sq('#7f97a8')}עוגנת או בלי מיקום חדש ${sq('#ffb454')}חריגה</div><div>${dot('#ff5d6c', '#fff')}תקיפה או תקרית, 7 ימים</div>` : '');
  $('#lg-more').ontoggle = e => { legendOpen = e.target.open; }; mil?.draw(); mil?.tickSat();
}

/* ================= רשימות ================= */
const emptyText = () => S.mode === 'live' && S.liveErr ? '<li class="empty">מקור הנתונים לא עונה כרגע. ננסה שוב אוטומטית.</li>' : S.mode === 'live' && S.lastLive ? '<li class="empty">לא התקבלו מטוסים באזור המוצג.</li>' : (S.mode === 'live' || !S.err) ? '<li class="empty">טוען מטוסים</li>' : '<li class="empty">אין עדיין נתונים להצגה. האוסף ב-GitHub צריך לרוץ פעם אחת.</li><li><button type="button" class="act" data-sim>הפעלת הדמיה</button></li>';
let shownSig = '';
function renderPlanes() {
  const pre = [...S.planes.values()].filter(p => passes(p, true)), n = {}; for (const p of pre) n[p.kind] = (n[p.kind] || 0) + 1;
  shown = pre.filter(p => F.kinds.has(p.kind));
  if (S.sel && S.planes.has(S.sel) && !shown.some(p => p.hex === S.sel)) shown.push(S.planes.get(S.sel));
  shownSig = [F.q, [...F.kinds].join(), $('#alt0').value, $('#alt1').value, $('#spd0').value, $('#country').value, $('#only-alert').checked, $('#hide-ground').checked, S.flags.size].join('|');
  if ($('#panel').hidden || $('#pane-planes').hidden) { drawPlanes(); drawLines(); return; }
  for (const b of $$('#kinds button')) { b.querySelector('span').textContent = n[b.dataset.k] || 0; b.setAttribute('aria-pressed', F.kinds.has(b.dataset.k)); }
  const by = $('#sort').value, key = p => p.cs || p.reg || p.hex;
  const list = [...shown].sort((a, b) => by === 'alt' ? (b.alt ?? -1) - (a.alt ?? -1) : by === 'gs' ? (b.gs ?? 0) - (a.gs ?? 0) : by === 'cs' ? key(a).localeCompare(key(b)) : maxLevel(b.hex) - maxLevel(a.hex) || key(a).localeCompare(key(b)));
  // סדר יציב: רענון נתונים לא מקפיץ שורות. מיון מלא רק כשהמשתמש משנה סינון, חיפוש או מיון
  const sig = [by, F.q, [...F.kinds].join(), ...['#alt0', '#alt1', '#spd0', '#country'].map(x => $(x).value), $('#only-alert').checked, $('#hide-ground').checked, S.mode].join('|');
  if (sig === order.sig) { const at = new Map(order.ids.map((h, i) => [h, i])), top = p => by === 'alert' && maxLevel(p.hex) >= 2, rank = new Map(list.map((p, i) => [p.hex, (top(p) ? 0 : 1e6) + (at.get(p.hex) ?? 5e5 + i)])); list.sort((a, b) => rank.get(a.hex) - rank.get(b.hex)); }
  order = { sig, ids: list.map(p => p.hex) };
  const search = !!F.q || $('#only-alert').checked; $('#sort').hidden = !search;
  $('#count').textContent = shown.length === 1 ? 'מטוס אחד במפה' : `${nf(shown.length)} מטוסים במפה`;
  const ae = document.activeElement?.dataset?.hex;
  morph($('#list'), !search ? (S.planes.size ? '<li class="empty">כל המטוסים במפה. לוחצים על מטוס כדי לראות נתונים, או מחפשים כאן לפי מספר טיסה, רישום או דגם.</li>' : emptyText()) : list.slice(0, 60).map(p => {
    const e = (S.flags.get(p.hex) || []).toSorted((a, b) => b.level - a.level)[0];
    return `<li data-k="${esc(p.hex)}"><button type="button" data-hex="${esc(p.hex)}" class="${p.hex === S.sel ? 'on' : ''}"><span class="cs">${esc(key(p))}</span><span class="num">${p.ground ? 'קרקע' : p.alt === null ? '' : nf(p.alt * M) + ' m'}</span><small>${esc([p.type, KINDS[p.kind], p.country].filter(Boolean).join(', '))}</small><span class="num">${p.gs === null ? '' : nf(p.gs * KMH) + ' km/h'}</span>${e ? `<em class="l${e.level}">${esc(e.text)}</em>` : ''}</button></li>`;
  }).join('') || (S.planes.size ? '<li class="empty">אין מטוסים שמתאימים. אפשר לאפס את הסינון או לחפש בכל העולם.</li>' : emptyText()));
  if (ae) $(`#list [data-hex="${CSS.escape(ae)}"]`)?.focus({ preventScroll: true });
  const cs = [...new Set([...S.planes.values()].map(p => p.country).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he')), sel = $('#country'), cur = sel.value;
  if (cur && !cs.includes(cur)) cs.push(cur);
  if (sel.dataset.k !== cs.join()) { sel.dataset.k = cs.join(); sel.innerHTML = '<option value="">הכול</option>' + cs.map(c => `<option>${esc(c)}</option>`).join(''); sel.value = cur; }
  const active = [val('#alt0') !== null, val('#alt1') !== null, val('#spd0') !== null, !!cur, $('#only-alert').checked].filter(Boolean).length;
  $('#more-n').textContent = active ? `(${active} פעילים)` : '';
  drawPlanes(); drawLines();
}
const open = new Set();
function spark(z) {
  const i = z.series === 'gate' ? r => (r[1][z.id]?.[3] || 0) + (r[1][z.id]?.[4] || 0) : r => r[1][z.id]?.[1] || 0;
  const end = S.air.now, pts = S.runs.filter(r => end - r[0] <= 24 * 3600e3).map(r => [r[0], i(r)]); if (pts.length < 2) return '<svg></svg>';
  const base = z[z.series].value, t0 = pts[0][0], mx = Math.max(4, base || 0, ...pts.map(p => p[1])) * 1.1, x = t => ((t - t0) / (end - t0) * 108 + 1).toFixed(1), y = v => (33 - v / mx * 31).toFixed(1);
  const c = z.reasons.some(r => r.kind === 'drop') ? COL.changed : z.reasons.some(r => r.kind === 'surge') ? COL.more : '#9db0b2';
  return `<svg viewBox="0 0 110 34" aria-hidden="true">${base !== null && z.days >= 7 ? `<line x1="0" x2="110" y1="${y(base)}" y2="${y(base)}" stroke="#5a7a83" stroke-dasharray="3 3"/>` : ''}<polyline fill="none" stroke="${c}" stroke-width="1.6" points="${pts.map(p => x(p[0]) + ',' + y(p[1])).join(' ')}"/></svg>`;
}
function renderAir() {
  const A = S.air, n = A.zones.filter(z => z.level >= 2).length, b = $('#air-badge'); b.hidden = !n; b.textContent = n;
  const head = [];
  if (S.zoneErr) head.push('<p>ניתוח המדינות לא זמין כרגע.</p>');
  else if (!S.runs.length) head.push('<p>עדיין אין היסטוריה לניתוח. האוסף ב-GitHub מתחיל למלא אותה מהריצה הראשונה.</p>');
  else {
    if (A.coverage === 'outage') head.push('<p>נפילה בכל האזורים יחד. סביר שזו תקלה בקליטת הנתונים ולא סגירת מרחב, ולכן ההתראות מושהות.</p>');
    if (A.shift) head.push(`<p class="shift">התנועה עוברת מ<b>${A.shift.from.map(esc).join(', ')}</b> אל <i>${A.shift.to.map(esc).join(', ')}</i></p>`);
    else if (!n && A.coverage === 'ok' && !A.zones[0]?.learning) head.push('<p>לא זוהה שינוי חריג.</p>');
    if (S.cmp.checked) head.push(`<p>${S.cmp.checked} טיסות הושוו לנתיב הרגיל שלהן, ${S.cmp.dev.size ? `<b class="bad">${S.cmp.dev.size} סוטות</b>` : 'אף אחת לא סוטה'}.</p>`);
    if (A.zones[0]?.learning) head.push(`<p>לומד את התנועה הרגילה: ${A.zones[0].days} מתוך 7 ימים. עד אז מזוהות רק נפילות חדות.</p>`);
  }
  morph($('#air-head'), head.join(''));
  morph($('#zones'), A.zones.map(z => {
    const main = z[z.series], what = z.series === 'gate' ? 'בגבולות' : 'טיסות חולפות';
    const st = z.reasons[0]?.text || (z.blind && !main.now && !(main.value > 0) ? 'אין קליטה באזור' : `${main.now.toFixed(0)} ${what}${z.days >= 7 ? `, רגיל ${main.value.toFixed(0)}` : ''}`);
    return `<li data-k="${z.id}" class="l${z.level}"><button type="button" class="z" data-z="${z.id}" aria-expanded="${open.has(z.id)}"><h3>${esc(z.he)}</h3>${spark(z)}<span class="st">${esc(st)}</span></button>${open.has(z.id) ? `<ul>${z.reasons.slice(1).map(r => `<li>${esc(r.text)}</li>`).join('')}<li>טיסות חולפות כרגע: ${z.hi.now.toFixed(0)}</li><li>נכנסות או יוצאות בגבולות: ${z.gate.now.toFixed(0)}</li><li>צבאיות גלויות: ${z.mil.now.toFixed(0)}</li>${z.blind ? '<li>כמעט אין כאן מקלטים, ולכן המעקב נעשה לפי התנועה בגבולות.</li>' : ''}</ul>` : ''}</li>`;
  }).join(''));
}
/* ================= סיכון לפי מדינה ================= */
const riskOf = iso => { const c = S.risk?.countries[iso]; return c ? countryRisk(iso, c, S.mode === 'sim' ? null : S.air.zones.find(z => S.zones.find(q => q.id === z.id)?.iso === iso), S.risk.changes, Date.now()) : null; };
const openC = new Set(); let rq = '', rl = 0;
function openCountry(iso) { show($('#tab-risk')); openC.clear(); openC.add(iso); rq = heOf(iso); $('#rq').value = rq; rl = 0; renderRisk(); }
function renderRisk() {
  const R = S.risk, el = $('#risk'); if (!R || !Object.keys(R.countries).length) { morph(el, '<li class="empty">אזהרות המסע ייטענו אחרי הריצה הראשונה של האוסף.</li>'); $('#risk-head').textContent = ''; return; }
  const all = Object.keys(R.countries).map(iso => ({ ...riskOf(iso), iso, c: R.countries[iso] })).filter(x => x.level);
  const q = rq.trim().toLowerCase(), list = all.filter(x => (!rl || x.level === rl) && (!q || `${x.c.he} ${x.iso}`.toLowerCase().includes(q))).sort((a, b) => b.trend - a.trend || b.level - a.level || a.c.he.localeCompare(b.c.he, 'he'));
  for (const b of $$('#rlv button')) { const l = +b.dataset.l; b.setAttribute('aria-pressed', rl === l); b.querySelector('span').textContent = all.filter(x => x.level === l).length; }
  const up = all.filter(x => x.trend > 0).length;
  $('#risk-head').textContent = `${up ? `${up === 1 ? 'מדינה אחת במגמת החמרה' : `${up} מדינות במגמת החמרה`}. ` : ''}עודכן ${ago(Date.now() - R.t)}.`;
  morph(el, list.slice(0, 80).map(x => `<li data-k="${x.iso}" class="r${x.level}"><button type="button" class="z" data-iso="${x.iso}" aria-expanded="${openC.has(x.iso)}"><h3>${esc(x.c.he)}</h3><span class="lv">${LEVELS[x.level]}</span>${x.trend ? `<span class="tr ${x.trend > 0 ? 'up' : ''}">${x.live ? 'שינוי חריג באוויר עכשיו' : x.trend > 0 ? 'האזהרה הוחמרה לאחרונה' : 'האזהרה הוקלה לאחרונה'}</span>` : ''}</button>${openC.has(x.iso) ? `<ul>${x.why.map(w => `<li>${esc(w)}</li>`).join('')}</ul><p class="src">${x.c.us?.[2] ? `<a href="${esc(x.c.us[2])}" target="_blank" rel="noopener">ארה"ב</a>` : ''}${x.c.uk ? `<a href="https://www.gov.uk/foreign-travel-advice/${esc(x.c.uk[1])}" target="_blank" rel="noopener">בריטניה</a>` : ''}<a href="https://www.gov.il/he/departments/dynamiccollectors/travel-warnings-nsc" target="_blank" rel="noopener">אזהרות המל"ל</a></p>` : ''}</li>`).join('') || '<li class="empty">לא נמצאה מדינה בשם הזה.</li>');
}
function renderLog() {
  const ev = [...S.events].sort((a, b) => b.t - a.t).slice(0, 120);
  morph($('#log'), ev.map((e, i) => `<li><button type="button" data-i="${i}"><time>${hhmm(e.t)}</time><b>${esc(e.cs)}</b><p>${esc(e.text)}${Date.now() - e.t > 86400e3 && S.mode !== 'sim' ? ', ' + new Date(e.t).toLocaleDateString('he-IL') : ''}</p></button></li>`).join('') || '<li class="empty">כאן יופיעו מטוסים שהסתובבו, קודי חירום ואזורים שהתרוקנו.</li>');
  S.logView = ev;
}
const snapN = () => { for (const p of S.planes.values()) if (p.snap) return true; return false; };
const since = t => { const x = Math.max(0, Math.round((Date.now() - t) / 1000)); return x < 60 ? `לפני ${x} שניות` : ago(x * 1000); };
/** אין נתון חי: המקור דיווח על תקלה, או ששותקים יותר מדקה */
let began = Date.now(); const quiet = () => Date.now() - (S.lastLive || began), dark = () => (S.liveErr ? quiet() > (!S.lastLive ? 12e3 : S.busy ? 60e3 : 25e3) : quiet() > Math.max(60e3, S.ttl || 0)) /* חסימה של כמה שניות לא מוצגת כתקלה: המטוסים ממשיכים לזוז לפי הערכה */;
/** כמה מטוסים חיים וכמה משוערים, בכל המפה */
const tally = () => { const now = Date.now(); let live = 0, est = 0; for (const p of S.planes.values()) p.snap || now - p.t > FRESH ? est++ : live++; return { live, est }; };
function status() {
  notice();
  const el = $('#status'), set = (s, t) => { el.dataset.s = s; el.querySelector('span').textContent = t; };
  if (S.mode === 'sim') return set('sim', 'הדמיה');
  if (S.mode === 'live') {
    const n = tally(), tail = `חיים: ${nf(n.live)}, משוערים: ${nf(n.est)}`, age = $('#age'); el.title = `${tail}. לחיצה מציגה פרטים`; if (age) age.textContent = `${tail}. ${S.lastLive ? `נתון חי ${since(S.lastLive)}${S.src ? `, ${S.src}` : ''}` : 'עוד לא התקבל נתון חי'}`;
    if (!S.lastLive && !dark()) return set('snap', snapN() ? `נאסף ${ago(Date.now() - S.snapT)}, מתחבר` : 'מתחבר');
    if (dark()) return snapN() ? set('snap', `משוער, נאסף ${ago(Date.now() - S.snapT)}`) : set('err', S.liveErr || 'אין נתון חי');
    return set('live', innerWidth < 1100 ? `חי: ${nf(n.live)}, ≈ ${nf(n.est)}` : `חי, ${tail}`);
  }
  if (S.snapT) return set('snap', `נאסף ${ago(Date.now() - S.snapT)}`);
  set('err', S.err || 'טוען נתונים');
}

/* ================= כרטיס מטוס ================= */
const selected = () => S.planes.get(S.sel);
function select(hex, fly) {
  S.objSel = null; $('#card').onclick = null; if (hex !== S.sel) S.follow = false; if (hex) S.axisSel = null; S.sel = hex; const p = selected();
  if (p && fly) map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 6), padding: followPad() });
  renderPlanes(); card(); if (p && !fly) keepVisible(p); if (p) { loadRoute(p); loadTrace(p); if (innerWidth < 1200) closePanel(); } nav(!!hex); if (p) say(`נבחר ${p.cs || p.reg || p.hex}`);
}
async function loadRoute(p) {
  if (S.mode === 'sim' || !/^[A-Z]{2,3}\d/i.test(p.cs) || p.kind === 'mil' || S.route.has(p.cs)) return;
  S.route.set(p.cs, { loading: true }); let r = {};
  try {
    const j = await (await fetch('https://api.adsbdb.com/v0/callsign/' + encodeURIComponent(p.cs))).json(), f = j.response?.flightroute;
    if (f?.origin && f.destination) { const m = a => ({ code: a.iata_code || a.icao_code, city: a.municipality, lat: a.latitude, lon: a.longitude }); r = { a: m(f.origin), b: m(f.destination)}; }
  } catch { r = { fail: true }; }
  S.route.set(p.cs, r); card(); drawLines();
}
function legHtml(p) {
  const r = S.route.get(p.cs), g = goodRoute(p), k = track(p), first = k.pts[0], from = !first ? '' : k.from === 'takeoff' ? `המריא ב-${hhmm(first[0])}. המסלול מוצג מההמראה.` : `המסלול מוצג מ-${hhmm(first[0])}, הנקודה הראשונה שנקלטה.`;
  if (S.mode === 'sim') return ''; let h = '';
  if (g) { const left = dist(p.lat, p.lon, g.b.lat, g.b.lon), min = p.gs > 150 && !p.ground ? left / p.gs * 60 : 0; h = `<b>${esc(g.a.code)} → ${esc(g.b.code)}</b><span>מ-<bdi>${esc(g.a.city)}</bdi> אל <bdi>${esc(g.b.city)}</bdi></span>${left > 15 ? `<p>נשארו כ-${nf(left * KMH)} ק"מ${min ? `, בערך ${min >= 60 ? `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')} שעות` : `${Math.round(min)} דקות`}` : ''}. קו מקווקו: קטע משוער.</p>` : ''}`; }
  else h = `<span>${r?.loading ? 'מחפש מוצא ויעד' : r?.a ? 'הנתיב הרשום לא מתאים למיקום, ולכן היעד לא מוצג.' : 'היעד לא ידוע. המסלול ממשיך להתעדכן עם התנועה.'}</span>`;
  return `<div class="leg route">${h}${from ? `<p>${from}</p>` : ''}</div>`;
}
/** הטבלה לא תסתיר את המטוס שנבחר */
function keepVisible(p) { const q = map.project?.([p.lon, p.lat]), m = $('#map').getBoundingClientRect(), c = $('#card').getBoundingClientRect(); if (!q || !c.width) return; const x = q.x + m.x, y = q.y + m.y; if (innerWidth <= 800 && innerHeight > 500 ? y > c.top - 40 : x < c.right + 30 && y > c.top - 20 && y < c.bottom + 20) map.easeTo({ center: [p.lon, p.lat], offset: innerWidth <= 800 && innerHeight > 500 ? [0, (c.top + m.y) / 2 + 20 - m.y - m.height / 2] : [c.width / 2, 0], duration: 500 }); }
function fitTrack(p) { setFollow(false); const c = [...track(p).pts.map(q => [q[2], q[1]]), [p.lon, p.lat]], g = goodRoute(p); if (g) c.push([g.a.lon, g.a.lat], [g.b.lon, g.b.lat]); smooth(c); const x = c.map(q => q[0]), y = c.map(q => q[1]); map.fitBounds([Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)], { padding: innerWidth <= 800 ? { top: 70, right: 30, left: 30, bottom: innerHeight * .42 } : { top: 80, bottom: 170, right: 70, left: 380 }, maxZoom: 8 }); }

/* ================= עדכונים על מטוס: במסך, בדפדפן ובטלגרם ================= */
const W = new Map((() => { try { return JSON.parse(store.get('sw-watch') || '[]'); } catch { return []; } })());
const saveW = () => store.set('sw-watch', JSON.stringify([...W])); let geoC = null; const geo = () => (geoC ??= S.zoneFC && S.world ? prepGeo(S.zoneFC, S.world) : []) ;
const optsNow = () => Object.keys(OPTS).filter(k => $('#up-' + k)?.checked).join('');
function updates(p) {
  const el = $('#up'), w = W.get(p.hex), sig = p.hex + JSON.stringify([w?.opts, w?.until, S.bot, p.cs]); if (el.dataset.sig === sig) return;
  const same = el.dataset.sig?.startsWith(p.hex), was = same ? [optsNow(), $('#up-until')?.checked] : null; el.dataset.sig = sig; if (!same) el.open = false; const opts = was?.[0] ?? w?.opts ?? 'lcgr', until = was?.[1] ?? (w ? !!w.until : true);
  el.innerHTML = `<summary>${w ? 'עדכונים פעילים' : 'קבלת עדכונים'}</summary><fieldset><legend>על מה לעדכן? אפשר כמה יחד</legend>${Object.entries(OPTS).map(([k, t]) => `<label class="check"><input type="checkbox" id="up-${k}" ${opts.includes(k) ? 'checked' : ''}> ${t}</label>`).join('')}<label class="check"><input type="checkbox" id="up-until" ${until ? 'checked' : ''}> לעצור אחרי הנחיתה</label></fieldset>
  <div class="row"><button type="button" class="act go" id="up-go">${w ? 'עדכון המעקב' : 'הפעלה באתר'}</button>${w ? '<button type="button" class="act" id="up-stop">עצירה</button>' : ''}${S.mode === 'sim' ? '' : S.bot ? `<a class="act" id="up-tg" target="_blank" rel="noopener">הפעלה בטלגרם</a>` : '<button type="button" class="act" data-tg>הפעלה בטלגרם</button>'}</div><p class="hint">באתר: כל עוד הדף פתוח. בטלגרם: גם כשהוא סגור.</p>`;
  const link = () => { const a = $('#up-tg'); if (a) a.href = `https://t.me/${encodeURIComponent(S.bot)}?start=${/\d/.test(p.cs) && /^[A-Za-z0-9]{2,8}$/.test(p.cs) ? 'cs_' + p.cs : 'hex_' + p.hex}_${optsNow() || 'l'}${$('#up-until').checked ? 'u' : ''}`; }; link(); el.querySelector('fieldset').onchange = link;
  $('#up-go').onclick = async () => { const o = optsNow(); if (!o) return toast('צריך לסמן לפחות עדכון אחד'); W.set(p.hex, { label: p.cs || p.reg || p.hex, opts: o, until: $('#up-until').checked, st: W.get(p.hex)?.st || { s: p.ground ? 'g' : 'a', alt: p.alt, vr: p.vr || 0, t: Date.now(), em: '', co: countryAt(geo(), p.lat, p.lon), g: gpsBad(p) ? 1 : 0, r: routeFlag(p) ? 1 : 0 } }); saveW(); if (window.Notification?.permission === 'default') Notification.requestPermission().catch(() => {}); toast(`עוקב אחרי ${p.cs || p.reg || p.hex}: ${[...o].map(k => OPTS[k]).join(', ')}`); card(); renderWatches(); };
  if ($('#up-stop')) $('#up-stop').onclick = () => stopWatch(p.hex);
}
function stopWatch(h) { W.delete(h); saveW(); renderWatches(); if (S.sel) card(); }
const routeFlag = p => { const d = S.cmp.dev.get(p.hex); return d ? devText(d) : (S.flags.get(p.hex) || []).find(e => ['turnback', 'reroute', 'jump', 'hold'].includes(e.kind))?.text || ''; };
function toast(text, hex) { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = () => { b.remove(); if (hex && S.planes.has(hex)) select(hex, true); }; $('#toasts').append(b); while ($('#toasts').children.length > 4) $('#toasts').firstChild.remove(); setTimeout(() => b.remove(), 12000); }
const SITE = { takeoff: 'המריא', landed: 'נחת', probably: 'כנראה נחת, הקליטה נעלמה בהנמכה', air: 'באוויר', emergency: 'משדר קוד חירום' };
let watchAt = 0;
function checkWatches() {
  if (!W.size) return; const T = S.mode === 'sim' ? S.sim.t : Date.now(); if (T - watchAt < (S.mode === 'sim' ? 60e3 : 15e3)) return; watchAt = T; let dirty = false;
  for (const [h, w] of [...W]) {
    const p = S.planes.get(h), fresh = p && !p.snap; if (!fresh && (S.liveErr || S.mode === 'snap')) continue; const flew = w.st.s === 'a';
    const a = fresh ? { hex: h, cs: p.cs, ground: p.ground, alt: p.alt, gs: p.gs || 0, vr: p.vr || 0, sq: p.sq, bad: gpsBad(p), lat: p.lat, lon: p.lon } : null; if (a && w.t === p.t) continue; if (p) w.t = p.t;
    for (const e of observe(w.st, a, T, { country: a && geo().length ? countryAt(geo(), a.lat, a.lon) : undefined, route: a ? routeFlag(p) : undefined })) if (wanted(e, w.opts)) {
      const text = eventText(e, w.label) || `${w.label} ${SITE[e.k]}`; toast(text, h); S.events.push({ t: T, key: h + e.k + T, kind: 'watch', level: 2, text: text.replace(/^\S+ /, ''), hex: h, cs: w.label, lat: w.st.lat, lon: w.st.lon });
      if (window.Notification?.permission === 'granted') try { new Notification('FALILO SKYWATCH', { body: text }); } catch {}
    }
    if (w.until && flew && w.st.s === 'g') { toast(`המעקב אחרי ${w.label} הסתיים עם הנחיתה`); W.delete(h); } dirty = true;
  }
  if (dirty) { saveW(); renderWatches(); }
}
function renderWatches() { morph($('#watches'), W.size ? `<h3>במעקב</h3>${[...W].map(([h, w]) => `<div class="w" data-k="${esc(h)}"><button type="button" class="act" data-go="${esc(h)}">${esc(w.label)}</button><span>${[...w.opts].map(k => OPTS[k]).join(', ')}${w.until ? ', עד הנחיתה' : ''}</span><button type="button" class="act" data-stop="${esc(h)}">עצירה</button></div>`).join('')}` : ''); }
function setFollow(on) { if (S.follow === on) return; S.follow = on; if (on && map.getZoom() < 6) map.setZoom(6); if (!on) map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); card(); if (on) drawPlanes(); }
function pickAxis(i) {
  S.axisSel = i; if (i !== null) S.sel = null; const g = S.axes[i], el = $('#card'); drawPlanes(); drawLines(); if (!g) { if (!S.sel) el.hidden = true; return; }
  const on = g.hex.map(h => S.planes.get(h)).filter(Boolean), off = on.filter(p => S.cmp.dev.has(p.hex));
  morph(el, `<header><h2 class="he">ציר רגיל</h2><button class="card-x" type="button" aria-label="סגירה">✕</button></header><p class="sub">${on.length === 1 ? 'טיסה אחת באוויר משתמשת' : `${on.length} טיסות באוויר משתמשות`} בציר הזה בדרך כלל. ${off.length ? `<b class="bad">${off.length === 1 ? 'אחת סוטה' : `${off.length} סוטות`} ממנו עכשיו.</b>` : 'כולן בנתיב.'}</p><ul class="mem">${[...off, ...on.filter(p => !off.includes(p))].slice(0, 40).map(p => `<li><button type="button" class="act" data-hex="${esc(p.hex)}">${esc(p.cs)}${off.includes(p) ? `<span class="bad"> ${S.cmp.dev.get(p.hex).km} ק"מ</span>` : ''}</button></li>`).join('')}</ul>`);
  el.hidden = false; el.querySelector('.card-x').onclick = () => pickAxis(null); el.querySelector('.mem').onclick = e => { const h = e.target.closest('button')?.dataset.hex; if (h) select(h, true); };
}
const zoneIso = id => S.zones.find(z => z.id === id)?.iso, zoneHe = id => S.zones.find(z => z.id === id)?.he || id;
function whyHtml(p) {
  const T = S.mode === 'sim' ? S.sim.t : Date.now(), x = explain(p, { dev: S.cmp.dev.get(p.hex), trail: S.trails[p.hex], routes: S.routes, zones: S.air.zones, cmp: S.cmp, risk: S.mode === 'sim' ? null : S.risk, isoOf: zoneIso, heOf: zoneHe, sigmets: S.mode === 'sim' ? [] : S.sigmets, flags: S.flags.get(p.hex), now: T });
  if (x.state === 'normal') return `<p class="ok">בנתיב הרגיל, לפי ${x.n} טיסות קודמות.</p>`;
  if (x.state === 'unknown') return p.kind === 'airliner' || p.kind === 'cargo' ? `<p class="hint">אין עדיין נתיב להשוואה (${x.n} מתוך 3 טיסות קודמות).</p>` : '';
  return `<section class="diff"><h3>מה שונה</h3><ul>${x.what.map(w => `<li>${esc(w)}</li>`).join('')}</ul><h3>${x.why.length ? 'למה, כנראה' : 'למה'}</h3>${x.why.length ? `<ul>${x.why.slice(0, 5).map(w => `<li>${esc(w.text)}${w.url ? ` <a href="${w.url}" target="_blank" rel="noopener">מקור</a>` : ''}</li>`).join('')}</ul>` : '<p>לא נמצאה סיבה במקורות שהמערכת בודקת. ייתכנו רוחות, עומס, או הודעת NOTAM שאינה זמינה לנו.</p>'}</section>`;
}
const tgLink = (kind, v) => `https://t.me/${encodeURIComponent(S.bot)}?start=${kind}_${encodeURIComponent(v)}`;
const KMH = 1.852, M = .3048;
/* תמונת המטוס מוויקישיתוף: תמונות ברישיון חופשי, עם שם הצלם, הרישיון וקישור. האלמנט נשמר כדי שלא יהבהב בכל עדכון */
async function freePhoto(reg) {
  const ask = async q => {
    const u = 'https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({ action: 'query', generator: 'search', gsrsearch: q + ' filetype:bitmap', gsrnamespace: 6, gsrlimit: 3, prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: 480, iiextmetadatafilter: 'Artist|LicenseShortName', format: 'json', formatversion: 2, origin: '*' });
    for (let i = 0; i < 2; i++) { const r = await fetch(u).catch(() => ({ status: 429 })); if (r.ok) return (await r.json()).query?.pages || []; if (r.status !== 429) break; if (!i) await sleep(11e3); } throw 0; // עומס אצלם חוזר בלי הרשאת קריאה, ולכן נראה כמו ניתוק
  };
  const plain = h => new DOMParser().parseFromString(h || '', 'text/html').body.textContent.trim().slice(0, 60);
  for (const q of [`intitle:"${reg}"`, `"${reg}" aircraft`]) { const f = (await ask(q)).sort((a, b) => a.index - b.index)[0]?.imageinfo?.[0]; if (f?.thumburl) return { src: f.thumburl, link: f.descriptionurl, by: plain(f.extmetadata?.Artist?.value) || 'לא צוין', lic: plain(f.extmetadata?.LicenseShortName?.value) }; }
  return null;
}
const photos = new Map();
function photo(p) {
  if (S.mode === 'sim' || !/^[0-9a-f]{6}$/.test(p.hex)) return null; if (photos.has(p.hex)) return photos.get(p.hex);
  const el = document.createElement('figure'); el.innerHTML = '<div class="ph">טוען תמונה</div>'; photos.set(p.hex, el);
  (async () => {
    const none = t => (el.innerHTML = `<div class="ph small">${t}</div>`);
    const look = p.reg ? ` <a href="https://www.planespotters.net/search?q=${encodeURIComponent(p.reg)}" target="_blank" rel="noopener">חיפוש באתר תמונות</a>` : '';
    try {
      const f = /^[A-Za-z0-9-]{3,10}$/.test(p.reg) && await freePhoto(p.reg); if (!f) return none('אין תמונה חופשית של המטוס הזה.' + look);
      if (![f.src, f.link].every(x => /^https:\/\/(upload|commons)\.wikimedia\.org\//.test(x))) return none('אין תמונה חופשית של המטוס הזה.' + look);
      el.innerHTML = `<a href="${esc(f.link)}" target="_blank" rel="noopener"><img src="${esc(f.src)}" alt="תמונה של ${esc(p.reg)}"></a><figcaption>צילום: <bdi>${esc(f.by)}</bdi>${f.lic ? `, <bdi>${esc(f.lic)}</bdi>` : ''}, ויקישיתוף</figcaption>`;
      el.querySelector('img').onerror = () => none('התמונה לא נטענה');
    } catch { none('התמונה לא זמינה כרגע'); setTimeout(() => photos.delete(p.hex), 120e3); }
  })();
  return el;
}
function card() {
  const el = $('#card'), p = selected(); if (!p) { if (S.axisSel === null) el.hidden = true; S.sel = null; S.follow = false; return; }
  const ev = (S.flags.get(p.hex) || []).filter(e => e.kind !== 'offroute'), vr = p.vr === null || Math.abs(p.vr) < 200 ? 'שיוט' : `${p.vr > 0 ? 'נסיקה' : 'הנמכה'} ${nf(Math.abs(p.vr) * M)} מ׳ לדקה`;
  const foc = document.activeElement?.id, top = el.scrollTop;
  const row = (h, v, x = '', t) => `<tr><th scope="row">${h}</th><td${t ? ' class="t"' : ''}>${v}${x ? `<small>${x}</small>` : ''}</td></tr>`, no = 'לא ידוע';
  morph(el, `<header><h2>${esc(p.cs || p.reg || p.hex)}</h2><button class="card-x" type="button" aria-label="סגירה">✕</button></header>
  <p class="sub">${esc([p.desc || p.type, KINDS[p.kind] + (role(p) ? ` (${ROLES[role(p)]})` : ''), p.country].filter(Boolean).join(', '))}</p>${ev.map(e => `<p class="why l${e.level}">${esc(e.text)}</p>`).join('')}
  ${S.mode !== 'sim' && (p.snap || Date.now() - p.t > FRESH) && !p.ground ? `<p class="est">${Date.now() - p.t > CAP ? `הנתון ישן, מ-${hhmm(p.t)}. המטוס כבר לא זז במפה, כי אי אפשר להעריך איפה הוא.` : `מיקום משוער: נקלט ${ago(Date.now() - p.t)}, ומצויר לפי המהירות והכיוון.`}</p>` : ''}
  ${mil?.extra(p) || ''}${legHtml(p)}
  <table class="data"><tbody>${row('גובה', p.ground ? 'על הקרקע' : p.alt === null ? no : `${nf(p.alt * M)} מ׳`, p.ground || p.alt === null ? '' : `${nf(p.alt)} רגל`)}${row('מהירות', p.gs === null ? no : `${nf(p.gs * KMH)} קמ"ש`, p.gs === null ? '' : `${nf(p.gs)} קשר`)}${row('מצב', p.ground ? 'על הקרקע' : vr, '', 1)}${row('כיוון', p.trk === null ? no : nf(p.trk) + '°')}${row('מעל', esc(countryAt(geo(), p.lat, p.lon) || 'ים'), '', 1)}${row('רישום', esc(p.reg || no))}${row('GPS', !p.adsb || p.nacp === null ? no : gpsBad(p) ? 'משובש' : 'תקין', '', 1)}${p.src ? row('מיקום', p.src, esc(SRC_HE[p.src][0])) : ''}${row('נקלט', S.mode === 'sim' ? 'הדמיה' : hhmm(p.t), p.snap ? 'נתון שמור' : '')}</tbody></table>
  <div class="acts"><button type="button" class="act ${S.follow ? 'on' : ''}" id="follow" aria-pressed="${S.follow}">${S.follow ? 'עוקב, לחיצה לעצירה' : 'מעקב במפה'}</button><button type="button" class="act" id="fit">כל המסלול</button></div>
  <details class="up${W.has(p.hex) ? ' on' : ''}" id="up" data-keep></details>
  ${whyHtml(p)}<div id="photo" data-keep></div>`);
  updates(p);
  const ph = photo(p); if (ph) { if ($('#photo').firstChild !== ph) $('#photo').replaceChildren(ph); } else $('#photo').replaceChildren();
  el.hidden = false; el.scrollTop = top; if (foc === 'follow') $('#follow').focus({ preventScroll: true });
  el.querySelector('.card-x').onclick = () => select(null); $('#follow').onclick = () => setFollow(!S.follow); $('#fit').onclick = () => fitTrack(p); const b = el.querySelector('[data-tg]'); if (b) b.onclick = () => openSettings('tg');
}
async function loadBot() { const u = proxyUrl(); if (!u) return (S.bot = null); try { S.bot = (await (await fetch(u + '/telegram/info')).json()).bot || null; } catch { S.bot = null; } if (S.sel) card(); }

/* ================= מקורות ================= */
function put(p) {
  S.planes.set(p.hex, p);
  const t = (S.trails[p.hex] ??= []), l = t.at(-1); if (!l || p.t - l[0] >= 9000) t.push([p.t, p.lat, p.lon, p.alt, p.trk]); if (t.length > 500) t.shift();
}
function flag(p) {
  const e = inspect(p, S.trails[p.hex]), d = S.cmp.dev.get(p.hex); if (d) e.push({ kind: 'offroute', level: 2, text: devText(d) }); if (e.length) S.flags.set(p.hex, e); else S.flags.delete(p.hex);
  const T = S.mode === 'sim' ? S.sim.t : Date.now();
  for (const x of e) if (x.level >= 2) { const key = p.hex + x.kind; if (!S.events.some(q => q.key === key && T - q.t < 3 * 3600e3)) S.events.push({ t: T, key, ...x, hex: p.hex, cs: p.cs || p.reg || p.hex, lat: p.lat, lon: p.lon }); }
}
const getIntel = async f => { const b = dataBase(), r = await fetch(/\/data\/$/.test(b) && /^https/.test(b) ? b.replace(/data\/$/, 'intel/') + f : 'data/' + f, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return r.json(); };
async function getJson(f) { const r = await fetch(dataBase() + f, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return r.json(); }
async function loadSnapshot() {
  try {
    const live = await getJson('live.json');
    const [h, g, e, k, ro, wx] = await Promise.all(['history.json', 'grid.json', 'events.json', 'risk.json', 'routes.json', 'sigmets.json'].map(f => getJson(f).catch(() => null)));
    if (S.mode === 'sim') return;
    loadHealth(); S.snapT = live.t; S.risk = k || S.risk; S.routes = ro || S.routes; S.sigmets = wx?.items || []; axesAt = 0; S.runs = h?.runs || []; S.grid = g; S.err = '';
    const own = S.events.filter(x => !x.key?.startsWith('z') && !e?.events.some(y => y.key === x.key)); S.events = [...(e?.events || []), ...(S.mode === 'live' ? own : [])];
    if (S.mode !== 'sim') loadWorld();
    for (const x in live.trails) if (!S.trails[x] || S.mode !== 'live') S.trails[x] = live.trails[x];
    // במצב חי: הנתונים השמורים ממלאים את המפה עד שמגיעה תשובה חיה, או כשהמקור החי חסום
    if (S.mode === 'live' && Date.now() - live.t < OLD && live.t !== S.seeded) { S.seeded = live.t; for (const r of live.planes) { const p = unpack(r), had = S.planes.get(p.hex); if (!had || had.t < p.t && (had.snap || Date.now() - had.t > FRESH)) { p.snap = true; S.planes.set(p.hex, p); } } compare(); for (const p of S.planes.values()) if (p.snap) flag(p); }
    if (S.mode === 'snap') { worldT = 0; S.planes = new Map(live.planes.map(r => { const p = unpack(r); return [p.hex, p]; })); S.flags.clear(); compare(); for (const p of S.planes.values()) flag(p); }
    analyse();
  } catch { if (!S.snapT) S.err = 'אין עדיין נתונים'; }
  refresh();
}
// שאר העולם: נתונים שמורים שמוצגים בחיוור, עד שמגיע נתון חי מהאזור
let worldT = 0;
async function loadWorld() {
  try { const w = await getJson('world-planes.json'); if (w.t === worldT || Date.now() - w.t > OLD || S.mode === 'sim') return; worldT = w.t; S.seeded = w.t;
    for (const [h, p] of S.planes) if (p.world) S.planes.delete(h);
    for (const r of w.planes) { const p = unpack(r), had = S.planes.get(p.hex); if (!had || had.snap && had.t < p.t) { p.snap = p.world = true; S.planes.set(p.hex, p); const e = inspect(p); if (e.length) S.flags.set(p.hex, e); } } refresh(); } catch {}
}
const compare = () => (S.cmp = compareRoutes(S.planes.values(), S.trails, S.routes, S.zones, S.mode === 'sim' ? S.sim.t : Date.now()), buildAxes(), S.cmp);
function analyse() {
  S.air = mergeRoutes(assessZones(S.zones, S.runs), S.cmp);
  const lv = Object.fromEntries(S.air.zones.map(z => [z.id, z.level]));
  if (S.prevLevels) for (const z of S.air.zones) if (z.level >= 2 && (S.prevLevels[z.id] || 0) < 2) {
    if (S.mode === 'sim') S.events.push({ t: S.sim.t, key: 'z' + z.id, kind: 'zone', level: z.level, zone: z.id, cs: z.he, text: z.reasons.map(r => r.text).join('; ') });
    else if (store.get('sw-notify') && window.Notification?.permission === 'granted') try { new Notification(`שינוי חריג: ${z.he}`, { body: z.reasons.map(r => r.text).join('\n') }); } catch {}
  }
  S.prevLevels = lv;
}
function refresh() { status(); renderPlanes(); renderAir(); renderRisk(); renderLog(); drawLayers(); if (S.sel) card(); }

function circles() {
  const b = map.getBounds(), c = map.getCenter(), s = Math.max(-80, b.getSouth()), n = Math.min(80, b.getNorth()), w = b.getWest(), e = b.getEast();
  const r = dist(c.lat, c.lng, n, e); if (r <= 250) return { list: [r <= 200 ? [Math.round(c.lat), Math.round(c.lng), 250] : [c.lat, c.lng, 250]], all: true }; // מרכז מעוגל: כל המכשירים שמסתכלים על אותו אזור חולקים בקשה אחת
  const out = [], rows = Math.max(1, Math.ceil((n - s) * 60 / 350));
  for (let i = 0; i < rows; i++) { const la = s + (n - s) * (i + .5) / rows, wid = (e - w) * 60 * Math.cos(la * Math.PI / 180), cols = Math.max(1, Math.ceil(wid / 350)); for (let j = 0; j < cols; j++) out.push([la, w + (e - w) * (j + .5) / cols, 250]); }
  out.sort((x, y) => dist(c.lat, c.lng, x[0], x[1]) - dist(c.lat, c.lng, y[0], y[1])); return { list: out.slice(0, 14), all: out.length <= 14 };
}
const wrap = x => ((x + 540) % 360) - 180, sleep = ms => new Promise(r => setTimeout(r, ms));
function prune() {
  const now = Date.now(); for (const h in S.trails) { const l = S.trails[h].at(-1); if (!S.planes.has(h) && (!l || now - l[0] > 40 * 60e3)) delete S.trails[h]; }
  if (S.events.length > 500) S.events = S.events.sort((a, b) => a.t - b.t).slice(-400);
  for (const m of [S.route, photos, S.trace]) while (m.size > 120) m.delete(m.keys().next().value);
}
setInterval(() => { if (S.mode === 'live') prune(); }, 60e3);
let gen = 0;
let gate = Promise.resolve();
// מתווך מרוחק חולק כתובת עם אתרים אחרים, ולכן שואלים אותו לאט. חסימה מאטה עוד, והצלחות מחזירות לקצב הרגיל
const remote = () => /^https?:/.test(proxyUrl()), PACE = { min: 5000, now: 5000 }, pace = () => (remote() ? PACE.now : 1300), many = () => (remote() ? Math.max(6000, pace()) : pace()); // המתווך אומר כל כמה זמן מותר לשאול, לפי המקור הפעיל (X-Next)
const ttl = p => (p.kind === 'mil' ? Math.max(S.ttl || 75e3, 260e3) : S.ttl || 75e3), OLD = 90 * 60e3;
async function api(path) { const turn = gate; let free; gate = new Promise(r => (free = r)); await turn; setTimeout(free, remote() ? 1200 : 1150); const r = await fetch(proxyUrl() + path); if (!r.ok) { if (r.status === 429) PACE.now = Math.min(30e3, PACE.now * 1.6); throw Object.assign(new Error(r.status), { status: r.status }); } const next = +r.headers.get('X-Next'); if (next) PACE.min = Math.min(60, Math.max(4, next)) * 1000; PACE.now = PACE.now > PACE.min ? Math.max(PACE.min, PACE.now * .8) : PACE.min; const j = await r.json(), ac = j.ac || []; ac.stale = +(r.headers.get('X-Stale') || 0); ac.src = r.headers.get('X-Source') || ''; if (ac.src) S.src = ac.src; ac.at = typeof j.now === 'number' && j.now > 1e12 ? Math.min(Date.now(), j.now) : Date.now(); return ac; }
let farAt = 0;
// ל-FlyItalyADSB פחות מקלטים באזור, ולכן מטוס שהאיסוף ראה והוא לא, נשאר כמשוער ולא נמחק
const thin = s => /italy/i.test(s || '');
// לולאה שנפלה על שגיאה לא צפויה מתחילה שוב לבד
const steady = loop => { const live = loop === liveLoop, my = gen + (live ? 1 : 0); loop().catch(e => { console.warn('loop', e); setTimeout(() => { if (S.mode !== 'live' || gen !== my) return; steady(loop); if (live) steady(milLoop); }, 4000); }); };
async function liveLoop() {
  const my = ++gen; let fails = 0;
  while (my === gen && S.mode === 'live') {
    if (document.hidden) { await sleep(1500); continue; }
    const { list, all } = circles(), key = map.getCenter().toString() + map.getZoom(); S.partial = !all;
    for (const [la, lo, r] of list) {
      if (my !== gen || document.hidden) break;
      try {
        const ac = await api(`/point/${la.toFixed(1)}/${wrap(lo).toFixed(1)}/${r}`), now = Date.now(); if (my !== gen) return;
        // תשובה חיה מחליפה את תמונת המצב השמורה באזור הזה
        for (const [h, p] of S.planes) if (p.snap && !ac.stale && now - p.t < CAP * 6 && dist(la, lo, p.lat, p.lon) < r && !(thin(ac.src) && now - p.t < CAP)) { S.planes.delete(h); S.flags.delete(h); }
        for (const a of ac) { const p = normalize(a, ac.at); if (p && ac.stale > 20) { const had = S.planes.get(p.hex); if (!had || had.t < p.t) { p.snap = true; S.planes.set(p.hex, p); } continue; } if (p && now - p.t < 120e3) { p.got = now; put(p); flag(p); } }
        S.lastLive = Math.max(S.lastLive || 0, now - ac.stale * 1000); S.liveErr = ac.stale > 60 ? 'המקור החי בהפסקה קצרה' : ''; fails = 0;
      } catch (e) { if (my !== gen) return; fails++; S.busy = e.status === 429; if (fails > 1 || e.status === 429) S.liveErr = e.status === 429 ? 'המקור החי בהפסקה קצרה' : 'אין חיבור למקור החי'; refresh(); await sleep((e.status === 429 && remote() ? Math.min(60e3, 10e3 * 2 ** (fails - 1)) : Math.min(30e3, 2000 * 2 ** fails)) * (.8 + Math.random() * .4)); /* אקראיות קטנה, כדי שכל הצופים לא יחזרו באותו רגע */ }
      const far = [...W.keys()].filter(h => /^[0-9a-f]{6}$/.test(h) && Date.now() - (S.planes.get(h)?.got || 0) > 60e3).slice(0, 20); if (far.length && !S.liveErr && Date.now() - farAt > 60e3) { farAt = Date.now(); try { const ac = await api('/hex/' + far.join(',')); if (my !== gen) return; for (const a of ac) { const p = normalize(a, ac.at); if (p) { p.got = Date.now(); put(p); flag(p); } } } catch {} }
      const sp = selected(); if (sp && !S.liveErr && Date.now() - (sp.got || 0) > (S.follow ? 10e3 : 30e3)) try { const now = Date.now(), p = (await api('/hex/' + sp.hex)).map(a => normalize(a, now)).find(Boolean); if (my !== gen) return; if (p) { p.got = now; put(p); flag(p); } } catch {}
      S.ttl = Math.max(75e3, list.length * (many() + 1500) * 1.5 + 30e3); const T = Date.now();
      // מטוס שנעלם מאזור שמתעדכן נמחק. מטוס מחוץ לאזור, או כשהמקור חסום, ממשיך כמשוער
      for (const [h, p] of S.planes) { if (T - p.t > OLD) { S.planes.delete(h); S.flags.delete(h); } else if (!p.snap && T - (p.got || 0) > ttl(p)) { if (!S.liveErr && list.some(([a, o, r]) => dist(a, o, p.lat, p.lon) < r * .9)) { S.planes.delete(h); S.flags.delete(h); } else p.snap = true; } }
      move.prune(h => S.planes.has(h));
      compare(); for (const h of S.cmp.dev.keys()) flag(S.planes.get(h));
      S.air = mergeRoutes(assessZones(S.zones, S.runs), S.cmp); renderAir();
      status(); renderPlanes(); renderLog(); checkWatches(); if (S.sel) card(); if (L.gps) drawLayers();
      await sleep(list.length === 1 ? Math.max(pace(), remote() && !S.follow ? 8000 : 0) : all ? many() : Math.max(10e3, many())); // במבט עולמי התנועה קטנה מפיקסל, והנתונים מהאיסוף מספיקים
      if (key !== map.getCenter().toString() + map.getZoom()) break;
    }
  }
}
async function milLoop() {
  const my = gen;
  while (my === gen && S.mode === 'live') {
    if (!document.hidden) try { const ac = await api('/mil'), now = Date.now(); if (my !== gen) return; for (const a of ac) { const p = normalize(a, ac.at); if (p && now - p.t < 120e3) { p.got = now; put(p); flag(p); } } renderPlanes(); } catch {}
    await sleep(remote() ? Math.max(90e3, PACE.min * 6) : 30e3);
  }
}
async function worldSearch() {
  const q = $('#q').value.trim().replace(/\s/g, ''), btn = $('#world'); if (!q) return $('#q').focus();
  const here = shown.filter(p => F.kinds.has(p.kind) && passes(p)); if (here.length === 1) return select(here[0].hex, true);
  if (!proxyUrl() || S.mode === 'sim') { $('#count').textContent = S.mode === 'sim' ? 'חיפוש עולמי לא זמין בהדמיה' : 'חיפוש עולמי דורש מתווך לנתונים חיים'; return; }
  btn.disabled = true; let hit = null, bad = false;
  for (const p of [...(/\d/.test(q) && !q.includes('-') ? variants(q).slice(0, 4).map(v => `/callsign/${v}`) : []), /^[A-Za-z0-9-]{2,10}$/.test(q) && `/reg/${q.toUpperCase()}`, /^[0-9a-fA-F]{6}$/.test(q) && `/hex/${q.toLowerCase()}`].filter(Boolean)) {
    for (let i = 0; i < 3 && !hit; i++) try { hit = (await api(p)).map(a => normalize(a)).find(Boolean); bad = false; break; } catch { bad = true; await sleep(1500); }
    if (hit) break;
  }
  btn.disabled = false;
  if (!hit) { $('#count').textContent = bad ? 'החיפוש נכשל, כדאי לנסות שוב' : 'לא נמצא מטוס באוויר עם הפרטים האלה'; const v = !bad && /\d/.test(q) && !q.includes('-') && variants(q)[0]; if (v && S.bot) { const a = document.createElement('a'); a.href = tgLink('cs', v); a.target = '_blank'; a.rel = 'noopener'; a.textContent = ` הודעה בטלגרם כש-${v} תמריא`; $('#count').append(a); } return; }
  hit.got = Date.now(); put(hit); flag(hit); select(hit.hex, true);
}

/* ================= מצבים ================= */
let simTimer = 0;
function start() {
  worldT = 0;
  S.follow = false; S.axes = []; S.axisSel = null; axesAt = 0;
  clearInterval(simTimer); S.sim = null; $('#sim').hidden = true; gen++;
  Object.assign(S, { planes: new Map(), trails: {}, events: [], runs: [], grid: null, routes: {}, cmp: { dev: new Map(), avoid: {}, via: {}, checked: 0 }, prevLevels: null, seeded: 0, trace: new Map(), snapT: 0, air: { zones: [] }, sel: null, liveErr: '', lastLive: 0 }); S.flags.clear();
  began = Date.now(); S.mode = proxyUrl() ? 'live' : 'snap'; card(); refresh(); loadSnapshot(); if (S.mode === 'live') { steady(liveLoop); steady(milLoop); } loadBot();
}
function startSim() {
  gen++; clearInterval(simTimer); S.follow = false; S.axes = []; S.axisSel = null; axesAt = 0; S.mode = 'sim'; status();
  setTimeout(() => {
    const s = (S.sim = new Sim(S.zones)); Object.assign(S, { events: [], prevLevels: null, sel: null, cmp: { dev: new Map(), avoid: {}, via: {}, checked: 0 } }); S.flags.clear(); $('#sim').hidden = false; $('#sim-play').textContent = 'השהיה'; map.jumpTo({ center: [47, 33.5], zoom: innerWidth <= 800 ? 2.8 : 4.3 });
    let ran = 0;
    const tick = () => {
      s.step(1); S.planes = new Map(s.planes.map(p => [p.hex, p])); S.trails = s.trails; S.routes = s.routes; if (Math.round(s.t / 60e3) % 3 === 0) compare(); for (const h of S.flags.keys()) if (!S.planes.has(h)) S.flags.delete(h);
      for (const p of s.planes) flag(p);
      if (s.lastRun !== ran) { ran = s.lastRun; S.runs = s.runs; S.grid = s.grid; analyse(); renderAir(); drawLayers(); renderLog(); }
      const d = Math.round((s.t - s.closedAt) / 60e3); $('#sim-t').textContent = d < 0 ? `שגרה, עוד ${-d} דקות לסגירה` : `${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')} שעות מאז סגירת המרחב מעל איראן`;
      renderPlanes(); checkWatches(); if (S.sel) card(); if (s.done) { clearInterval(simTimer); $('#sim-play').textContent = 'הסתיים'; }
    };
    S.simTick = tick; tick(); simTimer = setInterval(tick, 250); refresh();
  }, 30);
}

/* ================= אירועי ממשק ================= */
$('#kinds').innerHTML = Object.entries(KINDS).map(([k, v]) => `<button type="button" data-k="${k}" aria-pressed="true">${v}<span>0</span></button>`).join('');
$('#kinds').onclick = e => { const k = e.target.closest('button')?.dataset.k; if (!k) return; const all = Object.keys(KINDS); if (F.kinds.size === all.length) F.kinds = new Set([k]); else { F.kinds.has(k) ? F.kinds.delete(k) : F.kinds.add(k); if (!F.kinds.size) F.kinds = new Set(all); } renderPlanes(); };
$('#q').oninput = e => { F.q = e.target.value.trim().toLowerCase(); iata = /^[a-z0-9]{2}\s?\d{1,4}$/.test(F.q) ? variants(F.q) : null; renderPlanes(); };
$('#search').onsubmit = e => { e.preventDefault(); worldSearch(); };
for (const id of ['#alt0', '#alt1', '#spd0', '#country', '#only-alert', '#hide-ground', '#sort']) $(id).addEventListener('input', renderPlanes);
$('#reset').onclick = () => { for (const id of ['#alt0', '#alt1', '#spd0', '#country', '#q']) $(id).value = ''; $('#only-alert').checked = false; $('#hide-ground').checked = true; F.q = ''; F.kinds = new Set(Object.keys(KINDS)); renderPlanes(); };
$('#list').onclick = e => { if (e.target.closest('[data-sim]')) return startSim(); const h = e.target.closest('button')?.dataset.hex; if (h) select(h, true); };
$('#zones').onclick = e => { const id = e.target.closest('.z')?.dataset.z; if (!id) return; open.has(id) ? open.delete(id) : open.add(id); const z = S.zones.find(x => x.id === id); map.fitBounds(z.bb, { padding: 60, maxZoom: 7 }); renderAir(); };
$('#log').onclick = e => { const i = e.target.closest('button')?.dataset.i, x = S.logView?.[i]; if (!x) return; if (x.zone) return map.fitBounds(S.zones.find(z => z.id === x.zone).bb, { padding: 60, maxZoom: 7 }); if (S.planes.has(x.hex)) select(x.hex, true); else map.easeTo({ center: [x.lon, x.lat], zoom: 6 }); };
$('#rq').oninput = e => { rq = e.target.value; renderRisk(); };
$('#rlv').onclick = e => { const b = e.target.closest('button'); if (b) { rl = rl === +b.dataset.l ? 0 : +b.dataset.l; renderRisk(); } };
$('#risk').onclick = e => { const i = e.target.closest('.z')?.dataset.iso; if (i) { openC.has(i) ? openC.delete(i) : openC.add(i); renderRisk(); } };
/* כתובת: #air, #risk, #log לתצוגה, ו-#p=HEX למטוס. חזרה אחורה עובדת */
const TABS = { planes: 'tab-planes', mil: 'tab-mil', air: 'tab-air', risk: 'tab-risk', log: 'tab-log' }; let navLock = false;
const hashNow = () => { const t = tabs.find(b => b.getAttribute('aria-selected') === 'true')?.id.slice(4); return [t || '', S.sel ? 'p=' + S.sel : ''].filter(Boolean).join('&'); };
function nav(push) { if (navLock || S.mode === 'sim') return; const h = hashNow(), cur = location.hash.slice(1); if (h === cur) return; history[push ? 'pushState' : 'replaceState'](null, '', location.pathname + location.search + (h ? '#' + h : '')); }
async function fromHash() {
  const ps = location.hash.slice(1).split('&'), t = ps.find(x => TABS[x]), hex = /^p=([0-9a-f~]{6,7})$/.exec(ps.find(x => x.startsWith('p=')) || '')?.[1];
  navLock = true; show(t ? $('#' + TABS[t]) : null); if (!hex) { if (S.sel) select(null); navLock = false; return; }
  for (let i = 0; i < 24 && !S.planes.has(hex) && !S.lastLive && !S.snapT && !S.err; i++) await sleep(500);
  if (!S.planes.has(hex) && S.mode === 'live') try { const p = (await api('/hex/' + hex)).map(a => normalize(a)).find(Boolean); if (p) { p.got = Date.now(); put(p); flag(p); } } catch {}
  if (S.planes.has(hex)) select(hex, true); else { toast('המטוס שבקישור לא נקלט כרגע'); say('המטוס שבקישור לא נקלט כרגע'); }
  navLock = false;
}
addEventListener('popstate', fromHash);
const tabs = $$('.tabs [role=tab]'), NAMES = { planes: 'חיפוש וסינון', mil: 'תמונה צבאית', air: 'מרחב אווירי', risk: 'לאן לטוס', log: 'אירועים ומעקבים' };
// סגירת החיפוש מנקה את הטקסט, כדי שהמפה לא תישאר מסוננת בלי שרואים למה
const show = t => { if (!t && F.q) { $('#q').value = F.q = ''; iata = null; } $('#panel').hidden = !t; document.body.classList.toggle('open', !!t); if (t) { $('#ptitle').textContent = NAMES[t.id.slice(4)]; if (innerWidth <= 800 && (S.sel || S.objSel || S.axisSel !== null)) { S.objSel = null; S.axisSel = null; S.sel = null; S.follow = false; $('#card').hidden = true; } } tabs.forEach((b, i) => { const on = b === t; b.setAttribute('aria-selected', on); b.tabIndex = on || (!t && !i) ? 0 : -1; $('#' + b.getAttribute('aria-controls')).hidden = !on; }); renderPlanes(); if (t?.id === 'tab-mil') mil?.render(); };
const closePanel = () => { if (!$('#panel').hidden) show(null); };
tabs.forEach((b, i) => { b.onclick = () => { show(b.getAttribute('aria-selected') === 'true' ? null : b); nav(true); if (b.id === 'tab-planes' && !$('#panel').hidden && innerWidth > 800) $('#q').focus(); }; b.onkeydown = e => { const d = { ArrowLeft: 1, ArrowRight: -1 }[e.key]; if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; show(n); n.focus(); } }; });
$('#pclose').onclick = () => { show(null); nav(true); };
$('#watches').onclick = e => { const g = e.target.closest('[data-go]')?.dataset.go, x = e.target.closest('[data-stop]')?.dataset.stop; if (x) stopWatch(x); else if (g) S.planes.has(g) ? select(g, true) : toast('המטוס לא נקלט כרגע'); };
$('#layers').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.id === 'lg-b') return b.setAttribute('aria-pressed', document.body.classList.toggle('lg')); const k = b.dataset.l; L[k] = !L[k]; b.setAttribute('aria-pressed', L[k]); drawLayers(); drawPlanes(); drawLines(); };
/* ================= מצב המערכת ================= */
async function loadHealth() { S.health = await getJson('health.json').catch(() => null); const u = proxyUrl(); if (u) try { const r = await fetch(u + '/health'), j = await r.json(); S.proxy = r.ok && j.version ? j : { version: null }; } catch { S.proxy = { version: null }; } if ($('#settings').open) renderHealth(); }
function renderHealth() {
  const H = S.health, P = S.proxy, u = proxyUrl(), row = (ok, name, text) => `<li><i class="${ok === true ? 'ok' : ok === false ? 'bad' : ''}">${ok === true ? 'תקין' : ok === false ? 'תקלה' : 'לא ידוע'}</i><b>${name}</b><span>${text}</span></li>`, out = [];
  const age = H ? Math.round((Date.now() - H.t) / 60e3) : null, day = H ? H.cycles.filter(t => Date.now() - t < 86400e3).length : 0;
  out.push(row(H ? age <= 25 : null, 'איסוף אוטומטי', H ? `נתון אחרון ${ago(Date.now() - H.t)}. ${day} מחזורים ב-24 שעות, היעד 130.` : 'אין עדיין דוח מהאוסף.'));
  if (H?.world) out.push(row(Date.now() - H.world.t < 30 * 60e3, 'כל העולם', `${nf(H.world.planes)} מטוסים, מהם ${nf(H.world.fresh)} נקלטו ב-12 הדקות שלפני האיסוף האחרון, ${ago(Date.now() - H.world.t)}.`));
  out.push(row(!u ? null : P?.version === VERSION ? true : P ? false : null, 'מתווך', !u ? 'לא הוגדר.' : !P ? 'בודק.' : P.version === VERSION ? `גרסה ${VERSION}, זהה למאגר.` : P.version ? `פרוסה גרסה ${esc(P.version)}, ובמאגר ${VERSION}. צריך להדביק את הקובץ החדש.` : `הגרסה הפרוסה לא מזדהה. במאגר: ${VERSION}. צריך להדביק את הקובץ החדש.`));
  if (P?.version) out.push(row(!!P.clock, 'שעון האיסוף', P.clock ? 'המתווך מפעיל את האוסף כל 10 דקות.' : 'חסר סוד GITHUB_TOKEN, ולכן האיסוף תלוי בתזמון של GitHub.'));
  if (S.mode === 'live') out.push(row(!dark(), 'נתון חי', dark() ? esc(S.liveErr || 'אין נתון חי כבר יותר מדקה') : S.liveErr ? 'הפסקה קצרה במקור. המטוסים ממשיכים לזוז לפי הערכה.' : S.lastLive ? `עודכן ${since(S.lastLive)}${S.src ? `, מקור ${esc(S.src)}` : ''}.` : 'מתחבר.'));
  for (const [n, x] of Object.entries(H?.sources || {})) out.push(row(x.okAt && (!x.failAt || x.okAt >= x.failAt), esc(n), `${x.today || 0} בקשות היום${x.cap ? ` מתוך ${x.cap}` : ''}.${x.failAt ? ` כשל אחרון ${ago(Date.now() - x.failAt)}${x.err ? `: ${esc(x.err)}` : ''}.` : ''}`));
  morph($('#health'), out.join(''));
}
function openSettings(focus) { loadHealth(); renderHealth();
  $('#set-proxy').value = store.get('sw-proxy') || cfg.proxy; $('#set-notify').checked = !!store.get('sw-notify'); $('#set-intro').checked = store.get('sw-intro-off') !== '1';
  $('#set-state').textContent = S.mode === 'live' ? 'מחובר לנתונים חיים דרך מתווך. ניתוח האזורים מתעדכן מהאוסף כל כ-10 דקות.' : S.mode === 'sim' ? 'מוצגת הדמיה.' : S.snapT ? `מוצגת תמונת מצב מ-${hhmm(S.snapT)}. לעדכון כל כמה שניות צריך מתווך.` : 'האוסף עדיין לא רץ. ב-GitHub: לשונית Actions, ואז collect ו-Run workflow.';
  $('#set-tg').innerHTML = S.bot ? `מחובר לבוט <a href="https://t.me/${esc(S.bot)}" target="_blank" rel="noopener" dir="ltr">@${esc(S.bot)}</a>. לוחצים על מטוס ובוחרים הודעה, או שולחים לבוט מספר טיסה כמו LY001.` : proxyUrl() ? 'המתווך פועל, אבל לא הוגדר בו בוט. ההוראות ב-README, בסעיף "הודעות בטלגרם".' : 'כדי לקבל הודעות צריך את המתווך ובוט טלגרם אישי. ההקמה חד-פעמית, וההוראות ב-README בסעיף "הודעות בטלגרם".';
  for (const k in UI) if ($('#ui-' + k)) { $('#ui-' + k).value = UI[k] * 100; $('#ui-' + k + '-o').textContent = Math.round(UI[k] * 100) + '%'; }
  $('#settings').showModal(); if (focus === 'tg') $('#set-tg').scrollIntoView({ block: 'center' });
}
$('#status').onclick = $('#gear').onclick = () => openSettings();
for (const k of ['country', 'city', 'plane']) $('#ui-' + k).oninput = e => { UI[k] = e.target.value / 100; $('#ui-' + k + '-o').textContent = e.target.value + '%'; store.set('sw-ui', JSON.stringify(UI)); applyUI(); };
$('#set-intro').onchange = e => store.set('sw-intro-off', e.target.checked ? '' : '1');
$('#ui-reset').onclick = () => { Object.assign(UI, { country: 1, city: 1, plane: 1 }); store.set('sw-ui', JSON.stringify(UI)); applyUI(); for (const k in UI) { $('#ui-' + k).value = 100; $('#ui-' + k + '-o').textContent = '100%'; } };
fetch('https://tiles.openfreemap.org/planet').then(r => r.json()).then(j => { const m = /planet\/(\d{4})(\d\d)(\d\d)/.exec(j.tiles?.[0] || ''); if (m) $('#map-ver').textContent = `המפה: OpenStreetMap, גרסה מ-${+m[3]}.${+m[2]}.${m[1]}.`; }).catch(() => {});
$('#settings').onclose = async () => {
  const v = $('#settings').returnValue; $('#settings').returnValue = '';
  if (v === 'sim') return startSim(); if (v !== 'save') return;
  const u = $('#set-proxy').value.trim(), was = proxyUrl(); if (u && !/^https:\/\//.test(u)) { $('#notice').textContent = 'כתובת המתווך צריכה להתחיל ב-https. ההגדרה לא נשמרה.'; $('#notice').hidden = false; return; } store.set('sw-proxy', u === cfg.proxy ? '' : u);
  let n = $('#set-notify').checked; if (n && window.Notification) n = (await Notification.requestPermission()) === 'granted'; store.set('sw-notify', n ? '1' : ''); if (proxyUrl() !== was || S.mode === 'sim') start();
};
$('#sim-exit').onclick = start; $('#sim-restart').onclick = startSim;
$('#sim-play').onclick = e => { if (S.sim.done) return; if (simTimer) { clearInterval(simTimer); simTimer = 0; e.target.textContent = 'המשך'; } else { simTimer = setInterval(S.simTick, 250); e.target.textContent = 'השהיה'; } };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#settings').open) { if (mil?.replaying()) mil.stop(); else if (S.sel || S.objSel || S.axisSel !== null) { pickAxis(null); select(null); } else { closePanel(); nav(true); } } });

await ready;
/* ================= תמונה צבאית ================= */
const when = t => { const d = new Date(t), n = new Date(), k = Math.round((new Date(d).setHours(0, 0, 0, 0) - n.setHours(0, 0, 0, 0)) / 86400e3); return (k === 0 ? '' : k === -1 ? 'אתמול ' : k === 1 ? 'מחר ' : `${d.getDate()}.${d.getMonth() + 1} `) + hhmm(t); };
mil = initMil({ $, S, L, map, esc, nf, hhmm, ago, getJson, getIntel, select, COL, fc, show, tabs, say, toast, when, over: (la, lo) => (geo().length && countryAt(geo(), la, lo)) || 'ים', hide: on => { for (const l of ['planes', 'dots', 'shade', 'plane-names', 'rings', 'sos', 'lead', 'trails', 'trails-c', 'trails-x', 'sel', 'usual', 'usual-c', 'hunt']) if (map.getLayer?.(l)) map.setLayoutProperty(l, 'visibility', on ? 'none' : 'visible'); } });
ready.then(() => { if (!map.getSource?.('bases')) mil.layers(); });
window.skywatch = { S, map, W, mil }; renderWatches(); show(null);
new URLSearchParams(location.search).has('sim') ? startSim() : (start(), location.hash.length > 1 && fromHash());
window.introReady?.();
animate();
setInterval(() => { if (S.mode !== 'sim' && !document.hidden) loadSnapshot(); }, 60e3);
setInterval(status, 5000); addEventListener('resize', () => { status(); map.setMinZoom?.(minZoom()); });
// נרשם רק אחרי שהאתר נטען, כדי שלא יתחרה על הרשת בטעינה הראשונה
if ('serviceWorker' in navigator && location.protocol !== 'file:') setTimeout(() => navigator.serviceWorker.register('sw.js').catch(() => {}), 12e3);
