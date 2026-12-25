// Street level: road surfaces, sidewalks, moving and parked cars, pedestrians, grass, and the lacrosse game on the high school field.
import * as THREE from '../vendor/three.module.js';
import { patch, U } from './sky.js';
import { clamp, inRing, HALF } from './geo.js';
import { lightPoints } from './scenery.js';
import { Lacrosse, FIELD } from './lacrosse.js';
import { People, merge, outfit } from './people.js';
const { sin, cos, PI, hypot, max, min, abs, floor, atan2 } = Math, CELL = 200;
const rng = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646, turnTo = (a, b, k) => a + atan2(sin(b - a), cos(b - a)) * k;
// The pitch as mapped in OpenStreetMap: centre, unit vector along it (a) and across it (b)
export const PITCH = { x: 974.3, z: 962.6, ax: 0.330, az: 0.944, bx: 0.944, bz: -0.330 };
export const toWorld = (a, b) => [PITCH.x + PITCH.ax * a + PITCH.bx * b, PITCH.z + PITCH.az * a + PITCH.bz * b];
export const toField = (x, z) => [(x - PITCH.x) * PITCH.ax + (z - PITCH.z) * PITCH.az, (x - PITCH.x) * PITCH.bx + (z - PITCH.z) * PITCH.bz];

export class Streets { // geometry and connections of the road network
  constructor(roads) {
    this.roads = roads; this.cells = new Map(); this.nodes = new Map();
    roads.forEach((r) => {
      for (let i = 0; i < r.p.length; i += 2) { const k = r.p[i] + ',' + r.p[i + 1]; if (!this.nodes.has(k)) this.nodes.set(k, []); this.nodes.get(k).push([r, i]); }
      for (let i = 0; i < r.p.length - 2; i += 2) { const x0 = r.p[i], z0 = r.p[i + 1], x1 = r.p[i + 2], z1 = r.p[i + 3]; for (let cx = floor((min(x0, x1) - 15) / CELL); cx <= floor((max(x0, x1) + 15) / CELL); cx++) for (let cz = floor((min(z0, z1) - 15) / CELL); cz <= floor((max(z0, z1) + 15) / CELL); cz++) { const k = cx + ',' + cz; if (!this.cells.has(k)) this.cells.set(k, []); this.cells.get(k).push([r, i]); } }
    });
  }
  junction(r, i) { return this.nodes.get(r.p[i] + ',' + r.p[i + 1]) || []; }
  arms(n) { return n.reduce((s, [r, i]) => s + (i > 0) + (i < r.p.length - 2), 0); }
  nearest(x, z, named) { let b = null, bd = 1e9; for (const [r, i] of this.cells.get(floor(x / CELL) + ',' + floor(z / CELL)) || []) { if (named && !r.name) continue; const p = r.p, dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1], t = clamp(((x - p[i]) * dx + (z - p[i + 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = hypot(x - p[i] - dx * t, z - p[i + 1] - dz * t); if (d < bd) { bd = d; b = { r, i, d, x: p[i] + dx * t, z: p[i + 1] + dz * t, ux: dx / hypot(dx, dz), uz: dz / hypot(dx, dz) }; } } return b; }
}
const walkable = (r) => !/motorway|trunk|_link/.test(r.c);

function carGeometry(kind, far) { // side profile extruded across the width, then dressed with windows, wheels and lights. Nose towards +z
  const suv = kind === 1, van = kind === 2, h = suv ? 1.72 : van ? 1.95 : 1.44, L = van ? 5 : 4.6, b = 0.28, belt = suv ? 1.02 : van ? 1.08 : 0.88, n = L / 2, c = 0x0c1116;
  const side = new THREE.Shape(); side.moveTo(-n, b + 0.1); side.lineTo(-n + 0.04, belt - 0.06); side.quadraticCurveTo(-n + 0.1, belt, -n + 0.3, belt + 0.02); side.lineTo(n - 1.25, belt); side.quadraticCurveTo(n - 0.3, belt - 0.08, n - 0.06, belt - 0.3); side.lineTo(n, b + 0.12); side.lineTo(n - 0.12, b); side.lineTo(-n + 0.1, b);
  const roof = new THREE.Shape(), back = van || suv ? -n + 0.12 : -n + 0.75, rb = van || suv ? back + 0.25 : back + 0.65; roof.moveTo(back, belt - 0.02); roof.lineTo(rb, h - 0.05); roof.quadraticCurveTo(rb + 0.15, h, rb + 0.4, h); roof.lineTo(0.15, h); roof.quadraticCurveTo(0.42, h - 0.01, 0.58, h - 0.12); roof.lineTo(1.3, belt - 0.04);
  const ex = (s, w, bev) => { const g = new THREE.ExtrudeGeometry(s, { depth: w - bev * 2, bevelSize: bev, bevelThickness: bev, bevelSegments: far ? 1 : 3, curveSegments: far ? 2 : 6 }); g.translate(0, 0, -w / 2 + bev); g.rotateY(-PI / 2); return g; };
  const box = (x, y, z) => new THREE.BoxGeometry(x, y, z), list = [[ex(side, 1.84, 0.07), 0xffffff], [ex(roof, 1.56, 0.1), 0xffffff]];
  const glass = new THREE.Shape(); glass.moveTo(back + 0.22, belt + 0.03); glass.lineTo(rb + 0.14, h - 0.13); glass.lineTo(0.42, h - 0.14); glass.lineTo(1.08, belt + 0.03); list.push([ex(glass, 1.585, 0.02), c]);
  list.push([box(0.06, h - belt, 0.07), 0xffffff, [0.785, (h + belt) / 2 - 0.05, -0.32]], [box(0.06, h - belt, 0.07), 0xffffff, [-0.785, (h + belt) / 2 - 0.05, -0.32]]);
  const wa = atan2(h - 0.12 - belt + 0.04, 1.3 - 0.58), wl = hypot(h - 0.08 - belt, 0.72) - 0.16; list.push([box(1.34, 0.02, wl), c, [0, (h - 0.12 + belt) / 2 + 0.075, 1.03], [wa, 0, 0]]); const ra = atan2(h - belt, rb - back), rl = hypot(h - belt, rb - back) - 0.22; list.push([box(1.3, 0.02, rl), c, [0, (h + belt) / 2, (back + rb) / 2 - 0.09], [-ra, 0, 0]]);
  for (const s of [-1, 1]) { for (const z of [n - 0.88, -n + 0.88]) { list.push([new THREE.CylinderGeometry(0.4, 0.4, 0.03, far ? 8 : 18), 0x050505, [s * 0.915, 0.36, z], [0, 0, PI / 2]], [new THREE.CylinderGeometry(0.33, 0.33, 0.2, far ? 8 : 20), 0x101010, [s * 0.86, 0.33, z], [0, 0, PI / 2]], [new THREE.CylinderGeometry(0.2, 0.2, 0.03, far ? 6 : 14), 0x8d9299, [s * 0.955, 0.33, z], [0, 0, PI / 2]]); for (let k = 0; k < (far ? 0 : 5); k++) list.push([box(0.02, 0.18, 0.045), 0x3a3d42, [s * 0.973, 0.33 + sin(k * 1.257) * 0.09, z + cos(k * 1.257) * 0.09], [-(k * 1.257) + PI / 2, 0, 0]]); }
    list.push([box(0.4, 0.13, 0.1), 0xf4f6ff, [s * 0.66, belt - 0.29, n - 0.02], [-0.2, 0, 0]], [box(0.34, 0.16, 0.08), 0x9a1210, [s * 0.7, belt - 0.16, -n + 0.02]], [box(0.16, 0.12, 0.1), 0xffffff, [s * 0.99, belt + 0.1, 0.92]], [box(0.015, 0.02, 0.15), 0x9a9ea4, [s * 0.925, belt - 0.13, -0.15]], [box(0.012, belt - b - 0.12, 0.012), 0x222222, [s * 0.923, (belt + b) / 2, -0.32]]); }
  list.push([box(1.1, 0.16, 0.05), 0x111315, [0, belt - 0.42, n + 0.045]], [box(0.4, 0.13, 0.03), 0xf2e9c0, [0, belt - 0.3, -n - 0.045]], [box(1.7, 0.09, 0.1), 0x2a2c2f, [0, b + 0.06, n + 0.02]], [box(1.7, 0.09, 0.1), 0x2a2c2f, [0, b + 0.06, -n - 0.02]]); return merge(list);
}
const PAINT = [0xdfe1e3, 0x1b1d21, 0x8a8f96, 0x4b5057, 0x7a1614, 0x1f3a68, 0xb9b2a2, 0x2e463b, 0xf2f2f0, 0x33506e];

export class Town {
  constructor(scene, world, roads, q) {
    Object.assign(this, { scene, world, hf: world.hf, net: new Streets(roads), chunks: new Map(), events: [] });
    const mat = (c, bias, amp) => patch(new THREE.MeshLambertMaterial({ color: c }), { bias, fragHead: 'uniform sampler2D uGlow;', uniforms: { uGlow: world.glow }, color: `float rn = texture(uNoise, vec3(vW.xz / 19., .2)).r, rf = texture(uNoise, vec3(vW.xz / .9, .5)).g; diffuseColor.rgb *= 1. + ${amp.toFixed(2)} * (rn * .8 + rf - .85);`, end: 'gl_FragColor.rgb += diffuseColor.rgb * texture2D(uGlow, vW.xz / 32000. + .5).r * vec3(1., .67, .36) * uNight * .35;' });
    this.mats = { walk: mat(0xa9a59b, [0.02, 0.002], 0.35), curb: mat(0x8b8880, [0.03, 0.0025], 0.3), road: mat(0x4e4f52, [0.05, 0.0035], 0.5), white: mat(0xd8d8d2, [0.07, 0.0045], 0.4), yellow: mat(0xc79a2a, [0.07, 0.0045], 0.4) };
    this.people = new People(scene, q.people + 130); this.initCars(q); this.initWalkers(q.people); this.initField(); this.initGrass(q.grass); this.bld = { x: 1e9, z: 1e9, list: [] };
  }

  // ---- road surfaces, built in 200 m cells around the player ----
  chunk(cx, cz) {
    const T = Object.fromEntries(Object.keys(this.mats).map((k) => [k, { p: [], i: [] }])), hf = this.hf, park = [];
    const strip = (t, r, i, o0, o1, s0, s1, lift = 0.03) => { // a band between offsets o0 and o1 (to the right), following the terrain
      const p = r.p, x = p[i], z = p[i + 1], L = hypot(p[i + 2] - x, p[i + 3] - z), ux = (p[i + 2] - x) / L, uz = (p[i + 3] - z) / L; s1 = min(s1, L); if (s1 - s0 < 0.05) return; const n = Math.ceil((s1 - s0) / 5), m = o1 - o0 > 4 ? 2 : 1, B = T[t], b = B.p.length / 3;
      for (let a = 0; a <= n; a++) for (let c = 0; c <= m; c++) { const s = s0 + ((s1 - s0) * a) / n, o = o0 + ((o1 - o0) * c) / m, X = x + ux * s - uz * o, Z = z + uz * s + ux * o; B.p.push(X, hf.at(X, Z) + lift, Z); }
      for (let a = 0; a < n; a++) for (let c = 0; c < m; c++) { const k = b + a * (m + 1) + c, w = m + 1; B.i.push(k, k + 1, k + w, k + 1, k + w + 1, k + w); }
    };
    const disc = (t, x, z, R, lift = 0.03) => { const B = T[t], b = B.p.length / 3; B.p.push(x, hf.at(x, z) + lift, z); for (let k = 0; k <= 14; k++) { const X = x + cos((k * PI) / 7) * R, Z = z + sin((k * PI) / 7) * R; B.p.push(X, hf.at(X, Z) + lift, Z); if (k) B.i.push(b, b + k + 1, b + k); } };
    for (const [r, i] of this.net.cells.get(cx + ',' + cz) || []) {
      const p = r.p, mx = (p[i] + p[i + 2]) / 2, mz = (p[i + 1] + p[i + 3]) / 2; if (floor(mx / CELL) !== cx || floor(mz / CELL) !== cz || r.bridge) continue;
      const L = hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]), h = r.w / 2, foot = walkable(r); if (L < 0.2) continue; strip('road', r, i, -h, h, 0, L);
      const J = [i, i + 2].map((k) => { const n = this.net.junction(r, k), arms = this.net.arms(n); return { x: p[k], z: p[k + 1], cross: arms > 2, w: max(...n.map(([q]) => q.w)) / 2 }; });
      for (const j of J) { disc('road', j.x, j.z, h); if (foot) { disc('curb', j.x, j.z, h + 0.2); disc('walk', j.x, j.z, h + 0.2, 0.02); } }
      if (foot) for (const s of [-1, 1]) { const f = (t, a, b) => strip(t, r, i, min(s * a, s * b), max(s * a, s * b), 0, L); f('curb', h, h + 0.2); f('walk', h + 1.1, h + 2.5); }
      const a = J[0].cross ? J[0].w + 4.2 : 0, b = L - (J[1].cross ? J[1].w + 4.2 : 0), big = !/residential|unclassified|living/.test(r.c);
      if (b > a) { if (big && !r.oneway) { strip('yellow', r, i, -0.2, -0.08, a, b, 0.035); strip('yellow', r, i, 0.08, 0.2, a, b, 0.035); } if (big) for (const s of [-1, 1]) strip('white', r, i, s * (h - 0.45) - 0.05, s * (h - 0.45) + 0.05, a, b, 0.035); }
      if (big && foot) for (const [k, d] of [[0, J[0].w + 1], [1, L - J[1].w - 3.4]]) if (J[k].cross && d > 0 && d < L - 2) { for (let o = -h + 0.6; o < h - 0.6; o += 1.05) strip('white', r, i, o, o + 0.5, d, d + 2.4, 0.035); }
      if (r.c === 'residential') for (let s = 9; s < L - 9; s += 6.4) for (const sd of [-1, 1]) { const k = abs(sin(mx * 1.3 + mz * 2.1 + s * 3.7 + sd) * 4375.85) % 1; if (k > 0.2) continue; const ux = (p[i + 2] - p[i]) / L, uz = (p[i + 3] - p[i + 1]) / L, o = sd * (h - 1.12); park.push({ x: p[i] + ux * s - uz * o, z: p[i + 1] + uz * s + ux * o, yaw: atan2(ux * sd, uz * sd), k }); }
    }
    const g = new THREE.Group(); let n = 1;
    for (const [k, B] of Object.entries(T)) { n++; if (!B.i.length) continue; const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3)); q.setAttribute('normal', new THREE.Float32BufferAttribute(B.p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); q.setIndex(B.i); const m = new THREE.Mesh(q, this.mats[k]); m.receiveShadow = true; m.renderOrder = n; g.add(m); }
    this.scene.add(g); return { g, park, x: (cx + 0.5) * CELL, z: (cz + 0.5) * CELL };
  }
  stream(p) {
    const cx = floor(p.x / CELL), cz = floor(p.z / CELL); let made = 0;
    for (let R = 0; R <= 3 && made < 1; R++) for (let i = -R; i <= R && made < 1; i++) for (let j = -R; j <= R; j++) { const k = cx + i + ',' + (cz + j); if (max(abs(i), abs(j)) !== R || this.chunks.has(k)) continue; this.chunks.set(k, this.chunk(cx + i, cz + j)); this.parkDirty = true; made++; break; }
    for (const [k, c] of this.chunks) if (max(abs(c.x - p.x), abs(c.z - p.z)) > 5 * CELL) { this.scene.remove(c.g); for (const m of c.g.children) m.geometry.dispose(); this.chunks.delete(k); this.parkDirty = true; }
    this.ready = !made;
  }

  // ---- cars ----
  initCars(q) {
    const m = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.15, envMapIntensity: 0.9 })); this.nMove = q.cars; this.cap = 260;
    this.carMesh = [0, 1, 2, 3, 4, 5].map((k) => { const c = new THREE.InstancedMesh(carGeometry(k % 3, k > 2), m, this.cap); // 3 to 5: plainer copies for the distance
      c.setColorAt(0, new THREE.Color()); c.count = 0; c.frustumCulled = false; c.castShadow = k < 3; c.receiveShadow = true; this.scene.add(c); return c; });
    this.cars = Array.from({ length: q.cars }, (_, i) => ({ r: null, kind: [0, 1, 0, 1, 2][i % 5], paint: PAINT[(i * 7) % 10] })); this.parked = []; this.lampOn = { value: 0 };
    this.carLights = lightPoints(new Array(q.cars * 12).fill(-1e5), Array.from({ length: q.cars * 4 }, (_, i) => (i % 4 < 2 ? [1.1, 1, 0.85] : [0.8, 0.03, 0.02])).flat(), 0.45, this.lampOn); this.carLights.frustumCulled = false; this.scene.add(this.carLights);
  }
  pickRoad(x, z, r0, r1, ok) { for (let t = 0; t < 12; t++) { const a = Math.random() * 2 * PI, d = r0 + Math.random() * (r1 - r0), px = x + cos(a) * d, pz = z + sin(a) * d, l = this.net.cells.get(floor(px / CELL) + ',' + floor(pz / CELL)); if (!l) continue; const [r, i] = l[floor(Math.random() * l.length)]; if (!ok(r)) continue; const e = hypot(r.p[i] - x, r.p[i + 1] - z); if (e > r0 * 0.8 && e < r1 * 1.25) return [r, i]; } return null; }
  // Move along the network by s metres; at a junction choose any arm that can be entered, preferring not to turn back.
  advance(c, s, ok) {
    c.t += s;
    for (let g = 0; g < 8; g++) {
      const p = c.r.p, L = hypot(p[c.i + 2] - p[c.i], p[c.i + 3] - p[c.i + 1]); if (c.t < L) return; c.t -= L; const at = c.d > 0 ? c.i + 2 : c.i, opts = [];
      for (const [r, i] of this.net.junction(c.r, at)) { if (!ok(r)) continue; if (i < r.p.length - 2 && !(r === c.r && i === c.i)) opts.push([r, i, 1]); if (i > 0 && !r.oneway && !(r === c.r && i - 2 === c.i)) opts.push([r, i - 2, -1]); }
      const same = opts.find((o) => o[0] === c.r || (o[0].name && o[0].name === c.r.name)); const o = same && Math.random() < 0.7 ? same : opts[floor(Math.random() * opts.length)]; if (o) [c.r, c.i, c.d] = o; else if (c.r.oneway) { c.r = null; return; } else { c.d = -c.d; if (c.side) c.side = -c.side; }
    }
  }
  place(c, off) { const p = c.r.p, i = c.i, L = hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]) || 1, f = (c.d > 0 ? c.t : L - c.t) / L, ux = ((p[i + 2] - p[i]) / L) * c.d, uz = ((p[i + 3] - p[i + 1]) / L) * c.d; return [p[i] + (p[i + 2] - p[i]) * f - uz * off, p[i + 1] + (p[i + 3] - p[i + 1]) * f + ux * off, ux, uz]; }
  traffic(dt, hero, now) {
    const drive = (r) => !r.bridge || !!r.y, lp = this.carLights.geometry.attributes.position.array;
    this.cars.forEach((c, n) => {
      if (!c.r || hypot(c.x - hero.x, c.z - hero.z) > 480) { const s = this.pickRoad(hero.x, hero.z, c.seen ? 180 : 25, 420, drive); c.seen = true; if (!s) { c.r = null; c.x = 1e6; lp.fill(-1e5, n * 12, n * 12 + 12); return; } Object.assign(c, { r: s[0], i: s[1], t: 0, d: s[0].oneway || Math.random() < 0.5 ? 1 : -1, v: 6, wait: 0 }); const [x, z, ux, uz] = this.place(c, c.r.w * 0.22); c.x = x; c.z = z; c.yaw = atan2(ux, uz); if (this.cars.some((o) => o !== c && o.r && hypot(o.x - x, o.z - z) < 9) || hypot(x - hero.x, z - hero.z) < 12) { c.r = null; c.x = 1e6; return; } }
      const fx = sin(c.yaw), fz = cos(c.yaw), blocked = (o, w) => { const dx = o.x - c.x, dz = o.z - c.z, a = dx * fx + dz * fz; return a > 0 && a < 5.5 + c.v * 1.3 && abs(dx * fz - dz * fx) < w ? a : 1e9; };
      const top = /residential|living|unclass/.test(c.r.c) ? 8.5 : /motorway|trunk/.test(c.r.c) ? 22 : 13, h = abs(hero.y - (c.y || hero.y)) < 3 ? blocked(hero, 1.7) : 1e9; let gap = h;
      for (const o of this.cars) if (o !== c && o.r) { const a = blocked(o, 1.6); if (a < gap && sin(o.yaw) * fx + cos(o.yaw) * fz > -0.2 && !(o.v < 0.3 && c.v < 0.3 && c.wait > 5)) gap = a; } for (const o of this.people.list) if (o.walker && !o.hidden && abs(o.x - c.x) < 20 && abs(o.z - c.z) < 20) gap = min(gap, blocked(o, 1.1));
      const want = gap < 1e8 ? clamp((gap - 5) * 1.1, 0, top) : top; c.v += clamp(want - c.v, -9 * dt, 2.6 * dt); c.wait = c.v < 0.3 ? c.wait + dt : 0; if (h < 9 && c.wait > 2 && now > (c.honk || 0)) { c.honk = now + 4 + Math.random() * 3; this.events.push(['honk', c.x, c.z]); }
      this.advance(c, c.v * dt, drive); if (!c.r) return; const [x, z, ux, uz] = this.place(c, c.r.oneway && c.r.w < 8 ? 0 : c.r.w * 0.22), k = min(1, dt * max(1.5, c.v * 0.55)), dx = x + ux * 1.2 - c.x, dz = z + uz * 1.2 - c.z; c.x += (x - c.x) * k; c.z += (z - c.z) * k; if (c.v > 0.2) c.yaw = turnTo(c.yaw, hypot(dx, dz) > 0.4 && dx * ux + dz * uz > 0 ? atan2(dx + ux * 2, dz + uz * 2) : atan2(ux, uz), min(1, dt * 5)); c.y = this.world.floor(c.x, c.z, 1e9);
      const F = sin(c.yaw), G = cos(c.yaw); [[2.35, 0.62], [2.35, -0.62], [-2.35, 0.65], [-2.35, -0.65]].forEach(([a, b], j) => lp.set([c.x + F * a + G * b, c.y + 0.68, c.z + G * a - F * b], n * 12 + j * 3));
    });
    this.carLights.geometry.attributes.position.needsUpdate = true; this.carLights.visible = (this.lampOn.value = U.uNight.value) > 0.02;
    if (this.parkDirty) { this.parkDirty = false; this.parked = [...this.chunks.values()].flatMap((c) => c.park).sort((a, b) => hypot(a.x - hero.x, a.z - hero.z) - hypot(b.x - hero.x, b.z - hero.z)).slice(0, 170); for (const c of this.parked) { c.y ??= this.hf.at(c.x, c.z); c.kind = floor(c.k * 60) % 3 === 2 ? 1 : 0; c.paint = PAINT[floor(c.k * 977) % 10]; } }
    for (const m of this.carMesh) m.count = 0; const col = new THREE.Color();
    for (const c of [...this.cars, ...this.parked]) { if (c.x > 1e5 || (c.r === null)) continue; const m = this.carMesh[c.kind + (hypot(c.x - hero.x, c.z - hero.z) > 42 ? 3 : 0)], i = m.count++, s = sin(c.yaw), k = cos(c.yaw), F = this.hf.at(c.x + s * 1.4, c.z + k * 1.4), B = this.hf.at(c.x - s * 1.4, c.z - k * 1.4), t = c.r?.bridge ? 0 : clamp((F - B) / 2.8, -0.2, 0.2); m.instanceMatrix.array.set([k, 0, -s, 0, -s * t, 1, -k * t, 0, s, t, k, 0, c.x, c.y + 0.05, c.z, 1], i * 16); col.set(c.paint).toArray(m.instanceColor.array, i * 3); }
    for (const m of this.carMesh) m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true;
  }

  // ---- pedestrians ----
  initWalkers(n) { const r = rng(4711); this.walkers = Array.from({ length: n }, () => this.people.add({ ...outfit(r), walker: true, hidden: true, x: 1e6, y: 0, z: 0, yaw: 0, pace: r() < 0.14 ? 2.9 + r() * 0.6 : 1.1 + r() * 0.5 })); }
  walk(dt, hero, now, startled) {
    const ok = (r) => walkable(r) && !r.bridge;
    for (const w of this.walkers) {
      if (!w.r || hypot(w.x - hero.x, w.z - hero.z) > 260) { const s = this.pickRoad(hero.x, hero.z, w.seen ? 90 : 10, 230, ok); w.seen = true; if (!s) { w.hidden = true; w.x = 1e6; w.r = null; continue; } Object.assign(w, { r: s[0], i: s[1], t: Math.random() * 5, d: Math.random() < 0.5 ? 1 : -1, side: Math.random() < 0.5 ? 1 : -1, hidden: false }); [w.x, w.z] = this.place(w, w.side * (w.r.w / 2 + 1.8)); w.y = this.hf.at(w.x, w.z); }
      const dx = hero.x - w.x, dz = hero.z - w.z, d = hypot(dx, dz), rel = atan2(sin(atan2(dx, dz) - w.yaw), cos(atan2(dx, dz) - w.yaw));
      if (startled && d < 11) { w.pose = 'startle'; w.poseT = 1.6; } else if (d < 6 && abs(rel) < 1.3 && now > (w.greet || 0)) { w.greet = now + 25; w.pose = 'wave'; w.poseT = 2.2; } if (w.pose && (w.poseT -= dt) < 0) w.pose = ''; w.look = d < 14 && abs(rel) < 1.7 ? rel : 0;
      const stop = w.pose ? 0 : w.pace; w.speed += (stop - w.speed) * min(1, dt * 5); this.advance(w, w.speed * dt, ok); if (!w.r) continue; let [x, z, ux, uz] = this.place(w, w.side * (w.r.w / 2 + 1.8)); if (d < 1.5) { x -= (dx / (d + 0.01)) * 1.3; z -= (dz / (d + 0.01)) * 1.3; }
      const mx = x - w.x, mz = z - w.z, l = hypot(mx, mz), st = min(l, (w.speed * 1.5 + 0.4) * dt + l * dt * 0.4); if (l > 0.01) { w.x += (mx / l) * st; w.z += (mz / l) * st; } w.yaw = turnTo(w.yaw, w.pose ? atan2(dx, dz) : l > 0.7 ? atan2(mx, mz) : atan2(ux, uz), min(1, dt * 5)); w.y = this.hf.at(w.x, w.z) + 0.05;
    }
  }

  // ---- the high school field ----
  initField() {
    const scene = this.scene, hf = this.hf, at = (a, b, h = 0) => { const [x, z] = toWorld(a, b); return new THREE.Vector3(x, hf.at(x, z) + h, z); };
    const cv = document.createElement('canvas'), S = 18, LX = 57, WX = 27; cv.width = LX * 2 * S; cv.height = WX * 2 * S; const g = cv.getContext('2d'); g.translate(cv.width / 2, cv.height / 2); g.scale(S, S);
    const Y = 0.9144; g.fillStyle = '#3f7a43'; g.fillRect(-LX, -WX, LX * 2, WX * 2); for (let i = -10; i < 10; i++) { g.fillStyle = i & 1 ? '#3c743f' : '#468149'; g.fillRect(i * 5 * Y, -WX, 5 * Y, WX * 2); } g.fillStyle = '#9c3434'; for (const s of [-1, 1]) g.fillRect(s > 0 ? 50 * Y : -60 * Y, -24.4, 10 * Y, 48.8);
    g.save(); g.fillStyle = '#ffffffe0'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 6.2px "Arial Narrow", Arial, sans-serif'; for (const s of [-1, 1]) { g.save(); g.translate(s * 55 * Y, 0); g.rotate((-s * PI) / 2); g.fillText(s > 0 ? 'FAIR LAWN' : 'LACROSSE', 0, 0.3); g.restore(); } g.restore();
    g.strokeStyle = '#ffffff55'; g.lineWidth = 0.1; for (let y = -45; y <= 45; y += 5) { g.beginPath(); g.moveTo(y * Y, -24.4); g.lineTo(y * Y, 24.4); g.stroke(); }
    g.strokeStyle = '#fff'; g.lineWidth = 0.16; g.strokeRect(-FIELD.L - 0.3, -24.4, FIELD.L * 2 + 0.6, 48.8); const line = (a0, b0, a1, b1) => { g.beginPath(); g.moveTo(a0, b0); g.lineTo(a1, b1); g.stroke(); }; line(0, -24.4, 0, 24.4); g.strokeStyle = '#f4d64a'; for (const s of [-1, 1]) { line(s * 18.3, -24.4, s * 18.3, 24.4); line(s * 18.3, -18.3, s * 50.3, -18.3); line(s * 18.3, 18.3, s * 50.3, 18.3); line(-9.1, s * 18.3, 9.1, s * 18.3); }
    g.strokeStyle = '#fff'; for (const s of [-1, 1]) { g.fillStyle = '#5b9c86'; g.beginPath(); g.arc(s * FIELD.goal, 0, FIELD.crease, 0, 7); g.fill(); g.stroke(); line(s * FIELD.goal, -0.91, s * FIELD.goal, 0.91); } line(-0.3, -0.3, 0.3, 0.3); line(-0.3, 0.3, 0.3, -0.3);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const grid = (n, m, f, uv) => { const p = [], t = [], idx = []; for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) { const [a, b] = f(i / n, j / m), v = at(a, b, 0.05); p.push(v.x, v.y, v.z); t.push(...uv(i / n, j / m, a, b)); } for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const k = i * (m + 1) + j, w = m + 1; idx.push(k, k + 1, k + w, k + 1, k + w + 1, k + w); } const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); q.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); q.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2)); q.setIndex(idx); return q; };
    const add = (geo, m, order) => { m.side = THREE.DoubleSide; const q = new THREE.Mesh(geo, m); q.receiveShadow = true; if (order) q.renderOrder = order; scene.add(q); return q; };
    const fine = 'float gb = texture(uNoise, vec3(vW.xz / .35, .4)).g, gc = texture(uNoise, vec3(vW.zx / 4.7, .8)).r; diffuseColor.rgb *= .72 + .32 * gb + .22 * gc;';
    add(grid(30, 14, (u, v) => [(u * 2 - 1) * LX, (v * 2 - 1) * WX], (u, v) => [u, v]), patch(new THREE.MeshLambertMaterial({ map: tex }), { bias: [0.06, 0.004], color: fine }), 7);
    // Running track: six lanes round two straights and two bends, a little north of the pitch centre as in the aerial photo
    const R0 = 35.8, LN = 1.22, HS = 42.2, O = -9, loop = (t, r) => { const P1 = 2 * HS, P2 = PI * r, s = t * 2 * (P1 + P2); return s < P1 ? [O - HS + s, r] : s < P1 + P2 ? [O + HS + sin((s - P1) / r) * r, cos((s - P1) / r) * r] : s < 2 * P1 + P2 ? [O + HS - (s - P1 - P2), -r] : [O - HS - sin((s - 2 * P1 - P2) / r) * r, -cos((s - 2 * P1 - P2) / r) * r]; };
    add(grid(160, 4, (u, v) => loop(u, R0 + v * 6 * LN), (u, v) => [u, v]), patch(new THREE.MeshLambertMaterial({ color: 0xa5503c }), { bias: [0.05, 0.0035], vertHead: 'varying float vL;', vert: 'vL = uv.y * 6.;', fragHead: 'varying float vL;', color: `${fine} float lw = fwidth(vL), ln = abs(fract(vL + .5) - .5); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.72), (1. - smoothstep(.022, .022 + lw * 1.2, ln)) * min(1., .05 / max(lw, .01)));` }), 7).material.defines = { USE_UV: '' };

    const steel = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 })), stat = []; const net = patch(new THREE.MeshLambertMaterial({ color: 0xf2f2f2, side: THREE.DoubleSide }), { fragHead: 'varying vec2 vNet;', vertHead: 'varying vec2 vNet;', vert: 'vNet = uv;', color: 'vec2 nf = abs(fract(vNet) - .5); if (max(nf.x, nf.y) < .40) discard;' }); net.defines = { USE_UV: '' };
    const yaw = atan2(PITCH.ax, PITCH.az), put = (geo, a, b, ry = 0, m = steel) => { const q = new THREE.Mesh(geo, m), v = at(a, b); q.position.copy(v); q.rotation.y = yaw + ry; q.castShadow = q.receiveShadow = true; scene.add(q); return q; }; // local z runs along the field
    const cyl = (r, h) => new THREE.CylinderGeometry(r, r, h, 10), box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
    for (const s of [-1, 1]) {
      const o = 0xff6a1c; put(merge([[cyl(0.03, 1.83), o, [-0.91, 0.915, 0]], [cyl(0.03, 1.83), o, [0.91, 0.915, 0]], [cyl(0.03, 1.88), o, [0, 1.83, 0], [0, 0, PI / 2]], [cyl(0.025, 2.33), o, [-0.455, 0.03, 1.07], [PI / 2, 0, 0.4]], [cyl(0.025, 2.33), o, [0.455, 0.03, 1.07], [PI / 2, 0, -0.4]]]), s * FIELD.goal, 0, s > 0 ? 0 : PI);
      const n = new THREE.BufferGeometry(), A = [-0.91, 1.83, 0], B = [0.91, 1.83, 0], C = [0, 0, 2.13], D = [-0.91, 0, 0], E = [0.91, 0, 0]; n.setAttribute('position', new THREE.Float32BufferAttribute([...A, ...B, ...C, ...A, ...C, ...D, ...B, ...E, ...C], 3)); n.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 18, 0, 9, 28, 0, 0, 10, 28, 18, 0, 0, 0, 18, 0, 10, 28], 2)); n.computeVertexNormals(); put(n, s * FIELD.goal, 0, s > 0 ? 0 : PI, net).castShadow = false;
      const gp = 0xf0c420; put(merge([[cyl(0.09, 3.05), gp, [0, 1.52, 0.9]], [cyl(0.07, 1), gp, [0, 3.05, 0.45], [PI / 2, 0, 0]], [cyl(0.06, 7.1), gp, [0, 3.05, 0], [0, 0, PI / 2]], [cyl(0.05, 6), gp, [-3.55, 6.05, 0]], [cyl(0.05, 6), gp, [3.55, 6.05, 0]]]), s * 54.9, 0, s > 0 ? 0 : PI);
      for (const e of [-1, 1]) put(merge([[cyl(0.16, 24), 0x8a8d90, [0, 12, 0]], [box(0.2, 0.2, 4), 0x707376, [0, 23.6, 0]], ...[-1.5, -0.5, 0.5, 1.5].flatMap((z) => [[box(0.35, 0.6, 0.7), 0x2b2d30, [-e * 0.2, 23.9, z]], [box(0.02, 0.5, 0.6), 0xfff8e0, [-e * 0.39, 23.9, z]]])]), s * 32 + O * 0.5, e * 46.5);
      put(merge([[box(0.45, 0.05, 9), 0xb9bcc0, [0, 0.46, 0]], ...[-4, 0, 4].map((z) => [box(0.4, 0.45, 0.06), 0x7d8084, [0, 0.23, z]]), [box(0.5, 0.75, 0.5), s > 0 ? 0xd8641e : 0x3866aa, [0, 0.38, 5.4]], [box(0.05, 0.9, 9), 0xb9bcc0, [0.32, 0.6, 0]]]), s * 11, 29.6);
    }
    const bl = []; for (let r = 0; r < 5; r++) bl.push([box(0.32, 0.05, 15), 0xc3c6ca, [-r * 0.72, 0.45 + r * 0.38, 0]], [box(0.34, 0.04, 15), 0x9a9da1, [-r * 0.72 + 0.36, 0.08 + r * 0.38, 0]]); for (let z = -7; z <= 7; z += 3.5) bl.push([box(3.6, 0.07, 0.07), 0x808388, [-1.5, 0.75, z], [0, 0, -0.49]], [box(0.07, 1.9, 0.07), 0x808388, [-3.0, 0.95, z]]); for (const h of [2.6, 3.1]) bl.push([box(0.05, 0.05, 15), 0x808388, [-3.3, h, 0]]); const blg = merge(bl); this.solids = [];
    for (const a of [-22, 0, 22]) { put(blg, a, -29); this.solids.push([a - 7.6, a + 7.6, -32.6, -28.6]); }
    this.sb = document.createElement('canvas'); this.sb.width = 1024; this.sb.height = 512; this.sbTex = new THREE.CanvasTexture(this.sb); this.sbTex.colorSpace = THREE.SRGBColorSpace; const board = put(merge([[box(8.4, 4.4, 0.3), 0x3a1416, [0, 5.4, 0]], [box(0.25, 3.6, 0.25), 0x55585c, [-3, 1.7, 0]], [box(0.25, 3.6, 0.25), 0x55585c, [3, 1.7, 0]]]), -63, 0, 0); const face = new THREE.Mesh(new THREE.PlaneGeometry(8, 4), new THREE.MeshBasicMaterial({ map: this.sbTex })); face.position.set(0, 5.4, 0.17); board.add(face); this.sbMat = face.material;

    this.game = new Lacrosse(); this.ball = new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 10), patch(new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x555544 }))); this.ball.castShadow = true; scene.add(this.ball);
    const r = rng(99), kit = [{ top: 0xa62a2e, hat: 0xf2f2f2, pants: 0x22242a, sleeve: 0xf0f0f0, glove: 0xa62a2e }, { top: 0xf2f2ee, hat: 0x2d5fa6, pants: 0x2d5fa6, sleeve: 0x2d5fa6, glove: 0x23262c }], base = () => { const o = outfit(r); o.parts = []; o.scale = 0.97 + r() * 0.1; return o; };
    this.players = this.game.p.map((p) => this.people.add({ ...base(), ...kit[p.t], body: 'jersey', parts: ['helmet'], stick: p.role === 'D' ? 0x20242a : 0xc4c8ce, athlete: true, shin: p.t ? 0xf2f2f2 : 0x22242a, shoe: 0xf0f0f0, sim: p, y: 0 })); for (const w of this.players) w.shin = w.skin;
    this.refs = this.game.refs.map((p) => this.people.add({ ...base(), top: 0xffffff, sleeve: 0xffffff, pants: 0x17181b, shin: 0x17181b, shoe: 0x111111, hat: 0x111114, body: 'stripes', parts: ['hair'], sim: p, y: 0 }));
    for (let i = 0; i < 10; i++) { const s = i < 5 ? 1 : -1, [x, z] = toWorld(s * 11 + ((i % 5) - 2) * 1.7, 29.45); const p = this.people.add({ ...base(), ...kit[s > 0 ? 0 : 1], body: 'jersey', parts: i % 3 ? ['helmet'] : ['hair'], x, z, y: hf.at(x, z) - 0.02, yaw: atan2(-PITCH.bx, -PITCH.bz), seat: true, fan: s > 0 ? 0 : 1 }); p.shin = p.skin; }
    this.fans = this.people.list.filter((p) => p.fan !== undefined);
    for (const a of [-22, 0, 22]) for (let row = 0; row < 5; row++) for (let k = 0; k < 14; k++) { if (r() > 0.42) continue; const [x, z] = toWorld(a - 6.8 + k * 1.03 + r() * 0.2, -29 - row * 0.72), o = outfit(r); this.fans.push(this.people.add({ ...o, parts: o.parts.filter((q) => q !== 'bag'), x, z, y: hf.at(...toWorld(a, -29)) + row * 0.38 - 0.02 + (o.scale < 0.8 ? 0.12 : 0), yaw: atan2(PITCH.bx, PITCH.bz) + (r() - 0.5) * 0.3, seat: true, fan: r() < 0.7 ? 0 : 1 })); }
    for (let i = 0; i < 14; i++) { const [x, z] = toWorld(-34 + i * 5.1 + r() * 2, -26.4 - r() * 0.8); if (i % 3 === 0) this.fans.push(this.people.add({ ...outfit(r), x, z, y: hf.at(x, z), yaw: atan2(PITCH.bx, PITCH.bz), fan: 0 })); }
  }
  board() { const g = this.sb.getContext('2d'), G = this.game, s = max(0, Math.ceil(G.clock)), key = `${s}|${G.score}|${G.quarter}`; if (key === this.sbKey) return; this.sbKey = key; g.fillStyle = '#120c0c'; g.fillRect(0, 0, 1024, 512); g.textAlign = 'center'; g.textBaseline = 'middle'; const t = (x, y, v, f, c) => { g.font = f; g.fillStyle = c; g.fillText(v, x, y); }; t(512, 52, 'FAIR LAWN HIGH SCHOOL', '700 50px Arial', '#fff'); t(210, 140, 'HOME', '700 46px Arial', '#ff9c8c'); t(814, 140, 'VISITOR', '700 46px Arial', '#9cc4ff'); t(210, 290, G.score[0], '700 210px Consolas, monospace', '#ffb02e'); t(814, 290, G.score[1], '700 210px Consolas, monospace', '#ffb02e'); t(512, 290, `${floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, '700 104px Consolas, monospace', '#ff5a3c'); t(512, 440, `QUARTER ${G.quarter}`, '700 46px Arial', '#fff'); this.sbTex.needsUpdate = true; }
  match(dt, hero, now, startled) {
    const G = this.game, d = hypot(hero.x - PITCH.x, hero.z - PITCH.z), [ha, hb] = toField(hero.x, hero.z); this.fieldDist = d; const n = max(1, Math.ceil(dt / 0.034)); for (let i = 0; i < n; i++) G.step(dt / n, abs(ha) < 52 && abs(hb) < 26 ? [{ a: ha, b: hb, r: 1.7 }] : []);
    for (const e of G.events.splice(0)) { if (e === 'goal') { this.cheerT = 5; this.cheerFor = G.scorer.t; } if (d < 260) this.events.push([e, ...toWorld(G.ball.a, G.ball.b)]); }
    this.sbMat.color.setScalar(1 / this.world.exposure()); this.ball.visible = d < 400; if (d > 420) return; this.board(); this.cheerT = max(0, (this.cheerT || 0) - dt);
    for (const w of [...this.players, ...this.refs]) { const p = w.sim; [w.x, w.z] = toWorld(p.a, p.b); w.y = this.hf.at(w.x, w.z) + 0.1; const f = p.face; w.yaw = atan2(PITCH.ax * cos(f) + PITCH.bx * sin(f), PITCH.az * cos(f) + PITCH.bz * sin(f)); w.speed = p.speed || 0; w.act = p.act; w.actT = p.actT; w.pose = this.cheerT > 0 && p.t === this.cheerFor && p.role ? 'cheer' : ''; w.look = w.stick || !p.role ? clamp(atan2(sin(this.angTo(w) - w.yaw), cos(this.angTo(w) - w.yaw)), -1, 1) : 0; }
    const B = G.ball, [x, z] = toWorld(B.a, B.b); this.ball.position.set(x, this.hf.at(x, z) + 0.1 + B.h, z);
    for (const w of this.fans) { const a = this.angTo(w); w.look = clamp(atan2(sin(a - w.yaw), cos(a - w.yaw)), -1, 1); const near = hypot(w.x - hero.x, w.z - hero.z) < 9; if (startled && near) { w.pose = 'startle'; w.poseT = 1.5; } else if (w.pose === 'startle' && (w.poseT -= dt) > 0) continue; else w.pose = this.cheerT > 0 ? (w.fan === this.cheerFor ? 'cheer' : '') : sin(now * 0.21 + w.phase * 5) > 0.93 ? 'clap' : ''; }
  }
  angTo(w) { return atan2(this.ball.position.x - w.x, this.ball.position.z - w.z); }

  // ---- grass blades close to the player, only where the aerial photo is green ----
  initGrass(n) {
    this.nGrass = n; if (!n) return; const p = [], h = [], N = 7; for (let i = 0; i < N; i++) { const a = i * 2.4, r = 0.03 + (i % 3) * 0.05, x = cos(a) * r, z = sin(a) * r, lx = cos(a * 1.7) * 0.06, lz = sin(a * 1.7) * 0.06, w = 0.011, H = 0.07 + (i % 4) * 0.022, wx = cos(a + 1) * w, wz = sin(a + 1) * w; p.push(x - wx, 0, z - wz, x + wx, 0, z + wz, x + lx, H, z + lz); h.push(0, 0, 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setAttribute('aH', new THREE.Float32BufferAttribute(h, 1));
    this.gU = { uMap: { value: null }, uRect: { value: null } }; const m = patch(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), { uniforms: this.gU, vertHead: 'attribute float aH; varying float vH; varying vec3 vG; uniform sampler2D uMap; uniform vec4 uRect;', vert: 'vH = aH;', fragHead: 'varying float vH; varying vec3 vG;', color: 'diffuseColor.rgb = vG * vec3(.92, 1.12, .8) * mix(.55, 1.35, vH);' }), b = m.onBeforeCompile;
    m.onBeforeCompile = (s) => { b(s); s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `vec3 transformed = position; vec3 rt = (instanceMatrix * vec4(0., 0., 0., 1.)).xyz; vec3 pc = textureLod(uMap, (rt.xz - uRect.xy) * uRect.z, 0.).rgb; vG = photo(pc);
      float gr = step(max(pc.r * 1.06, pc.b * 1.2), pc.g) * smoothstep(26., 17., distance(rt.xz, cameraPosition.xz)); transformed *= gr; transformed.xz += aH * gr * .035 * vec2(sin(uTime * 2.1 + rt.x * .7), cos(uTime * 1.7 + rt.z * .8));`); };
    this.grass = new THREE.InstancedMesh(g, m, n); this.grass.frustumCulled = false; this.grass.receiveShadow = true; this.scene.add(this.grass); this.gAt = { x: 1e9, z: 0 };
  }
  growGrass(p) {
    if (!this.nGrass) return; const t = this.world.tiles[clamp(floor((p.z + HALF) / 2000), 0, 15) * 16 + clamp(floor((p.x + HALF) / 2000), 0, 15)]; this.gU.uMap.value = t.uniforms.uMap.value; this.gU.uRect.value = t.uniforms.uRect.value;
    if (hypot(p.x - this.gAt.x, p.z - this.gAt.z) < 4) return; this.gAt = { x: p.x, z: p.z }; const D = 48 / Math.sqrt(this.nGrass), n = floor(48 / D), x0 = floor(p.x / D) - (n >> 1), z0 = floor(p.z / D) - (n >> 1), a = this.grass.instanceMatrix.array; let c = 0;
    const segs = (this.net.cells.get(floor(p.x / CELL) + ',' + floor(p.z / CELL)) || []).filter(([r, i]) => { const q = r.p; return min(q[i], q[i + 2]) - 40 < p.x && max(q[i], q[i + 2]) + 40 > p.x && min(q[i + 1], q[i + 3]) - 40 < p.z && max(q[i + 1], q[i + 3]) + 40 > p.z; });
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const gx = x0 + i, gz = z0 + j, h = abs(sin(gx * 12.9898 + gz * 78.233) * 43758.5453) % 1, h2 = (h * 91.7) % 1, x = (gx + h) * D, z = (gz + h2) * D, [fa, fb] = toField(x, z); if ((abs(fa) < 57 && abs(fb) < 27) || (abs(fb) < 44 && abs(fb) > 35 && abs(fa + 9) < 45)) continue;
      if (segs.some(([r, k]) => { const q = r.p, dx = q[k + 2] - q[k], dz = q[k + 3] - q[k + 1], u = clamp(((x - q[k]) * dx + (z - q[k + 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = hypot(x - q[k] - dx * u, z - q[k + 1] - dz * u) - r.w / 2; return d < 0.25 || (walkable(r) && d > 1.05 && d < 2.55); })) continue;
      const s = 0.7 + h2 * 0.8, k = h * 40, cs = cos(k) * s, sn = sin(k) * s; a.set([cs, 0, -sn, 0, 0, s, 0, 0, sn, 0, cs, 0, x, this.hf.at(x, z), z, 1], c++ * 16); }
    this.grass.count = c; this.grass.instanceMatrix.needsUpdate = true;
  }

  // ---- what stands in the way: walls, trunks, cars, bleachers. Returns the push needed, or null ----
  local(x, z) { // building outlines within 90 m, refreshed as the player moves
    const L = this.bld; if (hypot(x - L.x, z - L.z) < 25 && this.now - L.t < 2) return L.list; Object.assign(L, { x, z, t: this.now, list: [] });
    for (const t of this.world.tiles) { if (!t.hit || x < t.x0 - 90 || x > t.x0 + 2090 || z < t.z0 - 90 || z > t.z0 + 2090) continue; const b = t.hit.box, o = t.hit.off; for (let i = 0; i < b.length; i += 6) if (b[i] < x + 90 && b[i + 2] > x - 90 && b[i + 1] < z + 90 && b[i + 3] > z - 90) L.list.push({ x0: b[i], z0: b[i + 1], x1: b[i + 2], z1: b[i + 3], top: b[i + 5], p: t.hit.pts.subarray(o[i / 6], o[i / 6 + 1]) }); } return L.list;
  }
  inside(x, y, z) { return this.local(x, z).some((b) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && y < b.top && inRing(b.p, x, z)); }
  collide(p, rad = 0.45) {
    const push = (x, z, r) => { const dx = p.x - x, dz = p.z - z, d = hypot(dx, dz); if (d < r && d > 1e-4) { p.x += (dx / d) * (r - d); p.z += (dz / d) * (r - d); } };
    for (const b of this.local(p.x, p.z)) { if (p.x < b.x0 - rad || p.x > b.x1 + rad || p.z < b.z0 - rad || p.z > b.z1 + rad || p.y > b.top - 0.2) continue; let bd = 1e9, bx = 0, bz = 0; const q = b.p, n = q.length; for (let i = 0, j = n - 2; i < n; j = i, i += 2) { const dx = q[i] - q[j], dz = q[i + 1] - q[j + 1], t = clamp(((p.x - q[j]) * dx + (p.z - q[j + 1]) * dz) / (dx * dx + dz * dz || 1), 0, 1), X = q[j] + dx * t, Z = q[j + 1] + dz * t, d = hypot(p.x - X, p.z - Z); if (d < bd) { bd = d; bx = X; bz = Z; } } const inn = inRing(q, p.x, p.z); if (inn || bd < rad) { const k = bd < 1e-4 ? 0 : ((inn ? -1 : 1) * rad - 0) / bd, ox = bx + (p.x - bx) * k, oz = bz + (p.z - bz) * k; p.x = ox; p.z = oz; } }
    const tc = this.world.treeCell.get(floor((p.z + HALF) / 1000) * 32 + floor((p.x + HALF) / 1000)); if (tc) for (let i = 0; i < tc.l.length; i += 2) if (abs(tc.l[i] - p.x) < 1.2 && abs(tc.l[i + 1] - p.z) < 1.2) push(tc.l[i], tc.l[i + 1], rad + 0.3);
    for (const c of [...this.cars, ...this.parked]) if (abs(c.x - p.x) < 4 && abs(c.z - p.z) < 4 && p.y < (c.y || 0) + 1.3) { const s = sin(c.yaw), k = cos(c.yaw), a = (p.x - c.x) * s + (p.z - c.z) * k, b = (p.x - c.x) * k - (p.z - c.z) * s, A = 2.4 + rad, B = 0.95 + rad; if (abs(a) < A && abs(b) < B) { let na = a, nb = b; if (A - abs(a) < B - abs(b)) na = Math.sign(a || 1) * A; else nb = Math.sign(b || 1) * B; p.x = c.x + s * na + k * nb; p.z = c.z + k * na - s * nb; } }
    const [a, b] = toField(p.x, p.z); for (const [a0, a1, b0, b1] of this.solids) if (a > a0 - rad && a < a1 + rad && b > b0 - rad && b < b1 + rad) { const o = [[a - a0 + rad, -1, 0], [a1 + rad - a, 1, 0], [b - b0 + rad, 0, -1], [b1 + rad - b, 0, 1]].sort((m, n) => m[0] - n[0])[0]; [p.x, p.z] = toWorld(a + o[1] * o[0], b + o[2] * o[0]); }
    for (const w of this.fans) if (!w.seat && abs(w.x - p.x) < 1 && abs(w.z - p.z) < 1) push(w.x, w.z, rad + 0.25);
  }
  update(dt, now, hero, eye, startled, range) { this.now = now; this.stream(hero); this.traffic(dt, hero, now); this.walk(dt, hero, now, startled); this.match(dt, hero, now, startled); this.growGrass(hero); this.people.draw(dt, now, eye, range); }
}
