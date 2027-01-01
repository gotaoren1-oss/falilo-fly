// יוצר את data/bases.json מנתוני OurAirports (נחלת הכלל). מריצים רק כשרוצים לרענן: node scripts/bases.mjs
import { writeFile } from 'node:fs/promises';
const UA = { 'User-Agent': 'skywatch-map/1.0 (https://github.com/gotaoren1-oss/falilo-fly; personal)' }, root = 'https://davidmegginson.github.io/ourairports-data/';
const csv = t => { const out = []; let row = [], f = '', q = false; for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f); out.push(row); row = []; f = ''; } else if (c !== '\r') f += c; } const h = out.shift(); return out.map(r => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
const get = async f => csv(await (await fetch(root + f, { headers: UA })).text());
const MIL = /\b(air ?base|air force|afb|air station|naval air|nas |army air|army airfield|aaf\b|raf |rnas|military|air national guard|angb|base aérea|base aerea|base aérienne|fliegerhorst|arb\b|joint base|mcas|marine corps|airbase)/i, GONE = /closed|abandon|former|disused|old |historic|museum|glider|memorial/i;
const [air, rw] = [await get('airports.csv'), await get('runways.csv')], len = {};
for (const r of rw) if (r.closed !== '1') len[r.airport_ident] = Math.max(len[r.airport_ident] || 0, Math.round(+r.length_ft * .3048) || 0);
const CIVIL = new Set(['KORL', 'KDRI', 'KMAW']); // שדות אזרחיים שהיו צבאיים בעבר
let list = air.filter(r => !CIVIL.has(r.ident) && /^(small|medium|large)_airport$/.test(r.type) && !GONE.test(r.name) && (MIL.test(r.name) || (r.type !== 'large_airport' && /\b(military|air ?base)\b/i.test(r.keywords) && !/international/i.test(r.name)) || r.ident === 'OSLK'));
list = list.filter(r => (len[r.ident] || 0) >= 1200 || (r.type !== 'small_airport'));
// שמות בעברית מ-Wikidata, לפי קוד ICAO
const he = {}; const codes = list.map(r => r.icao_code || r.ident).filter(x => /^[A-Z]{4}$/.test(x));
for (let i = 0; i < codes.length; i += 120) for (let n = 0; n < 3; n++) try { const q = `SELECT ?c ?l WHERE { VALUES ?c { ${codes.slice(i, i + 120).map(c => `"${c}"`).join(' ')} } ?a wdt:P239 ?c; rdfs:label ?l. FILTER(LANG(?l)="he") }`, r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: UA }); if (!r.ok) throw r.status; for (const b of (await r.json()).results.bindings) he[b.c.value] ??= b.l.value; await new Promise(r => setTimeout(r, 2500)); break; } catch (e) { console.error('wikidata', e); await new Promise(r => setTimeout(r, 15e3)); }
// שמות עבריים שחסרים ב-Wikidata
Object.assign(he, { LL59: 'בסיס פלמחים', ORAA: 'בסיס עין אל-אסד', OTBH: 'בסיס אל-עודייד', LTAG: 'בסיס אינג׳ירליק', LCRA: 'בסיס אקרוטירי', OEPS: 'בסיס הנסיך סולטאן', OJMS: 'בסיס מוואפק סלטי', OMAM: 'בסיס אל-ד׳פרה', OKAS: 'בסיס עלי אל-סאלם', OSLK: 'בסיס חמיימים', ETAR: 'בסיס רמשטיין', HECW: 'בסיס קהיר מערב', OIHH: 'בסיס המדאן' });
const clean = n => n.replace(/\s*\/.*$/, '').replace(/\s*\(.*\)/, '').trim();
const out = list.map(r => { const c = r.icao_code || (/^[A-Z]{4}$/.test(r.ident) ? r.ident : ''); let name = clean(r.name); if (/^(military (runway|airport|airfield|airstrip))$/i.test(name)) name = r.municipality ? r.municipality + ' (military)' : ''; return [r.ident, name, he[c] || he[r.ident] || '', c, r.iso_country, +(+r.latitude_deg).toFixed(4), +(+r.longitude_deg).toFixed(4), len[r.ident] || 0, +r.elevation_ft || 0]; }).filter(x => x[1]);
await writeFile(new URL('../data/bases.json', import.meta.url), JSON.stringify(out)); console.log(out.length, 'bases,', out.filter(x => x[2]).length, 'hebrew names,', out.filter(x => x[7] >= 2400).length, 'long runways');
