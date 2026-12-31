// שומר שמיים: Cloudflare Worker אחד שעושה שני דברים
// 1. מתווך לנתוני טיסה חיים (מוסיף הרשאת דפדפן).
// 2. בוט טלגרם שמודיע כשטיסה או מטוס ממריאים ונוחתים. פועל רק אם הוגדרו TELEGRAM_TOKEN ומאגר KV בשם WATCH.
// משתנים: ALLOWED_ORIGIN, TELEGRAM_TOKEN (סוד), TELEGRAM_CHATS (לא חובה). הוראות ב-README.
const HEX = '[0-9a-fA-F~]{6,7}', N = '-?\\d{1,3}(?:\\.\\d{1,4})?';
const ROUTES = [
  [new RegExp(`^/point/(${N})/(${N})/(\\d{1,3})$`), m => [`/v3/lat/${m[1]}/lon/${m[2]}/dist/${Math.min(250, +m[3])}`, `/v2/point/${m[1]}/${m[2]}/${Math.min(250, +m[3])}`]],
  [new RegExp(`^/hex/(${HEX}(?:,${HEX}){0,19})$`), m => [`/v2/icao/${m[1]}`, `/v2/icao/${m[1]}`]],
  [/^\/callsign\/([A-Za-z0-9]{2,8})$/, m => [`/v2/callsign/${m[1]}`, `/v2/callsign/${m[1]}`]],
  [/^\/reg\/([A-Za-z0-9-]{2,10})$/, m => [`/v2/registration/${m[1]}`, `/v2/reg/${m[1]}`]],
  [/^\/sqk\/(\d{4})$/, m => [`/v2/sqk/${m[1]}`, `/v2/sqk/${m[1]}`]],
  [/^\/mil$/, () => ['/v2/mil', '/v2/mil']],
];
const UPSTREAM = [['adsb.fi', 'https://opendata.adsb.fi/api'], ['adsb.lol', 'https://api.adsb.lol']];

async function flights(path) {
  const hit = ROUTES.map(([re, f]) => { const m = path.match(re); return m && f(m); }).find(Boolean);
  if (!hit) return { status: 404 };
  let last = 502, empty = null;
  for (let i = 0; i < UPSTREAM.length; i++) {
    try {
      const r = await fetch(UPSTREAM[i][1] + hit[i], { headers: { 'User-Agent': 'skywatch-map (personal, non-commercial)' }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) { last = r.status; continue; }
      const body = await r.text();
      // תשובה ריקה בחיפוש מטוס בודד: בודקים גם במקור השני
      if (i === 0 && !path.startsWith('/point/') && /"ac"\s*:\s*\[\s*\]/.test(body)) { empty = body; continue; }
      return { status: 200, body, source: UPSTREAM[i][0] };
    } catch { last = 504; }
  }
  return empty ? { status: 200, body: empty, source: UPSTREAM[0][0] } : { status: last === 429 ? 429 : 502 };
}

export default {
  async fetch(req, env = {}, ctx = {}) {
    const cors = { 'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*', 'Access-Control-Expose-Headers': 'X-Source', Vary: 'Origin' };
    const reply = (status, body, extra = {}) => new Response(body, { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
    const url = new URL(req.url), path = url.pathname.replace(/^\/api/, '').replace(/\/$/, '');
    if (path === '/telegram/hook' && req.method === 'POST') {
      if (!env.TELEGRAM_TOKEN || req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== await hookSecret(env)) return reply(403, '{}');
      const u = await req.json().catch(() => null); if (u) await onUpdate(u, env).catch(e => console.error(e)); return reply(200, '{}');
    }
    if (req.method !== 'GET') return reply(405, '{"error":"method"}');
    if (path === '/telegram/info') { const b = botReady(env) ? await tg(env, 'getMe') : null; return reply(200, JSON.stringify({ bot: b?.ok ? b.result.username : null }), { 'Cache-Control': 'max-age=300' }); }
    if (path === '/telegram/setup') { // קובע שהבוט ישלח הודעות לכתובת הזו. אין בפעולה הזו פרמטרים מבחוץ
      if (!botReady(env)) return reply(400, JSON.stringify({ ok: false, error: 'missing TELEGRAM_TOKEN or KV binding WATCH' }));
      const r = await tg(env, 'setWebhook', { url: url.origin + '/telegram/hook', secret_token: await hookSecret(env), allowed_updates: ['message', 'callback_query'] });
      return reply(r?.ok ? 200 : 502, JSON.stringify({ ok: !!r?.ok, next: 'send /start to the bot', error: r?.ok ? undefined : r?.description }));
    }
    const cache = globalThis.caches?.default, key = new Request(url.origin + path), cached = await cache?.match(key);
    if (cached) return cached;
    const ph = /^\/photo\/([0-9a-fA-F]{6})$/.exec(path);
    if (ph) { // תמונות: planespotters.net מבקשים זיהוי ברור של האפליקציה. התמונה עצמה נטענת ישירות מהם
      const site = /^https:/.test(env.ALLOWED_ORIGIN || '') ? env.ALLOWED_ORIGIN : url.origin;
      const r = await fetch('https://api.planespotters.net/pub/photos/hex/' + ph[1], { headers: { 'User-Agent': `SkywatchMap/1.0 (+${site})` }, signal: AbortSignal.timeout(10000) }).catch(() => null);
      if (!r?.ok) return reply(502, '{"error":"photo"}');
      const res = reply(200, await r.text(), { 'Cache-Control': 'public, max-age=3600' }); if (cache) ctx.waitUntil?.(cache.put(key, res.clone())); return res;
    }
    const r = await flights(path);
    if (r.status !== 200) return reply(r.status, JSON.stringify({ error: r.status === 404 ? 'unknown path' : 'upstream' }));
    const res = reply(200, r.body, { 'Cache-Control': 'public, max-age=5', 'X-Source': r.source });
    if (cache) ctx.waitUntil?.(cache.put(key, res.clone()));
    return res;
  },
  async scheduled(_e, env) { if (botReady(env)) await tick(env); },
};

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
const sample = a => ({ hex: String(a.hex).toLowerCase(), cs: String(a.flight || '').trim(), reg: a.r || '', type: a.t || '', ground: a.alt_baro === 'ground', alt: a.alt_baro === 'ground' ? 0 : a.alt_baro ?? a.alt_geom ?? null, gs: a.gs ?? 0, vr: a.baro_rate ?? a.geom_rate ?? 0, sq: a.squawk || '', lat: a.lat, lon: a.lon, age: a.seen_pos ?? a.seen ?? 0 });
async function find(path) { const r = await flights(path); if (r.status !== 200) return null; try { return (JSON.parse(r.body).ac || []).map(sample).filter(a => a.age < 90 && a.lat !== undefined); } catch { return null; } }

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
export async function tick(env, now = Date.now(), wait = 1150) {
  const { watches } = await read(env, 'list', { watches: [] }); if (!watches.length) return;
  const all = await read(env, 'state', {}), before = JSON.stringify(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, [v.s, v.em, v.hex]]))), got = new Map(); let low = false;
  for (const id of Object.keys(all)) if (!watches.some(w => w.id === id)) delete all[id];
  const state = w => (all[w.id] ??= { s: '', alt: null, vr: 0, t: 0, em: '' });
  // מטוסים מוכרים: בקשה אחת לכולם
  const hexes = [...new Set(watches.map(w => (w.kind === 'hex' ? w.val : state(w).s === 'a' ? state(w).hex : null)).filter(Boolean))]; let failed = false;
  for (let i = 0; i < hexes.length; i += 20) { const r = await find('/hex/' + hexes.slice(i, i + 20).join(',')); if (r) r.forEach(a => got.set(a.hex, a)); else failed = true; await sleep(wait); }
  const result = new Map();
  for (const w of watches) if (w.kind === 'hex') result.set(w.id, got.get(w.val) || null); else { const a = got.get(state(w).hex); if (a && variants(w.val).includes(a.cs)) result.set(w.id, a); }
  // טיסות שעוד לא נמצאו: עד 8 חיפושים בדקה, לפי תור
  const todo = watches.filter(w => w.kind === 'cs' && !result.has(w.id)).flatMap(w => variants(w.val).slice(0, 4).map(v => [w, v])), n = todo.length, start = n ? (Math.floor(now / MIN) * 8) % n : 0, asked = new Set();
  for (let i = 0; i < Math.min(8, n); i++) { const [w, v] = todo[(start + i) % n]; if (result.get(w.id)) continue; const r = await find('/callsign/' + v); await sleep(wait); if (!r) continue; asked.add(w.id); const a = r.find(x => x.cs === v); if (a) result.set(w.id, a); }
  for (const w of watches) {
    const st = state(w), a = result.get(w.id) || null; if (!a && ((w.kind === 'hex' && failed) || (w.kind === 'cs' && failed && st.s === 'a'))) continue;
    // בלי מידע לא מסיקים כלום, חוץ מטיסה שכבר היתה באוויר
    if (!a && w.kind === 'cs' && !asked.has(w.id) && st.s !== 'a') continue;
    const ev = advance(st, a, now); if (st.s === 'a' && st.alt < 12000) low = true;
    if (ev && !(await say(env, w.chat, await describe(ev, w, st)))?.ok) console.error('telegram send failed');
  }
  const after = JSON.stringify(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, [v.s, v.em, v.hex]])));
  // חיסכון בכתיבות: רק כשמשהו השתנה, כשמטוס נמוך, או פעם ב-10 דקות כשמישהו באוויר
  if (before !== after || low || (Math.floor(now / MIN) % 10 === 0 && Object.values(all).some(s => s.s === 'a'))) await env.WATCH.put('state', JSON.stringify(all));
}
const HELP = 'שולחים מספר טיסה (LY001), רישום מטוס (4X-EDA) או קוד ICAO, ואני מודיע על המראה, נחיתה וקוד חירום.\n\n/list: המעקבים שלי והסרה\n\nאפשר גם ללחוץ על מטוס באתר ולבחור "הודעה בטלגרם".';
export async function onUpdate(u, env) {
  const m = u.message, q = u.callback_query, chat = m?.chat?.id ?? q?.message?.chat?.id; if (!chat) return;
  const L = await read(env, 'list', { watches: [], owner: null }), allowed = String(env.TELEGRAM_CHATS || '').split(/[\s,]+/).filter(Boolean);
  if (allowed.length ? !allowed.includes(String(chat)) : L.owner !== null && L.owner !== chat) return say(env, chat, `הבוט הזה פרטי. מזהה הצ'אט שלך: ${chat}`);
  if (!allowed.length && L.owner === null) { L.owner = chat; await env.WATCH.put('list', JSON.stringify(L)); }
  const mine = () => L.watches.filter(w => w.chat === chat), keys = () => ({ reply_markup: { inline_keyboard: mine().map(w => [{ text: `הסרת ${w.label}`, callback_data: 'del:' + w.id }]) } });
  if (q) {
    const id = /^del:(\w+)$/.exec(q.data || '')?.[1], w = mine().find(x => x.id === id);
    if (w) { L.watches = L.watches.filter(x => x !== w); await env.WATCH.put('list', JSON.stringify(L)); }
    await tg(env, 'answerCallbackQuery', { callback_query_id: q.id }); return say(env, chat, w ? `המעקב אחרי ${w.label} הוסר.` : 'המעקב כבר הוסר.');
  }
  let t = String(m.text || '').trim(); const deep = /^\/start\s+(cs|hex)_([A-Za-z0-9~]{2,8})$/.exec(t);
  if (/^\/list/.test(t)) return mine().length ? say(env, chat, 'במעקב:\n' + mine().map(w => w.label).join('\n'), keys()) : say(env, chat, 'אין מעקבים פעילים.\n\n' + HELP);
  if (!deep && /^\/(start|help)/.test(t)) return say(env, chat, HELP);
  if (mine().length >= MAX_WATCH) return say(env, chat, `אפשר עד ${MAX_WATCH} מעקבים. הסירו אחד קודם.`, keys());
  t = t.replace(/^\/\w+\s*/, '').trim(); let w = null, a = null;
  if (deep?.[1] === 'hex' || (!deep && /^[0-9a-f]{6}$/i.test(t) && !/^[A-Z]{3}\d{3}$/i.test(t))) { const hex = (deep?.[2] || t).toLowerCase(); a = (await find('/hex/' + hex))?.[0]; w = { kind: 'hex', val: hex, label: a?.reg || hex.toUpperCase() }; }
  else if (!deep && /^(?=.*-)[A-Za-z0-9-]{4,9}$/.test(t)) { a = (await find('/reg/' + t.toUpperCase()))?.[0]; if (!a) return say(env, chat, `${t.toUpperCase()} לא נקלט כרגע, ולכן אי אפשר לזהות אותו. נסו שוב כשהוא באוויר, או עקבו לפי מספר טיסה.`); w = { kind: 'hex', val: a.hex, label: t.toUpperCase() }; }
  else { const v = variants(deep?.[2] || t); if (!v.length || !/\d/.test(v[0])) return say(env, chat, 'לא זיהיתי מספר טיסה.\n\n' + HELP); w = { kind: 'cs', val: v[0], label: v[0] }; for (const c of v.slice(0, 4)) { a = (await find('/callsign/' + c))?.find(x => x.cs === c); if (a) { w.val = w.label = c; break; } await sleep(1150); } }
  if (mine().some(x => x.kind === w.kind && x.val === w.val)) return say(env, chat, `${w.label} כבר במעקב.`, keys());
  w.id = Math.random().toString(36).slice(2, 9); w.chat = chat; L.watches.push(w); await env.WATCH.put('list', JSON.stringify(L));
  return say(env, chat, `עוקב אחרי ${w.label}. ${a ? (a.ground ? 'כרגע על הקרקע.' : `כרגע באוויר, גובה ${Math.round(a.alt || 0).toLocaleString('en')} רגל.`) : 'לא נקלט כרגע. אודיע כשימריא.'}`);
}
