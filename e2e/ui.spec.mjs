import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { WIDTHS, mock, watch } from './fixture.mjs';
const axeSrc = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const open = async (page, path = '/', o = {}) => { await mock(page, o); if (!o.intro) await page.addInitScript(() => sessionStorage.setItem('sw-intro', '1')); await page.goto(path); };
const loaded = page => expect.poll(() => page.evaluate(() => window.skywatch?.S.planes.size || 0), { timeout: 25000 }).toBeGreaterThan(20);
const tab = async (page, t) => { if (await page.locator('#tab-' + t).getAttribute('aria-selected') !== 'true') await page.locator('#tab-' + t).click(); };
const total = async page => +((await page.locator('#count').innerText()).replace(/,/g, '').match(/\d+/)?.[0] || (/אחד/.test(await page.locator('#count').innerText()) ? 1 : 0));
/** בוחר מטוס דרך החיפוש */
const pick = async (page, q = 'ELY1') => { await tab(page, 'planes'); await page.fill('#q', q); await page.locator('#list button[data-hex]').first().click(); await expect(page.locator('#card')).toBeVisible(); };
/** לוחץ על מטוס במפה עצמה */
const tapPlane = async page => { const at = await page.evaluate(() => { const m = window.skywatch.map, b = document.querySelector('#map').getBoundingClientRect(), p = [...window.skywatch.S.planes.values()].find(x => x.kind === 'airliner' && !x.ground && /^ELY/.test(x.cs)); m.jumpTo({ center: [p.lon, p.lat], zoom: 8 }); return p.hex; }); await page.waitForTimeout(1500); const q = await page.evaluate(h => { const m = window.skywatch.map, b = document.querySelector('#map').getBoundingClientRect(), f = m.queryRenderedFeatures({ layers: ['planes', 'saved'] }).find(x => x.properties.hex === h), z = m.project(f.geometry.coordinates); return [z.x + b.x, z.y + b.y]; }, at); await page.mouse.click(...q); return at; };
const noOverflow = page => page.evaluate(() => {
  const de = document.documentElement, W = innerWidth, out = []; if (de.scrollWidth > W) out.push(`page ${de.scrollWidth}>${W}`);
  for (const e of document.querySelectorAll('#app *, #intro *, dialog[open] *')) {
    if (!e.checkVisibility?.({ visibilityProperty: true }) || e.closest('.maplibregl-map, #intro picture, svg, .sr')) continue; const r = e.getBoundingClientRect(); if (!r.width) continue; const s = getComputedStyle(e), id = `${e.tagName}.${e.className}#${e.id} "${(e.textContent || '').trim().slice(0, 25)}"`;
    const scroller = e.closest('#layers'); if (!scroller && (r.left < -1 || r.right > W + 1)) out.push('outside ' + id);
    if (['hidden', 'clip'].includes(s.overflowX) && e.tagName !== 'INPUT' && e.scrollWidth > e.clientWidth + 1 && e.children.length === 0) out.push('clipped ' + id);
    if (s.overflowX === 'visible' && e.children.length === 0 && /BUTTON|A|SPAN|H2|H3|DD|SMALL/.test(e.tagName) && e.scrollWidth > e.clientWidth + 2 && s.display !== 'inline') out.push('spill ' + id);
  } return [...new Set(out)].slice(0, 8);
});
const axe = async page => { await page.evaluate(axeSrc); return page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations.map(v => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map(n => n.target + ' ' + (n.any[0]?.message || '')).join(' | ')}`)); };

for (const w of WIDTHS) test(`רוחב ${w}: אין גלישה בשום מסך`, async ({ page }, info) => {
  const bad = watch(page); await page.setViewportSize({ width: w, height: w < 700 ? 780 : 900 }); await open(page); await loaded(page);
  const shot = n => [390, 768, 1440].includes(w) ? page.screenshot({ path: `e2e/shots/${info.project.name}-${w}-${n}.png` }) : null;
  expect(await noOverflow(page)).toEqual([]); await shot('map'); await tab(page, 'planes'); expect(await noOverflow(page), 'search').toEqual([]); await shot('planes');
  await page.locator('#more summary').click(); expect(await noOverflow(page)).toEqual([]);
  for (const t of ['air', 'risk', 'log']) { await page.locator('#tab-' + t).click(); await page.waitForTimeout(150); expect(await noOverflow(page), t).toEqual([]); await shot(t); }
  await pick(page); await page.locator('#up summary').click(); expect(await noOverflow(page), 'card').toEqual([]); await shot('card');
  await page.locator('#card .card-x').click(); await page.locator('#gear').click(); expect(await noOverflow(page), 'settings').toEqual([]); await shot('settings'); expect(bad).toEqual([]);
});

test('פתיחה: תמונה נכונה לכל מסך, כפתור גלוי מתחת ללוגו, ונסגרת', async ({ page }) => {
  const bad = watch(page); await mock(page);
  // בודקים כאן מידות בלבד, ולכן מאריכים את הסגירה האוטומטית. היא עצמה נבדקת בבדיקה הבאה
  await page.addInitScript(() => { const f = window.setTimeout; window.setTimeout = (c, ms, ...a) => f(c, ms === 6000 || ms === 15000 ? 600e3 : ms, ...a); });
  for (const [w, h, kind] of [[320, 568, 'p'], [390, 844, 'p'], [768, 1024, 'p'], [844, 390, 'l'], [1024, 768, 'l'], [1440, 900, 'l'], [1920, 1080, 'l'], [2560, 1080, 'l']]) {
    await page.setViewportSize({ width: w, height: h }); await page.goto('/'); await page.evaluate(() => sessionStorage.clear()); await page.goto('/');
    const img = page.locator('#intro img'); await expect.poll(() => img.evaluate(i => i.complete && i.naturalWidth)).toBeGreaterThan(0); expect(await img.evaluate(i => i.currentSrc)).toContain(`open-${kind}-`);
    const r = await page.locator('#enter').boundingBox(), H = kind === 'p' ? Math.max(h, w * 16 / 9) : Math.max(h, w * 9 / 16), logoEnd = h / 2 + ((kind === 'p' ? .645 : .612) - .5) * H;
    expect(r.y, `${w}x${h}`).toBeGreaterThan(logoEnd - 2); expect(r.y + r.height, `${w}x${h}`).toBeLessThanOrEqual(h);
    if ([[390, 844], [768, 1024], [1440, 900]].some(x => x[0] === w)) await page.screenshot({ path: `e2e/shots/${test.info().project.name}-${w}-intro.png` });
    await page.evaluate(() => document.querySelector('#enter')?.click()); await expect(page.locator('#intro')).toHaveCount(0);
  }
  await page.reload(); await expect(page.locator('#intro')).toBeHidden(); expect(bad).toEqual([]);
});
test('פתיחה: מקלדת, מעבר אוטומטי וכיבוי בהגדרות', async ({ page }) => {
  await open(page, '/', { intro: true }); await page.keyboard.press('Tab'); await expect(page.locator('#enter')).toBeFocused(); await page.keyboard.press('Escape'); await expect(page.locator('#intro')).toHaveCount(0);
  await page.evaluate(() => sessionStorage.clear()); await page.goto('/'); await expect(page.locator('#intro')).toHaveCount(0, { timeout: 25000 });
  await page.locator('#gear').click(); await page.locator('#set-intro').uncheck(); await page.evaluate(() => sessionStorage.clear()); await page.goto('/'); await expect(page.locator('#intro')).toBeHidden();
});
test('כל הפקדים עובדים בלחיצה אמיתית', async ({ page }) => {
  const bad = watch(page); await page.setViewportSize({ width: 1440, height: 900 }); await open(page); await loaded(page); await tab(page, 'planes'); const count = () => total(page), all = await count(); expect(all).toBeGreaterThan(200);
  for (const k of ['airliner', 'heli', 'mil']) { await page.locator(`#kinds [data-k=${k}]`).click(); expect(await count()).toBeLessThan(all); await page.locator(`#kinds [data-k=${k}]`).click(); } 
  await page.locator('#more summary').click(); await page.fill('#alt0', '9000'); expect(await count()).toBeLessThan(all); await page.fill('#alt1', '9100'); await page.locator('#reset').click(); expect(await count()).toBe(all);
  await page.fill('#spd0', '800'); expect(await count()).toBeLessThan(all); await page.locator('#reset').click(); await page.selectOption('#country', 'ישראל'); expect(await count()).toBeLessThan(all); await page.locator('#only-alert').check(); await page.locator('#hide-ground').uncheck(); await page.locator('#reset').click();
  await page.fill('#q', 'ELY'); for (const v of ['alt', 'gs', 'cs', 'alert']) await page.selectOption('#sort', v);
  await page.fill('#q', 'ELY101'); await expect(page.locator('#count')).toHaveText('מטוס אחד במפה'); await page.locator('#world').click(); await expect(page.locator('#card h2')).toHaveText('ELY101');
  await expect(page.locator('#card .route')).toContainText('TLV'); await expect(page.locator('#card table')).toContainText('קמ"ש');
  await page.locator('#up summary').click(); await expect(page.locator('#up-tg')).toHaveAttribute('href', /start=cs_ELY101_lcgru$/); await page.locator('#up-c').uncheck(); await page.locator('#up-until').uncheck(); await expect(page.locator('#up-tg')).toHaveAttribute('href', /start=cs_ELY101_lgr$/); await page.locator('#up-go').click(); await expect(page.locator('#toasts')).toContainText('עוקב אחרי ELY101'); await expect(page.locator('#up summary')).toHaveText('עדכונים פעילים');
  await tab(page, 'log'); await expect(page.locator('#watches')).toContainText('ELY101'); await page.locator('#watches [data-stop]').click(); await expect(page.locator('#watches')).not.toContainText('ELY101'); if (!await page.locator('#card').isVisible()) await pick(page, 'ELY101'); await page.locator('#fit').click();
  await page.locator('#follow').click(); await expect(page.locator('#follow')).toHaveAttribute('aria-pressed', 'true'); await page.keyboard.press('Escape'); await expect(page.locator('#card')).toBeHidden();
  await tab(page, 'planes'); await page.fill('#q', 'LY9999'); await page.locator('#world').click(); await expect(page.locator('#count')).toContainText('לא נמצא', { timeout: 30000 }); await page.locator('#reset').click();
  for (const b of await page.locator('#layers button').all()) { const a = await b.getAttribute('aria-pressed'); await b.click(); expect(await b.getAttribute('aria-pressed')).not.toBe(a); }
  await page.locator('#gear').click(); await page.locator('#ui-country').fill('200'); await expect(page.locator('#ui-country-o')).toHaveText('200%'); await page.locator('#ui-reset').click(); await expect(page.locator('#ui-country-o')).toHaveText('100%'); await page.fill('#set-proxy', 'http://bad'); await page.locator('#set-save').click();
  await tab(page, 'risk'); if (await page.locator('#risk .z').count()) { await page.locator('#rlv [data-l="4"]').click(); await page.fill('#rq', 'איראן'); await expect(page.locator('#risk .z')).toHaveCount(1); await page.locator('#risk .z').click(); await expect(page.locator('#risk')).toContainText('ארה"ב'); }
  await tab(page, 'air'); if (await page.locator('#zones .z').count()) { await page.locator('#zones .z').first().click(); await expect(page.locator('#zones .z').first()).toHaveAttribute('aria-expanded', 'true'); }
  expect(bad).toEqual([]);
});
test('קישור עמוק, רענון, אחורה ושינוי גודל', async ({ page }) => {
  const bad = watch(page); await open(page); await loaded(page); await page.locator('#tab-risk').click(); await expect(page).toHaveURL(/#risk$/); await tab(page, 'planes'); await page.fill('#q', 'ELY10'); const hex = await page.locator('#list button[data-hex]').nth(1).getAttribute('data-hex'); await page.locator(`#list [data-hex="${hex}"]`).click(); await expect(page).toHaveURL(new RegExp('#(planes&)?p=' + hex));
  const name = await page.locator('#card h2').innerText(); await page.reload(); await expect(page.locator('#card h2')).toHaveText(name, { timeout: 25000 }); for (let i = 0; i < 4 && !/#risk/.test(page.url()); i++) { await page.goBack(); await page.waitForTimeout(300); } await expect(page.locator('#card')).toBeHidden(); await expect(page.locator('#tab-risk')).toHaveAttribute('aria-selected', 'true');
  for (const [w, h] of [[390, 844], [844, 390], [1440, 900], [320, 568]]) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(250); expect(await noOverflow(page), `${w}x${h}`).toEqual([]); } expect(bad).toEqual([]);
});
for (const [mode, text] of [['down', /אין חיבור|לא עונה/], ['offline', /אין חיבור|לא עונה/], ['garbage', /אין חיבור|לא עונה/], ['empty', /לא התקבלו מטוסים/], ['slow', /טוען|מטוס/], ['partial', /ללא זיהוי|abc123/i]]) test(`מקור נתונים במצב ${mode}: מצב ברור, בלי מסך לבן`, async ({ page }) => {
  const bad = watch(page, [/\/api\//]); await open(page, '/', { mode }); await tab(page, 'planes'); if (mode === 'partial') await page.fill('#q', 'abc'); await expect(page.locator('#panel')).toContainText(text, { timeout: 30000 }); await expect(page.locator('#map canvas, #nomap').first()).toBeVisible(); await tab(page, 'risk'); expect(bad).toEqual([]);
});
test('רקע המפה נופל: הודעה, והמטוסים ממשיכים', async ({ page }) => { await page.route('https://tiles.openfreemap.org/**', r => r.abort()); await open(page, '/', { tiles: false }); await loaded(page); await expect(page.locator('#notice')).toContainText('רקע המפה לא נטען');
  await expect.poll(() => page.evaluate(() => window.skywatch.map.queryRenderedFeatures({ layers: ['planes'] }).length), { timeout: 20000 }).toBeGreaterThan(20); expect(await page.evaluate(() => window.skywatch.map.queryRenderedFeatures({ layers: ['fb-land'] }).length)).toBeGreaterThan(3); await page.screenshot({ path: `e2e/shots/${test.info().project.name}-fallback.png` }); });
test('רענון נתונים לא מוחק לחיצה, פוקוס או בחירה בטופס', async ({ page }) => { await open(page); await loaded(page); await tab(page, 'planes'); await page.fill('#q', 'ELY'); const row = page.locator('#list button[data-hex]').nth(3); await row.focus(); await row.evaluate(e => (window.__row = e)); await page.waitForTimeout(7000); expect(await page.evaluate(() => window.__row.isConnected && document.activeElement === window.__row)).toBe(true);
  await row.click(); await page.locator('#up summary').click(); await page.locator('#up-g').uncheck(); await page.locator('#follow').evaluate(e => (window.__f = e)); await page.waitForTimeout(5000); expect(await page.evaluate(() => window.__f.isConnected && !document.querySelector('#up-g').checked && document.querySelector('#up').open)).toBe(true); });
for (const w of [390, 1440]) test(`לחיצה על מטוס במפה: טבלה, מסלול מההמראה ויעד, ברוחב ${w}`, async ({ page }) => {
  const bad = watch(page); await page.setViewportSize({ width: w, height: 860 }); let asked = 0; await open(page); await page.route('**/api/trace/*', r => { asked++; const a = [...Array(20)].map((_, i) => [Date.now() - (21 - i) * 60e3, window0.lat - 2 + i * .1, window0.lon - 2 + i * .1, i ? 20000 : 0]); return r.fulfill({ json: { from: 'takeoff', points: a } }); });
  await loaded(page); await expect(page.locator('#panel')).toBeHidden(); const window0 = await page.evaluate(() => { const p = [...window.skywatch.S.planes.values()].find(x => x.kind === 'airliner' && !x.ground && /^ELY/.test(x.cs)); return { lat: p.lat, lon: p.lon }; });
  await tapPlane(page); await expect(page.locator('#card')).toBeVisible(); await expect(page.locator('#card table tr')).toHaveCount(8); await expect(page.locator('#card .leg')).toContainText('TLV → JFK'); await expect(page.locator('#card .leg')).toContainText('המסלול מוצג מההמראה'); expect(asked).toBe(1);
  await expect.poll(() => page.evaluate(() => { const m = window.skywatch.map; return ['trails', 'sel', 'ends'].map(l => m.getSource(l).serialize().data.features.length > 0).join(); })).toBe('true,true,true');
  const b = await page.locator('#card').boundingBox(); await page.waitForTimeout(900); const y = await page.evaluate(() => { const p = window.skywatch.S.planes.get(window.skywatch.S.sel), z = window.skywatch.map.project([p.lon, p.lat]), m = document.querySelector('#map').getBoundingClientRect(); return [z.x + m.x, z.y + m.y]; }); expect(w === 390 ? y[1] < b.y - 10 : y[0] > b.x + b.width || y[1] > b.y + b.height).toBe(true); if (w === 390) { expect(b.height).toBeLessThan(860 * .46); expect(b.y).toBeGreaterThan(400); } else expect(b.width).toBeLessThan(345);
  await page.screenshot({ path: `e2e/shots/${test.info().project.name}-${w}-plane.png` }); await page.locator('#fit').click(); await page.locator('#card .card-x').click(); await expect(page.locator('#card')).toBeHidden(); expect(bad).toEqual([]); });
test('עדכונים באתר: הודעה כשהמטוס עובר מדינה, והמעקב נשמר אחרי רענון', async ({ page }) => {
  let lat = 31.8, lon = 35; await open(page); await page.route('**/api/point/**', r => r.fulfill({ json: { now: Date.now(), ac: [{ hex: '738065', flight: 'ELY777', t: 'B789', category: 'A5', type: 'adsb_icao', alt_baro: 30000, gs: 450, track: 90, nic: 8, nac_p: 9, lat, lon, seen_pos: 0 }] } })); await page.route('**/api/hex/**', r => r.fulfill({ json: { ac: [] } }));
  await tab(page, 'planes'); await page.fill('#q', 'ELY777'); await page.locator('#list button[data-hex="738065"]').click({ timeout: 25000 }); await page.locator('#up summary').click(); await page.locator('#up-go').click(); lat = 31.9; lon = 36.6; await expect(page.locator('#toasts')).toContainText('עבר מישראל אל ירדן', { timeout: 40000 });
  await page.reload(); await tab(page, 'log'); await expect(page.locator('#watches')).toContainText('ELY777'); });
test('קובצי האזורים נופלים: אין מסך לבן', async ({ page }) => { await page.route('**/data/zones.json', r => r.fulfill({ status: 500 })); await open(page); await loaded(page); await expect(page.locator('#notice')).toContainText('קובץ המדינות לא נטען'); });
test('מקלדת: פוקוס נראה ומעבר בין לשוניות', async ({ page }) => { await open(page); await loaded(page); await page.locator('#tab-planes').focus(); await page.keyboard.press('Enter'); await page.locator('#tab-planes').focus(); await page.keyboard.press('ArrowLeft'); await expect(page.locator('#tab-air')).toBeFocused(); expect(await page.locator('#tab-air').evaluate(e => getComputedStyle(e).outlineStyle)).toBe('solid'); });
for (const w of [390, 1440]) test(`נגישות axe WCAG 2.2 AA ברוחב ${w}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 880 }); await open(page, '/', { intro: true }); const r = { intro: await axe(page) }; await page.locator('#enter').click(); await expect(page.locator('#intro')).toHaveCount(0); await loaded(page); r.map = await axe(page); await tab(page, 'planes'); r.planes = await axe(page);
  for (const t of ['air', 'risk', 'log']) { await page.locator('#tab-' + t).click(); r[t] = await axe(page); } await pick(page); await page.locator('#up summary').click(); r.card = await axe(page); await page.locator('#card .card-x').click(); await page.locator('#gear').click(); r.settings = await axe(page);
  expect(r).toEqual(Object.fromEntries(Object.keys(r).map(k => [k, []])));
});
test('זום 200%: הטקסט לא נחתך', async ({ page }) => { await page.setViewportSize({ width: 720, height: 450 }); await open(page); await loaded(page); expect(await noOverflow(page)).toEqual([]); await page.evaluate(() => (document.documentElement.style.fontSize = '200%')); await page.waitForTimeout(300); expect(await noOverflow(page)).toEqual([]); });
test('עומס: 3,000 מטוסים, והממשק מגיב', async ({ page }) => {
  const bad = watch(page); await open(page, '/', { n: 3000 }); await loaded(page); await tab(page, 'planes'); await page.waitForTimeout(9000); const t = await page.evaluate(async () => { const q = document.querySelector('#q'); let worst = 0; for (const v of ['e', 'el', 'ely', 'ely1', '']) { const s = performance.now(); q.value = v; q.dispatchEvent(new Event('input')); await new Promise(r => requestAnimationFrame(() => setTimeout(r))); worst = Math.max(worst, performance.now() - s); } return Math.round(worst); }); console.log('  worst input delay ms:', t); expect(await page.locator('#list button[data-hex]').count()).toBeLessThanOrEqual(120); expect(t).toBeLessThan(process.env.CI_SLOW ? 1500 : 800); expect(bad).toEqual([]);
});
test('הדמיה: זיהוי, צירים והסבר, ותנועה מופחתת', async ({ page }) => { test.setTimeout(120000); const bad = watch(page); await page.emulateMedia({ reducedMotion: 'reduce' }); await open(page, '/?sim=1'); await expect(page.locator('#air-badge')).toBeVisible({ timeout: 90000 }); await page.locator('#sim-play').click(); await tab(page, 'planes'); await page.locator('#more summary').click(); await page.locator('#only-alert').check(); await page.locator('#list button[data-hex]', { hasText: 'סוטה' }).first().click(); await expect(page.locator('#card .diff')).toContainText('איראן'); await page.locator('#card .card-x').click(); await page.locator('#sim-exit').click(); await loaded(page); expect(bad).toEqual([]); });
test('בלי WebGL: הרשימה, החיפוש והניתוח עובדים', async ({ page }) => { const bad = watch(page, [/WebGL/]); await page.addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : g.call(this, t, ...a); }; }); await open(page); await expect(page.locator('#nomap')).toContainText('הרשימה'); await loaded(page); await pick(page); await page.locator('#card .card-x').click(); await tab(page, 'air'); await tab(page, 'risk'); expect(bad).toEqual([]); });
test('Core Web Vitals: תזוזת פריסה מתחת ל-0.1 ו-LCP מתחת ל-2.5 שניות', async ({ page, browserName }) => { test.skip(browserName !== 'chromium', 'המדדים נתמכים רק ב-Chromium');
  await page.addInitScript(() => { window.__cls = 0; window.__lcp = 0; new PerformanceObserver(l => l.getEntries().forEach(e => { if (!e.hadRecentInput) window.__cls += e.value; })).observe({ type: 'layout-shift', buffered: true }); new PerformanceObserver(l => l.getEntries().forEach(e => (window.__lcp = e.startTime))).observe({ type: 'largest-contentful-paint', buffered: true }); });
  for (const w of [390, 1440]) { await page.setViewportSize({ width: w, height: 880 }); await open(page, '/', { intro: true }); await page.waitForTimeout(14000); const v = await page.evaluate(() => [window.__cls, window.__lcp]); console.log(`  ${w}: CLS ${v[0].toFixed(3)} LCP ${Math.round(v[1])}ms`); expect(v[0]).toBeLessThan(.1); expect(v[1]).toBeLessThan(2500); await page.evaluate(() => sessionStorage.clear()); } });
const T0 = Date.now(), packed = n => Array.from({ length: n }, (_, i) => ['73' + (0x8000 + i).toString(16), 'ELY' + (100 + i), '4X-E' + i, 'B738', '', 31 + i % 20 / 5, 33 + i % 30 / 5, 0, 30000, 440, 90, 0, '2000', '', 0, 'A3', 8, 9, 1, T0 - 120000, 'airliner']);
const saved = page => page.route('**/data/live.json', r => r.fulfill({ json: { t: T0 - 60000, src: ['adsb.fi'], planes: packed(80), trails: {} } }));
test('מתווך מרוחק חסום (429): מוצגים הנתונים השמורים, בקצב פניות נמוך, וחוזר לחי כשנפתח', async ({ page }) => {
  test.setTimeout(120000); const bad = watch(page, [/proxy\.test/]); await saved(page); let calls = 0, open_ = false; await page.addInitScript(() => localStorage.setItem('sw-proxy', 'https://proxy.test'));
  await page.route('https://proxy.test/**', r => { const h = { 'access-control-allow-origin': '*' }; if (r.request().url().includes('/telegram/')) return r.fulfill({ headers: h, json: { bot: null } }); calls++; return open_ ? r.fulfill({ headers: h, json: { now: Date.now(), ac: [{ hex: '4b1111', flight: 'THY1', t: 'A21N', category: 'A3', type: 'adsb_icao', alt_baro: 30000, gs: 400, track: 90, lat: 33, lon: 36, seen_pos: 1 }] } }) : r.fulfill({ status: 429, headers: h, json: { error: 'upstream' } }); });
  await open(page, '/', { seed: true }); await tab(page, 'planes'); await expect(page.locator('#count')).toContainText('80', { timeout: 20000 }); await page.waitForTimeout(20000); expect(calls).toBeLessThan(8); await expect(page.locator('#status')).toContainText('נאסף'); await expect(page.locator('#notice')).toContainText('שנאספו ב-'); await expect(page.locator('#count')).toContainText('80');
  open_ = true; await expect(page.locator('#status')).toContainText('חי', { timeout: 70000 }); await page.fill('#q', 'THY1'); await expect(page.locator('#list')).toContainText('THY1'); expect(bad).toEqual([]);
});
test('מצב המערכת: גרסה, שעון, מקורות וגיל נתון', async ({ page }) => {
  const bad = watch(page); await page.setViewportSize({ width: 390, height: 844 }); await open(page); await loaded(page); await page.locator('#gear').click(); const h = page.locator('#health');
  await expect(h).toContainText('זהה למאגר'); await expect(h).toContainText('נתון אחרון לפני 4 דקות'); await expect(h).toContainText('60 בקשות היום מתוך 500'); await expect(h.locator('li', { hasText: 'adsb.lol' }).locator('i')).toHaveText('תקלה'); expect(await noOverflow(page)).toEqual([]); await h.scrollIntoViewIfNeeded(); await page.screenshot({ path: `e2e/shots/${test.info().project.name}-health.png` }); expect(bad).toEqual([]);
});
test('מצב המערכת: גרסה פרוסה ישנה מזוהה', async ({ page }) => { await open(page, '/', { health: { version: '2.0.0', clock: false } }); await page.locator('#gear').click(); await expect(page.locator('#health')).toContainText('פרוסה גרסה 2.0.0, ובמאגר 3.0.0'); await expect(page.locator('#health')).toContainText('חסר סוד GITHUB_TOKEN'); });
test('נתונים שמשתנים כל הזמן לא סוגרים את חלונית העדכונים ולא מאפסים בחירה', async ({ page }) => {
  let alt = 30000; await open(page); await page.route('**/api/point/**', r => r.fulfill({ json: { now: Date.now(), ac: [{ hex: '738065', flight: 'ELY777', t: 'B789', category: 'A5', type: 'adsb_icao', alt_baro: (alt += 100), gs: 450, track: 90, nic: 8, nac_p: 9, lat: 32, lon: 35, seen_pos: 0 }] } }));
  await tab(page, 'planes'); await page.fill('#q', 'ELY777'); await page.locator('#list button[data-hex="738065"]').click({ timeout: 25000 }); await page.locator('#up summary').click(); await page.locator('#up-g').uncheck(); await page.locator('#up-until').uncheck();
  const cell = page.locator('#card table tr').first(), was = await cell.innerText(); await expect(cell).not.toHaveText(was, { timeout: 30000 }); await page.waitForTimeout(6000);
  await expect(page.locator('#up-go')).toBeVisible(); await expect(page.locator('#up-g')).not.toBeChecked(); await expect(page.locator('#up-until')).not.toBeChecked(); await expect(page.locator('#up-c')).toBeChecked();
});
