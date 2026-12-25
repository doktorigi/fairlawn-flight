import * as THREE from '../vendor/three.module.js';
import { Aircraft, KT, FT, attitude, rotate, stallAngle } from './fdm.js';
import { clamp, HALF } from './geo.js';
import { Atmosphere, WEATHER, U } from './sky.js';
import { World, load, job } from './world.js';
import { Scenery, PX } from './scenery.js';
import { Falls } from './falls.js';
import { Airplane } from './aircraft.js';
import { Sound } from './sound.js';

const $ = (id) => document.getElementById(id), params = new URLSearchParams(location.search);
const QUALITY = {
  low: { min: 0.45, max: 0.65, shadow: 1024, buildings: 3200, trees: 2600, hiTiles: 6, cars: 70, cloud: 0.2, steps: 16 },
  medium: { min: 0.5, max: 0.85, shadow: 1536, buildings: 5200, trees: 4200, hiTiles: 12, cars: 160, cloud: 0.25, steps: 20 },
  high: { min: 0.8, max: 1, shadow: 2048, buildings: 8500, trees: 7000, hiTiles: 24, cars: 320, cloud: 0.36, steps: 30 },
};
const DT = 1 / 120, TARGET_FPS = 34;

function fail(e) { console.error(e); const b = $('error'); b.hidden = false; const m = `${e?.message || e}`; if (!b.textContent.includes(m)) b.textContent = (b.textContent ? b.textContent + '\n' : 'Something needed for the flight could not be loaded:\n') + m; }
addEventListener('error', (e) => fail(e.error || e.message)); addEventListener('unhandledrejection', (e) => fail(e.reason));

const saved = (() => { try { return JSON.parse(localStorage.getItem('flight') || '{}'); } catch { return {}; } })();
const opt = { spawn: 'kteb', hour: 10, weather: 'fair', quality: 'medium', volume: 0.6, assist: true, labels: true, map: true, ...saved };
if (!QUALITY[opt.quality]) opt.quality = 'medium'; if (!WEATHER[opt.weather]) opt.weather = 'fair';
const save = () => { try { localStorage.setItem('flight', JSON.stringify(opt)); } catch { /* private mode: settings just are not kept */ } };

const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: false, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.autoClear = false;
const scene = new THREE.Scene(), pit = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(60, 1, 2, 60000), camIn = new THREE.PerspectiveCamera(60, 1, 0.03, 60);
const pitSun = new THREE.DirectionalLight(), pitHemi = new THREE.HemisphereLight(); pit.add(pitSun, pitSun.target, pitHemi);
const ac = new Aircraft(), plane = new Airplane(), sound = new Sound(); let world, scenery, atmo, falls, places = [], attribution = '';
let mode = 'menu', view = 'chase', ready = false, scale = QUALITY[opt.quality].max, now = 0, acc = 0, spawnInfo, parking = false, lightsOn = true, mouseFly = false, crashShown = false;
const prev = { pos: [0, 0, 0], q: [0, 0, 0, 1] }, R = { pos: new THREE.Vector3(), q: new THREE.Quaternion() };
const look = { yaw: 0, pitch: 0, zoom: 1, fov: 1 }, chase = { p: new THREE.Vector3(), init: false }, fly = new THREE.Vector3(1e9, 0, 0);

const q = () => QUALITY[opt.quality], wx = () => WEATHER[opt.weather];
const windVec = () => { const a = (wx().dir * Math.PI) / 180, w = wx().wind * KT; return [-Math.sin(a) * w, 0, Math.cos(a) * w]; }; // direction it blows from
const env = { ground: (x, z) => world.ground(x, z), wind: [0, 0, 0], turb: 0, paved: () => true };

function resize() {
  const w = innerWidth, h = innerHeight; renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); renderer.setSize(w, h, false);
  for (const c of [cam, camIn]) { c.aspect = w / h; c.updateProjectionMatrix(); }
}
function setSky() { const e = atmo.set(opt.hour, wx()); scene.environment = pit.environment = e; for (const [a, b] of [[pitSun, atmo.sun], [pitHemi, atmo.hemi]]) { a.color.copy(b.color); a.intensity = b.intensity; } pitHemi.groundColor.copy(atmo.hemi.groundColor); env.wind = windVec(); env.turb = wx().gust; }
function setQuality() { scale = q().max; atmo.cloudScale = q().cloud; atmo.steps = q().steps; scenery.initTraffic(q().cars); const s = atmo.sun.shadow; if (s.mapSize.x !== q().shadow) { s.mapSize.set(q().shadow, q().shadow); s.map?.dispose(); s.map = null; } resize(); world.lastStream = -9; }

function spawn(key) { holdBank = holdPitch = holdHdg = null; rollTrim = 0;
  const w = env.wind; let info; ac.ctl = { pitch: 0, roll: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }; keyStick.pitch = keyStick.roll = keyStick.yaw = 0;
  if (key === 'kteb') {
    const a = world.airports.find((p) => /KTEB|Teterboro/i.test(`${p.icao || ''} ${p.id || ''} ${p.name || ''}`)) || world.airports[0];
    let best; for (const r of a.runways) for (const e of [0, 1]) { const [x1, z1, x2, z2] = e ? [r.x2, r.z2, r.x1, r.z1] : [r.x1, r.z1, r.x2, r.z2], L = Math.hypot(x2 - x1, z2 - z1), ux = (x2 - x1) / L, uz = (z2 - z1) / L, s = L / 400 - (w[0] * ux + w[2] * uz); if (!best || s > best.s) best = { s, x: x1 + ux * 45, z: z1 + uz * 45, hdg: Math.atan2(ux, -uz), y: r.elev }; }
    ac.ctl.flaps = 10; ac.reset({ pos: [best.x, best.y + 1.26, best.z], hdg: best.hdg, rpm: 800 }); parking = true; info = 'Hold W for full throttle. Ease back with ↓ at 55 kt.';
  } else {
    const fp = falls?.pos || new THREE.Vector3(-4190, 25, 2660);
    const S = { fairlawn: [1500, 1600 * FT, 2600, -0.75, 100], river: spawnInfo.river, falls: [fp.x + 2300, 700 * FT, fp.z + 1500, Math.atan2(-2300, 1500), 85] }[key];
    ac.trimLevel(S[4] * KT, [S[0], S[1], S[2]], S[3], w); parking = false; info = { fairlawn: 'Fair Lawn is below. The Passaic River is to the west.', river: 'Follow the river upstream. Mind the bridges and banks.', falls: 'The Great Falls are ahead, in the bend of the river.' }[key];
  }
  prev.pos = [...ac.pos]; prev.q = [...ac.q]; chase.init = false; fly.x = 1e9; crashShown = false; acc = 0; look.yaw = look.pitch = 0; tip(info); world.lastStream = -9;
}
let tipT = 0; function tip(s, sec = 9) { $('tip').textContent = s; $('tip').hidden = !s; tipT = now + sec; }

// ---- input --------------------------------------------------------------------------------------
const keys = new Set(), keyStick = { pitch: 0, roll: 0, yaw: 0 }, mouse = { x: 0, y: 0, down: false }; let padBtn = [];
function notch(d) { ac.ctl.flaps = clamp(ac.ctl.flaps + d * 10, 0, 30); tip(`Flaps ${ac.ctl.flaps}°`, 2); }
function setView(v) { view = v; chase.init = false; fly.x = 1e9; look.yaw = look.pitch = 0; (v === 'cockpit' ? pit : scene).add(plane.root); v === 'cockpit' ? scene.add(plane.shadowProxy) : plane.shadowProxy.removeFromParent(); }
const cycle = () => setView({ chase: 'cockpit', cockpit: 'flyby', flyby: 'chase' }[view]);
const togglePause = () => { if (mode === 'fly') { mode = 'pause'; $('msg').textContent = 'Paused. Press P to continue.'; } else if (mode === 'pause') { mode = 'fly'; } };
function hourShift(d) { opt.hour = (opt.hour + d + 24) % 24; setSky(); syncMenu(); save(); }
const press = {
  KeyC: cycle, Digit1: () => setView('chase'), Digit2: () => setView('cockpit'), Digit3: () => setView('flyby'), KeyP: togglePause, KeyR: () => { spawn(opt.spawn); if (mode === 'pause') mode = 'fly'; }, KeyF: () => notch(1), KeyV: () => notch(-1), KeyH: () => ($('help').hidden = !$('help').hidden),
  KeyL: () => (lightsOn = !lightsOn), KeyN: () => { opt.labels = !opt.labels; syncMenu(); save(); }, KeyM: () => { opt.map = !opt.map; save(); }, KeyY: () => { mouseFly = !mouseFly; mouse.x = mouse.y = 0; tip(mouseFly ? 'Mouse flying on: move from the centre of the screen' : 'Mouse flying off', 3); }, Space: () => { parking = !parking; }, KeyT: (e) => hourShift(e.shiftKey ? -1 : 1),
};
addEventListener('keydown', (e) => {
  if (e.code === 'Escape') { if (!$('help').hidden) $('help').hidden = true; else if (mode === 'fly' || mode === 'pause') openMenu(); else if (!$('resume').hidden) resume(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return; if (mode === 'menu') return;
  keys.add(e.code); if (/^(Arrow|Space)/.test(e.code)) e.preventDefault(); if (!e.repeat) press[e.code]?.(e);
});
addEventListener('keyup', (e) => keys.delete(e.code)); addEventListener('blur', () => { keys.clear(); if (mode === 'fly' && !params.has('test')) togglePause(); });
$('view').addEventListener('pointerdown', (e) => { mouse.down = true; $('view').setPointerCapture(e.pointerId); }); $('view').addEventListener('pointerup', () => (mouse.down = false));
$('view').addEventListener('pointermove', (e) => { if (mouse.down) { look.yaw -= e.movementX * 0.005; look.pitch = clamp(look.pitch - e.movementY * 0.004, -1.3, 1.3); } else if (mouseFly) { mouse.x = clamp((e.clientX / innerWidth - 0.5) * 3, -1, 1); mouse.y = clamp((e.clientY / innerHeight - 0.5) * 3, -1, 1); } });
$('view').addEventListener('wheel', (e) => { const k = Math.exp(e.deltaY * 0.001); if (view === 'cockpit') look.fov = clamp(look.fov * k, 0.45, 1.25); else look.zoom = clamp(look.zoom * k, 0.5, 6); }, { passive: true });

let holdBank = null, holdPitch = null, holdHdg = null, rollTrim = 0;
function controls(dt) {
  const c = ac.ctl, k = (a) => (keys.has(a) ? 1 : 0), soft = clamp(((68 * KT) / Math.max(ac.out.ias, 20)) ** 1.3, 0.28, 1);
  const tgt = { pitch: k('ArrowDown') - k('ArrowUp'), roll: k('ArrowRight') - k('ArrowLeft'), yaw: k('KeyD') - k('KeyA') };
  for (const n of ['pitch', 'roll', 'yaw']) { const rate = tgt[n] ? 2.2 : 5; keyStick[n] += clamp(tgt[n] - keyStick[n], -rate * dt, rate * dt); }
  let p = keyStick.pitch * 0.75 * soft, r = keyStick.roll * (0.35 + 0.65 * soft), y = keyStick.yaw * (0.4 + 0.6 * soft), brake = k('KeyB'), thr = k('KeyW') - k('KeyS'), tr = k('Period') - k('Comma');
  if (mouseFly) { const ex = (v) => v * (0.35 + 0.65 * Math.abs(v)); p += ex(mouse.y) * 0.8 * soft; r += ex(mouse.x); }
  const pad = navigator.getGamepads?.().find((g) => g && g.mapping === 'standard');
  if (pad) {
    const dz = (v) => (Math.abs(v) < 0.09 ? 0 : Math.sign(v) * ((Math.abs(v) - 0.09) / 0.91) ** 1.6), b = pad.buttons.map((v) => v.value), hit = (i) => b[i] > 0.5 && !(padBtn[i] > 0.5);
    r += dz(pad.axes[0]); p += dz(pad.axes[1]) * soft; y += dz(pad.axes[2]); thr += b[7] - b[6]; brake = Math.max(brake, b[0]); tr += b[12] ? -1 : b[13] ? 1 : 0;
    if (hit(1)) cycle(); if (hit(4)) notch(-1); if (hit(5)) notch(1); if (hit(9)) togglePause(); if (hit(3)) spawn(opt.spawn); padBtn = b;
  }
  if (thr > 0 && parking) parking = false;
  c.throttle = clamp(c.throttle + thr * dt * 0.55, 0, 1); c.trim = clamp(c.trim + tr * dt * 0.12, -1, 1);
  if (opt.assist) {
    const e = ac.euler;
    if (!ac.onGround && ac.out.tas > 20) {
      y += clamp(ac.out.beta * 3 - ac.out.r * 0.15, -0.5, 0.5);
      const room = (stallAngle(ac.flaps) - ac.out.alpha) / 0.0175 - 2; // degrees left before the stall guard acts
      if (Math.abs(p) > 0.02 || tr || holdPitch === null) holdPitch = clamp(e.pitch, -0.35, 0.35);
      else { if (room < 4) holdPitch = Math.min(holdPitch, e.pitch) - 0.05 * dt; c.trim = clamp(c.trim + (clamp(holdPitch - e.pitch, -0.15, 0.15) * 0.9 - ac.w[0] * 1.1) * dt, -1, 1); } // hold the attitude the pilot left
      if (holdBank === null) holdBank = 0; // lift off with level wings
      if (Math.abs(r) > 0.02) holdBank = Math.abs(e.bank) < 0.12 ? 0 : clamp(e.bank, -1, 1);
      else { rollTrim = clamp(rollTrim + (holdBank - e.bank) * 0.8 * dt, -0.25, 0.25); r += clamp((holdBank - e.bank) * 1.5 - ac.out.p * 0.4, -0.35, 0.35) + rollTrim; } // hold the bank the pilot left, or level wings
      p -= clamp(ac.w[0] * 0.5, -0.3, 0.3); p = Math.min(p, clamp(room / 7, -0.3, 1), clamp((0.38 - e.pitch) * 4, -0.3, 1)); p = Math.max(p, -clamp((ac.out.alpha / 0.0175 + 8) / 6, -0.3, 1)); // and ease off a push before the wing stalls upside down (-12 degrees)
      // damp pitch, stop pulling 2 degrees short of the stall or past 22 degrees nose up
    } else holdBank = holdPitch = null; if (ac.onGround && Math.abs(y) < 0.02) { holdHdg ??= e.hdg; const d = holdHdg - e.hdg; y += clamp(Math.atan2(Math.sin(d), Math.cos(d)) * 4 - ac.out.r * 1.5, -0.7, 0.7); } else holdHdg = null; // keep rolling where the pilot last pointed it
  }
  const s = Math.min(1, dt * 14); c.pitch += (clamp(p, -1, 1) - c.pitch) * s; c.roll += (clamp(r, -1, 1) - c.roll) * s; c.yaw += (clamp(y, -1, 1) - c.yaw) * s; c.brake = Math.max(brake, parking ? 1 : 0);
}

// ---- simulation ---------------------------------------------------------------------------------
const PROBES = [[0, 0, -2], [-5.4, 0.9, 0], [5.4, 0.9, 0], [-2.7, 0.9, 0], [2.7, 0.9, 0], [0, 0.4, 5], [0, -1.2, 0.3]];
function simulate(dt) {
  controls(dt); acc = Math.min(acc + dt, 0.12); let touched = ac.onGround;
  while (acc >= DT) { acc -= DT; prev.pos = [...ac.pos]; prev.q = [...ac.q]; ac.step(DT, env); if (ac.onGround && !touched) { touched = true; const v = Math.hypot(ac.vel[0], ac.vel[2]); if (v > 12) sound.burst(1500, 0.35, 0.25); } }
  if (!ac.crashed && ac.out.agl < 260) {
    for (const p of PROBES) { const w = rotate(ac.q, p), h = world.collide(ac.pos[0] + w[0], ac.pos[1] + w[1], ac.pos[2] + w[2]); if (h) { ac.crashed = `Flew into ${h}`; break; } }
    if (!ac.crashed && !ac.onGround && scenery.hitsBridge(...ac.pos)) ac.crashed = 'Flew into a bridge';
    if (ac.out.agl < 12) { const l = world.waterLevel(ac.pos[0], ac.pos[2]); if (l !== null && ac.pos[1] - 1.2 < l) ac.crashed = 'Came down in the water'; }
  }
  if (ac.crashed && !crashShown) { crashShown = true; sound.burst(220, 1.6, 1.2); }
  if (Math.max(Math.abs(ac.pos[0]), Math.abs(ac.pos[2])) > HALF - 250) { spawn(opt.spawn); tip('You reached the edge of the mapped area, so the flight was reset.', 8); }
}

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q1 = new THREE.Quaternion(), e1 = new THREE.Euler(0, 0, 0, 'YXZ');
function camera(dt) {
  const f = mode === 'fly' ? acc / DT : 1; R.pos.fromArray(prev.pos).lerp(v1.fromArray(ac.pos), f); R.q.fromArray(prev.q).slerp(q1.fromArray(ac.q), f); plane.root.position.copy(R.pos); plane.root.quaternion.copy(R.q);
  plane.shadowProxy.position.copy(R.pos); plane.shadowProxy.quaternion.copy(R.q);
  const e = ac.euler, over = (p, h) => { const g = Math.max(world.ground(p.x, p.z), world.waterLevel(p.x, p.z) ?? -99) + h; if (p.y < g) p.y = g; }; let fov = 60;
  if (mode === 'menu') { const a = now * 0.03, d = 26; cam.position.set(R.pos.x + Math.sin(a) * d, R.pos.y + 7, R.pos.z + Math.cos(a) * d); over(cam.position, 2); cam.lookAt(R.pos); cam.translateX(-6); }
  else if (view === 'cockpit') { fov = 66 * look.fov; cam.position.copy(plane.eye).applyQuaternion(R.q).add(R.pos); q1.setFromEuler(e1.set(look.pitch - 0.10, look.yaw, 0)); cam.quaternion.copy(R.q).multiply(q1); }
  else if (view === 'chase') {
    const d = 13.5 * look.zoom, hd = -e.hdg + look.yaw, el = clamp(0.15 + e.pitch * 0.55 - look.pitch, -1.2, 1.5); v1.set(Math.sin(hd) * Math.cos(el) * d, Math.sin(el) * d + 0.6, Math.cos(hd) * Math.cos(el) * d);
    if (!chase.init) { chase.p.copy(v1); chase.init = true; } chase.p.lerp(v1, 1 - Math.exp(-dt * 5)); cam.position.copy(R.pos).add(chase.p); over(cam.position, 1.2);
    v2.set(0, 2.5, 0).add(R.pos); cam.up.set(0, 1, 0); cam.lookAt(v2); cam.rotateZ(-e.bank * 0.12);
  } else {
    if (fly.distanceTo(R.pos) > 330) { const v = Math.hypot(ac.vel[0], ac.vel[2]); v1.set(ac.vel[0], ac.vel[1] * 0.6, ac.vel[2]); if (v < 8) v1.set(Math.sin(e.hdg) * 6, 0, -Math.cos(e.hdg) * 6); v1.multiplyScalar(v < 8 ? 3 : 3.6); fly.copy(R.pos).add(v1).add(v2.set(Math.cos(e.hdg) * 17, -3, Math.sin(e.hdg) * 17)); over(fly, 2.2); }
    cam.position.copy(fly); cam.up.set(0, 1, 0); cam.lookAt(R.pos); fov = clamp(1500 / Math.max(20, fly.distanceTo(R.pos)), 12, 55) * Math.min(look.zoom, 1.6);
  }
  if (window.sim.free) { const c = window.sim.free; cam.position.set(c[0], c[1], c[2]); cam.up.set(0, 1, 0); cam.lookAt(c[3], c[4], c[5]); fov = 55; } // used by the tests
  const agl = cam.position.y - world.hf.at(cam.position.x, cam.position.z), near = view === 'cockpit' && mode !== 'menu' ? clamp(agl * 0.2, 0.5, 9) : clamp(agl * 0.2, 0.6, 4);
  cam.fov = fov; cam.near = near; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); camIn.fov = fov; camIn.position.copy(cam.position); camIn.quaternion.copy(cam.quaternion); camIn.updateProjectionMatrix();
  return Math.tan((fov * Math.PI) / 360);
}

// ---- display ------------------------------------------------------------------------------------
const fmt = (v) => Math.round(v).toLocaleString('en-US'), put = (id, s) => { const n = $(id); if (n.textContent !== s) n.textContent = s; };
let hudT = 0, mapT = 0;
function hud() {
  $('attr').hidden = false; $('hud').hidden = mode === 'menu'; if (mode === 'menu') return;
  $('map').hidden = !opt.map; $('tip').hidden = now > tipT; $('stick').hidden = !mouseFly; if (mouseFly) $('stick').style.transform = `translate(${(mouse.x * innerWidth) / 3}px, ${(mouse.y * innerHeight) / 3}px)`;
  if (now - hudT > 0.1) {
    hudT = now; const o = ac.out, c = ac.ctl, e = ac.euler, g = (id, v, s) => { $('g-' + id).style.setProperty('--v', clamp(v, 0, 1).toFixed(3)); put('t-' + id, s); };
    put('h-ias', fmt(o.ias / KT)); put('h-alt', fmt(ac.pos[1] / FT)); put('h-agl', fmt(Math.max(0, o.agl - 1.32) / FT)); put('h-hdg', String(Math.round((e.hdg * 180) / Math.PI) % 360).padStart(3, '0') + '°'); put('h-vs', fmt(Math.round((ac.vel[1] / FT) * 1.2) * 50 || 0));
    g('thr', c.throttle, `${Math.round(c.throttle * 100)}%`); g('flap', ac.flaps / 30, `${Math.round(ac.flaps)}°`); g('trim', c.trim / 2 + 0.5, `${c.trim >= 0 ? '+' : '−'}${Math.abs(c.trim * 100).toFixed(0)}`); g('rpm', ac.rpm / 2700, fmt(ac.rpm)); g('g', ac.nz / 4, ac.nz.toFixed(1));
    put('t-brake', c.brake ? (parking ? 'Parking brake set' : 'Braking') : ''); put('t-wind', `Wind ${String(wx().dir).padStart(3, '0')}° at ${wx().wind} kt, time ${clock(opt.hour)}`);
    const edge = Math.max(Math.abs(ac.pos[0]), Math.abs(ac.pos[2])) > HALF - 1800, m = $('msg');
    const [s, k] = mode === 'pause' ? ['Paused. Press P to continue.', ''] : ac.crashed ? [`${ac.crashed}. Press R to fly again.`, 'bad'] : o.stallWarn && !ac.onGround ? ['Stall: lower the nose', 'bad'] : edge ? ['Edge of the mapped area. Turn back.', 'warn'] : o.ias / KT > 163 ? ['Too fast', 'warn'] : ['', '']; put('msg', s); m.className = k;
  }
  if (opt.map && now - mapT > 0.15) { mapT = now; minimap(); }
}
function minimap() {
  const g = $('map').getContext('2d'), S = 460, span = 7000, k = S / span, px = R.pos.x, pz = R.pos.z, m = 1024 / (2 * HALF);
  g.fillStyle = '#26323a'; g.fillRect(0, 0, S, S); g.drawImage(world.mapCanvas, (px - span / 2 + HALF) * m, (pz - span / 2 + HALF) * m, span * m, span * m, 0, 0, S, S); g.fillStyle = '#0a121630'; g.fillRect(0, 0, S, S);
  const X = (x) => (x - px) * k + S / 2, Z = (z) => (z - pz) * k + S / 2;
  g.fillStyle = '#4f9fce'; g.beginPath(); for (const w of world.water) { if (w.kind !== 'river' || w.bb[2] < px - span / 2 || w.bb[0] > px + span / 2 || w.bb[3] < pz - span / 2 || w.bb[1] > pz + span / 2) continue; for (let i = 0; i < w.p.length; i += 2) i ? g.lineTo(X(w.p[i]), Z(w.p[i + 1])) : g.moveTo(X(w.p[i]), Z(w.p[i + 1])); g.closePath(); } g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 5; g.beginPath(); for (const a of world.airports) for (const r of a.runways) { g.moveTo(X(r.x1), Z(r.z1)); g.lineTo(X(r.x2), Z(r.z2)); } g.stroke();
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 5; g.strokeStyle = '#0b1215d0'; g.lineJoin = 'round'; const used = [];
  for (const p of townList) { const x = X(p.x), y = Z(p.z); if (x < 20 || y < 12 || x > S - 20 || y > S - 12) continue; g.font = `600 ${p.big ? 24 : 21}px "Segoe UI", sans-serif`; const w = g.measureText(p.name).width / 2 + 6; if (used.some((u) => Math.abs(u[0] - x) < u[2] + w && Math.abs(u[1] - y) < 26)) continue; used.push([x, y, w]); g.strokeText(p.name, x, y); g.fillStyle = p.falls ? '#a8e4ff' : '#fff'; g.fillText(p.name, x, y); }
  g.save(); g.translate(S / 2, S / 2); g.rotate(ac.euler.hdg); g.fillStyle = '#ffb454'; g.strokeStyle = '#1b1205'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, -17); g.lineTo(11, 13); g.lineTo(0, 7); g.lineTo(-11, 13); g.closePath(); g.stroke(); g.fill(); g.restore(); g.fillStyle = '#fff'; g.font = '600 20px "Segoe UI"'; g.fillText('N', S - 18, 20); g.fillRect(16, S - 16, 1852 * k, 4); g.textAlign = 'left'; g.fillText('1 NM', 18, S - 30);
}
let townList = [];
const clock = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;

// ---- menu ---------------------------------------------------------------------------------------
for (const [k, w] of Object.entries(WEATHER)) $('weather').add(new Option(w.name, k));
function syncMenu() { for (const k of ['weather', 'quality', 'volume']) $(k).value = opt[k]; $('time').value = opt.hour; $('timeText').textContent = clock(opt.hour); $('assist').checked = opt.assist; $('labels').checked = opt.labels; const s = document.querySelector(`[name=spawn][value="${opt.spawn}"]`); if (s) s.checked = true; if (scenery) scenery.labels.visible = opt.labels; sound.volume = +opt.volume; }
$('menu').addEventListener('input', (e) => {
  const t = e.target; if (t.name === 'spawn') { opt.spawn = t.value; if (ready) { $('resume').hidden = true; setView('chase'); spawn(opt.spawn); } } else if (t.id === 'time') opt.hour = +t.value; else if (t.type === 'checkbox') opt[t.id] = t.checked; else opt[t.id] = t.id === 'volume' ? +t.value : t.value;
  if (ready && (t.id === 'time' || t.id === 'weather')) setSky(); if (ready && t.id === 'quality') setQuality(); syncMenu(); save();
});
document.querySelectorAll('[data-h]').forEach((b) => b.addEventListener('click', () => { opt.hour = +b.dataset.h; if (ready) setSky(); syncMenu(); save(); }));
const showHelp = (v) => { $('help').hidden = !v; if (v) $('helpClose').focus(); }; $('helpBtn').addEventListener('click', () => showHelp(true)); $('helpClose').addEventListener('click', () => showHelp(false));
function openMenu() { mode = 'menu'; keys.clear(); if (view === 'cockpit') { scene.add(plane.root); plane.shadowProxy.removeFromParent(); } $('menu').hidden = false; $('resume').hidden = false; $('fly').textContent = 'Start a new flight'; $('resume').focus(); }
function resume() { mode = 'fly'; $('menu').hidden = true; setView(view); document.activeElement?.blur(); }
$('resume').addEventListener('click', resume); $('menu').addEventListener('submit', (e) => { e.preventDefault(); if (!ready) return; sound.start(); spawn(opt.spawn); resume(); });

// ---- frame loop ---------------------------------------------------------------------------------
const perf = { fps: 0, ms: [], t: 0, good: 0 }; let last = 0;
function frame(t) {
  requestAnimationFrame(frame); const raw = (t - last) / 1000; last = t; if (!ready || document.hidden) return; const dt = clamp(raw, 0.001, 0.1); now += dt;
  perf.ms.push(raw * 1000); if (perf.ms.length > 240) perf.ms.shift(); perf.t += dt; perf.n = (perf.n || 0) + 1;
  if (perf.t > 1) { perf.fps = perf.n / perf.t; perf.t = perf.n = 0; put('fps', `${perf.fps.toFixed(0)} fps at ${Math.round(scale * 100)}% resolution${world.detail < 1 ? ', less detail' : ''}`); adapt(); }
  if (mode === 'fly') { simulate(dt); opt.hour = (opt.hour + dt / 3600) % 24; if (Math.abs(opt.hour - atmo.hour) > 1 / 60) setSky(); }
  const tan = camera(dt), px = (renderer.domElement.height * scale) / (2 * tan); PX.value = px;
  world.stream(cam.position, q(), now); atmo.update(mode === 'pause' ? 0 : dt, cam, R.pos, env.wind); scenery.update(mode === 'pause' ? 0 : dt, now, cam, wx().vis); falls?.update(now, cam.position, px);
  const inside = view === 'cockpit' && mode !== 'menu'; plane.update(mode === 'pause' ? 0 : dt, ac, inside ? 'cockpit' : view, atmo.night, atmo.exposure, lightsOn); setLanding();
  renderer.info.autoReset = false; renderer.info.reset(); renderer.clear(); atmo.renderWorld(scene, cam, scale); if (scenery.labels.visible) renderer.render(scenery.labels, cam);
  if (inside) { pitSun.position.copy(R.pos).addScaledVector(atmo.lightDir, 10); pitSun.target.position.copy(R.pos); renderer.clearDepth(); renderer.render(pit, camIn); }
  sound.update(ac, { active: mode === 'fly', inside, dist: cam.position.distanceTo(R.pos), fallsDist: falls ? falls.pos.distanceTo(cam.position) : 1e6, throttle: ac.ctl.throttle }); hud();
}
function setLanding() { const on = lightsOn && atmo.night > 0.05 && !ac.crashed; U.uLand.value.set(R.pos.x, R.pos.y, R.pos.z, on ? 1 : 0); U.uLandDir.value.set(0, -0.12, -1).normalize().applyQuaternion(R.q); }
// Lower the cost when frames run long, raise it again when there is room.
function adapt() {
  if (params.has('fixed')) return; const lo = q().min, hi = q().max; let s = scale;
  if (world.pending > 3) { perf.good = 0; return; } // streaming, not steady state
  if (perf.fps < TARGET_FPS) { // resolution first, then the range of full building and tree detail
    if (scale > lo) s = Math.max(lo, scale - (perf.fps < 26 ? 0.12 : 0.06)); else world.detail = Math.max(0.5, world.detail - 0.15); perf.good = 0;
  } else if (perf.fps > TARGET_FPS + 12 && ++perf.good > 6) { if (world.detail < 1) world.detail = Math.min(1, world.detail + 0.15); else s = Math.min(hi, scale + 0.05); perf.good = 0; }
  scale = s;
}

async function boot() {
  syncMenu(); resize(); addEventListener('resize', resize); const bar = (v, s) => { $('bar').firstElementChild.style.width = `${v * 100}%`; if (s) $('loadText').textContent = s; };
  const [meta, noise, pl] = await Promise.all([load('meta.json'), job({ type: 'noise' }), load('places.json')]);
  attribution = [meta.attribution].flat().map((a) => (typeof a === 'string' ? a : a?.text || JSON.stringify(a))).join('  '); if (!meta.attribution) throw new Error('data/meta.json has no attribution text'); $('attr').textContent = attribution; places = pl; bar(0.15);
  atmo = new Atmosphere(renderer, scene, noise.noise, q().shadow); world = new World(scene, renderer, fail); const f = places.find((p) => p.crest); if (!f) throw new Error('data/places.json has no Great Falls entry with a crest'); await world.init((v) => bar(v, v > 0.45 ? 'Building the landscape' : null), f, meta);
  scenery = new Scenery(scene, world, atmo); falls = new Falls(scene, world, { crest: f.crestLine || f.crest, top: f.top, bottom: f.bottom });
  scenery.places(places); townList = places.filter((p) => /city|town|borough|village/.test(p.kind || '') || p.crest).map((p) => ({ name: p.name, x: p.x, z: p.z, big: /city|town/.test(p.kind || ''), falls: !!p.crest })).sort((a, b) => b.falls - a.falls || b.big - a.big);
  spawnInfo = { river: riverSpawn() }; setSky(); setQuality(); scene.add(plane.root); spawn(opt.spawn); ready = true; bar(0.75, 'Loading nearby scenery');
  requestAnimationFrame(frame); let quiet = 0; const t0 = performance.now(); while (quiet < 3 && performance.now() - t0 < 45000) { await new Promise((r) => setTimeout(r, 200)); quiet = world.pending ? 0 : quiet + 1; bar(0.75 + 0.25 * Math.min(1, (performance.now() - t0) / 9000)); }
  bar(1); $('load').hidden = true; $('fly').disabled = false; document.documentElement.dataset.ready = '1';
}
// A point over the Passaic between Garfield and Elmwood Park, heading upstream.
function riverSpawn() { return [-90, 420 * FT, 3900, 0.05, 85]; }
window.sim = { ac, opt, world: () => world, atmo: () => atmo, perf, renderer, cam, setView, spawn, setSky, get mode() { return mode; }, get scale() { return scale; }, set scale(v) { scale = v; }, setQuality, look, keys, scenery: () => scenery, falls: () => falls };
boot().catch((e) => { fail(e); $('loadText').textContent = 'Loading stopped'; });
