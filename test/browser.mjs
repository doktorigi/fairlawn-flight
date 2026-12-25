// Drives the real page in installed Chrome. Needs puppeteer-core somewhere on this machine:
//   node test/browser.mjs <output folder> [scenario ...]        PUPPETEER=<folder holding node_modules/puppeteer-core>
import { createRequire } from 'node:module'; import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
const require = createRequire(path.join(process.env.PUPPETEER || '.', 'x.js')), puppeteer = require('puppeteer-core');
const [out, ...only] = process.argv.slice(2), root = path.resolve(import.meta.dirname, '..'); fs.mkdirSync(out, { recursive: true });
const PORT = 8961, srv = spawn(process.execPath, ['serve.mjs', '--no-open', `--port=${PORT}`], { cwd: root });
const url = await new Promise((ok) => srv.stdout.on('data', (d) => { const m = /http:\S+/.exec(d); if (m) ok(m[0]); }));
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: process.env.HEADFUL ? false : true, defaultViewport: process.env.HEADFUL ? null : { width: 1920, height: 1080 }, args: ['--window-size=1920,1080', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
const page = await browser.newPage(), errors = [];
page.on('console', (m) => { if (['error', 'warn'].includes(m.type())) errors.push(`${m.type()}: ${m.text()}`.slice(0, 1500)); }); page.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); page.on('requestfailed', (r) => errors.push('failed: ' + r.url())); page.on('request', (r) => { if (!r.url().startsWith(url) && !/^(data|blob):/.test(r.url())) errors.push('external request: ' + r.url()); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// name: [spawn, view, hour, weather, quality, after-spawn script]
const S = {
  runway: ['kteb', 'chase', 10, 'fair'], runwaycockpit: ['kteb', 'cockpit', 10, 'fair'], fairlawn: ['fairlawn', 'chase', 10, 'fair'], cockpit: ['fairlawn', 'cockpit', 15, 'fair'], flyby: ['fairlawn', 'flyby', 15, 'clear'],
  river: ['river', 'chase', 9, 'clear'], rivercockpit: ['river', 'cockpit', 16, 'windy'], falls: ['falls', 'chase', 13, 'fair'], sunset: ['fairlawn', 'chase', 17.7, 'fair'], dawn: ['river', 'chase', 6.3, 'mist'], night: ['falls', 'chase', 21.5, 'clear'], nightcockpit: ['kteb', 'cockpit', 21.5, 'clear'], nightrunway: ['kteb', 'chase', 21.5, 'fair'], overcast: ['fairlawn', 'chase', 12, 'overcast'], mist: ['kteb', 'chase', 8, 'mist'],
  fallsnear: ['falls', 'free', 13, 'clear', 'medium', 'falls'], fallsnight: ['falls', 'free', 21, 'clear', 'medium', 'falls'], street: ['fairlawn', 'free', 11, 'clear', 'medium', 'street'], paterson: ['falls', 'free', 15, 'fair', 'high', 'paterson'], plane: ['kteb', 'free', 15, 'clear', 'high', 'plane'], above: ['fairlawn', 'free', 11, 'fair', 'medium', 'above'],
};
await page.evaluateOnNewDocument(() => localStorage.setItem('flight', JSON.stringify({ assist: true, volume: 0 })));
await page.goto(url + '?test' + (process.env.QUERY || ''), { waitUntil: 'load' }); const t0 = Date.now();
try { await page.waitForFunction(() => document.documentElement.dataset.ready || !document.getElementById('error').hidden, { timeout: 120000 }); } catch { errors.push('timed out loading'); }
console.log('loaded in', Date.now() - t0, 'ms;', await page.evaluate(() => { const g = window.sim.renderer.getContext(), e = g.getExtension('WEBGL_debug_renderer_info'); return g.getParameter(e.UNMASKED_RENDERER_WEBGL); }));
if (!only.length || only.includes('menu')) await page.screenshot({ path: `${out}/menu.png` });
for (const [name, [sp, view, hour, weather, quality = 'medium', script]] of Object.entries(S)) {
  if (only.length && !only.includes(name)) continue; if (await page.evaluate(() => !document.documentElement.dataset.ready)) break;
  await page.evaluate((sp, view, hour, weather, quality) => { const s = window.sim; Object.assign(s.opt, { spawn: sp, hour, weather }); if (s.opt.quality !== quality) { s.opt.quality = quality; s.setQuality(); } s.setSky(); if (s.mode !== 'fly') document.getElementById('fly').click(); s.spawn(sp); s.setView(view === 'free' ? 'flyby' : view); s.free = null; }, sp, view, hour, weather, quality);
  if (script) await page.evaluate((k) => { const s = window.sim, w = s.world(), f = s.falls(), set = (x, y, z, tx, ty, tz) => { s.free = [x, y, z, tx, ty, tz]; };
    if (k === "falls") set(f.pos.x + f.out[0] * 34 + 30, f.top + 14, f.pos.z + f.out[1] * 34 + 62, f.pos.x, f.pos.y - 1, f.pos.z);
    if (k === 'street') { const x = 200, z = 300, y = w.hf.at(x, z); set(x, y + 45, z, x + 150, y, z - 160); }
    if (k === 'paterson') set(f.pos.x + 900, 190, f.pos.z + 700, f.pos.x, 30, f.pos.z); if (k === 'above') set(0, 2600, 5000, -3000, 0, 0);
    if (k === 'plane') { const p = s.ac.pos; set(p[0] + 7, p[1] + 2.4, p[2] - 8, p[0], p[1], p[2]); } }, script);
  await page.waitForFunction(() => window.sim.world().pending === 0, { timeout: 60000 }).catch(() => errors.push(`${name}: still loading after 60 s`)); await wait(1500);
  await page.evaluate(() => (window.sim.perf.ms.length = 0)); await wait(4000);
  const r = await page.evaluate(() => { const s = window.sim, a = [...s.perf.ms].sort((x, y) => x - y), i = s.renderer.info; return { n: a.length, fps: Math.round((1000 * a.length) / a.reduce((x, y) => x + y, 0)), p95: Math.round(a[Math.floor(a.length * 0.95)]), max: Math.round(a.at(-1)), scale: +s.scale.toFixed(2), calls: i.render.calls, ktri: Math.round(i.render.triangles / 1000), tex: i.memory.textures, geo: i.memory.geometries, crashed: s.ac.crashed, kt: Math.round(s.ac.out.ias / 0.5144), alt: Math.round(s.ac.pos[1] / 0.3048), trim: +s.ac.ctl.trim.toFixed(2) }; });
  await page.screenshot({ path: `${out}/${name}.png` }); console.log(name.padEnd(14), JSON.stringify(r));
}
console.log(errors.length ? 'PROBLEMS:\n' + [...new Set(errors)].join('\n') : 'no console errors'); await browser.close(); srv.kill();
