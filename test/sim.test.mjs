// node --test test/sim.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, KT, FT, G, attitude, rotate } from '../src/fdm.js';
import { Heightfield, N, CELL, HALF, toXZ, toLatLon, inRing } from '../src/geo.js';

const DT = 1 / 120, KG = 1000;
const calm = { ground: () => 0, wind: [0, 0, 0], paved: () => true };
const sky = { ground: () => -1e4, wind: [0, 0, 0] };
const finite = (a) => [...a.pos, ...a.vel, ...a.q, ...a.w, a.rpm].every(Number.isFinite);
const run = (a, s, env, fn) => { for (let t = 0; t < s && !a.crashed; t += DT) { fn?.(t); a.step(DT, env); } };

test('trims at 110 kt and holds it hands-off', (t) => {
  const a = new Aircraft(), r = a.trimLevel(110 * KT, [0, 600, 0], 1);
  t.diagnostic(`throttle ${(r.throttle * 100).toFixed(0)} %, ${r.rpm.toFixed(0)} rpm, alpha ${(r.pitch * 57.3).toFixed(1)} deg, trim ${r.trim.toFixed(2)}`);
  assert.ok(r.err < 1e-3 && r.throttle > 0.5 && r.throttle < 0.9 && r.rpm > 2200 && r.rpm < 2650);
  run(a, 60, sky, () => { const e = a.euler; a.ctl.roll = -e.bank - a.out.p; });
  t.diagnostic(`after 60 s: ${(a.out.ias / KT).toFixed(1)} kt, height change ${(a.pos[1] - 600).toFixed(0)} m`);
  assert.ok(Math.abs(a.out.ias / KT - 107) < 6 && Math.abs(a.pos[1] - 600) < 60);
});

test('full-throttle level speed is about 120-128 kt', (t) => {
  let v = 90; const a = new Aircraft();
  while (a.trimLevel((v + 0.5) * KT, [0, 100, 0], 0).throttle < 1) v += 0.5;
  t.diagnostic(`max level speed ${v} kt`); assert.ok(v > 115 && v < 130);
});

for (const [flaps, lo, hi] of [[0, 45, 51], [30, 37, 44]]) test(`power-off stall, flaps ${flaps}`, (t) => {
  const a = new Aircraft(); a.ctl.flaps = flaps; a.trimLevel(70 * KT, [0, 1500, 0], 0); a.ctl.throttle = 0;
  let min = 99, warn = 0, broke = false;
  run(a, 60, sky, () => {
    const e = a.euler; a.ctl.roll = Math.max(-1, Math.min(1, -2 * e.bank - a.out.p)); a.ctl.yaw = -a.out.beta * 2;
    // hold altitude, slowing about 1 kt/s, until the wing lets go
    a.ctl.pitch = Math.max(-1, Math.min(1, a.ctl.pitch + ((-a.vel[1]) * 0.25 - a.w[0] * 2) * DT));
    const k = a.out.ias / KT;
    if (a.out.stallWarn && !warn) warn = k;
    if (!broke) { min = Math.min(min, k); if (a.vel[1] < -2.5 || a.out.sep > 0.5) broke = true; }
  });
  t.diagnostic(`stall ${min.toFixed(1)} kt, warning at ${warn.toFixed(1)} kt`);
  assert.ok(broke && min > lo && min < hi && warn > min && finite(a));
});

test('takeoff roll and climb', (t) => {
  const a = new Aircraft(); a.reset({ pos: [0, 1.25, 0] }); a.ctl.flaps = 10; a.ctl.brake = 1; run(a, 4, calm); a.ctl.brake = 0;
  assert.ok(!a.crashed && Math.hypot(...a.vel) < 0.3, 'sits still at idle after settling');
  const start = a.pos[2]; let roll = 0, over50 = 0, drift = 0; a.ctl.throttle = 1;
  run(a, 60, calm, () => {
    const e = a.euler, k = a.out.ias / KT;
    a.ctl.yaw = Math.max(-1, Math.min(1, -(e.hdg > Math.PI ? e.hdg - 2 * Math.PI : e.hdg) * 4 - a.out.r * 2 ));
    a.ctl.roll = Math.max(-1, Math.min(1, -2 * e.bank - a.out.p));
    const target = k < 52 ? 0 : k < 70 ? 0.11 : 0.15;
    a.ctl.pitch = k < 50 ? 0 : Math.max(-1, Math.min(1, (target - e.pitch) * 4 - a.w[0] * 1.2 + 0.1));
    if (!roll && !a.onGround && a.out.agl > 1.6) { roll = start - a.pos[2]; drift = a.pos[0]; }
    if (!over50 && a.out.agl > 50 * FT) over50 = start - a.pos[2];
  });
  const fpm = a.vel[1] / FT * 60;
  t.diagnostic(`ground roll ${(roll / FT).toFixed(0)} ft, over 50 ft ${(over50 / FT).toFixed(0)} ft, drift ${drift.toFixed(1)} m, climb ${fpm.toFixed(0)} fpm at ${(a.out.ias / KT).toFixed(0)} kt`);
  assert.ok(!a.crashed && roll / FT > 600 && roll / FT < 1300 && over50 / FT < 2400 && fpm > 450 && fpm < 1000);
});

test('glide loses energy; brakes stop the aircraft', (t) => {
  const a = new Aircraft(); a.trimLevel(68 * KT, [0, 1000, 0], 0); a.ctl.throttle = 0; 
  const E = () => G * a.pos[1] + 0.5 * a.vel.reduce((s, v) => s + v * v, 0); let last = E(), x0 = 0, y0 = 0, x1, y1;
  run(a, 70, sky, (s) => {
    const e = a.euler; a.ctl.roll = -2 * e.bank - a.out.p; a.ctl.yaw = 0;
    const now = E(); assert.ok(now <= last + 0.5, 'energy never rises without power'); last = now;
    if (s > 30 && !x0) { x0 = a.pos[2]; y0 = a.pos[1]; } x1 = a.pos[2]; y1 = a.pos[1];
  });
  const ratio = (x0 - x1) / (y0 - y1);
  t.diagnostic(`glide ratio ${ratio.toFixed(1)} at ${(a.out.ias / KT).toFixed(0)} kt`); assert.ok(ratio > 7 && ratio < 12);
  const b = new Aircraft(); b.reset({ pos: [0, 1.25, 0], vel: [0, 0, -25] }); b.ctl.brake = 1; run(b, 15, calm);
  t.diagnostic(`stop from 49 kt in ${(-b.pos[2]).toFixed(0)} m`); assert.ok(!b.crashed && Math.hypot(...b.vel) < 0.3 && -b.pos[2] < 150);
});

test('no NaN under violent inputs and turbulence', () => {
  let s = 7; const random = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 6; k++) {
    const a = new Aircraft(); a.trimLevel(100 * KT, [0, 3000, 0], 2);
    run(a, 60, { ground: () => 0, wind: [8, 0, 5], turb: 4, random }, () => { if (random() < 0.02) { a.ctl.pitch = random() * 2 - 1; a.ctl.roll = random() * 2 - 1; a.ctl.yaw = random() * 2 - 1; a.ctl.throttle = random(); a.ctl.flaps = random() * 30; } });
    assert.ok(finite(a) && Math.hypot(...a.vel) < 140, `run ${k}: ${Math.hypot(...a.vel)}`);
  }
});

test('controls have the right sense', () => {
  const chk = (key, fn) => { const a = new Aircraft(); a.trimLevel(95 * KT, [0, 900, 0], 0); a.ctl[key] += 0.3; run(a, 0.8, sky); assert.ok(fn(a), key); };
  chk('roll', (a) => a.euler.bank > 0.03); chk('pitch', (a) => a.euler.pitch > 0.05); chk('yaw', (a) => a.out.r > 0.001 || a.euler.hdg < 1 && a.euler.hdg > 0.005);
  const f = rotate(attitude(Math.PI / 2, 0), [0, 0, -1]); assert.ok(f[0] > 0.99, 'heading 090 points east');
});

test('hard impact is a crash, gentle touchdown is not', () => {
  const a = new Aircraft(); a.reset({ pos: [0, 40, 0], vel: [0, -9, -30] }); run(a, 10, calm); assert.ok(a.crashed);
  const b = new Aircraft(); b.reset({ pos: [0, 1.5, 0], vel: [0, -0.8, -27], q: attitude(0, 0.06) }); run(b, 5, calm); assert.equal(b.crashed, null);
});

test('coordinates and height sampling', () => {
  const [x, z] = toXZ(40.9404, -74.1318); assert.ok(Math.abs(x) < 1e-6 && Math.abs(z) < 1e-6);
  const [x2, z2] = toXZ(40.9163, -74.1816); assert.ok(x2 < 0 && z2 > 0, 'Great Falls is south-west of Fair Lawn');
  const ll = toLatLon(x2, z2); assert.ok(Math.abs(ll[0] - 40.9163) < 1e-9 && Math.abs(ll[1] + 74.1816) < 1e-9);
  const d = new Float32Array(N * N); for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) d[r * N + c] = c * 2 + r * 3;
  const h = new Heightfield(d), f = (px, pz) => ((px + HALF) / CELL) * 2 + ((pz + HALF) / CELL) * 3;
  for (const [px, pz] of [[0, 0], [-16000, -16000], [123.4, -9876.5], [15990, 15990], [-7, 31]]) assert.ok(Math.abs(h.at(px, pz) - f(px, pz)) < 0.02);
  assert.ok(Number.isFinite(h.at(99999, -99999)));
  h.flatten({ x1: 0, z1: 0, x2: 800, z2: 100, elev: 5 }); assert.ok(Math.abs(h.at(400, 60) - 5) < 1e-3 && Math.abs(h.at(400, 1000) - f(400, 1000)) < 0.02);
  assert.ok(inRing([0, 0, 10, 0, 10, 10, 0, 10], 5, 5) && !inRing([0, 0, 10, 0, 10, 10, 0, 10], 15, 5));
  assert.throws(() => new Heightfield(new Float32Array(5)));
});
