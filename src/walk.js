// Krumple on foot in Fair Lawn. Uses the flight simulator's landscape, sky and buildings; town.js adds street level.
import * as THREE from '../vendor/three.module.js';
import { clamp, HALF } from './geo.js';
import { Atmosphere, WEATHER, U } from './sky.js';
import { World, load, job } from './world.js';
import { Scenery, PX } from './scenery.js';
import { Falls } from './falls.js';
import { Krumple, SHELLS } from './krumple.js';
import { Town, PITCH, toWorld } from './town.js';

const $ = (id) => document.getElementById(id), params = new URLSearchParams(location.search), { sin, cos, PI, hypot, atan2, min, max, abs } = Math;
const QUALITY = {
  low: { min: 0.45, max: 0.65, shadow: 1024, buildings: 1500, trees: 1100, hiTiles: 4, cloud: 0.2, steps: 14, cars: 26, people: 26, grass: 0, range: 170 },
  medium: { min: 0.5, max: 0.9, shadow: 1536, buildings: 2400, trees: 1800, hiTiles: 6, cloud: 0.22, steps: 16, cars: 44, people: 50, grass: 5000, range: 260 },
  high: { min: 0.8, max: 1, shadow: 2048, buildings: 5000, trees: 4000, hiTiles: 9, cloud: 0.33, steps: 26, cars: 70, people: 90, grass: 14000, range: 420 },
};
const field = (a, b) => toWorld(a, b), SPAWNS = { field: ['High school lacrosse field', ...field(6, 31.5), atan2(-PITCH.bx, -PITCH.bz)], radburn: ['Radburn', 1096, -130], berdan: ['Berdan Avenue', 1028, 752], school: ['Residential streets, south of the field', 930, 1290], falls: ['Great Falls, Paterson', -4110, 2700] };
function fail(e) { console.error(e); const b = $('error'); b.hidden = false; const m = `${e?.message || e}`; if (!b.textContent.includes(m)) b.textContent = (b.textContent ? b.textContent + '\n' : 'Something needed for the walk could not be loaded:\n') + m; }
addEventListener('error', (e) => fail(e.error || e.message)); addEventListener('unhandledrejection', (e) => fail(e.reason));
const saved = (() => { try { return JSON.parse(localStorage.getItem('walk') || '{}'); } catch { return {}; } })(), opt = { spawn: 'field', hour: 15.5, weather: 'fair', quality: 'medium', volume: 0.6, map: true, ...saved };
if (!QUALITY[opt.quality]) opt.quality = 'medium'; if (!WEATHER[opt.weather]) opt.weather = 'fair'; if (!SPAWNS[opt.spawn]) opt.spawn = 'field';
const save = () => { try { localStorage.setItem('walk', JSON.stringify(opt)); } catch { /* private mode: settings just are not kept */ } }, q = QUALITY[opt.quality]; // quality is applied on load

const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: false, powerPreference: 'high-performance' }); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.autoClear = false;
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(55, 1, 0.15, 40000), hero = { x: 0, y: 0, z: 0, vx: 0, vz: 0, vy: 0, yaw: 0, air: false, turn: 0 }, look = { yaw: 0, pitch: 0.16, dist: 4.6, d: 4.6 }, keys = new Set();
let atmo, world, town, falls, scenery, krumple, mode = 'menu', ready = false, scale = q.max, now = 0, startle = 0, places = [];

// ---- sound: everything synthesised ----
const snd = { ctx: null,
  start() { if (this.ctx) return this.ctx.resume(); const c = (this.ctx = new AudioContext()); this.out = c.createGain(); this.out.gain.value = +opt.volume; this.out.connect(c.destination); const b = (this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; },
  env(vol, a, dur) { const g = this.ctx.createGain(), t = this.ctx.currentTime; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(max(0.0002, vol), t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); g.connect(this.out); return g; },
  hiss(f, Q, vol, dur, a = 0.005) { if (!this.ctx || vol < 0.003) return; const s = this.ctx.createBufferSource(), b = this.ctx.createBiquadFilter(); s.buffer = this.noise; b.type = 'bandpass'; b.frequency.value = f; b.Q.value = Q; s.connect(b).connect(this.env(vol, a, dur)); s.start(0, Math.random()); s.stop(this.ctx.currentTime + dur); },
  tone(type, f0, f1, vol, dur, wob = 0, wf = 25) { if (!this.ctx || vol < 0.003) return; const c = this.ctx, o = c.createOscillator(), t = c.currentTime; o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f1, t + dur); if (wob) { const l = c.createOscillator(), g = c.createGain(); l.frequency.value = wf; g.gain.value = wob; l.connect(g).connect(o.frequency); l.start(); l.stop(t + dur); } const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = type === 'sawtooth' ? 650 : 6000; o.connect(lp).connect(this.env(vol, 0.03, dur)); o.start(); o.stop(t + dur); },
  event([e, x, z]) { const v = 1 / (1 + (hypot(x - hero.x, z - hero.z) / 14) ** 1.5); if (e === 'honk') { this.tone('square', 392, 388, 0.12 * v, 0.45); this.tone('square', 494, 490, 0.1 * v, 0.45); } else if (e === 'whistle') this.tone('sine', 2750, 2700, 0.22 * v, 0.55, 160, 32); else if (e === 'horn') this.tone('square', 220, 218, 0.25 * v, 1.6); else if (e === 'goal') { this.hiss(1100, 0.6, 0.7 * v, 4.5, 0.4); this.hiss(2100, 0.8, 0.35 * v, 3.5, 0.6); this.tone('sine', 2750, 2700, 0.2 * v, 0.9, 160, 32); } else if (e === 'save') this.hiss(800, 0.6, 0.35 * v, 1.8, 0.2); else if (e === 'shot') this.hiss(1800, 2, 0.3 * v, 0.12); else if (e === 'check') this.hiss(2600, 6, 0.4 * v, 0.07); },
  grumble() { this.tone('sawtooth', 105, 68, 0.5, 1.25, 22, 17); this.tone('sawtooth', 158, 92, 0.25, 1.1, 30, 13); this.hiss(320, 1.5, 0.3, 1.1, 0.08); } };

// ---- where feet can stand ----
function floorAt(x, z, y) { // terrain, or a bridge deck that is not above the head
  let g = world.ground(x, z); for (const [ax, az, bx, bz, ya, yb, h] of scenery.spans || []) { const dx = bx - ax, dz = bz - az, t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz); if (t < -0.02 || t > 1.02 || abs((x - ax) * dz - (z - az) * dx) / hypot(dx, dz) > h) continue; const d = ya + (yb - ya) * t; if (d > g && d < y + 1.2) g = d; } return g;
}
function place(key) {
  const [, x, z, yaw] = SPAWNS[key]; hero.x = x; hero.z = z; if (yaw === undefined && key !== 'falls') { const r = town.net.nearest(x, z, true); if (r) { const o = r.r.w / 2 + 1.8; hero.x = r.x - r.uz * o; hero.z = r.z + r.ux * o; hero.yaw = atan2(r.ux, r.uz); } } else hero.yaw = yaw ?? atan2(-4186 - x, 2658 - z);
  hero.y = floorAt(hero.x, hero.z, 1e9); hero.vx = hero.vz = hero.vy = 0; hero.air = false; look.yaw = hero.yaw; look.pitch = 0.16; world.lastStream = -9;
}
const GROANS = ['“Hmph.”', '“Too many people. Too much whistling.”', '“Who mows this much grass?”', '“I was promised quiet.”', '“Mind the horns.”', '“Bah. Nice hedge, though.”'];
let sayT = 0; const say = (s, sec = 3) => { $('say').textContent = s; $('say').hidden = false; sayT = now + sec; };
const press = { Space: () => { if (!hero.air) { hero.vy = 4.9; hero.air = true; } }, KeyG: () => { krumple.play('grumble', 1.6); snd.grumble(); startle = 0.25; say(GROANS[Math.floor(Math.random() * GROANS.length)]); }, KeyE: () => krumple.play('wave', 2.4), KeyF: () => (look.yaw = hero.yaw + PI), KeyM: () => { opt.map = !opt.map; save(); }, KeyT: () => { opt.hour = (opt.hour + 1) % 24; setSky(); sync(); save(); } };
addEventListener('keydown', (e) => { if (e.code === 'Escape') return mode === 'walk' ? menu() : ready && go(); if (mode !== 'walk' || e.ctrlKey || e.metaKey || e.altKey) return; keys.add(e.code); if (/^(Arrow|Space)/.test(e.code)) e.preventDefault(); if (!e.repeat) press[e.code]?.(); });
addEventListener('keyup', (e) => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
const view = $('view'); view.addEventListener('pointerdown', (e) => { look.drag = true; view.setPointerCapture(e.pointerId); }); view.addEventListener('pointerup', () => (look.drag = false)); view.addEventListener('pointercancel', () => (look.drag = false)); view.addEventListener('pointermove', (e) => { if (look.drag) { look.yaw -= e.movementX * 0.005; look.pitch = clamp(look.pitch + e.movementY * 0.004, -0.5, 1.35); look.free = now + 2.5; } }); view.addEventListener('wheel', (e) => (look.dist = clamp(look.dist * Math.exp(e.deltaY * 0.001), 1.6, 22)), { passive: true });

function move(dt) {
  const k = (...a) => (a.some((c) => keys.has(c)) ? 1 : 0); let f = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown'), s = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft'), run = k('ShiftLeft', 'ShiftRight');
  const pad = navigator.getGamepads?.().find((g) => g && g.mapping === 'standard'); if (pad) { const z = (v) => (abs(v) < 0.15 ? 0 : v); s += z(pad.axes[0]); f -= z(pad.axes[1]); look.yaw -= z(pad.axes[2]) * dt * 2.6; look.pitch = clamp(look.pitch + z(pad.axes[3]) * dt * 1.8, -0.5, 1.35); run ||= pad.buttons[7].value > 0.4; if (pad.buttons[0].pressed) press.Space(); if (pad.buttons[2].pressed && !krumple.emote) press.KeyG(); if (pad.buttons[1].pressed && !krumple.emote) press.KeyE(); }
  const m = hypot(f, s), sp = m ? min(1, m) * (run ? 5.6 : 1.75) : 0, dir = look.yaw + atan2(-s, f), tx = m ? sin(dir) * sp : 0, tz = m ? cos(dir) * sp : 0, a = min(1, dt * (hero.air ? 1.5 : 8)); hero.vx += (tx - hero.vx) * a; hero.vz += (tz - hero.vz) * a;
  const v = hypot(hero.vx, hero.vz), old = hero.yaw; if (m) { const w = atan2(tx, tz); hero.yaw += atan2(sin(w - hero.yaw), cos(w - hero.yaw)) * min(1, dt * 9); } hero.turn += (clamp((hero.yaw - old) / dt / 3, -1, 1) - hero.turn) * min(1, dt * 6);
  if (m && now > (look.free || 0) && f >= 0) look.yaw += atan2(sin(hero.yaw - look.yaw), cos(hero.yaw - look.yaw)) * min(1, dt * 0.9 * abs(s)); // the camera eases round while turning
  const p = { x: hero.x + hero.vx * dt, y: hero.y, z: hero.z + hero.vz * dt }; town.collide(p); const lim = HALF - 400; p.x = clamp(p.x, -lim, lim); p.z = clamp(p.z, -lim, lim);
  let g = floorAt(p.x, p.z, hero.y); const wl = world.waterLevel(p.x, p.z); if ((wl !== null && g < wl - 0.3) || g > hero.y + 1.6) { p.x = hero.x; p.z = hero.z; hero.vx = hero.vz = 0; g = floorAt(p.x, p.z, hero.y); if (wl !== null && now > (hero.wet || 0)) { hero.wet = now + 12; say('“Water. In my boots? No.”'); } }
  hero.v = min(v, hypot(p.x - hero.x, p.z - hero.z) / dt + 0.05); hero.x = p.x; hero.z = p.z; if (hero.air || hero.y > g + 0.35) { hero.air = true; hero.vy -= 12.5 * dt; hero.y += hero.vy * dt; if (hero.y <= g) { hero.y = g; hero.air = false; hero.vy = 0; snd.hiss(170, 1, 0.5, 0.16); } } else { hero.y += (g - hero.y) * min(1, dt * 18); hero.vy = 0; }
}
const v1 = new THREE.Vector3(), head = new THREE.Vector3();
function camera(dt) {
  head.set(hero.x, hero.y + 1.35, hero.z); const F = window.sim.free; if (F) { cam.position.set(F[0], F[1], F[2]); cam.lookAt(F[3], F[4], F[5]); } else {
    const yaw = mode === 'menu' ? hero.yaw + PI + 0.55 + sin(now * 0.2) * 0.35 : look.yaw, el = mode === 'menu' ? 0.06 : look.pitch, want = mode === 'menu' ? 3.6 : look.dist, dx = -sin(yaw) * cos(el), dy = sin(el), dz = -cos(yaw) * cos(el); let d = want;
    for (let s = 0.6; s <= want; s += 0.3) if (town.inside(head.x + dx * (s + 0.3), head.y + dy * s, head.z + dz * (s + 0.3))) { d = max(0.9, s - 0.2); break; } look.d += (d - look.d) * (d < look.d ? 1 : min(1, dt * 4)); cam.position.copy(head).add(v1.set(dx, dy, dz).multiplyScalar(look.d)); const g = floorAt(cam.position.x, cam.position.z, hero.y + 2) + 0.3; if (cam.position.y < g) cam.position.y = g; cam.lookAt(head.x, head.y + 0.12, head.z); if (mode === 'menu') cam.translateX(-0.75); }
  cam.updateMatrixWorld(); return Math.tan((cam.fov * PI) / 360);
}
function setSky() { scene.environment = atmo.set(opt.hour, WEATHER[opt.weather]); }
const windVec = () => { const w = WEATHER[opt.weather], a = (w.dir * PI) / 180; return [-sin(a) * w.wind * 0.514, 0, cos(a) * w.wind * 0.514]; };

// ---- display ----
const town_ = (x, z) => places.filter((p) => /city|town|borough|village/.test(p.kind)).reduce((a, p) => (hypot(p.x - x, p.z - z) < hypot(a.x - x, a.z - z) ? p : a)).name;
let hudT = 0; const put = (id, s) => { if ($(id).textContent !== s) $(id).textContent = s; }, clock = (h) => `${Math.floor(h + 11) % 12 + 1}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
function hud() {
  $('hud').hidden = mode === 'menu'; if (mode === 'menu' || now - hudT < 0.12) return; hudT = now; if (now > sayT) $('say').hidden = true; const s = town.net.nearest(hero.x, hero.z, true), d = town.fieldDist; put('street', d < 75 ? 'Fair Lawn High School field' : s && s.d < 60 ? s.r.name : town_(hero.x, hero.z));
  const f = atan2(PITCH.x - hero.x, -(PITCH.z - hero.z)), dir = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][(Math.round(f / (PI / 4)) + 8) % 8]; put('info', d < 75 ? clock(opt.hour) : `${clock(opt.hour)} · lacrosse ${d < 1000 ? Math.round(d / 10) * 10 + ' m' : (d / 1000).toFixed(1) + ' km'} ${dir}`);
  const G = town.game; $('score').hidden = d > 220; put('score', `Home ${G.score[0]}   Visitor ${G.score[1]}   Q${G.quarter} ${Math.floor(G.clock / 60)}:${String(Math.floor(max(0, G.clock) % 60)).padStart(2, '0')}`); $('map').hidden = !opt.map; if (opt.map) map();
}
function map() {
  const g = $('map').getContext('2d'), S = 420, k = S / 640, X = (x) => (x - hero.x) * k + S / 2, Z = (z) => (z - hero.z) * k + S / 2; g.fillStyle = '#2c3a33'; g.fillRect(0, 0, S, S); g.fillStyle = '#4f86a8'; g.beginPath(); for (const w of world.water) { if (w.bb[2] < hero.x - 320 || w.bb[0] > hero.x + 320 || w.bb[3] < hero.z - 320 || w.bb[1] > hero.z + 320) continue; for (let i = 0; i < w.p.length; i += 2) i ? g.lineTo(X(w.p[i]), Z(w.p[i + 1])) : g.moveTo(X(w.p[i]), Z(w.p[i + 1])); g.closePath(); } g.fill();
  g.lineCap = 'round'; const seen = new Set(), cx = Math.floor(hero.x / 200), cz = Math.floor(hero.z / 200); for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (const [r] of town.net.cells.get(cx + i + ',' + (cz + j)) || []) seen.add(r); for (const r of seen) { g.strokeStyle = /residential|living|unclass/.test(r.c) ? '#a9a6b4' : '#f0d9a0'; g.lineWidth = r.w * k; g.beginPath(); for (let i = 0; i < r.p.length; i += 2) g.lineTo(X(r.p[i]), Z(r.p[i + 1])); g.stroke(); }
  g.fillStyle = '#5fae63'; g.beginPath(); for (const [a, b] of [[-55, -24], [55, -24], [55, 24], [-55, 24]]) { const [x, z] = toWorld(a, b); g.lineTo(X(x), Z(z)); } g.fill(); const dot = (x, z, c, r) => { g.fillStyle = c; g.beginPath(); g.arc(X(x), Z(z), r, 0, 7); g.fill(); }; for (const c of town.cars) if (c.r) dot(c.x, c.z, '#ff7c5a', 4); for (const w of town.walkers) if (!w.hidden) dot(w.x, w.z, '#9fd0ff', 3);
  g.save(); g.translate(S / 2, S / 2); g.rotate(PI - hero.yaw); g.fillStyle = '#e0ab3c'; g.strokeStyle = '#1f1503'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, -15); g.lineTo(10, 11); g.lineTo(0, 6); g.lineTo(-10, 11); g.closePath(); g.stroke(); g.fill(); g.restore(); g.fillStyle = '#fff'; g.font = '600 20px "Segoe UI"'; g.textAlign = 'center'; g.fillText('N', S / 2, 24);
}
for (const [k, w] of Object.entries(WEATHER)) $('weather').add(new Option(w.name, k)); for (const [k, s] of Object.entries(SPAWNS)) $('spawn').add(new Option(s[0], k));
function sync() { for (const k of ['spawn', 'weather', 'quality', 'volume']) $(k).value = opt[k]; $('time').value = opt.hour; $('timeText').textContent = clock(opt.hour); }
$('menu').addEventListener('input', (e) => { const t = e.target; if (t.id === 'time') opt.hour = +t.value; else opt[t.id] = t.id === 'volume' ? +t.value : t.value; save(); sync(); if (t.id === 'quality') return location.reload(); if (snd.ctx) snd.out.gain.value = opt.volume; if (ready && t.id === 'spawn') place(opt.spawn); if (ready && /time|weather/.test(t.id)) setSky(); });
function menu() { mode = 'menu'; keys.clear(); $('menu').hidden = false; $('go').textContent = 'Keep walking'; $('go').focus(); } function go() { mode = 'walk'; $('menu').hidden = true; snd.start(); document.activeElement?.blur(); }
$('menu').addEventListener('submit', (e) => { e.preventDefault(); if (ready) go(); });
function resize() { renderer.setPixelRatio(min(devicePixelRatio, 1.5)); renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); }

const perf = { t: 0, n: 0, fps: 0, good: 0 }; let last = 0;
function frame(t) {
  requestAnimationFrame(frame); const raw = (t - last) / 1000; last = t; if (!ready || document.hidden) return; const dt = clamp(raw, 0.001, 0.07); now += dt; perf.t += raw; perf.n++; if (perf.t > 1) { perf.fps = perf.n / perf.t; perf.t = perf.n = 0; put('fps', `${perf.fps.toFixed(0)} fps at ${Math.round(scale * 100)}% resolution`); adapt(); }
  if (mode === 'walk') { move(dt); opt.hour = (opt.hour + dt / 3600) % 24; if (abs(opt.hour - atmo.hour) > 1 / 60) setSky(); } else { hero.v = 0; hero.turn = 0; }
  startle = max(0, startle - dt); const root = krumple.root; root.position.set(hero.x, hero.y + 0.03, hero.z); root.rotation.y = hero.yaw; root.updateMatrixWorld(); const tan = camera(dt), px = (renderer.domElement.height * scale) / (2 * tan); PX.value = px;
  const near = mode === 'menu' ? cam.position : town.fieldDist < 70 ? town.ball.position : null, w = windVec(); if (krumple.update(dt, { speed: hero.v || 0, turn: hero.turn, air: hero.air, vy: hero.vy, night: U.uNight.value, inv: U.uInvExp.value, look: near, windVec: w })) snd.hiss(town.fieldDist < 60 ? 240 : 420, 1.2, 0.16 + (hero.v || 0) * 0.05, 0.11);
  town.update(dt, now, hero, cam.position, startle > 0, q.range); for (const e of town.events.splice(0)) snd.event(e);
  world.stream(cam.position, q, now); atmo.update(dt, cam, root.position, w); scenery.update(dt, now, cam, WEATHER[opt.weather].vis); falls.update(now, cam.position, px);
  const night = U.uNight.value > 0.05; krumple.flame.getWorldPosition(v1); U.uLand.value.set(v1.x, v1.y, v1.z, night ? -0.16 * U.uNight.value * (0.95 + 0.05 * sin(now * 13)) : 0); // the lantern's light
  renderer.info.autoReset = false; renderer.info.reset(); renderer.clear(); atmo.renderWorld(scene, cam, scale); hud();
}
function adapt() { if (params.has('fixed') || world.pending > 3) return; if (perf.fps < 32) { scale = max(q.min, scale - 0.07); if (scale === q.min) world.detail = max(0.5, world.detail - 0.15); perf.good = 0; } else if (perf.fps > 46 && ++perf.good > 5) { scale = min(q.max, scale + 0.05); perf.good = 0; } }

async function boot() {
  sync(); resize(); addEventListener('resize', resize); const bar = (v, s) => { $('bar').firstElementChild.style.width = `${v * 100}%`; if (s) $('loadText').textContent = s; };
  const [meta, noise, pl, roads] = await Promise.all([load('meta.json'), job({ type: 'noise' }), load('places.json'), load('walk_roads.json')]); $('attr').textContent = [meta.attribution].flat().join('  '); places = pl; bar(0.15);
  atmo = new Atmosphere(renderer, scene, noise.noise, q.shadow); atmo.cloudScale = q.cloud; atmo.steps = q.steps; Object.assign(atmo.sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45 }); atmo.sun.shadow.normalBias = 0.05; atmo.sun.shadow.bias = -0.0003;
  world = new World(scene, renderer, fail); world.exposure = () => atmo.exposure; world.floor = floorAt; const f = places.find((p) => p.crest); await world.init((v) => bar(v, v > 0.45 ? 'Building the landscape' : null), f, meta);
  for (const t of world.tiles) { const m = t.mesh.material, b = m.onBeforeCompile, k = m.customProgramCacheKey(); m.onBeforeCompile = (s) => { b(s); s.fragmentShader = s.fragmentShader.replace('diffuseColor.rgb = ph;', 'if (ed < 60.) { float c1 = texture(uNoise, vec3(vW.xz / .55, .2)).g, c2 = texture(uNoise, vec3(vW.zx / .13, .6)).r; ph *= mix(1., .55 + .5 * c1 + .45 * c2, smoothstep(60., 8., ed)); } diffuseColor.rgb = ph;'); }; m.customProgramCacheKey = () => k + 'walk'; } // finer ground texture underfoot
  const mine = roads.filter((r) => r.bridge && r.p.length >= 4).map((r) => ((r.class = r.c), r)), here = (r) => r.p.some((v, i) => !(i & 1) && abs(v) < 5000 && r.p[i + 1] > -4000 && r.p[i + 1] < 5500); world.roads = [...world.roads.filter((r) => !r.bridge || !here(r)), ...mine];
  scenery = new Scenery(scene, world, atmo); falls = new Falls(scene, world, { crest: f.crestLine || f.crest, top: f.top, bottom: f.bottom }); bar(0.75, 'Waking Krumple');
  town = new Town(scene, world, roads, q); krumple = new Krumple(); krumple.setShells(SHELLS[opt.quality]); scene.add(krumple.root); setSky(); place(opt.spawn); ready = true; requestAnimationFrame(frame);
  let quiet = 0; const t0 = performance.now(); while (quiet < 3 && performance.now() - t0 < 45000) { await new Promise((r) => setTimeout(r, 200)); quiet = world.pending || !town.ready ? 0 : quiet + 1; bar(0.75 + 0.25 * min(1, (performance.now() - t0) / 9000)); } bar(1); $('load').hidden = true; $('go').disabled = false; document.documentElement.dataset.ready = '1';
}
window.sim = { hero, look, opt, perf, keys, press, renderer, cam, place, setSky, go, menu, town: () => town, world: () => world, krumple: () => krumple, atmo: () => atmo, get mode() { return mode; }, get scale() { return scale; } };
boot().catch((e) => { fail(e); $('loadText').textContent = 'Loading stopped'; });
