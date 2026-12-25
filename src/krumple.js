// Krumple, an original holiday grump: squat, plum-blue and shaggy, with ram horns, a walrus moustache, a mustard scarf,
// a patched waistcoat and a lantern. Built from code. Local axes: +z forward, +y up, metres.
import * as THREE from '../vendor/three.module.js';
import { patch } from './sky.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), rgb = (h) => new THREE.Color(h), { sin, cos, PI, max, min, abs, exp } = Math;
const mixv = (a, b, t) => a + (b - a) * t, ss = (a, b, v) => { const t = min(1, max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp01 = (v) => min(1, max(0, v));
const PLUM = rgb(0x6d5482), DEEP = rgb(0x3d2c50), FROST = rgb(0xb4b0d2), CREAM = rgb(0xe8d2a8);
export const SHELLS = { low: 9, medium: 15, high: 24 };

const wind = { value: V(0, 0, 0) }; // sway of the fur tips, in metres, world axes
function furMaterial(density) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true }), u = { uWind: wind, uDen: { value: density }, uShells: { value: 1 } };
  patch(m, { uniforms: u, fragHead: 'varying float vS; varying vec3 vP0; uniform float uDen; float hs(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }',
    color: `{ vec3 q = vP0 * uDen + sin(vP0.yzx * 23.) * .35, id = floor(q), f = fract(q) - .5; float h = hs(id), clump = texture(uNoise, vP0 * 1.9).g;
      float tall = .35 + .65 * h; if (vS > 0. && (vS > tall || length(f) > .72 * (1. - .6 * vS / tall))) discard;
      diffuseColor.rgb *= mix(.30, 1.22, pow(vS, .8)) * (.72 + .5 * clump) * (.85 + .3 * hs(id + 9.)); }`,
    end: 'gl_FragColor.rgb += diffuseColor.rgb * uSunCol * max(uSunDir.y, 0.) * pow(vS, 3.) * pow(1. - abs(dot(normalize(vNormal), normalize(vViewPosition))), 3.) * .22;' });
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (s) => { base(s); Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aLen; attribute vec3 aComb; uniform float uShells; uniform vec3 uWind; varying float vS; varying vec3 vP0;')
      .replace('#include <begin_vertex>', 'vec3 transformed = position; vS = float(gl_InstanceID) / uShells; vP0 = position; transformed += (normal * vS + aComb * vS * vS + (transpose(mat3(modelMatrix)) * uWind) * vS * vS) * aLen;'); };
  return m;
}
// Fur over a geometry. style(p, n) returns [colour, length, comb direction]
const furMeshes = [];
function fur(geo, style, density = 95) {
  const p = geo.attributes.position, n = geo.attributes.normal, c = [], l = [], k = [];
  for (let i = 0; i < p.count; i++) { const [col, len, cb = V(0, -0.8, 0)] = style(V(p.getX(i), p.getY(i), p.getZ(i)), V(n.getX(i), n.getY(i), n.getZ(i))); c.push(col.r, col.g, col.b); l.push(len); k.push(cb.x, cb.y, cb.z); }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); geo.setAttribute('aLen', new THREE.Float32BufferAttribute(l, 1)); geo.setAttribute('aComb', new THREE.Float32BufferAttribute(k, 3));
  const mat = furMaterial(density), m = new THREE.InstancedMesh(geo, mat, 24), I = new THREE.Matrix4(); for (let i = 0; i < 24; i++) m.setMatrixAt(i, I); m.frustumCulled = false; furMeshes.push(m); return m;
}
const solid = (o, extra = {}) => patch(new THREE.MeshStandardMaterial({ roughness: 0.8, envMapIntensity: 0.6, ...o }), extra);
function part(parent, geo, mat, pos = [0, 0, 0], rot = [0, 0, 0], sc = [1, 1, 1]) { const m = new THREE.Mesh(geo, mat); m.position.set(...pos); m.rotation.set(...rot); m.scale.set(...sc); m.castShadow = m.receiveShadow = true; parent.add(m); return m; }
const joint = (parent, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };
const ball = (r, w = 32, h = 24) => new THREE.SphereGeometry(r, w, h);
const lathe = (pts, seg = 48, a = 0, b = 2 * PI) => new THREE.LatheGeometry(new THREE.SplineCurve(pts.map(([r, y]) => new THREE.Vector2(r, y))).getPoints(36), seg, a, b);
const limb = (r0, r1, len) => { const g = new THREE.CapsuleGeometry(1, 2, 8, 24, 6), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i), t = (y + 2) / 4, r = mixv(r1, r0, t); p.setXYZ(i, p.getX(i) * r, (t - 1) * len, p.getZ(i) * r); } g.computeVertexNormals(); return g; };
function canvas(w, h, draw, repeat) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); } return t; }
const knit = (a, b, repeat) => canvas(256, 256, (g) => { g.fillStyle = a; g.fillRect(0, 0, 256, 256); for (let y = -16; y < 272; y += 16) for (let x = 0; x < 256; x += 16) { g.strokeStyle = b; g.lineWidth = 2.5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 8, y + 12); g.lineTo(x + 16, y); g.stroke(); g.strokeStyle = '#ffffff30'; g.lineWidth = 2; g.beginPath(); g.moveTo(x + 3, y - 2); g.lineTo(x + 8, y + 6); g.stroke(); } }, repeat);
const tweed = () => canvas(1024, 512, (g, w, h) => {
  g.fillStyle = '#6b3f33'; g.fillRect(0, 0, w, h); let s = 5; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 26000; i++) { g.fillStyle = ['#7f5040', '#573026', '#8b6148', '#4a2a24'][i & 3]; g.fillRect(r() * w, r() * h, 4, 1.6); }
  g.strokeStyle = '#c9965a55'; g.lineWidth = 3; for (let x = 0; x < w; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } for (let y = 0; y < h; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  for (const [x, y, c, a] of [[190, 250, '#39706b', 0.15], [760, 330, '#c08a3a', -0.2], [560, 120, '#7c8aa8', 0.1]]) { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = c; g.fillRect(-46, -42, 92, 84); g.fillStyle = '#ffffff22'; for (let i = -40; i < 44; i += 12) g.fillRect(-46, i, 92, 4); g.strokeStyle = '#f0e0bd'; g.lineWidth = 4; g.setLineDash([11, 8]); g.strokeRect(-41, -37, 82, 74); g.restore(); }
});

export class Krumple {
  constructor() {
    const root = (this.root = new THREE.Group()), J = (this.j = {}); this.phase = 0; this.t = 0; this.blinkAt = 2; this.gaze = V(0, 0, 0); this.emote = null; this.tail = [];
    this.leather = solid({ color: 0x3a2418, roughness: 0.55 }); const horn = solid({ vertexColors: true, roughness: 0.45 }), brass = solid({ color: 0xb98a3c, metalness: 0.85, roughness: 0.32 }), sole = solid({ color: 0x17110e, roughness: 0.95 });
    const hips = (J.hips = joint(root, 0, 0.66, 0)), spine = (J.spine = joint(hips, 0, 0.08, 0));

    // Pear-shaped body; the fur is clipped short under the waistcoat
    const shape = [[0.02, -0.27], [0.27, -0.24], [0.43, -0.1], [0.485, 0.08], [0.46, 0.27], [0.37, 0.46], [0.27, 0.6], [0.17, 0.7], [0.02, 0.74]];
    const bodyGeo = lathe(shape, 64); bodyGeo.scale(1, 1, 0.88);
    spine.add(fur(bodyGeo, (p) => { const belly = ss(0.1, 0.36, p.z) * ss(0.36, 0.16, abs(p.x)), vest = ss(-0.12, -0.05, p.y) * ss(0.58, 0.52, p.y) * (1 - belly); return [DEEP.clone().lerp(PLUM, ss(-0.25, 0.4, p.y)).lerp(CREAM, belly * 0.85), mixv(mixv(0.085, 0.05, belly), 0.012, vest), V(p.x * 0.4, -0.9, 0.1)]; }, 62));
    // Waistcoat, open at the front, with lapels, buttons, pockets and a watch chain
    const cloth = solid({ map: tweed(), side: THREE.DoubleSide, roughness: 0.95 }), gap = 0.42, vestShape = shape.slice(2, 8).map(([r, y]) => [r + 0.035, y]); vestShape[0][1] = -0.13; vestShape[5] = [0.25, 0.63];
    const vest = lathe(vestShape, 60, gap, 2 * PI - gap * 2); vest.scale(1, 1, 0.89); part(spine, vest, cloth);
    const edge = (s) => new THREE.CatmullRomCurve3(vestShape.map(([r, y]) => V(sin(gap) * (r + 0.004) * s, y, cos(gap) * (r + 0.004) * 0.89))), trim = solid({ color: 0x2f1b17, roughness: 0.9 });
    for (const s of [-1, 1]) {
      part(spine, new THREE.TubeGeometry(edge(s), 30, 0.014, 6), trim);
      for (let i = 0; i < 4; i++) { const a = edge(s).getPoint(0.12 + i * 0.2); part(spine, new THREE.CylinderGeometry(0.021, 0.021, 0.012, 16), i === 2 && s < 0 ? solid({ color: 0x39706b }) : brass, [a.x + s * 0.035, a.y, a.z - 0.005], [PI / 2, 0, -s * 0.45]); }
      part(spine, new THREE.BoxGeometry(0.16, 0.022, 0.014), trim, [s * 0.36, 0.06, 0.315], [0.02, s * 0.85, 0]);
      const lapel = new THREE.Shape([[0, 0], [0.11, 0.06], [0.08, 0.13], [0.03, 0.27], [0, 0.25]].map(([x, y]) => new THREE.Vector2(x * s, y))); part(spine, new THREE.ExtrudeGeometry(lapel, { depth: 0.012, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2 }), trim, [s * 0.155, 0.31, 0.36], [-0.42, s * 0.42, 0]);
    }
    for (let i = 0; i < 12; i++) { const t = i / 11, a = -0.44 + t * 0.62; part(spine, new THREE.TorusGeometry(0.011, 0.0035, 6, 10), brass, [sin(a) * 0.53, 0.07 - sin(t * PI) * 0.055, cos(a) * 0.47], [i % 2 ? PI / 2 : 0, a, 0]); }
    const widthAt = (y) => { let i = 1; while (i < shape.length - 1 && shape[i][1] < y) i++; const [r0, y0] = shape[i - 1], [r1, y1] = shape[i]; return mixv(r0, r1, clamp01((y - y0) / (y1 - y0))); }; // the strap follows the body from right hip to left shoulder
    part(spine, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 28 }, (_, i) => { const a = (i / 28) * 2 * PI, y = 0.23 + 0.31 * sin(a), r = widthAt(y) + 0.055; return V(sin(a) * r, y, cos(a) * r * 0.89); }), true), 90, 0.02, 7, true), this.leather);
    const bag = (J.bag = joint(spine, -0.47, -0.08, -0.12)); part(bag, new THREE.BoxGeometry(0.13, 0.24, 0.3, 2, 2, 2), this.leather); part(bag, new THREE.BoxGeometry(0.02, 0.15, 0.31), solid({ color: 0x4d3020, roughness: 0.6 }), [-0.073, 0.05, 0]); part(bag, new THREE.BoxGeometry(0.012, 0.045, 0.04), brass, [-0.088, -0.015, 0]);
    part(bag, new THREE.CylinderGeometry(0.06, 0.06, 0.34, 20), solid({ map: knit('#7c8aa8', '#55627e', [4, 4]) }), [0, 0.18, 0], [PI / 2, 0, 0]); for (const z of [-0.1, 0.1]) part(bag, new THREE.TorusGeometry(0.063, 0.008, 6, 20), this.leather, [0, 0.18, z]);
    J.tail = joint(spine, 0, -0.16, -0.38); const tg = ball(0.12); tg.scale(0.85, 0.8, 1.2); J.tail.add(fur(tg, (p) => [PLUM.clone().lerp(FROST, ss(0, -0.14, p.z)), 0.11, V(0, 0.2, -0.8)], 75));

    // Head: broad and low, carried forward
    const head = (J.head = joint(spine, 0, 0.7, 0.07)), hg = ball(0.285, 48, 36); hg.scale(1.1, 0.93, 0.98);
    head.add(fur(hg, (p, n) => { const face = ss(0.08, 0.23, p.z) * ss(0.23, 0.12, abs(p.x)) * ss(0.17, 0.08, p.y + 0.0), cheek = ss(0.18, 0.3, abs(p.x)) * ss(0.08, -0.12, p.y); return [PLUM.clone().lerp(FROST, cheek * 0.75 + ss(0.18, 0.28, p.y) * 0.4).lerp(rgb(0x8d86b8), face * 0.8), mixv(0.075 + cheek * 0.045, 0.008, face), V(n.x * 0.5, p.y > 0.16 ? 0.3 : -0.9, p.y > 0.16 ? -0.6 : -0.2)]; }, 66)); head.children[0].position.y = 0.13;
    const skin = solid({ color: 0x7d76a8, roughness: 0.7 }), nose = solid({ color: 0x7a2740, roughness: 0.35 }), dark = solid({ color: 0x160e18, roughness: 0.6 });
    const ng = ball(0.075, 28, 20); { const p = ng.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setXYZ(i, p.getX(i) * (1.25 - y * 3.2), y * 0.92 - (abs(p.getX(i)) > 0.05 ? 0.006 : 0), p.getZ(i) * 1.05); } ng.computeVertexNormals(); }
    J.nose = part(head, ng, nose, [0, 0.105, 0.325]); for (const s of [-1, 1]) part(J.nose, ball(0.019, 12, 8), dark, [s * 0.042, -0.035, 0.058], [0, 0, 0], [1.2, 0.8, 0.7]);
    J.mouth = part(head, ball(0.075, 20, 12), dark, [0, -0.025, 0.262], [0, 0, 0], [1.2, 0.25, 0.5]); const tooth = solid({ color: 0xe8dcc0, roughness: 0.3 }); for (const s of [-1, 1]) part(head, new THREE.ConeGeometry(0.018, 0.055, 12), tooth, [s * 0.062, -0.028, 0.3], [0.1, 0, s * 0.1]); // blunt under-tusks
    J.eyes = []; J.lids = []; J.brows = [];
    const iris = solid({ map: canvas(256, 128, (g) => { g.fillStyle = '#f3ede2'; g.fillRect(0, 0, 256, 128); const c = g.createRadialGradient(64, 64, 4, 64, 64, 25); c.addColorStop(0, '#0a0a10'); c.addColorStop(0.42, '#0a0a10'); c.addColorStop(0.46, '#7fd0d6'); c.addColorStop(0.85, '#2a7f92'); c.addColorStop(1, '#123743'); g.save(); g.translate(64, 64); g.scale(0.75, 1); g.translate(-64, -64); g.fillStyle = c; g.beginPath(); g.arc(64, 64, 25, 0, 7); g.fill(); g.strokeStyle = '#c9f2f055'; for (let i = 0; i < 26; i++) { g.beginPath(); g.moveTo(64 + cos(i) * 12, 64 + sin(i) * 12); g.lineTo(64 + cos(i) * 21, 64 + sin(i) * 21); g.stroke(); } g.restore(); }), roughness: 0.08, envMapIntensity: 1 });
    for (const s of [-1, 1]) {
      const e = joint(head, s * 0.093, 0.2, 0.235); const eye = part(e, ball(0.052, 28, 20), iris); eye.castShadow = false; eye.userData.s = s; J.eyes.push(eye);
      const lid = part(e, new THREE.SphereGeometry(0.057, 24, 12, 0, 2 * PI, 0, PI / 2), skin, [0, 0, 0], [-0.3, 0, 0]); J.lids.push(lid); part(e, new THREE.SphereGeometry(0.056, 24, 10, 0, 2 * PI, 0, PI * 0.38), skin, [0, 0, 0], [PI - 0.02, 0, 0]);
      const bg = ball(0.05); bg.scale(1.65, 0.55, 0.75); const brow = joint(head, s * 0.1, 0.285, 0.275); brow.add(fur(bg, (p) => [DEEP.clone().lerp(FROST, ss(-0.03, 0.06, p.x * s) * 0.7), 0.042, V(s * 0.9, 0.3, 0.2)], 85)); J.brows.push(brow);
      // Moustache: two heavy drooping wings
      const mg = ball(0.1, 28, 20), p = mg.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i) * s, k = ss(-0.1, 0.1, x); p.setXYZ(i, (x * 1.35 + 0.095) * s, p.getY(i) * (0.72 - k * 0.38) - k * k * 0.1, p.getZ(i) * (0.62 - k * 0.3) - k * 0.075); } mg.computeVertexNormals();
      const mo = joint(head, 0, 0.035, 0.305); mo.add(fur(mg, (q) => [CREAM.clone().lerp(rgb(0xb9a78c), ss(0.1, 0.0, q.x * s) * 0.6), 0.055, V(s * 0.7, -0.8, 0.1)], 75)); (J.mo ||= []).push(mo);
      // Ears: low and floppy, notched on one side
      const eg = ball(0.09, 20, 16); eg.scale(0.42, 1.25, 0.8); eg.translate(0, -0.075, 0); const ear = joint(head, s * 0.29, 0.17, -0.02); ear.add(fur(eg, (q) => [PLUM.clone().lerp(DEEP, ss(-0.05, -0.18, q.y)), 0.055, V(s * 0.2, -0.9, 0)], 100)); (J.ears ||= []).push(ear);
      // Ram horns: a tapering ridged tube on a flat spiral
      const N = 110, R = 14, pos = [], col = [], idx = [], c0 = rgb(0x4a3a30), c1 = rgb(0xd8c49c); let prev = null;
      const at = (t) => { const a = t * 5.1 + 0.5, r = 0.155 * (1 - t * 0.55); return V(s * (0.17 + t * 0.15 + sin(t * PI) * 0.045), 0.275 + sin(a) * r - 0.02, -0.06 - cos(a) * r + 0.1 * (1 - t) - 0.02); };
      for (let i = 0; i <= N; i++) { const t = i / N, c = at(t), T = at(min(1, t + 0.01)).sub(at(max(0, t - 0.01))).normalize(), A = V(s, 0, 0).addScaledVector(T, -T.x * s).normalize(), B = T.clone().cross(A), ridge = 1 + 0.09 * sin(i * 1.05) * (1 - t * 0.6), r = 0.064 * Math.pow(1 - t, 0.62) * ridge + 0.004; for (let k = 0; k <= R; k++) { const a = (k / R) * 2 * PI, q = c.clone().addScaledVector(A, cos(a) * r * 0.85).addScaledVector(B, sin(a) * r); pos.push(q.x, q.y, q.z); const m = c0.clone().lerp(c1, 0.25 + t * 0.6 + sin(i * 1.05) * 0.16); col.push(m.r, m.g, m.b); } if (i) for (let k = 0; k < R; k++) { const a = (i - 1) * (R + 1) + k, b = a + R + 1; s > 0 ? idx.push(a, a + 1, b, b, a + 1, b + 1) : idx.push(a, b, a + 1, b, b + 1, a + 1); } prev = c; }
      const h = new THREE.BufferGeometry(); h.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); h.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); h.setIndex(idx); h.computeVertexNormals(); horn.side = THREE.DoubleSide; part(head, h, horn);
    }
    part(head, new THREE.TorusGeometry(0.052, 0.009, 8, 20), brass, [0.302, 0.245, -0.03], [0, PI / 2, 0]); // ring on the left horn
    const cr = ball(0.1, 20, 14); cr.scale(0.9, 0.7, 1.3); const crest = joint(head, 0, 0.375, 0.02); crest.add(fur(cr, () => [FROST.clone().lerp(PLUM, 0.35), 0.1, V(0.15, 0.45, -0.7)], 62)); J.crest = crest;

    // Scarf: two uneven wraps and two swinging tails with fringes
    const wool = solid({ map: knit('#c9962c', '#94691a', [26, 4]), roughness: 1 }), wool2 = solid({ map: knit('#c9962c', '#94691a', [3, 2]), roughness: 1, side: THREE.DoubleSide });
    for (const [y, r, t, a] of [[0.6, 0.245, 0.068, 0.1], [0.675, 0.215, 0.06, -0.14]]) { const g = new THREE.TorusGeometry(r, t, 14, 56), p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * 0.9 + sin(Math.atan2(p.getY(i), p.getX(i)) * 5) * 0.01); g.computeVertexNormals(); part(spine, g, wool, [0, y, 0.03], [PI / 2 + a, a * 0.6, 0]); }
    part(spine, ball(0.07, 20, 14), wool, [0.13, 0.56, 0.27], [0, 0, 0.3], [1, 1.1, 0.8]);
    for (const [x, z, n, len] of [[0.12, 0.31, 4, 0.115], [0.19, 0.275, 3, 0.1]]) { let par = joint(spine, x, 0.53, z); const chain = []; for (let i = 0; i < n; i++) { part(par, new THREE.BoxGeometry(0.115, len + 0.012, 0.03, 3, 3, 1), wool2, [0, -len / 2, 0]); if (i === n - 1) for (let k = 0; k < 7; k++) part(par, new THREE.CylinderGeometry(0.006, 0.004, 0.06, 5), wool2, [-0.048 + k * 0.016, -len - 0.028, 0]); chain.push(par); par = joint(par, 0, -len, 0); } this.tail.push({ chain, a: 0, v: 0, b: 0, w: 0 }); }

    // Arms: long, with three thick fingers and a thumb in fingerless gloves
    J.arm = []; J.fore = []; J.hand = []; J.fing = [[], []]; const glove = solid({ map: knit('#39706b', '#234a47', [6, 3]), roughness: 1 });
    [-1, 1].forEach((s, i) => {
      const a = joint(spine, s * 0.33, 0.45, 0.02); J.arm.push(a); a.add(fur(limb(0.115, 0.09, 0.36), (p) => [PLUM.clone().lerp(DEEP, ss(-0.05, -0.3, p.y) * 0.5), 0.085], 90));
      const f = joint(a, 0, -0.32, 0); J.fore.push(f); f.add(fur(limb(0.088, 0.088, 0.33), (p) => [PLUM.clone().lerp(FROST, ss(-0.1, -0.3, p.y) * 0.65), 0.07 + ss(-0.05, -0.25, p.y) * 0.05, V(s * 0.3, -1, 0)], 90));
      const h = joint(f, 0, -0.35, 0); J.hand.push(h); part(h, ball(0.072, 22, 16), glove, [0, -0.02, 0], [0, 0, 0], [0.72, 1, 1]); part(h, new THREE.TorusGeometry(0.052, 0.018, 8, 22), glove, [0, 0.03, 0], [PI / 2, 0, 0]);
      for (let k = 0; k < 4; k++) { const th = k === 3, g = joint(h, th ? -s * 0.03 : 0, th ? -0.015 : -0.07, th ? 0.06 : (k - 1) * 0.045); if (th) g.rotation.x = -0.75; part(g, new THREE.CapsuleGeometry(0.0235, 0.03, 5, 12), glove, [0, -0.018, 0]); const g2 = joint(g, 0, -0.048, 0); part(g2, new THREE.CapsuleGeometry(0.021, 0.028, 5, 12), skin, [0, -0.02, 0]); part(g2, ball(0.013, 10, 8), this.leather, [s * 0.012, -0.04, 0], [0, 0, 0], [0.8, 1.2, 1]); J.fing[i].push([g, g2]); }
    });
    // Lantern, held in the left hand and always hanging plumb
    const lan = (J.lantern = joint(J.hand[1], 0, -0.1, 0)), iron = solid({ color: 0x23262b, metalness: 0.7, roughness: 0.45 }); part(lan, new THREE.TorusGeometry(0.075, 0.006, 8, 28, PI), iron, [0, -0.085, 0]);
    part(lan, new THREE.ConeGeometry(0.09, 0.06, 6), iron, [0, -0.105, 0]); part(lan, new THREE.CylinderGeometry(0.08, 0.088, 0.024, 6), iron, [0, -0.295, 0]); for (let i = 0; i < 6; i++) part(lan, new THREE.CylinderGeometry(0.0055, 0.0055, 0.16, 6), iron, [cos((i * PI) / 3 + PI / 6) * 0.072, -0.21, sin((i * PI) / 3 + PI / 6) * 0.072]);
    this.glass = solid({ color: 0xffd9a0, transparent: true, opacity: 0.32, roughness: 0.1, emissive: 0xffa040, emissiveIntensity: 0.4, depthWrite: false }); const gl = part(lan, new THREE.CylinderGeometry(0.066, 0.066, 0.155, 6, 1, true), this.glass, [0, -0.21, 0]); gl.castShadow = false;
    this.flameMat = new THREE.MeshBasicMaterial({ color: 0xffb050 }); this.flame = part(lan, ball(0.02, 12, 10), this.flameMat, [0, -0.225, 0], [0, 0, 0], [0.8, 1.9, 0.8]); part(lan, new THREE.CylinderGeometry(0.022, 0.024, 0.05, 14), tooth, [0, -0.268, 0]);

    // Legs: short thighs and shins in big laced boots with turned-down wool socks
    J.leg = []; J.shin = []; J.foot = []; const boot = solid({ color: 0x4b2d1b, roughness: 0.5 }), lace = solid({ color: 0xd9c9a0 });
    for (const s of [-1, 1]) {
      const l = joint(hips, s * 0.19, -0.05, 0); J.leg.push(l); l.add(fur(limb(0.165, 0.125, 0.3), () => [DEEP.clone().lerp(PLUM, 0.35), 0.08], 85)); const k = joint(l, 0, -0.26, 0); J.shin.push(k); k.add(fur(limb(0.12, 0.1, 0.22), () => [PLUM.clone().lerp(DEEP, 0.3), 0.085, V(0, -1, 0)], 90));
      const f = joint(k, 0, -0.24, 0); J.foot.push(f); part(f, new THREE.TorusGeometry(0.098, 0.032, 10, 28), wool, [0, 0.06, 0], [PI / 2, 0, 0]); part(f, new THREE.CylinderGeometry(0.1, 0.108, 0.12, 24), boot, [0, 0, 0]);
      const bg = ball(0.12, 28, 18), p = bg.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, max(p.getY(i), -0.055)); bg.computeVertexNormals(); part(f, bg, boot, [0, -0.028, 0.09], [0, 0, 0], [1.02, 0.86, 1.5]); part(f, ball(0.1, 22, 14), solid({ color: 0x37200f, roughness: 0.35 }), [0, -0.035, 0.18], [0, 0, 0], [1.1, 0.75, 0.95]);
      const sg = new THREE.CylinderGeometry(1, 1, 0.035, 28); part(f, sg, sole, [0, -0.09, 0.075], [0, 0, 0], [0.13, 1, 0.205]); part(f, new THREE.BoxGeometry(0.17, 0.03, 0.1), sole, [0, -0.095, -0.05]);
      for (let i = 0; i < 4; i++) for (const q of [-1, 1]) part(f, new THREE.CylinderGeometry(0.006, 0.006, 0.1, 5), lace, [0, 0.045 - i * 0.026, 0.108 + i * 0.022], [0.5, 0, PI / 2 + q * 0.35]);
    }
    this.join([J.nose, J.mouth, gl, this.flame, ...J.eyes, ...J.lids]); this.setShells(15);
  }
  // One mesh per joint and material: far fewer draw calls
  join(keep) {
    this.root.traverse((g) => {
      const by = new Map(); for (const m of g.children) if (m.isMesh && !m.isInstancedMesh && !m.children.length && !keep.includes(m)) { if (!by.has(m.material)) by.set(m.material, []); by.get(m.material).push(m); }
      for (const [mat, l] of by) { if (l.length < 2) continue; const out = {}; for (const m of l) { m.updateMatrix(); const q = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix); for (const k of ['position', 'normal', 'uv', ...(mat.vertexColors ? ['color'] : [])]) { const a = q.attributes[k]; (out[k] ||= []).push(a ? a.array : new Float32Array(q.attributes.position.count * 2)); } }
        const b = new THREE.BufferGeometry(); for (const k in out) { const n = new Float32Array(out[k].reduce((s, a) => s + a.length, 0)); let o = 0; for (const a of out[k]) { n.set(a, o); o += a.length; } b.setAttribute(k, new THREE.BufferAttribute(n, k === 'uv' ? 2 : 3)); } g.remove(...l); part(g, b, mat); }
    });
  }
  setShells(n) { for (const m of furMeshes) { m.count = n; m.material.userData.n = n; } for (const m of furMeshes) if (!m.userData.hooked) { m.userData.hooked = true; m.onBeforeRender = () => { const s = m.material.userData.shader; if (s) s.uniforms.uShells.value = m.count - 1; }; const b = m.material.onBeforeCompile; m.material.onBeforeCompile = (s) => { b(s); m.material.userData.shader = s; }; } }
  play(name, sec) { this.emote = { name, t: 0, sec }; }

  // speed in m/s, air: off the ground, look: world point to glance at or null
  update(dt, { speed, turn = 0, air = false, vy = 0, night = 0, inv = 1, look = null, windVec = [0, 0, 0] }) {
    this.t += dt; const t = this.t, J = this.j, run = ss(2.2, 4.6, speed), mv = ss(0.05, 0.7, speed), stride = mixv(0.95, 1.9, run), old = this.phase; this.phase += (speed / stride) * dt * PI; const ph = this.phase; this.step = floorStep(old) !== floorStep(ph) && !air && speed > 0.3;
    const e = this.emote, k = e ? min(1, (e.t += dt) / e.sec) : 0, env = e ? ss(0, 0.12, k) * ss(1, 0.85, k) : 0; if (e && k >= 1) this.emote = null; const grump = e?.name === 'grumble' ? env : 0, wave = e?.name === 'wave' ? env : 0, angry = max(grump, run * 0.4);
    const L = (o, a, v, r = 14) => { o.rotation[a] += (v - o.rotation[a]) * min(1, dt * r); };
    const breathe = sin(t * 1.7) * 0.5 + 0.5, bob = abs(sin(ph)) * mixv(0.03, 0.075, run) * mv, stamp = grump * max(0, sin(e?.t * 13 || 0));
    J.hips.position.y = 0.66 - 0.035 * mv + bob - run * 0.03 - (air ? 0 : stamp * 0.03) + (air ? 0.03 : 0); J.hips.position.x = sin(ph) * -0.035 * mv; L(J.hips, 'z', sin(ph) * 0.075 * mv); L(J.hips, 'y', sin(ph) * 0.13 * mv);
    L(J.spine, 'x', 0.05 + mv * 0.05 + run * 0.17 + grump * 0.13 + (air ? -0.05 : 0)); L(J.spine, 'y', -sin(ph) * 0.2 * mv); L(J.spine, 'z', -sin(ph) * 0.05 * mv - turn * 0.06 * (0.4 + run)); J.spine.scale.set(1 + breathe * 0.012, 1, 1 + breathe * 0.02);
    [0, 1].forEach((i) => {
      const s = i ? 1 : -1, p = ph + (i ? PI : 0), sw = sin(p), lift = max(0, cos(p)), amp = mixv(0.5, 0.85, run) * mv;
      if (air) { L(J.leg[i], 'x', i ? -0.75 : -0.15); L(J.shin[i], 'x', i ? 1 : 0.6); L(J.foot[i], 'x', 0.3); }
      else { const st = i ? stamp * 0.7 : 0; J.leg[i].rotation.x = -sw * amp - lift * 0.35 * mv - st; J.shin[i].rotation.x = 0.06 + lift * mixv(0.75, 1.35, run) * mv + max(0, -sw) * 0.25 * mv + st * 1.3; J.foot[i].rotation.x = -(J.leg[i].rotation.x + J.shin[i].rotation.x) * 0.75 - max(0, sw) * 0.2 * mv + max(0, -sw) * 0.3 * mv; }
      J.leg[i].rotation.z = s * 0.045; J.foot[i].rotation.y = s * 0.17;
      const lant = i === 1, idle = sin(t * 1.1 + i * 2) * 0.03, swing = sw * mixv(0.5, 0.9, run) * mv * (lant ? 0.35 : 1); let ax = swing + idle, az = s * (0.27 + run * 0.12), fx = -(0.28 + run * 0.75 + max(0, -swing) * 0.4), hz = 0;
      if (lant) { ax = swing - 0.42 - night * 0.35; fx = -0.95; } if (air) { ax -= 0.5; az += s * 0.5; }
      if (!lant) { az = mixv(az, s * 2.45, wave); ax = mixv(ax, -0.25, wave); fx = mixv(fx, -0.35, wave); hz = wave * sin((e?.t || 0) * 11) * 0.5; ax = mixv(ax, -1.1 + sin((e?.t || 0) * 20) * 0.25, grump); fx = mixv(fx, -1.45, grump); }
      L(J.arm[i], 'x', ax); L(J.arm[i], 'z', az); L(J.fore[i], 'x', fx); L(J.fore[i], 'z', hz, 30); const curl = lant ? 1.15 : mixv(mixv(0.35, 1.1, run), 0.03, wave) + grump * 0.9; J.fing[i].forEach(([a, b], n) => { const c = min(1.5, curl) * (n === 3 ? 0.4 : 1); L(a, 'z', -s * c * 0.8); L(b, 'z', -s * c); });
    });
    // Head keeps level, looks at things, and scowls
    let gy = sin(t * 0.37) * 0.35 * (1 - mv) + turn * 0.3, gx = sin(t * 0.23) * 0.06; if (look) { const q = this.root.worldToLocal(look.clone()); if (q.z > -0.3) { gy = max(-0.9, min(0.9, Math.atan2(q.x, q.z))); gx = max(-0.3, min(0.4, -Math.atan2(q.y - 1.5, Math.hypot(q.x, q.z)))); } }
    L(J.head, 'y', gy - J.spine.rotation.y * 0.8, 5); L(J.head, 'x', gx - J.spine.rotation.x * 0.7 + bob * 0.6 + grump * sin((e?.t || 0) * 26) * 0.05, 9); L(J.head, 'z', sin(t * 0.31) * 0.04 + sin(ph) * 0.03 * mv, 6);
    if (t > this.blinkAt + 0.16) this.blinkAt = t + 1.5 + Math.random() * 4; const blink = t > this.blinkAt ? 1 : 0; J.lids.forEach((l) => L(l, 'x', blink ? 0.45 : -0.24 + angry * 0.16 - wave * 0.3 + breathe * 0.03, 40)); J.eyes.forEach((o) => { o.rotation.set(max(-0.25, min(0.25, gx * 0.5)), max(-0.4, min(0.4, (gy - J.head.rotation.y) * 0.8 + sin(t * 0.9) * 0.06)), 0); });
    J.brows.forEach((b, i) => { const s = i ? 1 : -1; L(b, 'z', s * (0.3 + angry * 0.35 - wave * 0.55)); b.position.y = 0.285 - angry * 0.022 + wave * 0.03; }); J.mo.forEach((m, i) => { m.rotation.z = (i ? 1 : -1) * (sin(t * 2.1) * 0.02 - wave * 0.2 + grump * sin((e?.t || 0) * 31) * 0.1); }); J.mouth.scale.y = 0.25 + grump * (0.4 + 0.35 * sin((e?.t || 0) * 24)); J.nose.scale.setScalar(1 + grump * 0.06 * sin(t * 30));
    const jig = sin(ph * 2) * mv; J.ears.forEach((o, i) => L(o, 'z', (i ? 1 : -1) * (0.35 + run * 0.35 + jig * 0.1 + (air ? 0.7 : 0)))); J.crest.rotation.x = jig * 0.08; J.tail.rotation.set(jig * 0.12, sin(ph) * 0.35 * mv + sin(t * 2.3) * 0.12, 0); J.bag.rotation.set(sin(ph) * 0.09 * mv, 0, -0.05 - abs(jig) * 0.07);
    // Scarf tails: damped pendulums pushed by speed and stride, held off the belly
    for (const s of this.tail) { const T = -0.12 + speed * 0.03 + jig * 0.14 - vy * 0.08; s.v += ((T - s.a) * 60 - s.v * 7) * dt; s.a += s.v * dt; s.w += ((-turn * 0.4 + sin(ph) * 0.2 * mv - s.b) * 40 - s.w * 5) * dt; s.b += s.w * dt; s.chain.forEach((g, i) => { g.rotation.x = i ? max(-0.12, s.a * 0.5) : min(0.02, -0.2 + s.a * 0.3); g.rotation.z = s.b * (0.5 + i * 0.25); }); }
    const q = J.hand[1].getWorldQuaternion(new THREE.Quaternion()).invert(), yaw = this.root.rotation.y; J.lantern.quaternion.copy(q).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(sin(ph * 1) * 0.16 * mv + speed * 0.03, yaw, sin(t * 1.3) * 0.03, 'YXZ')));
    const fl = 0.85 + 0.15 * sin(t * 13 + sin(t * 7.3) * 2); this.flame.scale.y = 1.9 * fl; this.flameMat.color.setRGB(1, 0.5, 0.14).multiplyScalar(inv * 1.6 * fl); this.glass.emissiveIntensity = inv * (0.03 + night * 0.3) * fl;
    const f = V(sin(yaw), 0, cos(yaw)).multiplyScalar(-speed * 0.09); wind.value.lerp(f.add(V(windVec[0], 0, windVec[2]).multiplyScalar(0.03 + 0.025 * sin(t * 3.1))).add(V(0, -vy * 0.08, 0)), min(1, dt * 6));
    return this.step;
  }
}
const floorStep = (p) => Math.floor(p / PI + 0.5);
