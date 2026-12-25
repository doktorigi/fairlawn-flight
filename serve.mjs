// Serves this folder on localhost only and opens the browser. Usage: node serve.mjs [--no-open] [--port=8172]
import http from 'node:http'; import { createReadStream, promises as fs } from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { spawn } from 'node:child_process';
const root = path.dirname(fileURLToPath(import.meta.url)), arg = (n) => process.argv.find((a) => a.startsWith(`--${n}`));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.bin': 'application/octet-stream' };
const server = http.createServer(async (req, res) => {
  try {
    const p = path.normalize(path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname))); if (p !== root && !p.startsWith(root + path.sep)) throw 0;
    let f = p, st = await fs.stat(f); if (st.isDirectory()) { f = path.join(f, 'index.html'); st = await fs.stat(f); }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }); if (req.method === 'HEAD') return res.end(); createReadStream(f).on('error', () => res.destroy()).pipe(res);
  } catch { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); }
});
let port = Number(arg('port')?.split('=')[1]) || 8172;
server.on('error', (e) => { if (e.code === 'EADDRINUSE' && port < 8190) server.listen(++port, '127.0.0.1'); else { console.error(e.message); process.exit(1); } });
server.on('listening', () => { const url = `http://localhost:${port}/`; console.log(`Fair Lawn Flight is running at ${url}\nKeep this window open while you fly. Close it to stop.`); if (!arg('no-open')) spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref(); });
server.listen(port, '127.0.0.1');
