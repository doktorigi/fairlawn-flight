// Jointed people drawn with one instanced mesh per body part: walkers, spectators, lacrosse players and referees.
import * as THREE from '../vendor/three.module.js';
import { patch } from './sky.js';
const { sin, cos, PI, max, min, abs } = Math;

// Merge simple shapes into one geometry with vertex colours. [geometry, colour, position, rotation, scale]
export function merge(list) {
  const P = [], N = [], C = [], c = new THREE.Color(), M = new THREE.Matrix4(), e = new THREE.Euler();
  for (const [g0, col, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]] of list) { const g = g0.index ? g0.toNonIndexed() : g0.clone(); g.applyMatrix4(M.compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(e.set(...r)), new THREE.Vector3(...s))); P.push(...g.attributes.position.array); N.push(...g.attributes.normal.array); c.set(col); for (let i = 0; i < g.attributes.position.count; i++) C.push(c.r, c.g, c.b); }
  const o = new THREE.BufferGeometry(); for (const [k, a] of [['position', P], ['normal', N], ['color', C]]) o.setAttribute(k, new THREE.Float32BufferAttribute(a, 3)); return o;
}
let far = false; const lo = (n, m) => (far ? max(m, Math.round(n * 0.45)) : n); // coarser shapes for people in the distance
const W = 0xffffff, sph = (r, a = 14, b = 10) => new THREE.SphereGeometry(r, lo(a, 5), lo(b, 3)), cap = (r, l) => new THREE.CapsuleGeometry(r, l, lo(4, 1), lo(10, 5)), cyl = (a, b, h, n = 12) => new THREE.CylinderGeometry(a, b, h, lo(n, 4)), box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
const seg = (r0, r1, len) => { const g = cyl(r0, r1, len, 10); g.translate(0, -len / 2, 0); return g; };
const PARTS = { // colour slot, geometry; white takes the person's colour
  hips: ['pants', () => merge([[sph(0.155), W, [0, 0, 0], [0, 0, 0], [1.05, 0.8, 0.78]]])],
  torso: ['top', () => merge([[cap(0.15, 0.24), W, [0, 0.26, 0], [0, 0, 0], [1.12, 1, 0.74]], [sph(0.1), W, [-0.15, 0.42, 0]], [sph(0.1), W, [0.15, 0.42, 0]], [box(0.02, 0.4, 0.01), 0xb8b8b8, [0, 0.25, 0.112]]])],
  jersey: ['top', () => merge([[cap(0.165, 0.22), W, [0, 0.26, 0], [0, 0, 0], [1.2, 1, 0.82]], [sph(0.125), W, [-0.18, 0.44, 0], [0, 0, 0], [1, 0.75, 1]], [sph(0.125), W, [0.18, 0.44, 0], [0, 0, 0], [1, 0.75, 1]], ...[-1, 1].flatMap((z) => [[box(0.035, 0.17, 0.01), 0x101216, [-0.045, 0.27, z * 0.137]], [box(0.035, 0.17, 0.01), 0x101216, [0.045, 0.27, z * 0.137]], [box(0.1, 0.03, 0.01), 0x101216, [0, 0.35, z * 0.136]]])])],
  stripes: ['top', () => merge([[cap(0.15, 0.24), W, [0, 0.26, 0], [0, 0, 0], [1.12, 1, 0.74]], [sph(0.1), W, [-0.15, 0.42, 0]], [sph(0.1), W, [0.15, 0.42, 0]], ...[-0.12, -0.06, 0, 0.06, 0.12].map((x) => [box(0.026, 0.42, 0.222 - abs(x) * 0.5), 0x0b0b0d, [x, 0.26, 0]])])],
  head: ['skin', () => merge([[sph(0.105, 20, 16), W, [0, 0.13, 0], [0, 0, 0], [0.88, 1.12, 0.98]], [cyl(0.05, 0.055, 0.1), W, [0, 0.0, -0.005]], [new THREE.ConeGeometry(0.017, 0.045, 6), 0xe8d8d0, [0, 0.12, 0.108], [-0.35, 0, 0]], ...[-1, 1].flatMap((s) => [[sph(0.0155, 8, 6), W, [s * 0.036, 0.147, 0.09]], [sph(0.009, 8, 6), 0x15100d, [s * 0.036, 0.147, 0.102]], [box(0.034, 0.007, 0.008), 0x33241c, [s * 0.036, 0.172, 0.095]], [sph(0.02, 8, 6), 0xe8d0c8, [s * 0.093, 0.13, -0.005], [0, 0, 0], [0.45, 1.2, 0.8]]]), [box(0.042, 0.008, 0.008), 0x99504c, [0, 0.078, 0.092]]])],
  hair: ['hair', () => merge([[new THREE.SphereGeometry(0.113, 18, 10, 0, 2 * PI, 0, PI * 0.5), W, [0, 0.148, -0.012], [-0.28, 0, 0], [0.92, 1.08, 1.02]], [sph(0.1), W, [0, 0.12, -0.035], [0, 0, 0], [0.92, 0.95, 0.78]]])],
  long: ['hair', () => merge([[cap(0.075, 0.14), W, [0, 0.05, -0.065], [0.1, 0, 0], [1.2, 1, 0.55]]])],
  hat: ['hat', () => merge([[new THREE.SphereGeometry(0.122, 18, 10, 0, 2 * PI, 0, PI * 0.5), W, [0, 0.155, -0.008], [-0.1, 0, 0], [0.92, 1.05, 1]], [cyl(0.115, 0.115, 0.035, 18), 0xdadada, [0, 0.158, -0.006], [-0.1, 0, 0], [0.95, 1, 1.03]], [sph(0.03), 0xf4f4f4, [0, 0.29, -0.02]]])],
  helmet: ['hat', () => merge([[new THREE.SphereGeometry(0.142, 20, 12, 0, 2 * PI, 0, PI * 0.62), W, [0, 0.135, -0.012], [-0.22, 0, 0], [0.92, 1.08, 1.08]], [box(0.18, 0.015, 0.09), W, [0, 0.19, 0.145], [0.25, 0, 0]], ...[0.14, 0.1, 0.06, 0.02].map((y) => [new THREE.TorusGeometry(0.105, 0.005, 4, 14, PI), 0xc9ccd2, [0, y, 0.035], [PI / 2, 0, 0], [1, 1.12, 1]]), [box(0.007, 0.15, 0.007), 0xc9ccd2, [0, 0.08, 0.152]], [box(0.09, 0.05, 0.03), 0xf0f0f0, [0, -0.01, 0.12]]])],
  uarm: ['top', () => merge([[seg(0.052, 0.045, 0.28), W], [sph(0.046), W, [0, -0.28, 0]]])],
  farm: ['sleeve', () => merge([[seg(0.043, 0.034, 0.24), W]])],
  hand: ['glove', () => merge([[sph(0.045, 10, 8), W, [0, -0.045, 0], [0, 0, 0], [0.65, 1.2, 0.95]], [cap(0.013, 0.03), W, [0, -0.035, 0.04], [-0.5, 0, 0]]])],
  thigh: ['pants', () => merge([[seg(0.083, 0.062, 0.42), W], [sph(0.062), W, [0, -0.42, 0]]])],
  shin: ['shin', () => merge([[seg(0.06, 0.042, 0.4), W]])],
  shoe: ['shoe', () => merge([[sph(0.06, 12, 8), W, [0, -0.015, 0.05], [0, 0, 0], [0.82, 0.72, 1.9]], [box(0.09, 0.025, 0.23), 0xf0f0ee, [0, -0.052, 0.048]]])],
  stick: ['stick', () => merge([[cyl(0.013, 0.013, 1.0, 8), W, [0, 0.12, 0]], [new THREE.TorusGeometry(0.085, 0.01, 6, 18, PI * 1.55), 0xf6f6f6, [0, 0.76, 0], [0, 0, -PI * 0.275], [0.95, 1.4, 1]], [sph(0.08, 10, 8), 0xe9e6da, [0, 0.76, -0.03], [0, 0, 0], [0.85, 1.35, 0.45]]])],
  bag: ['hat', () => merge([[box(0.26, 0.36, 0.14), W, [0, 0.26, -0.17]], [box(0.2, 0.15, 0.04), 0xbbbbbb, [0, 0.18, -0.25]]])],
};
const LEFTRIGHT = new Set(['uarm', 'farm', 'hand', 'thigh', 'shin', 'shoe']);
const SKIN = [0xf0c8a8, 0xe0ac86, 0xc68a62, 0x9a6442, 0x6e4630, 0xf5d5bd], HAIR = [0x2a1b12, 0x4b3120, 0x15110f, 0x8a6238, 0xb9a27a, 0x8c8c8e, 0x6b2f1a], TOP = [0x31507a, 0x7d2f33, 0x4a6b4a, 0x2a2d33, 0xb58a3c, 0x7a7f88, 0x5d3f6d, 0xc8c4ba, 0x2e6a70, 0xa8552f], PANTS = [0x23304a, 0x2b2b2e, 0x5a5145, 0x3c4a66, 0x77705f], HAT = [0xa83232, 0x2f5f8a, 0xe0d9c8, 0x3a3a40, 0x3d7a58];
export function outfit(r) { const f = (a) => a[Math.floor(r() * a.length)], top = f(TOP), pants = f(PANTS), kid = r() < 0.16; return { skin: f(SKIN), hair: f(HAIR), top, sleeve: top, glove: 0, pants, shin: pants, shoe: f([0x222222, 0xdddddd, 0x5a3a26, 0x394b6b]), hat: f(HAT), scale: kid ? 0.66 + r() * 0.12 : 0.93 + r() * 0.13, parts: ['hair', ...(r() < 0.42 ? ['long'] : []), ...(r() < 0.3 ? ['hat'] : []), ...(r() < 0.22 ? ['bag'] : [])] }; }

const E = new THREE.Euler(0, 0, 0, 'YXZ'), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), T = new THREE.Matrix4();
const chain = (out, parent, x, y, z, rx = 0, ry = 0, rz = 0) => out.multiplyMatrices(parent, T.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S.set(1, 1, 1)));
const m = Object.fromEntries(['root', 'hips', 'spine', 'head', 'ua', 'fa', 'ha', 'th', 'sh', 'fo', 'st'].map((k) => [k, new THREE.Matrix4()]));

export class People {
  constructor(scene, cap) {
    this.list = []; this.mesh = {}; this.far = {}; const mat = patch(new THREE.MeshLambertMaterial({ vertexColors: true }));
    for (const set of [this.mesh, this.far]) { far = set === this.far; for (const [k, [slot, geo]] of Object.entries(PARTS)) { const n = cap * (LEFTRIGHT.has(k) ? 2 : 1), q = new THREE.InstancedMesh(geo(), mat, n); q.setColorAt(0, new THREE.Color()); q.count = 0; q.frustumCulled = false; q.castShadow = !far; q.receiveShadow = true; q.userData.slot = slot; scene.add(q); set[k] = q; } }
    this.col = new THREE.Color();
  }
  // person: { x, y, z, yaw, speed, phase, look, pose, poseT, seat, parts, colours... }
  add(p) { p.phase = Math.random() * 6; p.speed ||= 0; p.pose ||= ''; if (!p.glove) p.glove = p.skin; this.list.push(p); return p; }
  draw(dt, now, eye, range) {
    let set; for (const k in this.mesh) this.mesh[k].count = this.far[k].count = 0;
    const put = (k, mat, p) => { const q = set[k], i = q.count++; mat.toArray(q.instanceMatrix.array, i * 16); this.col.set(p[q.userData.slot]).toArray(q.instanceColor.array, i * 3); };
    for (const p of this.list) {
      if (p.hidden || abs(p.x - eye.x) > range || abs(p.z - eye.z) > range) continue;
      set = (p.x - eye.x) ** 2 + (p.z - eye.z) ** 2 < 22 * 22 ? this.mesh : this.far; const v = p.speed, sc = p.scale || 1, run = min(1, max(0, (v - 2) / 3)), mv = min(1, v / 0.8), t = now + p.phase * 3; p.phase += (v / sc / (0.75 + run * 0.65)) * dt * PI; const ph = p.phase, sit = p.seat ? 1 : 0, pose = p.pose;
      const hop = pose === 'cheer' ? abs(sin(t * 7)) * 0.14 * (1 - sit * 0.6) : pose === 'startle' ? 0.05 : 0, bob = abs(sin(ph)) * 0.035 * mv;
      m.root.compose(P.set(p.x, p.y, p.z), Q.setFromEuler(E.set(0, p.yaw, 0)), S.set(sc, sc, sc));
      chain(m.hips, m.root, 0, (sit ? 0.5 : 0.9 - run * 0.05 - (p.athlete ? 0.05 : 0)) + bob + hop, 0, 0, sin(ph) * 0.1 * mv, sin(ph) * 0.03 * mv); put('hips', m.hips, p);
      chain(m.spine, m.hips, 0, 0.06, 0, 0.03 + run * 0.2 + (p.athlete ? 0.14 : 0) + (pose === 'startle' ? -0.2 : 0) + sin(t * 1.4) * 0.012, -sin(ph) * 0.18 * mv); put(p.body || 'torso', m.spine, p);
      const lk = max(-1.1, min(1.1, p.look || 0)); chain(m.head, m.spine, 0, 0.53, 0.01, -run * 0.12 - (p.athlete ? 0.1 : 0) + sin(t * 0.7) * 0.05, lk + sin(t * 0.45) * 0.15 * (p.look ? 0 : 1)); put('head', m.head, p); for (const k of p.parts) put(k, k === 'bag' ? m.spine : m.head, p);
      for (const s of [-1, 1]) {
        const a = ph + (s > 0 ? PI : 0), sw = sin(a), lift = max(0, cos(a)), th = sit ? -1.5 : -sw * (0.42 + run * 0.4) * mv - lift * 0.25 * mv - (p.athlete ? 0.22 : 0), kn = sit ? 1.45 : 0.04 + lift * (0.75 + run * 0.7) * mv + (p.athlete ? 0.32 : 0);
        chain(m.th, m.hips, s * 0.085, -0.03, 0, th, 0, s * (p.athlete ? 0.13 : 0.02)); put('thigh', m.th, p); chain(m.sh, m.th, 0, -0.42, 0, kn); put('shin', m.sh, p); chain(m.fo, m.sh, 0, -0.4, 0, sit ? 0 : -(th + kn) * 0.7); put('shoe', m.fo, p);
        let ax = sw * (0.45 + run * 0.5) * mv + sin(t * 1.1 + s) * 0.03, az = s * 0.1, fx = -0.18 - run * 1.25 - mv * 0.12;
        if (sit) { ax = -0.55; fx = -0.9; } if (p.stick) { ax = s > 0 ? -0.75 : -0.35; az = s > 0 ? 0.15 : 0.05; fx = s > 0 ? -1.25 : -1.0; const w = p.act === 'cradle' ? sin(now * 9) * 0.25 : 0; ax += w * 0.5; if (p.act === 'throw') { const q = 1 - p.actT / 0.5; ax += s > 0 ? -1.5 + q * 2.1 : -0.7 + q; fx += q * 0.6; } if (p.act === 'save' || p.act === 'check') { ax -= 0.6; } }
        if (pose === 'wave' && s > 0) { ax = -0.2; az = 2.55; fx = -0.2; } if (pose === 'cheer') { ax = -2.75 + sin(t * 9 + s) * 0.3; az = s * 0.35; fx = -0.25; } if (pose === 'startle') { ax = -1.1; az = s * 0.7; fx = -1.5; } if (pose === 'clap') { ax = -0.95; az = -s * (0.12 + 0.12 * sin(now * 16)); fx = -0.8; }
        chain(m.ua, m.spine, s * 0.2, 0.44, 0, ax, 0, az); put('uarm', m.ua, p); chain(m.fa, m.ua, 0, -0.28, 0, fx, 0, pose === 'wave' && s > 0 ? sin(t * 10) * 0.4 : 0); put('farm', m.fa, p); chain(m.ha, m.fa, 0, -0.24, 0); put('hand', m.ha, p);
        if (p.stick && s > 0) { const up = p.act === 'cradle' ? 0.5 + sin(now * 9) * 0.2 : p.act === 'throw' ? 1.2 - (p.actT / 0.5) * 1.5 : 0.95; chain(m.st, m.ha, 0, -0.05, 0.03, up + 0.9, p.act === 'cradle' ? sin(now * 9) * 0.7 : 0, -0.35); put('stick', m.st, p); }
      }
    }
    for (const q of [...Object.values(this.mesh), ...Object.values(this.far)]) { q.visible = q.count > 0; q.instanceMatrix.needsUpdate = q.instanceColor.needsUpdate = true; }
  }
}
