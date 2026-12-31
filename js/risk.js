// מדד סיכון למדינה: אזהרות רשמיות + מה שקורה עכשיו באוויר. אין כאן הסתברות למלחמה.
const DAY = 86400e3;
export const LEVELS = ['', 'שגרה', 'זהירות מוגברת', 'לשקול מחדש', 'לא לנסוע'];
export const UK = { avoid_all_travel_to_whole_country: [4, 'להימנע מכל נסיעה'], avoid_all_but_essential_travel_to_whole_country: [3, 'רק נסיעות חיוניות'], avoid_all_travel_to_parts: [2, 'להימנע מחלק מהאזורים'], avoid_all_but_essential_travel_to_parts: [2, 'רק נסיעות חיוניות לחלק מהאזורים'] };
export const ukLevel = st => (st ? Math.max(1, ...st.map(s => UK[s]?.[0] || 1)) : null);

export function countryRisk(iso, c, zone, changes, now) {
  const us = c.us?.[0] ?? null, uk = c.uk ? ukLevel(c.uk[0]) : null;
  let level = Math.max(us ?? 0, uk ?? 0); if (!level) return null;
  const why = [];
  if (us) why.push(`ארה"ב: רמה ${us} מתוך 4, ${LEVELS[us]}`);
  if (c.uk) { const w = c.uk[0].map(s => UK[s]).filter(Boolean).sort((a, b) => b[0] - a[0]); why.push(`בריטניה: ${w.length ? w.map(x => x[1]).join(', ') : 'אין המלצה להימנע'}`); }
  if (c.easa) { why.push(`EASA: אזהרת מרחב אווירי עד ${c.easa}`); level = Math.max(level, 2); }
  // מגמה: שינוי רשמי ב-30 הימים האחרונים, או חריגה חיה באוויר
  const mine = (changes || []).filter(x => x.iso === iso && now - x.t < 30 * DAY); let trend = 0; const l = mine.at(-1);
  if (l) { trend = l.to > l.from ? 1 : -1; why.push(`${trend > 0 ? 'האזהרה הוחמרה' : 'האזהרה הוקלה'} ב-${new Date(l.t).toLocaleDateString('he-IL')} (${l.src}, ${l.from} ← ${l.to})`); }
  const live = zone?.reasons?.filter(r => r.kind === 'drop' || (r.level >= 2 && r.kind !== 'surge')) || [];
  for (const r of live) why.push('עכשיו באוויר: ' + r.text);
  if (live.length) trend = 1;
  return { iso, level, trend, live: live.length > 0, why };
}
