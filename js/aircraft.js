// נרמול וסיווג של מטוסים מתבנית ADSBexchange v2 (משמשת את adsb.fi ואת adsb.lol)
const CARGO = new Set('FDX UPS GTI CLX CLU BOX ICL CKS GEC DHK DHX BCS ABW TAY MPH CAO CKK SQC NCA PAC KYE ABX ATN ABD AZG SVW ABR SWN RCH1 MSX CMB LCO TGX BBD AHK CSS LHA MAC MNB AJK QAC'.split(' '));
const BIZ = /^(GLF|GLEX|GL[57]T|GA[5-8]C|G280|GALX|ASTR|CL30|CL35|CL60|C25|C5[0-6]|C6[58]|C70|C75|FA|F2TH|F900|LJ|H25|HDJT|E5[05]P|E35L|E54|E55|PRM1|BE40|PC24|SF50|EA50|C510)/;
const HELI = /^(EC|H1[2-6]|H47|H53|H60|H64|AS3|AS5|A109|A139|A149|A169|A189|B06|B0[67]|B407|B412|B429|B505|R22|R44|R66|S76|S92|MI\d|KA\d|UH|NH90|LYNX|EH10|BK17|GAZL)/;
export const KINDS = { airliner: 'נוסעים', cargo: 'מטען', biz: 'מנהלים', light: 'קל', heli: 'מסוק', mil: 'צבאי', other: 'אחר' };

export function classify(p) {
  if (p.mil) return 'mil';
  if (p.cat === 'A7' || HELI.test(p.type)) return 'heli';
  if (CARGO.has(p.cs.slice(0, 3))) return 'cargo';
  if (BIZ.test(p.type)) return 'biz';
  if (/^B/.test(p.cat)) return 'other';
  if (/^A[345]$/.test(p.cat) || /^(A[23]\d|B7\d|B3[789]M|BCS|E1[79]|E2[89]|E75|E90|E95|CRJ|AT[47]|DH8|SU95|MD|C919)/.test(p.type)) return 'airliner';
  if (p.cat === 'A1' || p.cat === 'A2') return 'light';
  if (/^[A-Z]{3}\d/.test(p.cs)) return 'airliner';
  return p.type ? 'light' : 'other';
}
/** תפקיד של מטוס צבאי לפי קוד הדגם. ריק: הדגם לא ידוע */
export const ROLES = { fighter: 'קרב', tanker: 'תדלוק', isr: 'מודיעין ושליטה', lift: 'תובלה', drone: 'לא מאויש', heli: 'מסוק' };
export function role(p) {
  if (p.kind !== 'mil') return ''; const t = p.type || '';
  if (p.cat === 'A7' || HELI.test(t) || /^(V22|CH|AH)/.test(t)) return 'heli';
  if (p.cat === 'B6' || /^(Q[1-9]|MQ|RQ|HRON|TB2|ANKA)/.test(t)) return 'drone';
  if (/^(K35|K46|KC|KE3|DC10|A332|A310|B762|B767)/.test(t)) return 'tanker'; // בצבא, איירבוס 330 ו-310 משמשים בעיקר לתדלוק
  if (/^(E3|E6|E7|E737|E8|E2|R135|RC|P8|P3|U2|EP3|E11|ATLA)/.test(t) || (/^(GLF|GL[57]T|GLEX|CL60)/.test(t) && p.country === 'ישראל')) return 'isr';
  if (/^(F1[4568]|F22|F35|FA18|F4|F5|EUFI|RFAL|MIR|SB39|TOR|A10|HAWK|HUNT|T38|M346|MG\d|SU[2-5]|JF17|L39|L159|ALPH|HARR|AV8)/.test(t)) return 'fighter';
  if (/^(C17|C130|C30J|C5|C2$|C27|C160|C295|CN35|A400|IL76|AN|Y8|Y20|E390|C12|C40|BE20|B7|A3)/.test(t)) return 'lift';
  return '';
}
/** גודל הסמל יחסית, לפי קטגוריית המשקל שהמטוס משדר */
export const bulk = p => ({ A1: .74, A2: .86, A3: 1, A4: 1.12, A5: 1.3, A7: .9, B6: .85 })[p.cat] || 1;
const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
export function normalize(a, now = Date.now()) {
  const lat = num(a.lat), lon = num(a.lon);
  if (lat === null || lon === null || /^C/.test(a.category || '') || /^(TWR|GND|SERV)$/.test(a.t || '')) return null; // רכבים ומגדלים אינם מטוסים
  const p = {
    hex: String(a.hex || '').toLowerCase(), cs: String(a.flight || '').trim(), reg: String(a.r || ''), type: String(a.t || ''),
    desc: String(a.desc || ''), lat, lon, ground: a.alt_baro === 'ground', alt: a.alt_baro === 'ground' ? 0 : num(a.alt_baro) ?? num(a.alt_geom),
    gs: num(a.gs), trk: num(a.track) ?? num(a.true_heading), vr: num(a.baro_rate) ?? num(a.geom_rate),
    sq: String(a.squawk || ''), em: a.emergency && a.emergency !== 'none' ? String(a.emergency) : '',
    mil: !!((a.dbFlags || 0) & 1), cat: a.category || '', nic: num(a.nic), nacp: num(a.nac_p),
    adsb: /^adsb/.test(a.type || ''), src: SRC.find(([r]) => r.test(a.type || ''))?.[1] || '', t: now - 1000 * (num(a.seen_pos) ?? 0),
  };
  p.kind = classify(p);
  p.country = countryOf(p.hex);
  return p;
}
// איך ידוע המיקום. MLAT: המטוס לא שידר מיקום, וארבעה מקלטים לפחות חישבו אותו מהפרשי זמן ההגעה
const SRC = [[/^adsb/, 'ADS-B'], [/^mlat/, 'MLAT'], [/^tisb|^adsr/, 'TIS-B'], [/^adsc/, 'ADS-C'], [/^mode_s/, 'Mode S']];
export const SRC_HE = { 'ADS-B': ['המטוס משדר את מיקומו', 'ודאי'], MLAT: ['מחושב מכמה מקלטים, המטוס לא משדר מיקום', 'סביר'], 'TIS-B': ['שודר מתחנת קרקע', 'סביר'], 'ADS-C': ['דיווח דרך לוויין, בהפרשים של דקות', 'סביר'], 'Mode S': ['שידור חלקי, מקור המיקום לא ידוע', 'חשוד'] };
/** מטוס ממשלתי לפי רישום או אות קריאה ידועים. מחזיר מדינה בלבד, בלי זיהוי נוסעים */
const GOV = [[/^(SAM|VENUS|AF[12]$|EXEC)\d*/, /^$/, /^(VC25|C32|C40)/, 'ארצות הברית'], [/^$/, /^4X-ISR/, null, 'ישראל'], [/^(KRF|RRF)\d/, /^ZZ336/, null, 'בריטניה'], [/^(CTM|COTAM)\d/, /^F-RAR/, null, 'צרפת'], [/^$/, /^1[0-6]\+\d\d/, null, 'גרמניה'], [/^(TRK|TUR)\d?$/, /^TC-(TRK|TUR|CAN|ATA|ANA|GAP)$/, null, 'טורקיה'], [/^$/, /^HZ-(HM|HMS|AS99)/, null, 'ערב הסעודית'], [/^(UAF1|DUB\d)/, /^A6-(PF|HRM|MMM|DFR|HEH|AUH|ALN|COM|SHJ)/, null, 'איחוד האמירויות'], [/^QAF\d/, /^A7-(HH|HBJ|HJ|MBK|MHH|AAG)/, null, 'קטאר'], [/^KUG/, /^9K-G[A-D][A-E]$/, null, 'כווית'], [/^(BAH|KHA)\d/, /^A9C-(HMK|HAK|HWR|BRN|BAH|BRF)/, null, 'בחריין'], [/^(RJZ|JYH)/, /^(VQ-BNZ|VQ-BMZ|JY-HKJ)/, null, 'ירדן'], [/^$/, /^A4O-(OMN|HMS|SO|AD|AE|AJ)$/, null, 'עומאן'], [/^$/, /^SU-(GGG|EGY|BGM|BGU|BGV)/, null, 'מצרים'], [/^(IRAN0|IRI)\d/, /^EP-(IGA|IGD|IGC|AGA|AGB|AJA|AJC)/, null, 'איראן'], [/^RSD\d/, null, null, 'רוסיה'], [/^IAM\d/, null, /^(A319|F900|FA50)/, 'איטליה']];
export const govOf = p => GOV.find(([c, r, t]) => (t ? t.test(p.type) && (c.test(p.cs) || p.mil) : (p.cs && c.test(p.cs)) || (r && p.reg && r.test(p.reg))))?.[3] || '';
const F = ['hex', 'cs', 'reg', 'type', 'desc', 'lat', 'lon', 'ground', 'alt', 'gs', 'trk', 'vr', 'sq', 'em', 'mil', 'cat', 'nic', 'nacp', 'adsb', 't', 'kind', 'src']; // שדה חדש נוסף תמיד בסוף, כי הקבצים השמורים לפי מקום
export const pack = p => F.map(k => { const v = p[k]; return typeof v === 'boolean' ? +v : k === 'lat' || k === 'lon' ? +v.toFixed(4) : typeof v === 'number' ? Math.round(v) : v; });
export function unpack(r) {
  const p = {}; F.forEach((k, i) => (p[k] = r[i]));
  p.ground = !!p.ground; p.mil = !!p.mil; p.adsb = !!p.adsb; p.src ||= p.adsb ? 'ADS-B' : ''; p.country = countryOf(p.hex);
  return p;
}
// הקצאות כתובות ICAO 24 סיביות (חלקי: המדינות הנפוצות)
const C = `010000-017FFF מצרים|040000-040FFF אתיופיה|06A000-06AFFF קטאר|100000-1FFFFF רוסיה|300000-33FFFF איטליה|340000-37FFFF ספרד|380000-3BFFFF צרפת|3C0000-3FFFFF גרמניה|400000-43FFFF בריטניה|440000-447FFF אוסטריה|448000-44FFFF בלגיה|450000-457FFF בולגריה|458000-45FFFF דנמרק|460000-467FFF פינלנד|468000-46FFFF יוון|470000-477FFF הונגריה|478000-47FFFF נורווגיה|480000-487FFF הולנד|488000-48FFFF פולין|490000-497FFF פורטוגל|498000-49FFFF צ׳כיה|4A0000-4A7FFF רומניה|4A8000-4AFFFF שוודיה|4B0000-4B7FFF שווייץ|4B8000-4BFFFF טורקיה|4C0000-4C7FFF סרביה|4C8000-4C8FFF קפריסין|4CA000-4CAFFF אירלנד|4D0000-4D03FF לוקסמבורג|4D2000-4D2FFF מלטה|507C00-507FFF אוזבקיסטן|508000-50FFFF אוקראינה|514000-5143FF גאורגיה|600000-6003FF ארמניה|600800-600BFF אזרבייג׳ן|601800-601BFF טורקמניסטן|683000-6833FF קזחסטן|700000-700FFF אפגניסטן|706000-706FFF כווית|70C000-70CFFF עומאן|710000-717FFF ערב הסעודית|718000-71FFFF דרום קוריאה|728000-72FFFF עיראק|730000-737FFF איראן|738000-73FFFF ישראל|740000-747FFF ירדן|748000-74FFFF לבנון|750000-757FFF מלזיה|760000-767FFF פקיסטן|768000-76FFFF סינגפור|778000-77FFFF סוריה|780000-7BFFFF סין|7C0000-7FFFFF אוסטרליה|800000-83FFFF הודו|840000-87FFFF יפן|880000-887FFF תאילנד|894000-894FFF בחריין|896000-896FFF איחוד האמירויות|A00000-AFFFFF ארצות הברית|C00000-C3FFFF קנדה|E40000-E7FFFF ברזיל`
  .split('|').map(s => [parseInt(s.slice(0, 6), 16), parseInt(s.slice(7, 13), 16), s.slice(14)]);
export function countryOf(hex) {
  const n = parseInt(hex, 16);
  for (const [a, b, name] of C) if (n >= a && n <= b) return name;
  return '';
}
