// שומר שמיים: Cloudflare Worker אחד שעושה שני דברים
// 1. מתווך לנתוני טיסה חיים (מוסיף הרשאת דפדפן).
// 2. בוט טלגרם שמודיע כשטיסה או מטוס ממריאים ונוחתים. פועל רק אם הוגדרו TELEGRAM_TOKEN ומאגר KV בשם WATCH.
// גרסה 2: מסלול מלא מאז ההמראה, ועדכונים על מדינות, שיבושי GPS ושינוי נתיב.
// גרסה 3: שעון שמפעיל את האוסף, מתג מוות, מטמון שמחזיר נתון ישן כשהמקור חסום, ונקודות /version ו-/health.
// גרסה 3.1: FlyItalyADSB כמקור ראשי כשיש מפתח, מטמון קצר, תקציב לפי מה שהמקור מדווח, וקצב מומלץ לדפדפן (X-Next).
// סודות לא חובה: FLYITALY_KEY (המקור החי היציב), GITHUB_TOKEN (הפעלת האוסף), ADSBLOL_KEY (מכסה יומית כפולה). משתנה לא חובה: DATA_REPO.
// משתנים: ALLOWED_ORIGIN, TELEGRAM_TOKEN (סוד), TELEGRAM_CHATS (לא חובה). הוראות ב-README.
const VERSION = '3.2.0';
// Cloudflare מקבל כאן רק ייצוא של פונקציות. ייצוא של טקסט או אובייקט מונע את העלאת ה-Worker
export const workerVersion = () => VERSION;
export const alertOptions = () => OPTS;
const DEFAULT_REPO = 'gotaoren1-oss/falilo-fly';
const HEX = '[0-9a-fA-F~]{6,7}', N = '-?\\d{1,3}(?:\\.\\d{1,4})?';
const ROUTES = [
  [new RegExp(`^/point/(${N})/(${N})/(\\d{1,3})$`), m => [`/v3/lat/${m[1]}/lon/${m[2]}/dist/${Math.min(250, +m[3])}`, `/v2/point/${m[1]}/${m[2]}/${Math.min(250, +m[3])}`]],
  [new RegExp(`^/hex/(${HEX}(?:,${HEX}){0,19})$`), m => [`/v2/icao/${m[1]}`, `/v2/icao/${m[1]}`]],
  [/^\/callsign\/([A-Za-z0-9]{2,8})$/, m => [`/v2/callsign/${m[1]}`, `/v2/callsign/${m[1]}`]],
  [/^\/reg\/([A-Za-z0-9-]{2,10})$/, m => [`/v2/registration/${m[1]}`, `/v2/reg/${m[1]}`]],
  [/^\/sqk\/(\d{4})$/, m => [`/v2/sqk/${m[1]}`, `/v2/sqk/${m[1]}`]],
  [/^\/mil$/, () => ['/v2/mil', '/v2/mil']],
];
const UA = { 'User-Agent': 'skywatch-map (personal, non-commercial)' };
export const lolHeaders = env => ({ ...UA, ...(env?.ADSBLOL_KEY && { 'x-api-key': env.ADSBLOL_KEY }) });
// סדר המקורות. next: כל כמה שניות מותר לדפדפן לשאול. מקור עם מפתח אישי בא ראשון, כי המכסה שלו לא משותפת עם אתרים אחרים ב-Cloudflare
const sources = env => [
  env?.FLYITALY_KEY && { name: 'FlyItalyADSB', next: 5, url: m => 'https://api.flyitalyadsb.com/api/aircraft' + m[1], headers: { ...UA, 'X-Api-Key': env.FLYITALY_KEY } },
  env?.ADSBLOL_KEY && { name: 'adsb.lol', next: 30, url: m => 'https://api.adsb.lol' + m[1], headers: lolHeaders(env) },
  { name: 'adsb.fi', next: 10, url: m => 'https://opendata.adsb.fi/api' + m[0], headers: UA },
  !env?.ADSBLOL_KEY && { name: 'adsb.lol', next: 20, url: m => 'https://api.adsb.lol' + m[1], headers: UA },
].filter(Boolean);
// מקור שחסם אותנו מקבל מנוחה, במקום שנמשיך להעמיס עליו. seen: מה כל מקור החזיר, לבדיקת תקלות. בזיכרון בלבד
const rest = {}, seen = {};
const note = (n, code) => { const x = (seen[n] ??= { ok: 0, fail: 0 }); code === 200 ? (x.ok++, x.okAt = Date.now()) : (x.fail++, x.failAt = Date.now(), x.code = code); return x; };
/** תקציב לפי הכותרות של המקור עצמו. מחזיר כמה שניות להמתין בין בקשות, ועוצר ב-95% מהמכסה החודשית */
export function budget(name, h, now = Date.now()) {
  const used = +h.get('X-FIA-Used-Month'), quota = +h.get('X-FIA-Quota-Month'), left = h.get('x-ratelimit-remaining'), lim = parseInt(h.get('x-ratelimit-limit')), x = (seen[name] ??= { ok: 0, fail: 0 });
  if (quota) {
    const d = new Date(now), end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1), part = (now - Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)) / (end - Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); Object.assign(x, { used, quota });
    if (used >= quota * .95) rest[name] = end; return used > quota * (part + .1) ? 15 : 5;
  }
  if (left !== null && lim) Object.assign(x, { used: lim - left, quota: lim }); return null;
}
async function flights(path, env) {
  const hit = ROUTES.map(([re, f]) => { const m = path.match(re); return m && f(m); }).find(Boolean);
  if (!hit) return { status: 404 };
  let last = 502, empty = null;
  for (const s of sources(env)) {
    if ((rest[s.name] || 0) > Date.now()) { last = 429; continue; }
    try {
      const r = await fetch(s.url(hit), { headers: s.headers, signal: AbortSignal.timeout(12000) }), next = budget(s.name, r.headers) ?? s.next;
      note(s.name, r.status);
      if (!r.ok) {
        last = r.status; // 429: עומס, מנוחה קצרה או מה שהמקור ביקש. 401/403: סירוב, לא מנסים שוב שעה
        if (r.status === 429) rest[s.name] = Math.max(rest[s.name] || 0, Date.now() + Math.min(3600, Math.max(5, +r.headers.get('Retry-After') || (s.name === 'adsb.lol' ? 120 : 15))) * 1000);
        else if (r.status === 401 || r.status === 403) { last = 429; rest[s.name] = Date.now() + 3600e3; } continue;
      }
      const body = await r.text(), res = { status: 200, body, source: s.name, next };
      // תשובה ריקה בחיפוש מטוס בודד: בודקים גם במקור הבא
      if (!path.startsWith('/point/') && /"ac"\s*:\s*\[\s*\]/.test(body)) { empty ??= res; continue; }
      return res;
    } catch { last = 504; note(s.name, 504); }
  }
  return empty || { status: last === 429 ? 429 : 502 };
}

export default {
  async fetch(req, env = {}, ctx = {}) {
    const cors = { 'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*', 'Access-Control-Expose-Headers': 'X-Source, X-Stale, X-Next', Vary: 'Origin' };
    const reply = (status, body, extra = {}) => new Response(body, { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
    const url = new URL(req.url), path = url.pathname.replace(/^\/api/, '').replace(/\/$/, '');
    if (path === '/telegram/hook' && req.method === 'POST') {
      if (!env.TELEGRAM_TOKEN || req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== await hookSecret(env)) return reply(403, '{}');
      const u = await req.json().catch(() => null); if (u) await onUpdate(u, env).catch(e => console.error(e)); return reply(200, '{}');
    }
    if (req.method !== 'GET') return reply(405, '{"error":"method"}');
    if (path === '/version') return reply(200, JSON.stringify({ version: VERSION }), { 'Cache-Control': 'no-store' });
    if (path === '/health') return reply(200, JSON.stringify({ version: VERSION, now: Date.now(), clock: !!env.GITHUB_TOKEN, telegram: botReady(env), lolKey: !!env.ADSBLOL_KEY, italyKey: !!env.FLYITALY_KEY, sources: seen }), { 'Cache-Control': 'no-store' });
    if (path === '/telegram/info') { const b = botReady(env) ? await tg(env, 'getMe') : null; return reply(200, JSON.stringify({ bot: b?.ok ? b.result.username : null }), { 'Cache-Control': 'max-age=300' }); }
    if (path === '/telegram/setup') { // קובע שהבוט ישלח הודעות לכתובת הזו. אין בפעולה הזו פרמטרים מבחוץ
      if (!botReady(env)) return reply(400, JSON.stringify({ ok: false, error: 'missing TELEGRAM_TOKEN or KV binding WATCH' }));
      const r = await tg(env, 'setWebhook', { url: url.origin + '/telegram/hook', secret_token: await hookSecret(env), allowed_updates: ['message', 'callback_query'] });
      return reply(r?.ok ? 200 : 502, JSON.stringify({ ok: !!r?.ok, next: 'send /start to the bot', error: r?.ok ? undefined : r?.description }));
    }
    const cache = globalThis.caches?.default, key = new Request(url.origin + path), cached = await cache?.match(key);
    if (cached) return cached;
    const tr = /^\/trace\/([0-9a-fA-F]{6})$/.exec(path);
    if (tr) { // המסלול המלא מאז ההמראה, מהממשק הרשמי של adsb.lol. מכסה יומית, ולכן נשמר 4 דקות
      const r = await fetch('https://api.adsb.lol/1/trace/full/' + tr[1].toLowerCase(), { headers: lolHeaders(env), signal: AbortSignal.timeout(15000) }).catch(() => null);
      if (!r?.ok) return reply(r?.status === 404 ? 404 : r?.status === 429 ? 429 : 502, '{"error":"trace"}');
      const res = reply(200, JSON.stringify(lastLeg(await r.json())), { 'Cache-Control': 'public, max-age=240' }); if (cache) ctx.waitUntil?.(cache.put(key, res.clone())); return res;
    }
    const ph = /^\/photo\/([0-9a-fA-F]{6})$/.exec(path);
    if (ph) { // תמונות: קודם airport-data.com, ואם אין שם, planespotters.net. התמונה עצמה נטענת אצל הצופה ישירות מהם, עם שם הצלם וקישור
      const site = /^https:/.test(env.ALLOWED_ORIGIN || '') ? env.ALLOWED_ORIGIN : url.origin, h = { headers: { 'User-Agent': `SkywatchMap/1.0 (+${site})` }, signal: AbortSignal.timeout(9000) }, none = '{"photos":[]}'; let body = null;
      const a = await fetch(`https://airport-data.com/api/ac_thumb.json?m=${ph[1].toUpperCase()}&n=1`, h).catch(() => null), d = a && await a.json().catch(() => null), x = d?.data?.[0];
      if (x?.image && x.link) body = JSON.stringify({ photos: [{ thumbnail: { src: String(x.image).replace(/^http:/, 'https:') }, link: String(x.link).replace(/^http:/, 'https:'), photographer: String(x.photographer || '') }] });
      else { const r = await fetch('https://api.planespotters.net/pub/photos/hex/' + ph[1], h).catch(() => null); body = r?.ok ? await r.text() : d?.status === 404 ? none : null; }
      if (!body) return reply(502, '{"error":"photo"}');
      const res = reply(200, body, { 'Cache-Control': `public, max-age=${body === none ? 1800 : 21600}` }); if (cache) ctx.waitUntil?.(cache.put(key, res.clone())); return res;
    }
    // נתון חי: מטמון קצר, מעט פחות מהקצב המומלץ, כך שכל הצופים באותו אזור חולקים בקשה אחת. עותק נוסף נשמר 15 דקות ומוחזר, עם גילו, כשכל המקורות חסומים
    const oldKey = new Request(url.origin + '/last' + path), r = await flights(path, env);
    if (r.status !== 200) {
      const old = r.status === 404 ? null : await cache?.match(oldKey);
      if (old) { const age = Math.round((Date.now() - +old.headers.get('X-Saved')) / 1000); return reply(200, old.body, { 'Cache-Control': 'public, max-age=10', 'X-Source': old.headers.get('X-Source') || '', 'X-Stale': String(age), 'X-Next': '20' }); }
      return reply(r.status, JSON.stringify({ error: r.status === 404 ? 'unknown path' : 'upstream' }));
    }
    const res = reply(200, r.body, { 'Cache-Control': `public, max-age=${Math.min(20, r.next - 1)}`, 'X-Source': r.source, 'X-Next': String(r.next) });
    if (cache) ctx.waitUntil?.(Promise.all([cache.put(key, res.clone()), cache.put(oldKey, reply(200, r.body, { 'Cache-Control': 'public, max-age=900', 'X-Source': r.source, 'X-Saved': String(Date.now()) }))]));
    return res;
  },
  async scheduled(e, env) { const now = e?.scheduledTime || Date.now(); await Promise.allSettled([clock(env, now), deadman(env, now), botReady(env) ? tick(env, now) : null]); },
};

/* ===================== שעון ומתג מוות ===================== */
const dataRepo = env => env.DATA_REPO || DEFAULT_REPO, MAX_QUIET = 60;
/** מפעיל את האוסף ב-GitHub כל 10 דקות, כי התזמון של GitHub עצמו לא אמין */
export async function clock(env, now) {
  if (!env.GITHUB_TOKEN || Math.floor(now / 60e3) % 10 !== 3) return null;
  const r = await fetch(`https://api.github.com/repos/${dataRepo(env)}/actions/workflows/collect.yml/dispatches`, { method: 'POST', headers: { Authorization: 'Bearer ' + env.GITHUB_TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'falilo-skywatch', 'Content-Type': 'application/json' }, body: '{"ref":"main"}', signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (r?.status !== 204) console.error('dispatch failed', r?.status); return r?.status ?? 0;
}
/** אם האיסוף שותק יותר משעה, הבעלים מקבל הודעה אחת. וגם כשהוא חוזר */
export async function deadman(env, now) {
  if (!botReady(env) || Math.floor(now / 60e3) % 10 !== 8) return;
  const chat = String(env.TELEGRAM_CHATS || '').split(/[\s,]+/).filter(Boolean)[0] || (await env.WATCH.get('list', 'json'))?.owner; if (!chat) return;
  let t = null; try { const r = await fetch(`https://raw.githubusercontent.com/${dataRepo(env)}/data/health.json`, { signal: AbortSignal.timeout(10000) }); if (r.ok) t = (await r.json()).t; } catch {}
  if (!t) return; // בלי תשובה מ-GitHub אי אפשר לדעת, ולכן לא מתריעים
  const quiet = Math.round((now - t) / 60e3), was = await env.WATCH.get('dead', 'json'), dead = quiet > MAX_QUIET; if (dead === !!was?.dead) return;
  const sent = await tg(env, 'sendMessage', { chat_id: chat, text: dead ? `⚠️ איסוף הנתונים נעצר. הנתון האחרון מלפני ${quiet} דקות.\nhttps://github.com/${dataRepo(env)}/actions` : '✅ איסוף הנתונים חזר לפעול.' });
  if (sent?.ok) await env.WATCH.put('dead', JSON.stringify({ dead, t: now }));
}

/** הטיסה האחרונה בלבד: [[זמן, רוחב, אורך, גובה], ...]. from='takeoff' אם המסלול מתחיל בהמראה */
export function lastLeg(j) {
  const t = (j.trace || []).filter(q => typeof q[1] === 'number' && typeof q[2] === 'number'), t0 = (j.timestamp || 0) * 1000; let i = t.length - 1, from = 'tracked';
  if (i < 0) return { from, points: [] };
  while (i > 0 && t[i][3] === 'ground') i--; const end = i + 2;     // אחרי נחיתה: מציגים את הטיסה שהסתיימה
  const low = q => typeof q[3] === 'number' && q[3] < 12000;
  for (; i > 0; i--) { const gapH = (t[i][0] - t[i - 1][0]) / 3600; if (gapH > 6 || (gapH > .5 && low(t[i - 1]) && low(t[i])) || (gapH > 1.5 && (low(t[i - 1]) || low(t[i])))) { from = low(t[i]) ? 'takeoff' : 'tracked'; break; } // הפסקה ארוכה בגובה נמוך: נחיתה והמראה שלא נקלטו
    if (t[i - 1][3] === 'ground') { i--; from = 'takeoff'; break; } if (t[i][6] & 2) { from = typeof t[i][3] === 'number' && t[i][3] < 6000 ? 'takeoff' : 'tracked'; break; } }
  if (i === 0 && typeof t[0][3] === 'number' && t[0][3] < 4000) from = 'takeoff';
  const leg = t.slice(i, end), step = Math.max(1, leg.length / 400), out = []; for (let k = 0; k < leg.length; k += step) out.push(leg[Math.floor(k)]); if (out.at(-1) !== leg.at(-1)) out.push(leg.at(-1));
  return { from, points: out.map(q => [Math.round(t0 + q[0] * 1000), +q[1].toFixed(3), +q[2].toFixed(3), q[3] === 'ground' ? 0 : q[3]]) };
}

/* ===================== מספרי טיסה ===================== */
const IATA = Object.fromEntries('LY ELY,IZ AIZ,6H ISR,U8 TUS,5C ICL,EK UAE,FZ FDB,EY ETD,QR QTR,GF GFA,SV SVA,WY OMA,KU KAC,J9 JZR,RJ RJA,ME MEA,MS MSR,TK THY,PC PGT,LH DLH,OS AUA,LX SWR,SN BEL,AF AFR,KL KLM,HV TRA,BA BAW,VS VIR,U2 EZY,EC EJU,W6 WZZ,W4 WMT,FR RYR,IB IBE,VY VLG,UX AEA,TP TAP,AZ ITY,A3 AEE,OA OAL,CY CYP,LO LOT,OK CSA,RO ROT,FB LZB,JU ASL,BT BTI,AY FIN,SK SAS,DY NOZ,D8 IBK,EI EIN,AA AAL,DL DAL,UA UAL,B6 JBU,WN SWA,AS ASA,AC ACA,AI AIC,6E IGO,IX AXB,UK VTI,ET ETH,KQ KQA,SA SAA,AT RAM,SQ SIA,CX CPA,TG THA,MH MAS,JL JAL,NH ANA,KE KAL,OZ AAR,CA CCA,CZ CSN,MU CES,HU CHH,QF QFA,NZ ANZ,SU AFL,HY UZB,KC KZR,J2 AHY,A9 TGZ,G9 ABY,3L ADY,XY KNE,F3 FAD,BZ BBG,TO TVF,LS EXS,BY TOM,X3 TUI,EW EWG,4Y OCN,DE CFG,5X UPS,FX FDX,CV CLX'.split(',').map(s => s.split(' ')));
/** מחזיר את אותות הקריאה האפשריים: LY1 -> ELY1, ELY01, ELY001 */
export function variants(input) {
  const s = String(input).toUpperCase().replace(/[^A-Z0-9]/g, ''); let m = s.match(/^([A-Z]{3})(\d{1,4})([A-Z]{0,2})$/);
  if (!m) { const i = s.match(/^([A-Z0-9]{2})(\d{1,4})([A-Z]?)$/); if (i && IATA[i[1]]) m = [0, IATA[i[1]], i[2], i[3]]; }
  if (!m) return s.length >= 2 && s.length <= 8 ? [s] : [];
  if (m[3]) return [m[1] + m[2] + m[3]];
  const n = String(+m[2]); return [...new Set([m[1] + m[2] + m[3], ...[1, 2, 3, 4].map(k => m[1] + n.padStart(k, '0') + m[3])])].filter(x => x.length <= 8);
}

/* ===================== בוט טלגרם ===================== */
const MIN = 60e3, MAX_WATCH = 10, botReady = env => !!(env.TELEGRAM_TOKEN && env.WATCH);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function hookSecret(env) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('skywatch:' + env.TELEGRAM_TOKEN)); return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join(''); }
export async function tg(env, method, body = {}) { try { const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) }); return await r.json(); } catch { return null; } }
const say = (env, chat, text, extra = {}) => tg(env, 'sendMessage', { chat_id: chat, text, link_preview_options: { is_disabled: true }, ...extra });
const sample = a => ({ hex: String(a.hex).toLowerCase(), cs: String(a.flight || '').trim(), reg: a.r || '', type: a.t || '', ground: a.alt_baro === 'ground', alt: a.alt_baro === 'ground' ? 0 : a.alt_baro ?? a.alt_geom ?? null, gs: a.gs ?? 0, vr: a.baro_rate ?? a.geom_rate ?? 0, sq: a.squawk || '', bad: /^adsb/.test(a.type || '') && ((typeof a.nac_p === 'number' && a.nac_p < 8) || (typeof a.nic === 'number' && a.nic < 7)), lat: a.lat, lon: a.lon, age: a.seen_pos ?? a.seen ?? 0 });
async function find(path, env) { const r = await flights(path, env); if (r.status !== 200) return null; try { return (JSON.parse(r.body).ac || []).map(sample).filter(a => a.age < 90 && a.lat !== undefined); } catch { return null; } }

/** מכונת מצבים. st: {s:'',a|g, alt, vr, t, lat, lon, em}. מחזיר אירוע או null, ומעדכן את st */
export function advance(st, a, now) {
  if (!a) {
    if (st.s === 'a') {
      const quiet = now - st.t;
      if (st.alt !== null && st.alt < 10000 && st.vr < 0 && quiet > 8 * MIN) { st.s = 'g'; st.t = now; return 'probably'; }
      if (quiet > 180 * MIN) st.s = '';
    } else if (st.s === 'g' && now - st.t > 360 * MIN) st.s = '';
    return null;
  }
  const was = st.s; let ev = null;
  if (a.ground && a.gs < 200) { if (was === 'a') ev = 'landed'; st.s = 'g'; }
  else if (!a.ground) {
    if (was === 'g') ev = 'takeoff'; else if (was === '') ev = a.alt !== null && a.alt < 12000 && a.vr > 300 ? 'takeoff' : 'air';
    st.s = 'a';
  }
  if (/^7[567]00$/.test(a.sq)) { if (st.em !== a.sq) { st.em = a.sq; ev ??= 'emergency'; } } else st.em = '';
  Object.assign(st, { alt: a.alt, vr: a.vr, t: now, lat: a.lat, lon: a.lon, hex: a.hex, cs: a.cs || st.cs });
  return ev;
}
/** באיזו מדינה הנקודה. geo: רשימת {name, rings, bb} */
export function prepGeo(...fcs) { return fcs.flatMap(fc => fc.features.map(f => { const rings = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).map(p => p[0]), bb = [180, 90, -180, -90]; for (const r of rings) for (const [x, y] of r) { bb[0] = Math.min(bb[0], x); bb[1] = Math.min(bb[1], y); bb[2] = Math.max(bb[2], x); bb[3] = Math.max(bb[3], y); } return { he: f.properties.he, iso: f.properties.iso, rings, bb, get name() { return this.he ??= heName(this.iso) || ''; } }; })).filter(z => z.he || z.iso); } // השם מחושב רק למדינה שנמצאה, כדי לחסוך זמן מעבד
let names; const heName = iso => { try { return iso && (names ??= new Intl.DisplayNames(['he'], { type: 'region' })).of(iso); } catch { return iso; } };
export function countryAt(geo, lat, lon) {
  for (const z of geo) { const b = z.bb; if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue; for (const r of z.rings) { let h = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if (yi > lat !== yj > lat && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) h = !h; } if (h) return z.name; } }
  return '';
}
/* סוגי העדכון: l המראה ונחיתה, c מדינות, g שיבושי GPS, r שינוי נתיב. קוד חירום נשלח תמיד */
const OPTS = { l: 'המראה ונחיתה', c: 'מעבר מעל מדינה', g: 'שיבושי GPS', r: 'שינוי נתיב' };
/** כל האירועים מאז הבדיקה הקודמת. ctx: {country, route: טקסט החריגה או ''} */
export function observe(st, a, now, ctx = {}) {
  const out = [], ev = advance(st, a, now); if (ev) out.push({ k: ev });
  if (!a || st.s !== 'a') return out;
  if (ctx.country) { if (st.co !== undefined && st.co !== ctx.country) out.push({ k: 'country', from: st.co, to: ctx.country }); st.co = ctx.country; } else if (ctx.country === '') st.co ??= ''; // מעל הים שומרים את המדינה האחרונה
  // שתי בדיקות רצופות לפני שמודיעים, כדי שקפיצה אחת לא תיצור הודעה
  if (a.bad) { st.gb = (st.gb || 0) + 1; st.gk = 0; if (st.gb === 2 && !st.g) { st.g = 1; out.push({ k: 'gpsbad' }); } } else { st.gk = (st.gk || 0) + 1; st.gb = 0; if (st.g && st.gk === 3) { st.g = 0; out.push({ k: 'gpsok' }); } }
  if (ctx.route !== undefined) { if (ctx.route && !st.r) { st.r = 1; out.push({ k: 'route', text: ctx.route }); } else if (!ctx.route && st.r) { st.r = 0; out.push({ k: 'routeok' }); } }
  return out;
}
const GROUP = { takeoff: 'l', landed: 'l', probably: 'l', air: 'l', country: 'c', gpsbad: 'g', gpsok: 'g', route: 'r', routeok: 'r' };
export const wanted = (e, opts) => e.k === 'emergency' || (opts || 'l').includes(GROUP[e.k]);
export const eventText = (e, label) => ({ country: e.from ? `🌍 ${label} עבר מ${e.from} אל ${e.to}` : `🌍 ${label} נכנס לשטח ${e.to}`, gpsbad: `📡 ${label}: שיבוש GPS. המטוס משדר מיקום לא מדויק`, gpsok: `📡 ${label}: דיוק ה-GPS חזר לתקין`, route: `↪️ ${label}: שינוי נתיב. ${e.text}`, routeok: `↩️ ${label} חזר לנתיב הרגיל` })[e.k];

const nm = (a, b, c, d) => { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2), y = Math.sin((d - b) * r / 2); return 6880.13 * Math.asin(Math.sqrt(x * x + Math.cos(a * r) * Math.cos(c * r) * y * y)); };
async function describe(ev, w, st) {
  const cs = st.cs || (w.kind === 'cs' ? w.val : ''); let rt = null;
  if (cs) try { const j = await (await fetch('https://api.adsbdb.com/v0/callsign/' + encodeURIComponent(cs), { signal: AbortSignal.timeout(8000) })).json(); rt = j.response?.flightroute; } catch {}
  const A = rt?.origin, B = rt?.destination, at = x => x && st.lat !== undefined && nm(st.lat, st.lon, x.latitude, x.longitude) < 30, nameOf = x => `${x.municipality} (${x.iata_code || x.icao_code})`;
  const place = at(B) ? nameOf(B) : at(A) ? nameOf(A) : '';
  const head = { takeoff: `🛫 ${w.label} המריא${place ? ` מ-${place}` : ''}`, landed: `🛬 ${w.label} נחת${place ? ` ב-${place}` : ''}`, probably: `🛬 ${w.label} כנראה נחת${place ? ` ב-${place}` : ''}. הקליטה נעלמה בגובה נמוך בזמן הנמכה.`, air: `✈️ ${w.label} באוויר עכשיו`, emergency: `⚠️ ${w.label} משדר קוד חירום ${st.em}` }[ev];
  const back = ['landed', 'probably'].includes(ev) && A && B && at(A) && !at(B) ? 'שימו לב: זה שדה המוצא, לא היעד.' : '';
  return [head, back, A && B ? `נתיב רשום: ${nameOf(A)} ← ${nameOf(B)}` : '', ev === 'air' || ev === 'emergency' ? `גובה ${Math.round(st.alt || 0).toLocaleString('en')} רגל` : '', st.hex ? `https://globe.adsb.fi/?icao=${st.hex}` : ''].filter(Boolean).join('\n');
}
// 'list' נכתב רק כשמוסיפים או מסירים מעקב, 'state' נכתב רק מהבדיקה המתוזמנת. כך הם לא דורסים זה את זה
const read = async (env, k, d) => (await env.WATCH.get(k, 'json')) || d;
// נתוני עזר מהמאגר: גבולות מדינות (נשמרים בזיכרון) וחריגות נתיב שהאוסף מצא
let geoCache = null; const repo = env => `https://raw.githubusercontent.com/${env.DATA_REPO || DEFAULT_REPO}`;
const grab = async u => { try { const r = await fetch(u, { signal: AbortSignal.timeout(8000) }); return r.ok ? await r.json() : null; } catch { return null; } };
const sigOf = all => JSON.stringify(Object.entries(all).map(([k, v]) => [k, v.s, v.em, v.hex, v.co, v.g, v.r, v.done, Math.min(v.gb || 0, 2), v.g ? v.gk : 0]));
export async function tick(env, now = Date.now(), wait = 1150) {
  const all = await read(env, 'state', {}), list = (await read(env, 'list', { watches: [] })).watches, watches = list.filter(w => !all[w.id]?.done); if (!watches.length) return;
  if (watches.some(w => (w.opts || 'l').includes('c')) && !geoCache) geoCache = await grab(repo(env) + '/main/data/borders.json');
  const fl = watches.some(w => (w.opts || 'l').includes('r')) ? await grab(repo(env) + '/data/flags.json') : null, flags = fl && now - fl.t < 40 * MIN ? fl.f : null;
  const before = sigOf(all), got = new Map(); let low = false;
  for (const id of Object.keys(all)) if (!list.some(w => w.id === id)) delete all[id];
  const state = w => (all[w.id] ??= { s: '', alt: null, vr: 0, t: 0, em: '' });
  // מטוסים מוכרים: בקשה אחת לכולם
  const hexes = [...new Set(watches.map(w => (w.kind === 'hex' ? w.val : state(w).s === 'a' ? state(w).hex : null)).filter(Boolean))]; let failed = false;
  for (let i = 0; i < hexes.length; i += 20) { const r = await find('/hex/' + hexes.slice(i, i + 20).join(','), env); if (r) r.forEach(a => got.set(a.hex, a)); else failed = true; await sleep(wait); }
  const result = new Map();
  for (const w of watches) if (w.kind === 'hex') result.set(w.id, got.get(w.val) || null); else { const a = got.get(state(w).hex); if (a && variants(w.val).includes(a.cs)) result.set(w.id, a); }
  // טיסות שעוד לא נמצאו: עד 8 חיפושים בדקה, לפי תור
  const todo = watches.filter(w => w.kind === 'cs' && !result.has(w.id)).flatMap(w => variants(w.val).slice(0, 4).map(v => [w, v])), n = todo.length, start = n ? (Math.floor(now / MIN) * 8) % n : 0, asked = new Set();
  for (let i = 0; i < Math.min(8, n); i++) { const [w, v] = todo[(start + i) % n]; if (result.get(w.id)) continue; const r = await find('/callsign/' + v, env); await sleep(wait); if (!r) continue; asked.add(w.id); const a = r.find(x => x.cs === v); if (a) result.set(w.id, a); }
  for (const w of watches) {
    const st = state(w), a = result.get(w.id) || null; if (!a && ((w.kind === 'hex' && failed) || (w.kind === 'cs' && failed && st.s === 'a'))) continue;
    // בלי מידע לא מסיקים כלום, חוץ מטיסה שכבר היתה באוויר
    if (!a && w.kind === 'cs' && !asked.has(w.id) && st.s !== 'a') continue;
    const flew = st.s === 'a', evs = observe(st, a, now, { country: a && geoCache ? countryAt(geoCache, a.lat, a.lon) : undefined, route: a && flags ? flags[a.hex] || '' : undefined }); if (st.s === 'a' && st.alt < 12000) low = true;
    for (const e of evs) if (wanted(e, w.opts)) { const text = eventText(e, w.label); if (!(await say(env, w.chat, text ? text + (st.hex ? `\nhttps://globe.adsb.fi/?icao=${st.hex}` : '') : await describe(e.k, w, st)))?.ok) console.error('telegram send failed'); }
    if (w.until && flew && st.s === 'g') { st.done = 1; await say(env, w.chat, `המעקב אחרי ${w.label} הסתיים עם הנחיתה.`); }
  }
  const after = sigOf(all);
  // חיסכון בכתיבות: רק כשמשהו השתנה, כשמטוס נמוך, או פעם ב-10 דקות כשמישהו באוויר
  if (before !== after || low || (Math.floor(now / MIN) % 10 === 0 && Object.values(all).some(s => s.s === 'a'))) await env.WATCH.put('state', JSON.stringify(all));
}
const HELP = 'בוחרים על מה לקבל עדכון: המראה ונחיתה, מדינות, שיבושי GPS או שינוי נתיב. אפשר כמה יחד.\n\nשולחים מספר טיסה (LY001), רישום מטוס (4X-EDA) או קוד ICAO, ואני עוקב.\n\n/list: המעקבים שלי והסרה\n\nאפשר גם ללחוץ על מטוס באתר ולבחור "הודעה בטלגרם".';
export async function onUpdate(u, env) {
  const m = u.message, q = u.callback_query, chat = m?.chat?.id ?? q?.message?.chat?.id; if (!chat) return;
  const L = await read(env, 'list', { watches: [], owner: null }), allowed = String(env.TELEGRAM_CHATS || '').split(/[\s,]+/).filter(Boolean);
  if (allowed.length ? !allowed.includes(String(chat)) : L.owner !== null && L.owner !== chat) return say(env, chat, `הבוט הזה פרטי. מזהה הצ'אט שלך: ${chat}`);
  if (!allowed.length && L.owner === null) { L.owner = chat; await env.WATCH.put('list', JSON.stringify(L)); }
  const done = await read(env, 'state', {}); L.watches = L.watches.filter(w => !done[w.id]?.done);
  const save = () => env.WATCH.put('list', JSON.stringify(L)), panel = w => ({ reply_markup: { inline_keyboard: [...Object.entries(OPTS).map(([k, t]) => [{ text: `${(w.opts || 'l').includes(k) ? '✅' : '⬜'} ${t}`, callback_data: `o:${w.id}:${k}` }]), [{ text: `${w.until ? '✅' : '⬜'} לעצור אחרי הנחיתה`, callback_data: `o:${w.id}:u` }], [{ text: `הסרת ${w.label}`, callback_data: 'del:' + w.id }]] } });
  const mine = () => L.watches.filter(w => w.chat === chat), keys = () => ({ reply_markup: { inline_keyboard: mine().map(w => [{ text: `עדכונים: ${w.label}`, callback_data: `m:${w.id}` }, { text: 'הסרה', callback_data: 'del:' + w.id }]) } });
  if (q) {
    const o = /^(o|m):(\w+)(?::([lcgru]))?$/.exec(q.data || ''), t = o && mine().find(x => x.id === o[2]);
    if (t) {
      if (o[1] === 'm') { await tg(env, 'answerCallbackQuery', { callback_query_id: q.id }); return say(env, chat, `על מה לעדכן לגבי ${t.label}?`, panel(t)); }
      if (o[3] === 'u') t.until = t.until ? 0 : 1; else { const set = new Set(t.opts || 'l'); set.has(o[3]) ? set.delete(o[3]) : set.add(o[3]); t.opts = Object.keys(OPTS).filter(k => set.has(k)).join('') || '-'; }
      await save(); await tg(env, 'answerCallbackQuery', { callback_query_id: q.id, text: 'עודכן' }); return tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: q.message.message_id, ...panel(t) });
    }
    const id = /^del:(\w+)$/.exec(q.data || '')?.[1], w = mine().find(x => x.id === id);
    if (w) { L.watches = L.watches.filter(x => x !== w); await env.WATCH.put('list', JSON.stringify(L)); }
    await tg(env, 'answerCallbackQuery', { callback_query_id: q.id }); return say(env, chat, w ? `המעקב אחרי ${w.label} הוסר.` : 'המעקב כבר הוסר.');
  }
  let t = String(m.text || '').trim(); const deep = /^\/start\s+(cs|hex)_([A-Za-z0-9~]{2,8})(?:_([lcgr]{1,4})(u?))?$/.exec(t);
  if (/^\/list/.test(t)) return mine().length ? say(env, chat, 'במעקב:\n' + mine().map(w => w.label).join('\n'), keys()) : say(env, chat, 'אין מעקבים פעילים.\n\n' + HELP);
  if (!deep && /^\/(start|help)/.test(t)) return say(env, chat, HELP);
  if (mine().length >= MAX_WATCH && !deep) return say(env, chat, `אפשר עד ${MAX_WATCH} מעקבים. הסירו אחד קודם.`, keys());
  t = t.replace(/^\/\w+\s*/, '').trim(); let w = null, a = null;
  if (deep?.[1] === 'hex' || (!deep && /^[0-9a-f]{6}$/i.test(t) && !/^[A-Z]{3}\d{3}$/i.test(t))) { const hex = (deep?.[2] || t).toLowerCase(); a = (await find('/hex/' + hex, env))?.[0]; w = { kind: 'hex', val: hex, label: a?.reg || hex.toUpperCase() }; }
  else if (!deep && /^(?=.*-)[A-Za-z0-9-]{4,9}$/.test(t)) { a = (await find('/reg/' + t.toUpperCase(), env))?.[0]; if (!a) return say(env, chat, `${t.toUpperCase()} לא נקלט כרגע, ולכן אי אפשר לזהות אותו. נסו שוב כשהוא באוויר, או עקבו לפי מספר טיסה.`); w = { kind: 'hex', val: a.hex, label: t.toUpperCase() }; }
  else { const v = variants(deep?.[2] || t); if (!v.length || !/\d/.test(v[0])) return say(env, chat, 'לא זיהיתי מספר טיסה.\n\n' + HELP); w = { kind: 'cs', val: v[0], label: v[0] }; for (const c of v.slice(0, 4)) { a = (await find('/callsign/' + c, env))?.find(x => x.cs === c); if (a) { w.val = w.label = c; break; } await sleep(1150); } }
  const old = mine().find(x => x.kind === w.kind && x.val === w.val);
  if (old) { if (deep?.[3]) { old.opts = deep[3]; old.until = deep[4] ? 1 : 0; await save(); return say(env, chat, `המעקב אחרי ${old.label} עודכן.`, panel(old)); } return say(env, chat, `${w.label} כבר במעקב.`, panel(old)); }
  if (mine().length >= MAX_WATCH) return say(env, chat, `אפשר עד ${MAX_WATCH} מעקבים. הסירו אחד קודם.`, keys());
  w.opts = deep?.[3] || 'l'; w.until = deep?.[4] ? 1 : 0;
  w.id = Math.random().toString(36).slice(2, 9); w.chat = chat; L.watches.push(w); await env.WATCH.put('list', JSON.stringify(L));
  return say(env, chat, `עוקב אחרי ${w.label}. ${a ? (a.ground ? 'כרגע על הקרקע.' : `כרגע באוויר, גובה ${Math.round(a.alt || 0).toLocaleString('en')} רגל.`) : 'לא נקלט כרגע. אודיע כשיופיע.'}\nעל מה לעדכן?`, panel(w));
}
