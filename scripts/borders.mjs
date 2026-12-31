// יוצר את data/borders.json: גבולות ושמות מוכנים, כדי שה-Worker לא יחשב אותם במגבלת 10ms
// מריצים מחדש רק אם zones.json או world.json השתנו: node scripts/borders.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { prepGeo } from '../worker/worker.js';
const load = async f => JSON.parse(await readFile(new URL('../data/' + f, import.meta.url), 'utf8')), r2 = x => Math.round(x * 100) / 100;
const geo = prepGeo(await load('zones.json'), await load('world.json')).map(z => ({ name: z.name, bb: z.bb, rings: z.rings.map(r => r.map(p => [r2(p[0]), r2(p[1])])) }));
await writeFile(new URL('../data/borders.json', import.meta.url), JSON.stringify(geo));
console.log(geo.length + ' countries');
