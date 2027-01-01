// הרצה מקומית: node server.mjs  ואז http://localhost:8080
// מגיש את האתר, מתווך לנתונים החיים, ואוסף היסטוריה כל 10 דקות.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import proxy, { tick, tg, onUpdate } from './worker/worker.js';
import { writeFile } from 'node:fs/promises';
import { collect, collectWorld } from './scripts/collect.mjs';
const ROOT = path.dirname(fileURLToPath(import.meta.url)), PORT = process.env.PORT || 8080;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
// בוט טלגרם מקומי (לא חובה): TELEGRAM_TOKEN=... node server.mjs
const KV = path.join(ROOT, 'data/watch.json'), kv = async () => { try { return JSON.parse(await readFile(KV, 'utf8')); } catch { return {}; } };
const env = { TELEGRAM_TOKEN: process.env.TELEGRAM_TOKEN, TELEGRAM_CHATS: process.env.TELEGRAM_CHATS, WATCH: { get: async k => (await kv())[k] ?? null, put: async (k, v) => writeFile(KV, JSON.stringify({ ...(await kv()), [k]: JSON.parse(v) })) } };
http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, `http://localhost:${PORT}`);
    if (u.pathname.startsWith('/api/')) {
      const r = await proxy.fetch(new Request(u, { method: req.method }), env);
      res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(Buffer.from(await r.arrayBuffer()));
    }
    const f = path.normalize(path.join(ROOT, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname)));
    if (!f.startsWith(ROOT + path.sep) || f === KV) { res.writeHead(403); return res.end(); }
    const body = await readFile(f);
    const gz = /\.(html|js|css|json|webmanifest)$/.test(f) && /gzip/.test(req.headers['accept-encoding'] || '');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...(gz && { 'Content-Encoding': 'gzip' }) }); res.end(gz ? gzipSync(body) : body);
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}`));
if (process.env.COLLECT !== '0') {
  const run = () => collect(path.join(ROOT, 'data')).then(r => { collectWorld(path.join(ROOT, 'data'), 190).catch(() => {}); return r; }).then(r => console.log(new Date().toLocaleTimeString(), JSON.stringify(r))).catch(e => console.error('collect:', e.message));
  run(); setInterval(run, 600e3);
}
if (env.TELEGRAM_TOKEN) {
  setInterval(() => tick(env).catch(e => console.error('bot:', e.message)), 60e3);
  (async () => { for (let off = 0; ;) { const r = await tg(env, 'getUpdates', { offset: off, timeout: 10 }); if (!r?.ok) { console.error('telegram:', r?.description || 'no connection'); await new Promise(x => setTimeout(x, 15000)); continue; } for (const u of r.result) { off = u.update_id + 1; await onUpdate(u, env).catch(e => console.error('bot:', e.message)); } } })();
}
