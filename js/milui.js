// לשונית "צבאי", בסיסים על המפה, כיסוי, לוויינים, רעידות ושחזור. מקבל מהאתר את מה שהוא צריך, ולא נוגע בשאר
import { baseIndex, nearBase, baseState, STATES, pulse, loiter, formations, airbridges, border, tension, B, baseName } from './mil.js';
import { role, ROLES } from './aircraft.js';
import { dist, inZone } from './geo.js';
import { heOf } from './country.js';
import { initIntel } from './intelui.js';
const HOUR = 3600e3, DAY = 86400e3, MIN = 60e3;
export function initMil(x) {
  const { $, S, L, map, esc, nf, hhmm, ago, getJson, select, COL, fc, project2, show, tabs, say } = x, D = { ix: null, M: null, X: null, cov: null, sat: null, T: [], open: new Set() };
  const src = id => (map.style === null || (map.style === undefined && map.getCanvasContainer?.()) ? undefined : map.getSource?.(id)), live = () => S.mode !== 'sim', milNow = () => [...S.planes.values()].filter(p => p.kind === 'mil');
  const link = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`, name = h => { const p = S.planes.get(h), a = D.M?.ac?.[h]; return p?.cs || a?.cs || p?.reg || a?.reg || h; };
  const fly = (lat, lon, zoom = 7) => { if (innerWidth < 1200) show(null); map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), zoom), duration: 900 }); };

  const conf = c => `<i class="cf c${{ 'ודאי': 3, 'סביר': 2, 'חשוד': 1 }[c] || 1}">${esc(c)}</i>`, IN = initIntel({ ...x, D, src, box: (...a) => box(...a), conf, fly });

  /* ---------- שכבות ---------- */
  function layers() {
    const cv = document.createElement('canvas'); cv.width = cv.height = 66; const g = cv.getContext('2d'); g.scale(3, 3);
    for (const [id, fill, edge] of [['base', '#0c1a2b', COL.mil], ['base-on', COL.mil, '#fff']]) { g.clearRect(0, 0, 22, 22); g.beginPath(); g.moveTo(11, 2); g.lineTo(20, 11); g.lineTo(11, 20); g.lineTo(2, 11); g.closePath(); g.fillStyle = fill; g.fill(); g.strokeStyle = edge; g.lineWidth = 1.8; g.stroke(); g.fillStyle = id === 'base' ? COL.mil : '#0c1a2b'; g.fillRect(10, 6, 2, 10); g.fillRect(7.5, 10, 7, 1.8); map.addImage(id, g.getImageData(0, 0, 66, 66), { pixelRatio: 3 }); }
    for (const id of ['cover', 'bases', 'quakes', 'sats', 'hunt', 'replay']) map.addSource(id, { type: 'geojson', data: fc() });
    const under = 'diff', txt = { 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top' }, halo = { 'text-halo-color': '#07121f', 'text-halo-width': 1.5 };
    map.addLayer({ id: 'cover', type: 'fill', source: 'cover', layout: { visibility: 'none' }, paint: { 'fill-color': '#000', 'fill-opacity': .42, 'fill-antialias': false } }, under);
    map.addLayer({ id: 'quakes', type: 'circle', source: 'quakes', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['get', 'm'], 2.5, 4, 5, 11, 7, 24], 'circle-color': '#c9a27a', 'circle-opacity': .3, 'circle-stroke-color': '#e8c39a', 'circle-stroke-width': 1.5 } }, 'planes');
    map.addLayer({ id: 'hunt', type: 'circle', source: 'hunt', paint: { 'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 2, 5, 6, ['*', .35, ['get', 'km']], 10, ['*', 5.6, ['get', 'km']]], 'circle-color': COL.mil, 'circle-opacity': .07, 'circle-stroke-color': COL.mil, 'circle-stroke-width': 1.4, 'circle-stroke-opacity': .8 } }, 'planes');
    map.addLayer({ id: 'bases', type: 'symbol', source: 'bases', layout: { 'icon-image': ['case', ['==', ['get', 'on'], 1], 'base-on', 'base'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 2, .26, 3, .4, 6, .75, 10, 1.1], 'icon-allow-overlap': ['step', ['zoom'], false, 5, true], 'symbol-sort-key': ['get', 'k'], 'text-field': ['step', ['zoom'], '', 7, ['get', 'n']], 'text-optional': true, ...txt }, paint: { 'text-color': '#ffc98a', ...halo } }, 'planes');
    map.addLayer({ id: 'sats', type: 'circle', source: 'sats', layout: { visibility: 'none' }, paint: { 'circle-radius': ['case', ['==', ['get', 'g'], 'stations'], 6, 3.6], 'circle-color': ['match', ['get', 'g'], 'military', '#8f9bff', 'stations', '#fff', '#9be7ff'], 'circle-stroke-color': '#07121f', 'circle-stroke-width': 1.2 } });
    map.addLayer({ id: 'sats-t', type: 'symbol', source: 'sats', minzoom: 3.5, layout: { visibility: 'none', 'text-field': ['get', 'n'], ...txt }, paint: { 'text-color': '#bfefff', ...halo } });
    map.addLayer({ id: 'replay', type: 'symbol', source: 'replay', layout: { 'icon-image': ['get', 'i'], 'icon-rotate': ['get', 'r'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 2, .45, 7, .95], 'text-field': ['step', ['zoom'], '', 4.5, ['get', 'n']], 'text-optional': true, ...txt }, paint: { 'text-color': '#ffc98a', ...halo } });
    IN.layers(); draw();
  }
  function draw() {
    if (D.src !== src('bases')) { D.src = src('bases'); D.drawn = ''; }
    if (!src('bases')) return; const on = live(), vis = (id, v) => map.setLayoutProperty(id, 'visibility', v ? 'visible' : 'none');
    for (const [id, k] of [['bases', 'bases'], ['hunt', 'bases'], ['cover', 'cover'], ['quakes', 'quakes'], ['sats', 'sats'], ['sats-t', 'sats']]) vis(id, on && L[k]);
    if (D.ix) { const now = Date.now(), act = new Set((D.M?.visits || []).filter(v => now - v[0] < DAY).map(v => v[1])), k = [...act].sort().join() + D.ix.list.length; if (k !== D.drawn) { D.drawn = k; src('bases').setData(fc(D.ix.list.map(b => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [b[6], b[5]] }, properties: { id: b[0], n: baseName(b), on: +act.has(b[0]), k: (act.has(b[0]) ? 0 : 10000) - b[7] } })))); } }
    const hk = (D.now?.loit || []).map(l => l.hex + l.lat.toFixed(2)).join(); if (hk !== D.hunt) src('hunt').setData(fc((D.now?.loit || []).map(l => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [l.lon, l.lat] }, properties: { km: Math.max(12, l.wide / 2), hex: l.hex } })))); D.hunt = hk;
    if (L.quakes && D.X?.quakes) src('quakes').setData(fc(D.X.quakes.map((q, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [q[3], q[2]] }, properties: { m: q[1], i } }))));
    if (L.cover) cover();
    if (L.sats) sats(); IN.draw(on);
  }
  // כיסוי: תאים שבהם הסריקה העולמית לא קלטה אף מטוס
  async function cover() {
    if (!D.cov) { D.cov = 1; try { D.cov = await getJson('world-cells.json'); } catch { D.cov = null; return say('נתוני הכיסוי עוד לא נאספו'); } } if (D.cov === 1) return;
    const out = []; for (const k in D.cov) { const c = D.cov[k]; if (c.n > 0) continue; const [la, lo] = k.split(',').map(Number), n = Math.ceil(360 / (6 / Math.cos(la * Math.PI / 180))), w = 180 / n; out.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[lo - w, la - 3], [lo + w, la - 3], [lo + w, la + 3], [lo - w, la + 3], [lo - w, la - 3]]] } }); } src('cover')?.setData(fc(out));
  }
  const covered = z => { if (!D.cov || D.cov === 1) return true; const [w, s, e, n] = z.bb; return Object.keys(D.cov).some(k => { const [la, lo] = k.split(',').map(Number); return D.cov[k].n > 0 && la > s - 3 && la < n + 3 && lo > w - 3.5 && lo < e + 3.5; }); };

  /* ---------- לוויינים: המיקום מחושב בדפדפן ---------- */
  // קודם הקובץ שהאוסף שמר. אם אין, ישירות מ-CelesTrak, ולא יותר מפעם ב-12 שעות לכל דפדפן
  async function satData() {
    try { const j = await getJson('satellites.json'); if (j?.list?.length && Date.now() - j.t < 4 * DAY) return j; } catch {}
    const url = 'https://celestrak.org/NORAD/elements/gp.php?FORMAT=json&GROUP=', box = await caches?.open?.('skywatch-sat').catch(() => null), list = []; let t = Date.now();
    for (const g of ['stations', 'resource', 'military']) { let r = await box?.match(url + g), at = +(r?.headers.get('x-at') || 0); if (!r || Date.now() - at > 12 * HOUR) { const n = await fetch(url + g); if (!n.ok) { if (!r) throw 0; } else { const b = await n.text(); at = Date.now(); r = new Response(b, { headers: { 'x-at': String(at) } }); await box?.put(url + g, r.clone()).catch(() => {}); } } t = Math.min(t, at); for (const o of await r.json()) list.push({ g, ...o }); } return { t, list };
  }
  let sat = null, satT = 0; const G = { resource: 'צילום ומיפוי', military: 'צבאי', stations: 'תחנת חלל' };
  async function sats() {
    if (!sat) { sat = 1; try { const [lib, j] = await Promise.all([import('../vendor/satellite.js'), satData()]); sat = { lib, t: j.t, list: j.list.map(o => { try { return { n: o.OBJECT_NAME, g: o.g, id: o.NORAD_CAT_ID, r: lib.json2satrec(o) }; } catch { return null; } }).filter(Boolean) }; } catch { sat = null; L.sats = false; draw(); return x.toast('נתוני הלוויינים לא זמינים כרגע. אפשר לנסות שוב עוד מעט'); } tickSat(); }
  }
  const where = (s, d) => { const pv = sat.lib.propagate(s.r, d); if (!pv?.position) return null; const g = sat.lib.eciToGeodetic(pv.position, sat.lib.gstime(d)); return { lat: g.latitude * 180 / Math.PI, lon: g.longitude * 180 / Math.PI, h: g.height }; };
  function tickSat() { clearTimeout(satT); if (!L.sats || !sat?.list) return; if (!document.hidden && src('sats')) { const d = new Date(), out = []; for (const [i, s] of sat.list.entries()) { const p = where(s, d); if (p && isFinite(p.lat)) out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { n: s.n, g: s.g, i } }); } src('sats').setData(fc(out)); } satT = setTimeout(tickSat, 2000); }
  function satCard(i) {
    const s = sat.list[i], now = Date.now(), p = where(s, new Date()), c = map.getCenter(); let next = null;
    if (p.h < 3000) for (let t = now; t < now + DAY; t += MIN) { const q = where(s, new Date(t)); if (q && dist(q.lat, q.lon, c.lat, c.lng) * 1.852 < q.h * 1.7) { next = t; break; } }
    box(s.n, `לוויין, ${G[s.g]}`, [['גובה', `${nf(p.h)} ק"מ`], ['מעל', x.over(p.lat, p.lon)], ['מעבר קרוב מעל מרכז המפה', p.h >= 3000 ? 'נשאר רחוק מכדור הארץ' : next ? (next - now < 2 * MIN ? 'עכשיו' : hhmm(next)) : 'לא ב-24 השעות הקרובות']], `<p class="hint">המיקום מחושב ממסלול ציבורי של CelesTrak, נכון ל-${hhmm(sat.t)}. לא ידוע אם הלוויין מצלם.</p>`, () => { S.objSel = null; });
  }

  /* ---------- כרטיסים ---------- */
  function box(title, sub, rows, more, close) { select(null); const el = $('#card'); S.objSel = title; el.innerHTML = `<header><h2 class="he">${esc(title)}</h2><button type="button" class="card-x" aria-label="סגירה">✕</button></header><p class="sub">${esc(sub)}</p><table class="data"><tbody>${rows.map(([a, b]) => `<tr><th scope="row">${esc(a)}</th><td class="t">${esc(b)}</td></tr>`).join('')}</tbody></table>${more || ''}`; el.hidden = false; el.querySelector('.card-x').onclick = () => { close?.(); S.objSel = null; el.hidden = true; }; el.onclick = null; if (innerWidth < 1200) show(null); say(`נבחר ${title}`); }
  function baseCard(id, go) {
    const b = D.ix.id.get(id); if (!b) return; if (go) fly(b[5], b[6], 8); const now = Date.now(), log = D.M?.visits || [], v = log.filter(q => q[1] === id).sort((p, q) => q[0] - p[0]), here = milNow().map(p => { const n = nearBase(D.ix, p.lat, p.lon); return n?.b === b && baseState(p, b) && { p, s: baseState(p, b) }; }).filter(Boolean), pl = D.M ? pulse(id, log, D.M.days, now) : { level: 0, text: 'נתוני הבסיס עוד לא נאספו' };
    const hrs = Array(24).fill(0); for (const q of v) { const h = Math.floor((now - q[0]) / HOUR); if (h < 24) hrs[23 - h]++; } const top = Math.max(1, ...hrs);
    box(baseName(b), ['בסיס תעופה צבאי', heOf(b[4]), b[3]].filter(Boolean).join(', '), [['דופק הבסיס', pl.learning ? 'לומד מה רגיל' : ['רגיל', 'ער', 'חריג'][pl.level]], ['מסלול', b[7] ? `${nf(b[7])} מ׳` : 'לא ידוע'], ['עכשיו', here.length === 1 ? 'מטוס אחד משדר' : here.length ? `${here.length} מטוסים משדרים` : 'אין מטוס משדר']],
      `<p class="hint">${esc(pl.text)}.</p><svg class="pulse" viewBox="0 0 240 40" role="img" aria-label="תנועה צבאית לפי שעה ב-24 השעות האחרונות, שיא ${top}"><g fill="${['#35d07f', '#ffd84d', '#ff7373'][pl.level]}">${hrs.map((n, i) => `<rect x="${i * 10 + 1}" y="${38 - 36 * n / top}" width="8" height="${Math.max(1, 36 * n / top)}" rx="1"/>`).join('')}</g></svg>${here.map(h => `<button type="button" class="mrow" data-hex="${esc(h.p.hex)}"><b><bdi>${esc(h.p.cs || h.p.reg || h.p.hex)}</bdi></b><span>${esc([STATES[h.s], ROLES[role(h.p)], h.p.type].filter(Boolean).join(', '))}</span></button>`).join('')}${IN.satBtn()}<h3>היסטוריה, 72 שעות</h3>${v.length ? v.slice(0, 12).map(q => `<button type="button" class="mrow" data-hex="${esc(q[2])}"><b><bdi>${esc(q[5] || q[2])}</bdi></b><span>${esc([x.when(q[0]), STATES[q[3]], ROLES[q[4]], q[6]].filter(Boolean).join(', '))}</span></button>`).join('') : '<p class="hint">לא נקלטה תנועה. ייתכן שאין כאן מקלטים, או שהמטוסים לא משדרים.</p>'}<p class="hint">לא כל בסיס ברשימה פעיל. מיקום: OurAirports.</p>`);
    $('#card').onclick = e => { const k = e.target.closest('[data-sat]')?.dataset.sat; if (k) return IN.compare(id, k); const h = e.target.closest('.mrow')?.dataset.hex; if (h) { if (S.planes.has(h)) { $('#card').onclick = null; select(h, true); } else x.toast('המטוס לא נקלט עכשיו'); } };
  }

  /* ---------- ניתוח ---------- */
  function analyse() {
    if (!live()) return; const now = Date.now(), mil = milNow(), up = mil.filter(p => !p.ground), loit = mil.map(p => { const own = S.trails[p.hex] || [], old = D.M?.ac?.[p.hex]?.tr || [], f = own[0]?.[0] ?? Infinity, l = loiter(p, [...old.filter(q => q[0] < f - 30e3), ...own]); return l && { hex: p.hex, ...l }; }).filter(Boolean);
    const bridge = D.ix && D.M ? airbridges(D.M.visits, D.ix, D.M.days, now) : [], hot = D.ix && D.M ? [...new Set(D.M.visits.filter(v => now - v[0] < DAY).map(v => v[1]))].map(id => { const b = D.ix.id.get(id); return b && { id, b, lat: b[5], lon: b[6], iso: b[4], ...pulse(id, D.M.visits, D.M.days, now) }; }).filter(Boolean).sort((a, b) => b.level - a.level || b.n - a.n) : [];
    D.now = { mil, up, loit, bridge, hot, form: formations(mil), gone: (D.M?.gone || []).filter(g => now - g.t < 3 * HOUR).reverse() };
    D.T = S.zones.map(z => tension(z, { now, air: S.air.zones.find(a => a.id === z.id), mil: up, loit, bridge, hot: hot.filter(h => h.level), risk: S.risk?.countries?.[z.iso], cross: D.X, storm: (S.sigmets || []).some(s => s.coords?.some(c => inZone(z, c.lat, c.lon))), covered: covered(z) })).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    if (IN.fresh()) D.T = IN.zones();
    IN.strip(); const n = D.T.filter(t => t.level >= 2).length + (IN.fresh() && IN.I.d.region ? 1 : 0), bd = $('#mil-badge'); bd.textContent = n; bd.hidden = !n; bd.setAttribute('aria-label', n === 1 ? 'התראה אחת' : `${n} התראות`);
  }
  const item = (k, a, b, c, at = '') => `<li><button type="button" class="mrow" ${at}><b>${a}</b>${c ? conf(c) : ''}<span>${b}</span></button></li>`;
  let sig = '';
  function render() {
    if ($('#panel').hidden || $('#pane-mil').hidden) return; const el = $('#mil-body'); if (!live()) { el.innerHTML = '<p class="empty">הניתוח הצבאי עובד על נתונים אמיתיים בלבד. צריך לצאת מההדמיה.</p>'; return; } const N = D.now; if (!N) return;
    const cnt = k => N.up.filter(p => role(p) === k).length, un = N.up.filter(p => !role(p)).length, noid = [...S.planes.values()].filter(p => !p.ground && !p.cs && !p.reg).length, t = D.T[0], X = D.X || {};
    const rg = IN.fresh() && IN.I.d.region, line = [rg ? `${rg.kind === 'official' ? 'אזהרות רשמיות הוחמרו' : 'אירוע אזורי חריג'} ב-${rg.n} מדינות` : t?.level ? `${t.he}: ${t.label}, ${t.score} מתוך 100` : 'לא נמצא אזור מעל הסף במה שנבדק', N.loit.length && (N.loit.length === 1 ? 'מטוס אחד שוהה באזור קבוע' : `${N.loit.length} מטוסים שוהים באזור קבוע`), N.bridge.length && `ריכוז תובלה ב${baseName(D.ix.id.get(N.bridge[0].id))}`].filter(Boolean).join('. ');
    const h = `<h3>מה קורה עכשיו</h3><p class="lead">${esc(line)}.</p>
    <div class="tiles">${[['תדלוק', cnt('tanker')], ['מודיעין', cnt('isr')], ['תובלה', cnt('lift')], ['קרב', cnt('fighter')], ['מסוקים', cnt('heli')], ['לא מאויש', cnt('drone')], ['תפקיד לא ידוע', un], ['בלי שם ורישום', noid]].map(([a, n]) => `<div><b>${nf(n)}</b><span>${a}</span></div>`).join('')}</div><p class="hint">מטוסים באוויר שמשדרים ונקלטו. מטוס שלא משדר אינו נראה.</p>
    ${IN.fresh() ? IN.html() : `<h3>ציון מתיחות לפי אזור</h3><p class="hint">מ-0 עד 100, לפי סימנים ממקורות שונים. זו אינדיקציה ולא תחזית למלחמה.${D.T.some(q => q.learning) ? ' המערכת עדיין לומדת מה רגיל, ולכן הציון זמני.' : ''}</p>
    <ul>${D.T.slice(0, D.open.has('all') ? 99 : 6).map(q => `<li class="tz"><button type="button" data-t="${q.id}" aria-expanded="${D.open.has(q.id)}"><b>${esc(q.he)}</b><span class="t${q.level}">${q.score === null ? '' : q.score + ' · '}${esc(q.label)}</span><i style="--w:${q.score || 0}%" class="t${q.level}"></i></button>${D.open.has(q.id) ? `<ul>${q.parts.map(p => `<li>${esc(p.text)} <small>+${p.pts}, ${esc(p.src)}${p.src === 'ADS-B' ? '' : p.t ? ', ' + esc(x.when(p.t)) : ''}</small> ${conf(p.conf)}</li>`).join('') || `<li>${q.score === null ? 'אין כאן מספיק קליטה כדי לתת ציון.' : 'לא נמצאו סימנים.'}</li>`}${q.storm ? '<li>יש אזהרת מזג אוויר באזור, ולכן סטיות נתיב מקבלות חצי ניקוד.</li>' : ''}${q.score === 40 && q.fams < 2 ? '<li>כל הסימנים ממשפחה אחת, ולכן הציון מוגבל ל-40.</li>' : ''}</ul><p class="acts"><button type="button" class="act" data-go="${q.id}">הצגה במפה</button></p>` : ''}</li>`).join('')}</ul>${D.T.length > 6 ? `<button type="button" class="act" data-t="all">${D.open.has('all') ? 'פחות אזורים' : 'כל האזורים'}</button>` : ''}`}
    <h3>דפוסי טיסה</h3><ul>${[...N.loit.map(l => item('l', `<bdi>${esc(name(l.hex))}</bdi>`, esc(l.text), l.conf, `data-hex="${esc(l.hex)}"`)), ...N.form.map(f => item('f', `<bdi>${esc(f.cs.slice(0, 3).join(', '))}</bdi>`, esc(f.text), f.conf, `data-hex="${esc(f.hex[0])}"`)), ...N.gone.slice(0, 5).map(g => item('g', esc(hhmm(g.t)), esc(g.text), g.conf, `data-at="${g.lat},${g.lon}"`))].join('') || '<li class="empty">לא זוהו כרגע שהייה, מבנה או היעלמות.</li>'}</ul>
    <h3>גשר אווירי</h3><ul>${N.bridge.slice(0, 5).map(b => item('b', esc(baseName(D.ix.id.get(b.id))), esc(b.text), b.conf, `data-base="${esc(b.id)}"`)).join('') || '<li class="empty">אין כרגע ריכוז של 4 מטוסי תובלה ומעלה באותו בסיס.</li>'}</ul>
    <h3>בסיסים עם תנועה, 24 שעות</h3><ul>${N.hot.slice(0, 10).map(b => item('h', esc(baseName(b.b)), esc(`${heOf(b.iso) || b.iso}. ${b.text}`), '', `data-base="${esc(b.id)}"`)).join('') || '<li class="empty">עוד לא נאספה תנועה בבסיסים. הרשימה מתמלאת עם כל מחזור איסוף.</li>'}</ul>
    <h3>חלל והצלבות</h3><ul class="plain">${(X.launch || []).filter(l => l.t > Date.now() - HOUR && l.t < Date.now() + 4 * DAY).slice(0, 3).map(l => `<li><b><bdi>${esc(l.name)}</bdi></b> שיגור ב-${esc(x.when(l.t))}, <bdi>${esc(l.pad)}</bdi></li>`).join('') || '<li>אין שיגור לחלל מתוכנן ב-4 הימים הקרובים.</li>'}<li>${X.net && Object.keys(X.net).length ? `ירידה חדה באינטרנט: ${esc(Object.keys(X.net).map(c => heOf(c) || c).join(', '))}` : 'לא נמצאה ירידה חדה באינטרנט ב-6 השעות האחרונות.'}</li><li>${X.quakes ? `${X.quakes.length} רעידות אדמה ב-24 שעות, החזקה ${Math.max(...X.quakes.map(q => q[1])).toFixed(1)}.` : 'נתוני הרעידות עוד לא נאספו.'}</li>${(X.news || []).slice(0, 4).map(n => `<li>${link(n.url, n.title)} <small><bdi>${esc(n.dom)}</bdi>, ${esc(x.when(n.t))}. לא מאומת</small></li>`).join('')}<li>סגירות רשמיות: ${link('https://notams.aim.faa.gov/notamSearch/', 'חיפוש NOTAM באתר ה-FAA')}. אין מקור חינמי שאפשר לחבר אוטומטית.</li></ul>
    <p class="hint">מקורות: ADS-B, OurAirports, USGS, IODA, The Space Devs, CelesTrak, GDELT.${X.at?.quakes ? ` הצלבות עודכנו ${ago(Date.now() - Math.max(...Object.values(X.at)))}.` : ''}</p>`;
    if (h !== sig) { const a = document.activeElement, key = a && el.contains(a) && ['t', 'hex', 'base', 'go', 'at'].map(k => a.dataset[k] && `[data-${k}="${CSS.escape(a.dataset[k])}"]`).find(Boolean); el.innerHTML = sig = h; IN.keep(el); if (key) el.querySelector(key)?.focus({ preventScroll: true }); }
  }
  $('#mil-body').onclick = e => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.t) { D.open.has(d.t) ? D.open.delete(d.t) : D.open.add(d.t); render(); } else if (d.go) { const z = S.zones.find(q => q.id === d.go); if (innerWidth < 1200) show(null); map.fitBounds(z.bb, { padding: 60, maxZoom: 7 }); }
    else if (d.hex) S.planes.has(d.hex) ? select(d.hex, true) : x.toast('המטוס לא נקלט עכשיו'); else if (d.base) baseCard(d.base, true); else if (d.at) { const [la, lo] = d.at.split(',').map(Number); fly(la, lo, 6); }
  };

  /* ---------- שחזור 24 שעות ---------- */
  let rt = 0; const R = { on: false, t: 0 };
  function replayAt(t) { R.t = t; const out = []; for (const h in D.M.ac) { const a = D.M.ac[h], i = a.tr.findLastIndex(q => q[0] <= t), q = a.tr[i], n = a.tr[i + 1]; if (!q) continue; if (!n && t - q[0] > 14 * MIN) continue; if (n && n[0] - q[0] > 45 * MIN && t - q[0] > 14 * MIN) continue; const f = n ? (t - q[0]) / (n[0] - q[0]) : 0; out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [n ? q[2] + (((n[2] - q[2] + 540) % 360) - 180) * f : q[2], n ? q[1] + (n[1] - q[1]) * f : q[1]] }, properties: { i: (a.role || 'mil') + '-' + (a.country === 'ישראל' ? 'both' : 'mil'), r: q[4] ?? 0, n: a.cs || a.reg || h } }); } src('replay')?.setData(fc(out)); $('#rp-t').textContent = `${x.when(t)}, ${out.length} מטוסים צבאיים`; $('#rp-r').value = t; $('#rp-r').setAttribute('aria-valuetext', x.when(t)); }
  function replay(on) {
    if (on && !(D.M && Object.keys(D.M.ac).length)) return x.toast('אין עדיין נתונים לשחזור. הם מצטברים עם כל מחזור איסוף'); R.on = on; $('#replay').hidden = !on; clearInterval(rt); rt = 0; x.hide(on); if (!on) { src('replay')?.setData(fc()); return; }
    const ts = Object.values(D.M.ac).flatMap(a => a.tr.map(q => q[0])), a = Math.min(...ts), b = Math.max(...ts), r = $('#rp-r'); r.min = a; r.max = b; r.step = 60e3; if (innerWidth < 1200) show(null); if (map.getZoom() > 4) map.easeTo({ zoom: 3, duration: 600 }); replayAt(a); play(true);
  }
  function play(on) { clearInterval(rt); rt = on ? setInterval(() => { const t = R.t + 4 * MIN; if (t >= +$('#rp-r').max) { replayAt(+$('#rp-r').max); play(false); } else replayAt(t); }, 120) : 0; $('#rp-play').textContent = on ? 'השהיה' : 'המשך'; }
  $('#mil-replay').onclick = () => replay(true); $('#rp-x').onclick = () => replay(false); $('#rp-play').onclick = () => { if (!rt && R.t >= +$('#rp-r').max) replayAt(+$('#rp-r').min); play(!rt); }; $('#rp-r').oninput = e => { play(false); replayAt(+e.target.value); };

  /* ---------- דוח ---------- */
  $('#mil-save').onclick = () => {
    const N = D.now; if (!N) return; const t = new Date(), l = [`FALILO SKYWATCH, תמונת מצב`, t.toLocaleString('he-IL'), 'נתונים פומביים בלבד. אינדיקציה, לא תחזית. מטוס שלא משדר אינו נראה.', '', 'ציון מתיחות'];
    for (const q of D.T.filter(q => q.score)) { l.push(`${q.he}: ${q.score}, ${q.label}`); for (const p of q.parts) l.push(`  +${p.pts} ${p.text} (${p.src}, ${p.conf})`); } l.push('', 'דפוסי טיסה'); for (const q of N.loit) l.push(`${name(q.hex)}: ${q.text} (${q.conf}), ${q.lat.toFixed(2)}, ${q.lon.toFixed(2)}`); for (const q of N.form) l.push(`${q.cs.join(', ')}: ${q.text} (${q.conf})`); for (const q of N.gone) l.push(`${hhmm(q.t)} ${q.text} (${q.conf})`);
    l.push('', 'גשר אווירי', ...N.bridge.map(b => `${b.text} (${b.conf})`), '', 'בסיסים', ...N.hot.slice(0, 20).map(b => `${baseName(b.b)}: ${b.text}`), '', 'מטוסים צבאיים באוויר', ...N.up.map(p => [p.cs || p.reg || p.hex, p.type, ROLES[role(p)] || 'תפקיד לא ידוע', p.country, p.lat.toFixed(2), p.lon.toFixed(2), p.alt === null ? '' : p.alt + ' ft'].filter(Boolean).join(', ')));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + l.join('\r\n')], { type: 'text/plain;charset=utf-8' })); a.download = `skywatch-${t.toISOString().slice(0, 16).replace(/[T:]/g, '-')}.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  async function load() {
    if (!D.ix) try { const r = await fetch('data/bases.json'); if (r.ok) D.ix = baseIndex(await r.json()); } catch {}
    try { const m = await getJson('mil.json'); D.M = m; for (const h in m.ac) { const tr = m.ac[h].tr, own = S.trails[h]; if (!S.planes.has(h)) continue; const f = own?.[0]?.[0] ?? Infinity, keep = []; for (let i = tr.length - 1; i >= 0; i--) { if (tr[i][0] >= f - 30e3) continue; if ((keep[0]?.[0] ?? f) - tr[i][0] > 45 * MIN && (keep.length || own)) break; keep.unshift(tr[i]); } if (keep.length) S.trails[h] = [...keep, ...(own || [])]; } } catch {}
    try { D.X = await getJson('cross.json'); } catch {} if (!D.cov) try { D.cov = await getJson('world-cells.json'); } catch {}
    await IN.load(); tick();
  }
  function tick() { analyse(); draw(); render(); }
  /** שורות נוספות לכרטיס של מטוס צבאי */
  function extra(p) {
    if (!live() || p.kind !== 'mil') return ''; const o = [], l = D.now?.loit.find(q => q.hex === p.hex), f = D.now?.form.find(q => q.hex.includes(p.hex)), n = D.ix && nearBase(D.ix, p.lat, p.lon), s = n && baseState(p, n.b), g = border(p, S.zones);
    if (l) o.push([l.text, l.conf]); if (f) o.push([`${f.text}: ${f.cs.join(', ')}`, f.conf]); if (s) o.push([`${STATES[s]}, ${baseName(n.b)}`, 'סביר']); if (g) o.push([g.text, 'ודאי']); return o.map(([t, c]) => `<p class="mx">${esc(t)} ${conf(c)}</p>`).join('');
  }
  const hit = at => { if (!live()) return false; if (L.ships && IN.hit((n, l) => (l[0] === 'ships' ? at(n, l) : undefined))) return true; if (L.sats) { const s = at(8, ['sats']); if (s) return satCard(s.properties.i), true; } if (L.bases) { const b = at(8, ['bases']); if (b) return baseCard(b.properties.id), true; } if (L.quakes) { const q = at(5, ['quakes']); if (q) { const e = D.X.quakes[q.properties.i]; return box('רעידת אדמה', e[5], [['עוצמה', e[1].toFixed(1)], ['עומק', `${e[4]} ק"מ`], ['זמן', x.when(e[0])]], '<p class="hint">מקור: USGS. רוב הרעידות טבעיות.</p>'), true; } } return IN.hit(at); };
  load(); setInterval(() => { if (!document.hidden && live()) load(); }, 120e3); setInterval(() => { if (!document.hidden && live()) tick(); }, 20e3);
  return { layers, draw, render: () => { tick(); }, hit, extra, tickSat, base: baseCard, D, intel: IN, replaying: () => R.on, stop: () => R.on && replay(false) };
}
