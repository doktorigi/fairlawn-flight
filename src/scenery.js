// Runways, point lights, road traffic, the Great Falls and place labels.
import * as THREE from '../vendor/three.module.js';
import { HALF, clamp } from './geo.js';
import { patch, U, SKY_GLSL } from './sky.js';
import { roadRank } from './world.js';

// Lights drawn as additive points sized in metres, fading with distance and haze.
export const PX = { value: 900 };
export function lightPoints(pos, col, size, on = { value: 1 }) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
  const m = new THREE.ShaderMaterial({ uniforms: { ...U, uPx: PX, uSize: { value: size }, uOn: on }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec3 color; uniform float uPx, uSize, uOn, uInvExp; varying vec3 vC; ${SKY_GLSL}
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); float d = length(mv.xyz), s = uPx * uSize / d, c = clamp(s, 1.6, 26.);
        vC = color * uOn * uInvExp * 1.3 * clamp(pow(s / c, .8), .05, 1.) * hazeExt((modelMatrix * vec4(position, 1.)).xyz, cameraPosition); mv.xyz *= 1. - min(.3, (.6 + d * .004) / d); gl_PointSize = c; gl_Position = projectionMatrix * mv; if (max(vC.r, vC.b) < .004 * uInvExp) gl_Position.z = 2. * gl_Position.w; }`,
    fragmentShader: `varying vec3 vC; void main(){ float r = length(gl_PointCoord - .5) * 2.; float k = smoothstep(1., 0., r); gl_FragColor = vec4(vC * (k * k + step(r, .35) * .6), 1.); }` });
  const p = new THREE.Points(g, m); p.renderOrder = 55; return p;
}

const rank = (p) => (p.crest ? 0 : p.kind === 'town' ? 1 : p.kind === 'landmark' ? 2 : 3);

export class Scenery {
  constructor(scene, world, atmo) { Object.assign(this, { scene, world, atmo, lampTiles: new Map(), lampOn: { value: 0 }, rwyOn: { value: 1 }, labels: new THREE.Scene() }); // labels are drawn last, at full resolution
    this.airports(world.airports); this.bridges(world.roads.filter((r) => r.bridge && r.p.length >= 4)); }

  airports(list) {
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 128; const g = cv.getContext('2d');
    g.fillStyle = '#fff'; g.font = 'bold 118px Arial Narrow, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
    [...'0123456789LRC'].forEach((ch, i) => g.fillText(ch, 32 + i * 64, 68, 58)); g.fillRect(900, 20, 100, 90);
    const atlas = new THREE.CanvasTexture(cv); atlas.anisotropy = 8;
    const A = { pos: [], uv: [] }, Mk = { pos: [], uv: [] }, lp = [], lc = []; this.papi = [];
    for (const ap of list) for (const r of ap.runways) {
      const dx = r.x2 - r.x1, dz = r.z2 - r.z1, L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, w = r.w || 30, y = r.elev, h = w / 2;
      // s along the runway from end 1, o to the right of that direction
      const P = (s, o) => [r.x1 + ux * s - uz * o, y, r.z1 + uz * s + ux * o];
      const quad = (T, s0, o0, s1, o1, uv = [0.89, 0.3, 0.96, 0.7]) => { const [a, b, c, d] = [P(s0, o0), P(s0, o1), P(s1, o1), P(s1, o0)]; if ((s1 - s0) * (o1 - o0) < 0) { T.pos.push(...a, ...c, ...b, ...a, ...d, ...c); const [u0, v0, u1, v1] = uv; T.uv.push(u0, v0, u1, v1, u1, v0, u0, v0, u0, v1, u1, v1); return; } T.pos.push(...a, ...b, ...c, ...a, ...c, ...d); const [u0, v0, u1, v1] = uv; T.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1); };
      for (let s = 0; s < L; s += 60) quad(A, s, -h - 1.5, Math.min(L, s + 60), h + 1.5);
      quad(Mk, 0, -h + 0.4, L, -h + 1.3); quad(Mk, 0, h - 1.3, L, h - 0.4);
      for (let s = 95; s < L - 110; s += 61) quad(Mk, s, -0.45, s + 36, 0.45);
      const ends = String(r.ref || '').split('/');
      [0, 1].forEach((e) => {
        const f = (a) => (e ? L - a : a), sg = e ? -1 : 1, q = (s0, o0, s1, o1, uv) => quad(Mk, f(s0), o0 * sg, f(s1), o1 * sg, uv);
        const n = Math.max(4, Math.round(w / 7.6)); for (let i = 0; i < n; i++) for (const sd of [-1, 1]) { const o = sd * (1.6 + i * ((h - 3.5) / n)); q(6, o, 6 + 36, o + sd * 1.4); }
        const [num, side] = [(ends[e] || '').replace(/\D/g, ''), (ends[e] || '').replace(/[^LRC]/g, '')], glyph = (str, s) => [...str].forEach((ch, i) => { const k = '0123456789LRC'.indexOf(ch), o = (i - str.length / 2) * 4.6 + 0.4; q(s, o, s + 14, o + 3.8, [k / 16, 0.06, (k + 1) / 16, 0.96]); });
        glyph(num, side ? 68 : 52); if (side) glyph(side, 50);
        if (L > 900) for (const sd of [-1, 1]) q(300, sd * 4.5, 345, sd * 10.5);
        for (let o = -h; o <= h + 0.1; o += w / 8) { const p = P(f(-1.5), o); lp.push(p[0], y + 0.5, p[2]); lc.push(0.1, 1, 0.35); const p2 = P(f(-3), o); lp.push(p2[0], y + 0.5, p2[2]); lc.push(0.9, 0.05, 0.03); }
        // PAPI, left of the approach at the aiming point: four boxes 2.5 to 3.5 degrees
        this.papi.push({ p: [0, 1, 2, 3].map((i) => P(f(300), -sg * (h + 15 + i * 9))), dir: [ux * sg, uz * sg] });
        // Approach lights
        for (let s = 30; s < 420; s += 30) for (const o of [-1.5, 0, 1.5]) { const p = P(f(-s), o); lp.push(p[0], Math.max(y, this.world.hf.at(p[0], p[2])) + 1.2, p[2]); lc.push(1, 0.95, 0.85); }
      });
      for (let s = 0; s <= L; s += 60) for (const o of [-h - 2, h + 2]) { const p = P(s, o); lp.push(p[0], y + 0.5, p[2]); const am = s > L - 600 || s < 600; lc.push(1, am ? 0.8 : 0.95, am ? 0.5 : 0.85); }
    }
    const mesh = (T, mat) => { const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.Float32BufferAttribute(T.pos, 3)); b.setAttribute('uv', new THREE.Float32BufferAttribute(T.uv, 2)); b.setAttribute('normal', new THREE.Float32BufferAttribute(T.pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); const m = new THREE.Mesh(b, mat); m.receiveShadow = true; this.scene.add(m); return m; };
    const asphalt = new THREE.MeshLambertMaterial(), paint = new THREE.MeshLambertMaterial({ map: atlas, transparent: true, depthWrite: false });
    patch(asphalt, { bias: [0.03, 0.0025], color: 'float rn = texture(uNoise, vec3(vW.xz / 41., .2)).r, rf = texture(uNoise, vec3(vW.xz / 2.7, .5)).g; diffuseColor.rgb = vec3(.085, .085, .088) * (.7 + .35 * rn + .35 * rf);' });
    patch(paint, { bias: [0.05, 0.0035], color: 'diffuseColor.rgb = vec3(.62) * (.8 + .3 * texture(uNoise, vec3(vW.xz / 3.7, .5)).g); ' });
    mesh(A, asphalt).renderOrder = 2; mesh(Mk, paint).renderOrder = 3;
    this.rwyLights = lightPoints(lp, lc, 0.9, this.rwyOn); this.scene.add(this.rwyLights);
    this.papiPts = lightPoints(this.papi.flatMap((q) => q.p.flatMap((v) => [v[0], v[1] + 0.8, v[2]])), new Array(this.papi.length * 12).fill(1), 1.6, { value: 1.4 }); this.scene.add(this.papiPts);
  }

  // Road bridges: a deck between the two approaches, with side beams, parapets and piers. The terrain itself is bare earth.
  bridges(list) {
    const pos = [], nor = [], idx = [], col = [], hf = this.world.hf; this.spans = [];
    const quad = (a, b, c, d, n, k) => { const i = pos.length / 3; pos.push(...a, ...b, ...c, ...d); for (let j = 0; j < 4; j++) { nor.push(...n); col.push(k, k, k); } idx.push(i, i + 1, i + 2, i, i + 2, i + 3); };
    for (const r of list) {
      const p = r.p, n = p.length / 2, s = [0]; for (let i = 1; i < n; i++) s.push(s[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1])); const L = s[n - 1]; if (L < 8) continue;
      const end = (a, b) => { const dx = p[a * 2] - p[b * 2], dz = p[a * 2 + 1] - p[b * 2 + 1], l = Math.hypot(dx, dz) || 1; let m = -1e9; for (const e of [0, 10, 22]) m = Math.max(m, hf.at(p[a * 2] + (dx / l) * e, p[a * 2 + 1] + (dz / l) * e)); return m + 0.25; };
      const y0 = end(0, 1), y1 = end(n - 1, n - 2), h = r.w / 2 + 0.6; r.y = s.map((v) => y0 + (y1 - y0) * (v / L) + Math.min(1, L / 160) * Math.sin((v / L) * Math.PI));
      const E = []; for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = p[b * 2] - p[a * 2], dz = p[b * 2 + 1] - p[a * 2 + 1], l = Math.hypot(dx, dz) || 1; E.push([-dz / l, dx / l]); }
      for (let i = 1; i < n; i++) {
        const P = (k, o, d) => [p[k * 2] + E[k][0] * o, r.y[k] + d, p[k * 2 + 1] + E[k][1] * o], a = i - 1, b = i, nx = E[b][0], nz = E[b][1];
        quad(P(a, -h, 0), P(a, h, 0), P(b, h, 0), P(b, -h, 0), [0, 1, 0], 0.13);
        for (const q of [-1, 1]) { const f = (o, u, v, w, x) => (q > 0 ? quad(P(a, o, u), P(a, o, v), P(b, o, v), P(b, o, u), [nx * w, 0, nz * w], x) : quad(P(b, o, u), P(b, o, v), P(a, o, v), P(a, o, u), [nx * w, 0, nz * w], x)); f(q * h, 0.9, -1.4, q, 0.42); f(q * (h - 0.3), -0.05, 0.9, -q, 0.5); const [A, B] = q > 0 ? [h - 0.3, h] : [-h, -h + 0.3]; quad(P(a, A, 0.9), P(a, B, 0.9), P(b, B, 0.9), P(b, A, 0.9), [0, 1, 0], 0.5); }
        this.spans.push([p[a * 2], p[a * 2 + 1], p[b * 2], p[b * 2 + 1], r.y[a], r.y[b], h]);
      }
      for (let k = 1, m = Math.floor(L / 32); k < m; k++) { const v = (L * k) / m; let i = 1; while (s[i] < v) i++; const t = (v - s[i - 1]) / (s[i] - s[i - 1]), x = p[i * 2 - 2] + (p[i * 2] - p[i * 2 - 2]) * t, z = p[i * 2 - 1] + (p[i * 2 + 1] - p[i * 2 - 1]) * t, y = r.y[i - 1] + (r.y[i] - r.y[i - 1]) * t, g = hf.at(x, z) - 2; if (y - g < 5) continue;
        const [ex, ez] = E[i], C = [[-0.8, -0.8], [0.8, -0.8], [0.8, 0.8], [-0.8, 0.8]].map(([o, w]) => { const O = (o / 0.8) * h * 0.72; return [x + ex * O + ez * w, z + ez * O - ex * w]; }); for (let j = 0; j < 4; j++) { const a = C[j], b = C[(j + 1) % 4], nx = b[1] - a[1], nz = a[0] - b[0], l = Math.hypot(nx, nz), sg = (a[0] + b[0] - 2 * x) * nx + (a[1] + b[1] - 2 * z) * nz > 0 ? 1 : -1, A = [a[0], g, a[1]], B = [b[0], g, b[1]], T = [b[0], y - 1, b[1]], S = [a[0], y - 1, a[1]]; sg > 0 ? quad(B, A, S, T, [(nx / l) * sg, 0, (nz / l) * sg], 0.4) : quad(A, B, T, S, [(nx / l) * sg, 0, (nz / l) * sg], 0.4); } }
    }
    if (!pos.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    const m = patch(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), { fragHead: 'uniform sampler2D uGlow;', uniforms: { uGlow: this.world.glow }, end: 'gl_FragColor.rgb += diffuseColor.rgb * texture2D(uGlow, vW.xz / 32000. + .5).r * vec3(1., .67, .36) * uNight * .35;' }); this.deck = new THREE.Mesh(g, m); this.deck.receiveShadow = this.deck.castShadow = true; this.scene.add(this.deck);
  }
  hitsBridge(x, y, z) { return (this.spans || []).some(([ax, az, bx, bz, ya, yb, h]) => { const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz, t = ((x - ax) * dx + (z - az) * dz) / L2; if (t < 0 || t > 1) return false; const y0 = ya + (yb - ya) * t; return y < y0 + 1.2 && y > y0 - 2.4 && Math.hypot(x - ax - dx * t, z - az - dz * t) < h + 1; }); }

  lampTile(k) { // street lamps for one 2 km tile, built the first time it is needed after dark
    if (!this.lampSrc) {
      this.lampSrc = new Map();
      for (const r of this.world.roads) {
        const rank = roadRank(r), gap = [62, 46, 52][rank], w = (r.w || 8) / 2 + 1; let next = 20, side = 1, acc = 0;
        for (let i = 2; i < r.p.length; i += 2) {
          const ax = r.p[i - 2], az = r.p[i - 1], dx = r.p[i] - ax, dz = r.p[i + 1] - az, l = Math.hypot(dx, dz) || 1;
          while (next < acc + l) { const t = (next - acc) / l, x = ax + dx * t - (dz / l) * w * side, z = az + dz * t + (dx / l) * w * side, c = Math.floor((z + HALF) / 2000) * 16 + Math.floor((x + HALF) / 2000); if (!this.lampSrc.has(c)) this.lampSrc.set(c, []); this.lampSrc.get(c).push(x, z, rank); next += gap; side = -side; }
          acc += l;
        }
      }
    }
    const s = this.lampSrc.get(k); if (!s) return null; const pos = [], col = [];
    for (let i = 0; i < s.length; i += 3) { const v = Math.abs(Math.sin(s[i] * 3.1 + s[i + 1])) , b = 0.55 + v * 0.35 + s[i + 2] * 0.1; pos.push(s[i], this.world.hf.at(s[i], s[i + 1]) + 8, s[i + 1]); v > 0.45 ? col.push(b, b * 0.62, b * 0.27) : col.push(b, b * 0.88, b * 0.7); }
    const p = lightPoints(pos, col.map((v) => v * 2.2), 2.8, this.lampOn); this.scene.add(p); return p;
  }

  initTraffic(n) {
    if (this.cars) { this.scene.remove(this.cars, this.carLights); this.cars.dispose(); this.carLights.geometry.dispose(); }
    this.nCars = n; this.car = []; if (!n) { this.cars = null; return; }
    this.major ||= this.world.roads.filter((r) => roadRank(r) > 0 && r.p.length >= 4 && !r.tunnel);
    const g = this.carGeo ||= (() => { const pos = [], nor = [], c = [], box = (sx, sy, sz, y, z, k) => { const b = new THREE.BoxGeometry(sx, sy, sz).toNonIndexed(); b.translate(0, y, z); pos.push(...b.attributes.position.array); nor.push(...b.attributes.normal.array); for (let i = 0; i < 36; i++) c.push(k, k, k); }; box(1.8, 0.75, 4.5, 0.65, 0, 1); box(1.55, 0.55, 2.4, 1.28, 0.25, 0.12); const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); o.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); return o; })();
    this.carMat ||= patch(new THREE.MeshLambertMaterial({ vertexColors: true }), { bias: [0.2, 0.002] });
    this.cars = new THREE.InstancedMesh(g, this.carMat, n); this.cars.frustumCulled = false; this.cars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const pal = [0xe8e8e8, 0x202226, 0x8a8f96, 0x5a5f66, 0x7a1614, 0x1f3a68, 0xc9c4b8, 0x2e3b33], col = new THREE.Color(); for (let i = 0; i < n; i++) { this.cars.setColorAt(i, col.set(pal[(i * 7) % 8])); this.car.push({ r: null }); }
    this.carLights = lightPoints(new Array(n * 6).fill(0), new Array(n * 2).fill(0).flatMap((_, i) => (i % 2 ? [0.7, 0.03, 0.02] : [1, 0.95, 0.8])), 1.1, this.lampOn); this.carLights.frustumCulled = false; this.scene.add(this.cars, this.carLights);
    this.cands = []; this.candT = -9;
  }
  traffic(dt, eye, now) {
    if (!this.cars) return;
    const R = 2200, vis = eye.y < 2200; this.cars.visible = vis; this.carLights.visible = vis && this.lampOn.value > 0.02; if (!vis) return;
    if (now - this.candT > 2) { this.candT = now; this.cands.length = 0; for (const r of this.major) for (let i = 0; i < r.p.length - 2; i += 2) { const d = Math.hypot(r.p[i] - eye.x, r.p[i + 1] - eye.z); if (d < R) this.cands.push(r, i); } }
    const m = this.cars.instanceMatrix.array, lp = this.carLights.geometry.attributes.position.array, hf = this.world.hf;
    for (let i = 0; i < this.nCars; i++) {
      const c = this.car[i];
      if (!c.r || Math.hypot(c.x - eye.x, c.z - eye.z) > R + 500) {
        if (!this.cands.length) { m.fill(0, i * 16, i * 16 + 16); lp.fill(-1e5, i * 6, i * 6 + 6); c.r = null; continue; }
        const k = Math.floor(Math.random() * (this.cands.length / 2)) * 2; c.r = this.cands[k]; c.i = this.cands[k + 1]; c.t = 0; c.d = c.r.oneway || Math.random() < 0.5 ? 1 : -1; c.o = c.r.oneway ? (Math.floor(Math.random() * 3) - 1) * 0.28 * c.r.w : Math.max(1.8, c.r.w * 0.24); c.v = (roadRank(c.r) === 2 ? 24 : 13) * (0.8 + Math.random() * 0.35);
      }
      const p = c.r.p; let ax, az, bx, bz, l, guard = 0;
      for (;;) { ax = p[c.i]; az = p[c.i + 1]; bx = p[c.i + 2]; bz = p[c.i + 3]; l = Math.hypot(bx - ax, bz - az) || 0.1; if (!guard) c.t += c.v * dt; if (c.t < l || guard++ > 20) break; c.t -= l; c.i += c.d * 2; if (c.i < 0 || c.i > p.length - 4) { if (c.r.oneway) { c.r = null; break; } c.d = -c.d; c.i = clamp(c.i, 0, p.length - 4); } }
      if (!c.r) { m.fill(0, i * 16, i * 16 + 16); lp.fill(-1e5, i * 6, i * 6 + 6); continue; }
      const f = (c.d > 0 ? c.t : l - c.t) / l, dx = ((bx - ax) / l) * c.d, dz = ((bz - az) / l) * c.d, o = c.o;
      c.x = ax + (bx - ax) * f - dz * o; c.z = az + (bz - az) * f + dx * o; const y = c.r.y ? c.r.y[c.i / 2] + (c.r.y[c.i / 2 + 1] - c.r.y[c.i / 2]) * f + 0.05 : hf.at(c.x, c.z) + 0.05;
      m.set([-dz, 0, dx, 0, 0, 1, 0, 0, -dx, 0, -dz, 0, c.x, y, c.z, 1], i * 16);
      lp.set([c.x + dx * 2.3, y + 0.7, c.z + dz * 2.3, c.x - dx * 2.3, y + 0.8, c.z - dz * 2.3], i * 6);
    }
    this.cars.instanceMatrix.needsUpdate = true; this.carLights.geometry.attributes.position.needsUpdate = true;
  }

  places(list) {
    const seen = new Set();
    for (const p of [...list].sort((a, b) => rank(a) - rank(b))) {
      if (seen.has(p.name)) continue; seen.add(p.name); // a town and its station often share a name
      const falls = /falls/i.test(p.name), town = /city|town|borough|village/.test(p.kind || '');
      const cv = document.createElement('canvas'), g = cv.getContext('2d'), fs = town ? 44 : 32; g.font = `600 ${fs}px "Segoe UI", sans-serif`; const w = Math.ceil(g.measureText(p.name).width) + 28; cv.width = w; cv.height = 60;
      g.font = `600 ${fs}px "Segoe UI", sans-serif`; g.textBaseline = 'middle'; g.textAlign = 'center'; g.shadowColor = '#000c'; g.shadowBlur = 8; g.fillStyle = falls ? '#a8e4ff' : town ? '#fff' : '#ffe9b8'; g.fillText(p.name, w / 2, 30); g.fillText(p.name, w / 2, 30);
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, sizeAttenuation: false, depthWrite: false, toneMapped: false })), k = 0.00048;
      s.scale.set(w * k, 60 * k, 1); s.position.set(p.x, this.world.hf.at(p.x, p.z) + (town ? 260 : 110), p.z); s.renderOrder = 80; s.userData = { r: town ? 11000 : 3800, w: w * k, h: 60 * k }; this.labels.add(s);
    }
  }

  update(dt, now, cam, vis) {
    const eye = cam.position;
    const n = U.uNight.value; this.lampOn.value = n; this.rwyOn.value = Math.max(n, vis < 9000 ? 0.7 : 0.12);
    if (n > 0.02 && now - (this.lampT || -9) > 0.4) { this.lampT = now; let made = 0; for (const t of this.world.tiles) { const k = t.r * 16 + t.c, want = t.d < 14000; if (want && !this.lampTiles.has(k) && made < 12) { made++; this.lampTiles.set(k, this.lampTile(k)); } const p = this.lampTiles.get(k); if (p) p.visible = want; } }
    else if (n <= 0.02) for (const p of this.lampTiles.values()) if (p) p.visible = false;
    if (now - (this.papiT || -9) > 0.2) { this.papiT = now; const c = this.papiPts.geometry.attributes.color.array; this.papi.forEach((q, k) => { const p = q.p[0], ahead = (p[0] - eye.x) * q.dir[0] + (p[2] - eye.z) * q.dir[1], ang = Math.atan2(eye.y - p[1], Math.hypot(eye.x - p[0], eye.z - p[2])) * 57.3; for (let i = 0; i < 4; i++) c.set(ahead < 0 ? [0, 0, 0] : ang > 2.5 + i / 3 ? [1, 1, 1] : [1, 0.04, 0.02], (k * 4 + i) * 3); }); this.papiPts.geometry.attributes.color.needsUpdate = true; }
    if (this.labels.visible) { // keep the most important label where several would overlap
      const used = [], v = new THREE.Vector3(), t = Math.tan((cam.fov * Math.PI) / 360), z = t / 0.577; // z keeps labels the same size on screen when the camera zooms
      for (const s of this.labels.children) {
        const d = Math.hypot(s.position.x - eye.x, s.position.z - eye.z), r = s.userData.r; let o = clamp((r - d) / (r * 0.2), 0, 1) * clamp(d / 500, 0, 1);
        if (o > 0.01) { v.copy(s.position).project(cam); if (v.z > 1 || Math.abs(v.x) > 1.3 || Math.abs(v.y) > 1.2) o = 0; else { const x = v.x * cam.aspect * t, y = v.y * t, h = (s.userData.w * z) / 2; if (used.some((u) => Math.abs(u[0] - x) < u[2] + h + 0.01 * z && Math.abs(u[1] - y) < 0.036 * z)) o = 0; else used.push([x, y, h]); } }
        const m = s.material; m.opacity += (o - m.opacity) * Math.min(1, dt * 8); s.visible = m.opacity > 0.02; s.scale.set(s.userData.w * z, s.userData.h * z, 1);
      }
    }
    this.traffic(dt, eye, now);
  }
}
