// Procedural high-wing light single: exterior with moving surfaces, and a cockpit with working instruments.
// Body axes: x right, y up, -z forward, origin at the centre of gravity.
import * as THREE from '../vendor/three.module.js';
import { clamp } from './geo.js';
import { KT, FT } from './fdm.js';

const mesh = (g, m, shadow = true) => { const o = new THREE.Mesh(g, m); o.castShadow = shadow; o.receiveShadow = shadow; return o; };
const lerp = (a, b, t) => a + (b - a) * t;

// Fuselage skin through superellipse stations [z, y centre, width, height, squareness]
function loft(st, rings = 28, per = 3) {
  const S = []; for (let i = 0; i < st.length - 1; i++) for (let k = 0; k < per; k++) { const a = st[Math.max(0, i - 1)], b = st[i], c = st[i + 1], d = st[Math.min(st.length - 1, i + 2)], t = k / per; S.push(b.map((_, j) => { const m0 = ((c[j] - a[j]) / 2) * 0.7, m1 = ((d[j] - b[j]) / 2) * 0.7, t2 = t * t, t3 = t2 * t; return (2 * t3 - 3 * t2 + 1) * b[j] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * c[j] + (t3 - t2) * m1; })); } S.push(st.at(-1));
  const pos = [], uv = [], idx = [], w = rings + 1;
  for (const [z, y, wd, h, n] of S) for (let i = 0; i < w; i++) {
    const a = (i / rings) * Math.PI * 2 - Math.PI / 2, c = Math.cos(a), s = Math.sin(a), px = (Math.sign(c) * Math.abs(c) ** (2 / n) * wd) / 2, py = y + (Math.sign(s) * Math.abs(s) ** (2 / n) * h) / 2;
    pos.push(px, py, z); const v = (py + 0.75) / 2.0, u = (z + 2) / 7.5; uv.push(u, i <= rings / 2 ? 0.5 + v * 0.5 : v * 0.5);
  }
  for (let j = 0; j < S.length - 1; j++) for (let i = 0; i < rings; i++) { const a = j * w + i; idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
  for (const e of [0, S.length - 1]) { const c = pos.length / 3; pos.push(0, S[e][1], S[e][0]); uv.push(0.02, 0.25); for (let i = 0; i < rings; i++) e ? idx.push(e * w + i, e * w + i + 1, c) : idx.push(i + 1, i, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
// Aerofoil section swept across span stations [span, leading z, chord, y]; f0..f1 is the chord fraction covered
const thick = (x, t) => 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4), camber = (x) => 0.02 * 4 * x * (1 - x);
function foil(st, f0, f1, { t = 0.12, cam = 1, vertical = false } = {}) {
  const N = 12, pts = []; for (let i = 0; i <= N; i++) pts.push([f1 + (f0 - f1) * Math.sin((i / N) * Math.PI / 2), 1]); for (let i = N; i >= 0; i--) pts.push([f1 + (f0 - f1) * Math.sin((i / N) * Math.PI / 2), -1]);
  const pos = [], idx = [], w = pts.length;
  for (const [s, z, c, y] of st) for (const [x, sd] of pts) { const Y = (camber(x) * cam + sd * thick(x, t)) * c; vertical ? pos.push(Y, s, z + x * c) : pos.push(s, y + Y, z + x * c); }
  for (let j = 0; j < st.length - 1; j++) for (let i = 0; i < w; i++) { const a = j * w + i, b = j * w + ((i + 1) % w); idx.push(a, a + w, b, b, a + w, b + w); }
  for (const e of [0, st.length - 1]) for (let i = 1; i < w - 1; i++) e ? idx.push(e * w, e * w + i + 1, e * w + i) : idx.push(e * w, e * w + i, e * w + i + 1);
  let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g = g.toNonIndexed(); g.computeVertexNormals();
  // smooth across the section, keep hard trailing edges
  const p = g.attributes.position, n = g.attributes.normal, key = new Map(); for (let i = 0; i < p.count; i++) { const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`; if (!key.has(k)) key.set(k, []); key.get(k).push(i); }
  const src = n.array.slice(); for (const l of key.values()) for (const i of l) { let a = 0, b = 0, c = 0; for (const j of l) { const d = src[i * 3] * src[j * 3] + src[i * 3 + 1] * src[j * 3 + 1] + src[i * 3 + 2] * src[j * 3 + 2]; if (d > 0.6) { a += src[j * 3]; b += src[j * 3 + 1]; c += src[j * 3 + 2]; } } const q = Math.hypot(a, b, c) || 1; n.setXYZ(i, a / q, b / q, c / q); }
  return g;
}
function rod(a, b, r0, r1 = r0, flat = 1) { const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), g = new THREE.CylinderGeometry(r1, r0, d.length(), 10); g.scale(flat, 1, 1); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); return g; }
const box = (x, y, z, sx, sy, sz) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);

function livery() {
  const mk = () => { const c = document.createElement('canvas'); c.width = 2048; c.height = 1024; return [c, c.getContext('2d')]; }, [c, g] = mk(), [rc, r] = mk();
  g.fillStyle = '#dededa'; g.fillRect(0, 0, 2048, 1024); r.fillStyle = 'rgb(0,80,0)'; r.fillRect(0, 0, 2048, 1024);
  for (const half of [0, 1]) {
    // canvas y runs down; v = 0.5 + v' / 2 for the right side, v' / 2 for the left
    const X = (z) => ((z + 2) / 7.5) * 2048, Y = (y) => 1024 - (half ? 512 : 0) - ((y + 0.75) / 2) * 512;
    const poly = (ctx, pts) => { ctx.beginPath(); pts.forEach(([z, y], i) => (i ? ctx.lineTo(X(z), Y(y)) : ctx.moveTo(X(z), Y(y)))); ctx.closePath(); };
    const fill = (pts, col) => { g.fillStyle = col; poly(g, pts); g.fill(); };
    fill([[-2, -0.05], [0.4, -0.2], [2.2, 0.0], [5.5, 0.34], [5.5, 0.26], [2.2, -0.14], [0.4, -0.42], [-2, -0.42]], '#16365f');
    fill([[-2, 0.02], [0.4, -0.13], [2.2, 0.06], [5.5, 0.38], [5.5, 0.355], [2.2, 0.025], [0.4, -0.17], [-2, -0.02]], '#b3202a');
    const glass = [[[-0.86, 0.37], [-0.36, 0.37], [-0.18, 0.80], [-0.24, 0.9], [-0.4, 0.9]], [[-0.28, 0.33], [0.62, 0.33], [0.62, 0.76], [-0.1, 0.76]], [[0.72, 0.33], [1.35, 0.38], [1.62, 0.70], [1.5, 0.76], [0.72, 0.76]], [[1.62, 0.46], [2.35, 0.50], [2.2, 0.62], [1.86, 0.83], [1.76, 0.78]]];
    for (const p of glass) { fill(p, '#1a242c'); r.fillStyle = 'rgb(0,12,0)'; poly(r, p); r.fill(); g.strokeStyle = '#c9c9c4'; g.lineWidth = 5; poly(g, p); g.stroke(); }
    g.strokeStyle = '#8d8d8a'; g.lineWidth = 2; for (const p of [[[-0.3, 0.3], [0.66, 0.3], [0.66, -0.5], [-0.12, -0.5], [-0.3, -0.2]], [[-0.92, 0.4], [-0.92, -0.65]], [[-1.7, 0.18], [-1, 0.24]]]) { g.beginPath(); p.forEach(([z, y], i) => (i ? g.lineTo(X(z), Y(y)) : g.moveTo(X(z), Y(y)))); g.stroke(); }
    g.save(); g.fillStyle = '#16365f'; g.font = 'bold 74px Arial'; g.textBaseline = 'middle'; g.textAlign = 'center'; g.translate(X(3.2), Y(0.27)); if (half) g.scale(-1, 1); g.fillText('N172FL', 0, 0); g.restore();
  }
  const map = new THREE.CanvasTexture(c), rough = new THREE.CanvasTexture(rc); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = rough.anisotropy = 4; return { map, rough };
}

// ---- instruments -------------------------------------------------------------------------------
const TAU = Math.PI * 2;
function face(draw, size = 256) { const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); g.scale(size / 256, size / 256); g.fillStyle = '#0b0c0d'; g.beginPath(); g.arc(128, 128, 128, 0, TAU); g.fill(); g.translate(128, 128); g.strokeStyle = g.fillStyle = '#f4f4f0'; g.textAlign = 'center'; g.textBaseline = 'middle'; draw(g); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }
const pol = (a, r) => [Math.sin(a) * r, -Math.cos(a) * r];
const tick = (g, a, r0, r1, w) => { g.lineWidth = w; g.beginPath(); g.moveTo(...pol(a, r0)); g.lineTo(...pol(a, r1)); g.stroke(); };
const arc = (g, a0, a1, r, w, col) => { g.save(); g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(0, 0, r, a0 - Math.PI / 2, a1 - Math.PI / 2); g.stroke(); g.restore(); };
const text = (g, s, a, r, px = 22) => { g.font = `600 ${px}px Arial`; g.fillText(s, ...pol(a, r)); };
const asi = (k) => { const t = [[0, 0], [40, 0.55], [60, 1.25], [100, 2.75], [140, 4.1], [160, 4.7], [200, 5.7]]; for (let i = 1; i < t.length; i++) if (k <= t[i][0]) return lerp(t[i - 1][1], t[i][1], (k - t[i - 1][0]) / (t[i][0] - t[i - 1][0])); return 5.75; };
const vsi = (f) => (clamp(f, -2000, 2000) / 2000) * 2.95 - Math.PI / 2, tach = (r) => -2.2 + (clamp(r, 0, 3500) / 3500) * 4.4;

const FACES = {
  asi: () => face((g) => { arc(g, asi(40), asi(85), 92, 6, '#f4f4f0'); arc(g, asi(48), asi(129), 104, 9, '#2fa64a'); arc(g, asi(129), asi(163), 104, 9, '#e0b52c'); for (let k = 40; k <= 200; k += 10) tick(g, asi(k), k % 20 ? 100 : 94, 114, k % 20 ? 2 : 4); for (let k = 40; k <= 200; k += 20) text(g, k, asi(k), 74, 21); g.strokeStyle = '#d22'; tick(g, asi(163), 90, 116, 6); text(g, 'KNOTS', Math.PI, 30, 13); text(g, 'AIRSPEED', 0, 34, 13); }),
  alt: () => face((g) => { for (let i = 0; i < 50; i++) tick(g, (i / 50) * TAU, i % 5 ? 106 : 98, 116, i % 5 ? 2 : 4); for (let i = 0; i < 10; i++) text(g, i, (i / 10) * TAU, 80, 28); text(g, 'ALT', -0.9, 40, 13); text(g, 'FEET', 0.9, 40, 13); }),
  vsi: () => face((g) => { for (let f = -2000; f <= 2000; f += 100) tick(g, vsi(f), f % 500 ? 106 : 96, 116, f % 500 ? 2 : 4); [0, 5, 10, 15, 20].forEach((v) => { text(g, v, vsi(v * 100), 78, 22); if (v && v < 20) text(g, v, vsi(-v * 100), 78, 22); }); text(g, 'VERTICAL SPEED', 0.0, 36, 11); text(g, '100 FT/MIN', Math.PI, 36, 11); }),
  hdg: () => face((g) => { for (let d = 0; d < 360; d += 5) tick(g, (d / 360) * TAU, d % 10 ? 108 : 100, 118, 2.5); for (let d = 0; d < 360; d += 30) { g.save(); g.rotate((d / 360) * TAU); g.font = `600 ${d % 90 ? 22 : 28}px Arial`; g.fillText(d % 90 ? d / 10 : 'NESW'[d / 90], 0, -84); g.restore(); } }),
  tc: () => face((g) => { for (const s of [-1, 1]) { tick(g, s * (Math.PI / 2), 96, 116, 5); tick(g, s * (Math.PI / 2 + 0.35), 96, 116, 5); } text(g, 'L', -Math.PI / 2 - 0.62, 100, 20); text(g, 'R', Math.PI / 2 + 0.62, 100, 20); g.fillStyle = '#d8d8cf'; g.fillRect(-46, 42, 92, 24); g.fillStyle = '#111'; g.fillRect(-15, 42, 2.5, 24); g.fillRect(13, 42, 2.5, 24); g.fillStyle = '#f4f4f0'; text(g, '2 MIN', Math.PI, 84, 13); text(g, 'TURN COORDINATOR', 0, 62, 11); }),
  tach: () => face((g) => { arc(g, tach(2100), tach(2700), 104, 9, '#2fa64a'); for (let r = 0; r <= 3500; r += 100) tick(g, tach(r), r % 500 ? 104 : 94, 114, r % 500 ? 2 : 4); for (let r = 0; r <= 3500; r += 500) text(g, r / 100, tach(r), 76, 22); g.strokeStyle = '#d22'; tick(g, tach(2700), 90, 116, 6); text(g, 'RPM x100', Math.PI, 40, 13); }),
  small: (l, a, b) => face((g) => { arc(g, -1.1, 1.1, 92, 10, '#2fa64a'); for (let i = 0; i <= 4; i++) tick(g, -1.3 + i * 0.65, 88, 114, 4); text(g, l, Math.PI, 50, 26); text(g, a, -1.3, 66, 24); text(g, b, 1.3, 66, 24); }, 128),
};

export class Airplane {
  constructor() {
    const { map, rough } = livery();
    const skin = new THREE.MeshStandardMaterial({ map, roughnessMap: rough, roughness: 1, metalness: 0, envMapIntensity: 0.5 }), white = new THREE.MeshStandardMaterial({ color: 0xc6c6c0, roughness: 0.32, envMapIntensity: 0.5, side: THREE.DoubleSide }), blue = new THREE.MeshStandardMaterial({ color: 0x16365f, roughness: 0.3 });
    const metal = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, roughness: 0.3, metalness: 0.8 }), dark = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.75 });
    this.root = new THREE.Group(); const ext = (this.ext = new THREE.Group()), cab = (this.cabin = new THREE.Group()), wing = (this.wing = new THREE.Group());
    const cowl = mesh(loft([[-1.98, -0.12, 0.42, 0.40, 2], [-1.9, -0.14, 0.86, 0.66, 2.3], [-1.55, -0.15, 1.0, 0.82, 2.7], [-1.1, -0.14, 1.06, 0.94, 2.9], [-0.84, -0.13, 1.09, 1.0, 3]]), skin);
    this.cowl = cowl;
    const body = mesh(loft([[-0.84, -0.13, 1.09, 1.0, 3], [-0.5, 0.0, 1.1, 1.26, 3.2], [-0.2, 0.14, 1.12, 1.52, 3.6], [0.6, 0.15, 1.12, 1.54, 3.8], [1.4, 0.16, 1.08, 1.46, 3.6], [1.9, 0.17, 0.96, 1.26, 3.2], [2.4, 0.18, 0.8, 0.92, 2.7], [3.4, 0.22, 0.52, 0.66, 2.4], [4.4, 0.27, 0.28, 0.5, 2.2], [5.15, 0.32, 0.09, 0.36, 2]], 32, 4), skin);
    cab.add(body); ext.add(cab, cowl, wing);
    const flapGeo = [], mk = (g, m, px, py, pz, parent) => { g.translate(-px, -py, -pz); const pivot = new THREE.Group(); pivot.position.set(px, py, pz); pivot.add(mesh(g, m)); parent.add(pivot); return pivot; };
    this.flap = []; this.ail = [];
    for (const s of [-1, 1]) {
      const st = (a) => { const o = Math.abs(a), k = clamp((o - 2.6) / 2.9, 0, 1); return [s * o, -0.52 + 0.14 * k, 1.63 - 0.5 * k, 0.86 + 0.095 * (o / 5.5)]; };
      const fix = (g) => { if (s < 0) { const i = g.attributes.position.array, n = g.attributes.normal.array; for (let k = 0; k < i.length; k += 9) for (let j = 0; j < 3; j++) { [i[k + j], i[k + 3 + j]] = [i[k + 3 + j], i[k + j]]; [n[k + j], n[k + 3 + j]] = [n[k + 3 + j], n[k + j]]; } } return g; };
      wing.add(mesh(fix(foil([st(0), st(0.6), st(2.6), st(4), st(5.42)], 0, 0.74)), white), mesh(fix(foil([st(0), st(0.56)], 0.735, 1)), white), mesh(fix(foil([st(5.2), st(5.42)], 0.735, 1)), white));
      const tip = st(5.42), tg = new THREE.SphereGeometry(1, 14, 10); tg.scale(0.1, 0.055 * tip[2], 0.5 * tip[2]); tg.translate(tip[0], tip[3] + 0.02, tip[1] + 0.5 * tip[2]); wing.add(mesh(tg, blue));
      const f0 = st(0.58), a0 = st(4); this.flap.push(mk(fix(foil([st(0.58), st(2.6), st(2.95)], 0.75, 1)), white, 0, f0[3], f0[1] + 0.75 * f0[2], wing)); this.ail.push(mk(fix(foil([st(2.98), st(4), st(5.18)], 0.75, 1)), white, 0, a0[3], a0[1] + 0.75 * a0[2], wing));
      wing.add(mesh(rod([s * 0.54, -0.42, -0.02], [s * 2.55, 0.86, -0.05], 0.035, 0.035, 1), white));
      ext.add(mesh(rod([s * 0.42, -0.5, 0.42], [s * 1.22, -1.08, 0.36], 0.05, 0.035), white));
      const wh = new THREE.CylinderGeometry(0.2, 0.2, 0.15, 20).rotateZ(Math.PI / 2).translate(s * 1.28, -1.12, 0.36); ext.add(mesh(wh, dark));
      const pant = new THREE.SphereGeometry(1, 16, 12).scale(0.12, 0.19, 0.48).translate(s * 1.28, -1.04, 0.44); ext.add(mesh(pant, white));
    }
    // tail
    const hs = new THREE.Group(); ext.add(hs);
    for (const s of [-1, 1]) { const st = (o) => [s * o, 4.18 + 0.2 * o * 0.55, 1.12 - 0.27 * o, 0.36], g = foil([st(0), st(1.7)], 0, 0.6, { t: 0.08, cam: 0 }); g.computeVertexNormals(); hs.add(mesh(g, white)); }
    const el = (s) => foil([[s * 0.06, 4.18, 1.12, 0.36], [s * 1.7, 4.367, 0.661, 0.36]], 0.61, 1, { t: 0.08, cam: 0 }); this.elev = new THREE.Group(); this.elev.position.set(0, 0.36, 4.84); for (const s of [-1, 1]) { const g = el(s); g.translate(0, -0.36, -4.84); this.elev.add(mesh(g, white)); } ext.add(this.elev);
    const fin = foil([[0.42, 3.65, 1.75, 0], [0.75, 3.98, 1.45, 0], [1.62, 4.62, 0.95, 0]], 0, 0.62, { t: 0.08, cam: 0, vertical: true }); ext.add(mesh(fin, blue));
    const rg = foil([[0.3, 3.65, 1.75, 0], [0.75, 3.98, 1.45, 0], [1.62, 4.62, 0.95, 0]], 0.63, 1, { t: 0.08, cam: 0, vertical: true }), slope = Math.atan2(0.42, 1.2); rg.translate(0, -0.42, -4.75); this.rud = new THREE.Group(); this.rud.position.set(0, 0.42, 4.75); this.rud.add(mesh(rg, white)); this.rudAxis = new THREE.Vector3(0, Math.cos(slope), Math.sin(slope)); ext.add(this.rud);
    // nose gear
    this.nose = new THREE.Group(); this.nose.position.set(0, 0, -1.3); this.nose.add(mesh(rod([0, -0.5, 0.05], [0, -1.05, -0.02], 0.04), metal), mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.13, 20).rotateZ(Math.PI / 2).translate(0, -1.14, 0), dark), mesh(new THREE.SphereGeometry(1, 16, 12).scale(0.1, 0.17, 0.42).translate(0, -1.05, 0.07), white)); ext.add(this.nose);
    // propeller: blades when slow, blurred disc when fast
    this.prop = new THREE.Group(); this.prop.position.set(0, -0.12, -2.08); const bl = new THREE.Group();
    for (const s of [0, Math.PI]) { const g = new THREE.BoxGeometry(0.13, 0.9, 0.025, 2, 10, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i) + 0.5, tw = 0.95 - y * 0.62, w = 0.65 + 0.7 * Math.sin(Math.min(1, y * 1.05) * 2.6), x = p.getX(i) * w, z = p.getZ(i) * (1.2 - y); p.setXYZ(i, x * Math.cos(tw) - z * Math.sin(tw), y, x * Math.sin(tw) + z * Math.cos(tw)); } g.computeVertexNormals(); g.rotateZ(s); bl.add(mesh(g, dark)); }
    this.blades = bl; const sp = new THREE.SphereGeometry(0.17, 20, 14, 0, TAU, 0, Math.PI / 2).scale(1, 1.8, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.08); this.prop.add(bl, mesh(sp, metal));
    const dc = document.createElement('canvas'); dc.width = dc.height = 256; const dg = dc.getContext('2d'); dg.translate(128, 128); for (const [r, a] of [[126, 0.16], [118, 0.12], [60, 0.10], [30, 0.1]]) { dg.fillStyle = `rgba(30,30,32,${a})`; dg.beginPath(); dg.arc(0, 0, r, 0, TAU); dg.fill(); } dg.strokeStyle = 'rgba(240,200,60,.28)'; dg.lineWidth = 7; dg.beginPath(); dg.arc(0, 0, 121, 0, TAU); dg.stroke(); for (let i = 0; i < 2; i++) { const gr = dg.createConicGradient(i * Math.PI, 0, 0); gr.addColorStop(0, 'rgba(20,20,22,.30)'); gr.addColorStop(0.09, 'rgba(20,20,22,0)'); gr.addColorStop(1, 'rgba(20,20,22,0)'); dg.fillStyle = gr; dg.beginPath(); dg.arc(0, 0, 124, 0, TAU); dg.fill(); }
    const dt = new THREE.CanvasTexture(dc); dt.colorSpace = THREE.SRGBColorSpace; this.disc = new THREE.Mesh(new THREE.CircleGeometry(0.965, 40), new THREE.MeshBasicMaterial({ map: dt, transparent: true, side: THREE.DoubleSide, depthWrite: false })); this.disc.position.set(0, -0.12, -2.09); this.disc.renderOrder = 70; ext.add(this.prop, this.disc);
    for (const x of [-0.3, 0.3]) ext.add(mesh(new THREE.CircleGeometry(0.12, 18).rotateY(Math.PI).scale(1.3, 0.75, 1).translate(x, -0.06, -1.935), dark, false));
    cab.add(mesh(rod([0.28, -0.6, -0.95], [0.3, -0.78, -0.8], 0.035), metal), mesh(rod([0, 0.95, 0.9], [0, 1.35, 1.15], 0.012, 0.005), dark), mesh(rod([0, 0.95, 1.5], [0, 1.2, 1.6], 0.012, 0.005), dark)); ext.add(mesh(new THREE.SphereGeometry(0.045, 8, 6).translate(0, 1.68, 5.35), dark));
    // navigation lights, strobes, beacon
    const glow = document.createElement('canvas'); glow.width = glow.height = 64; const gg = glow.getContext('2d'), gr = gg.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, '#fff'); gr.addColorStop(0.2, '#fffb'); gr.addColorStop(0.5, '#fff2'); gr.addColorStop(1, '#0000'); gg.fillStyle = gr; gg.fillRect(0, 0, 64, 64); const gt = new THREE.CanvasTexture(glow);
    const lamp = (c, p, k) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: gt, color: c, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })); s.position.set(...p); s.scale.setScalar(k); s.renderOrder = 75; s.userData.c = new THREE.Color(c); ext.add(s); return s; };
    this.nav = [lamp(0xff1a10, [-5.56, 0.99, 0.1], 0.5), lamp(0x18ff50, [5.56, 0.99, 0.1], 0.5), lamp(0xffffff, [0, 0.45, 5.5], 0.4)]; this.strobe = [lamp(0xffffff, [-5.58, 0.99, 0.3], 1.7), lamp(0xffffff, [5.58, 0.99, 0.3], 1.7)]; this.beacon = lamp(0xff2010, [0, 1.74, 5.35], 0.55); this.landing = lamp(0xfff4dd, [0, -0.42, -1.98], 0.9);
    this.root.add(ext);
    this.shadowProxy = new THREE.Group(); const inv = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }); for (const g of [box(0, 0.88, 0.25, 11, 0.12, 1.5), box(0, 0, 0.2, 1, 1.2, 4), box(0, 0.2, 3.7, 0.4, 0.5, 3.2), box(0, 0.36, 4.7, 3.4, 0.08, 0.9), box(0, 1, 4.7, 0.08, 1.2, 0.9)]) { const m = new THREE.Mesh(g, inv); m.castShadow = true; this.shadowProxy.add(m); }
    this.cockpit(); this.t = 0;
  }

  cockpit() {
    const inside = (m) => { m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= .10; reflectedLight.indirectDiffuse *= .8;'); }; m.customProgramCacheKey = () => 'inside'; return m; };
    const L = (c, o = {}) => inside(new THREE.MeshLambertMaterial({ color: c, ...o })), P = (this.pit = new THREE.Group()), add = (g, m) => { const o = new THREE.Mesh(g, m); P.add(o); return o; };
    const panelM = L(0x5a5e62), black = L(0x26282a), trim = L(0x8f8a80), light = L(0x9a968c), dark = L(0x3a3b3e), roofM = L(0x7a766c), chrome = L(0xa8a8a8);
    // structure
    add(box(0, 0.10, -0.60, 1.08, 0.60, 0.06), panelM);
    const gs = add(new THREE.CylinderGeometry(0.56, 0.56, 0.30, 32, 1, false, -Math.PI / 2, Math.PI).rotateX(0).scale(1, 0.12, 1), black); gs.geometry.dispose(); gs.geometry = box(0, 0.415, -0.66, 1.1, 0.03, 0.34);
    const frame = 0.019;
    for (const s of [-1, 1]) {
      add(rod([s * 0.535, 0.38, -0.80], [s * 0.505, 0.86, -0.27], frame), light); add(rod([s * 0.55, 0.30, 0.55], [s * 0.53, 0.88, 0.55], frame * 1.2), light); add(rod([s * 0.55, 0.30, 1.5], [s * 0.5, 0.88, 1.3], frame * 1.4), light);
      add(rod([s * 0.505, 0.86, -0.27], [s * 0.52, 0.86, 1.5], frame * 1.3), light); add(box(s * 0.565, -0.16, 0.35, 0.05, 0.92, 2.3), trim); add(box(s * 0.545, 0.305, 0.35, 0.07, 0.035, 2.3), dark);
      add(box(s * 0.53, 0.02, 0.15, 0.05, 0.05, 0.34), dark);
      add(box(s * 0.28, -0.42, 0.62, 0.46, 0.16, 0.5), dark); add(box(s * 0.28, -0.05, 0.92, 0.46, 0.75, 0.12), dark);
    }
    add(box(0, 0.905, 0.62, 1.06, 0.03, 1.85), roofM); add(rod([-0.505, 0.865, -0.27], [0.505, 0.865, -0.27], frame), light); add(box(0, -0.63, 0.3, 1.1, 0.04, 2.4), dark); add(box(0, 0.1, 1.72, 1.1, 1.5, 0.04), trim);
    for (const s of [-1, 1]) add(rod([s * 0.2, 0.835, -0.24], [s * 0.42, 0.835, -0.24], 0.012), dark);
    for (const s of [-1, 1]) add(box(s * 0.28, 0.80, -0.20, 0.30, 0.11, 0.012).rotateX(0), L(0x3b3d3f)).position.set(0, 0.035, 0.02);

    // gauges
    const Z = -0.568, R = 0.049, em = (this.lit = []), gm = (map, o = {}) => { const m = inside(new THREE.MeshLambertMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0, transparent: true, ...o })); em.push(m); return m; };
    const plain = (c) => { const m = inside(new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: 0, side: THREE.DoubleSide })); em.push(m); return m; }, wht = plain(0xf6f6f0), org = plain(0xff7a1a);
    const dial = (x, y, tex, r = R) => { const g = new THREE.Group(); g.position.set(x, y, Z); P.add(g); const bez = new THREE.Mesh(new THREE.TorusGeometry(r * 1.04, r * 0.09, 8, 40), black); g.add(bez); if (tex) { const f = new THREE.Mesh(new THREE.CircleGeometry(r, 40), gm(tex)); f.position.z = 0.001; g.add(f); g.face = f; } return g; };
    const needle = (g, len, w, z = 0.004, m = wht, tail = 0.2) => { const s = new THREE.Shape([[-w, -len * tail], [w, -len * tail], [w * 0.8, len * 0.8], [0, len], [-w * 0.8, len * 0.8]].map((a) => new THREE.Vector2(...a))), n = new THREE.Mesh(new THREE.ShapeGeometry(s), m); n.position.z = z; g.add(n); return n; };
    const hub = (g) => { const h = new THREE.Mesh(new THREE.CircleGeometry(0.0045, 16), black); h.position.z = 0.0075; g.add(h); };
    const X0 = -0.40, DX = 0.114, Y1 = 0.305, Y2 = 0.188, I = (this.ins = {});
    let g = dial(X0, Y1, FACES.asi()); I.asi = needle(g, R * 0.86, 0.0016); hub(g);
    g = dial(X0 + 2 * DX, Y1, FACES.alt()); I.a10k = needle(g, R * 0.95, 0.0006, 0.003); I.a1k = needle(g, R * 0.55, 0.0028, 0.0045); I.a100 = needle(g, R * 0.88, 0.0015, 0.006); hub(g);
    g = dial(X0 + 2 * DX, Y2, FACES.vsi()); I.vsi = needle(g, R * 0.86, 0.0016); hub(g);
    g = dial(X0 + DX, Y2, FACES.hdg()); I.hdg = g.face; const mark = (g, pts, m) => { const o = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(pts.map((a) => new THREE.Vector2(a[0] * R, a[1] * R)))), m); o.position.z = 0.005; g.add(o); return o; };
    mark(g, [[-0.03, -0.38], [-0.14, -0.38], [-0.14, -0.32], [-0.03, -0.26], [-0.03, -0.02], [-0.36, -0.08], [-0.36, 0.02], [-0.03, 0.12], [0, 0.36], [0.03, 0.12], [0.36, 0.02], [0.36, -0.08], [0.03, -0.02], [0.03, -0.26], [0.14, -0.32], [0.14, -0.38], [0.03, -0.38]], org); mark(g, [[-0.05, 1], [0, 0.86], [0.05, 1]], org);
    g = dial(X0, Y2, FACES.tc()); I.tc = mark(g, [[-0.78, -0.03], [-0.78, 0.03], [-0.09, 0.06], [-0.03, 0.2], [0.03, 0.2], [0.09, 0.06], [0.78, 0.03], [0.78, -0.03], [0.09, -0.06], [-0.09, -0.06]], wht); I.ball = new THREE.Mesh(new THREE.CircleGeometry(R * 0.085, 16), black); I.ball.position.set(0, -R * 0.42, 0.004); g.add(I.ball);
    g = dial(X0 + 3 * DX + 0.004, Y2, FACES.tach()); I.tach = needle(g, R * 0.86, 0.0016); hub(g);
    I.ai = { uB: { value: 0 }, uP: { value: 0 }, uL: { value: 1 } }; g = dial(X0 + DX, Y1, null);
    const ai = new THREE.Mesh(new THREE.CircleGeometry(R, 40), new THREE.ShaderMaterial({ uniforms: I.ai, vertexShader: 'varying vec2 p; void main(){ p = position.xy / .049; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec2 p; uniform float uB, uP, uL; float ln(float d, float w){ float f = fwidth(d); return 1. - smoothstep(w, w + f * 1.3, abs(d)); }
        void main(){ float c = cos(uB), s = sin(uB); vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y); float r = length(p), y = q.y + uP * 1.55; // 1 radian of pitch = 1.55 radii
          vec3 col = mix(vec3(.17, .10, .045), vec3(.055, .22, .50), smoothstep(-.006, .006, y)); col = mix(col, vec3(.9), ln(y, .012));
          for (int i = 1; i < 4; i++) { float t = float(i) * .27; float w = i == 2 ? .34 : .2; col = mix(col, vec3(.9), max(ln(y - t, .008), ln(y + t, .008)) * step(abs(q.x), w)); }
          if (r > .80) { float a = atan(q.x, q.y); vec3 rim = q.y > 0. ? vec3(.05, .17, .38) : vec3(.12, .075, .035); for (int i = 0; i < 9; i++) { float m = i == 0 ? 0. : i == 1 ? .1745 : i == 2 ? .349 : i == 3 ? .5236 : i == 4 ? 1.047 : i == 5 ? -.1745 : i == 6 ? -.349 : i == 7 ? -.5236 : -1.047; rim = mix(rim, vec3(.9), 1. - smoothstep(.012, .03, abs(a - m))); } col = rim; }
          col = mix(col, vec3(1., .45, .08), max(max(ln(p.y, .016) * step(.22, abs(p.x)) * step(abs(p.x), .6), 1. - smoothstep(.03, .045, r)), step(.70, p.y) * step(abs(p.x), (.80 - p.y) * .5) * step(p.y, .80)));
          gl_FragColor = vec4(col * uL, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` })); ai.position.z = 0.001; g.add(ai);
    // radio stack with live readouts, small engine gauges, switches
    this.rad = document.createElement('canvas'); this.rad.width = 256; this.rad.height = 256; this.radT = new THREE.CanvasTexture(this.rad); this.radT.colorSpace = THREE.SRGBColorSpace; const rm = new THREE.MeshBasicMaterial({ map: this.radT }); this.radM = rm; add(box(0.115, 0.25, Z - 0.012, 0.19, 0.27, 0.03), black); add(new THREE.PlaneGeometry(0.17, 0.25).translate(0.115, 0.25, Z + 0.004), rm);
    this.small = [['FUEL L', 'E', 'F'], ['FUEL R', 'E', 'F'], ['OIL T', 'C', 'H'], ['OIL P', 'L', 'H']].map((v, i) => { const d = dial(0.27 + (i % 2) * 0.085, i < 2 ? 0.325 : 0.24, FACES.small(...v), 0.034), n = needle(d, 0.028, 0.0013); return n; });
    add(box(0.42, 0.27, Z, 0.16, 0.18, 0.012), dark); add(box(-0.02, 0.02, Z + 0.004, 0.86, 0.055, 0.012), dark); for (let i = 0; i < 8; i++) add(box(-0.36 + i * 0.035, 0.022, Z + 0.02, 0.012, 0.026, 0.02), i < 2 ? L(0xa02018) : light);
    // flap selector, throttle and mixture
    add(box(0.30, 0.02, Z + 0.012, 0.035, 0.12, 0.012), black); this.flapLever = add(box(0.30, 0, Z + 0.03, 0.03, 0.016, 0.03), light); this.thr = add(new THREE.CylinderGeometry(0.018, 0.018, 0.022, 16).rotateX(Math.PI / 2), black); this.thrRod = add(new THREE.CylinderGeometry(0.005, 0.005, 1, 8).rotateX(Math.PI / 2), chrome); add(new THREE.CylinderGeometry(0.014, 0.014, 0.02, 12).rotateX(Math.PI / 2).translate(0.15, 0.03, Z + 0.06), L(0xb01a14));
    // yokes
    this.yokes = [-0.286, 0.29].map((x) => { const y = new THREE.Group(); y.position.set(x, 0.09, -0.42); P.add(y); const p = (g, m = black) => y.add(new THREE.Mesh(g, m)); p(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 10).rotateX(Math.PI / 2).translate(0, 0, -0.15), chrome); p(box(0, 0, 0, 0.09, 0.045, 0.03)); for (const s of [-1, 1]) { p(rod([s * 0.03, -0.01, 0], [s * 0.135, -0.018, 0.005], 0.0125)); p(rod([s * 0.135, -0.022, 0.005], [s * 0.15, 0.095, 0.02], 0.0135)); } return y; });
    // compass above the panel
    const cc = document.createElement('canvas'); cc.width = 1024; cc.height = 64; const cg = cc.getContext('2d'); cg.fillStyle = '#101010'; cg.fillRect(0, 0, 1024, 64); cg.fillStyle = '#f4f4e8'; cg.textAlign = 'center'; for (let d = 0; d < 360; d += 5) { const x = (d / 360) * 1024; cg.fillRect(x - 1, d % 10 ? 46 : 38, 2, 26); if (d % 30 === 0) { cg.font = 'bold 30px Arial'; for (const w of [0, 1024]) cg.fillText(d % 90 ? d / 10 : 'NESW'[d / 90], x + w, 30); } }
    this.cmp = new THREE.CanvasTexture(cc); this.cmp.colorSpace = THREE.SRGBColorSpace; this.cmp.wrapS = THREE.RepeatWrapping; this.cmp.repeat.set(0.22, 1); add(box(0, 0.735, -0.45, 0.074, 0.052, 0.05), black); add(rod([0, 0.75, -0.45], [0, 0.87, -0.29], 0.006), black); add(new THREE.PlaneGeometry(0.07, 0.032).translate(0, 0.737, -0.4245), gm(this.cmp)); add(new THREE.PlaneGeometry(0.0016, 0.034).translate(0, 0.737, -0.424), org);
    this.eye = new THREE.Vector3(-0.286, 0.60, 0.13); P.visible = false; this.root.add(P);
  }

  // ac: flight model, c: smoothed controls, view: 'cockpit' or outside
  update(dt, ac, view, night, exposure, lights) {
    const c = ac.ctl, o = ac.out, inside = view === 'cockpit'; this.t += dt;
    this.cabin.visible = !inside; this.pit.visible = inside;
    this.ail[0].rotation.x = c.roll * 0.32; this.ail[1].rotation.x = -c.roll * 0.32; this.elev.rotation.x = -(c.pitch * 0.42 + c.trim * 0.12); this.rud.quaternion.setFromAxisAngle(this.rudAxis, c.yaw * 0.32); this.nose.rotation.y = -c.yaw * 0.2;
    for (const f of this.flap) { f.rotation.x = (ac.flaps * Math.PI) / 180; f.children[0].position.z = ac.flaps * 0.005; }
    const run = !ac.crashed; if (run) this.prop.rotation.z -= Math.min((ac.rpm / 60) * TAU * dt, 2.4); this.blades.visible = !run || ac.rpm < 900; this.disc.visible = run && ac.rpm > 450; this.disc.rotation.z += dt * 5; this.disc.material.color.setScalar(((0.2 + 0.8 * (1 - night)) * 0.6) / exposure); this.disc.material.opacity = inside ? 0.16 : 0.8;
    const on = lights ? 1 : 0, k = 0.35 + 0.65 * night; for (const s of this.nav) s.material.opacity = on * k; const ph = this.t % 1.2; for (const s of this.strobe) s.material.opacity = on * (ph < 0.05 || (ph > 0.14 && ph < 0.19) ? 1 : 0); this.beacon.material.opacity = on * Math.max(0, Math.sin(this.t * 5)) ** 6; this.landing.material.opacity = on * k; for (const s of [...this.strobe, this.beacon, this.landing, ...this.nav]) { s.visible = !inside && s.material.opacity > 0.01; s.material.color.copy(s.userData.c).multiplyScalar(1.4 / exposure); }
    if (!inside) return;
    const e = ac.euler, I = this.ins, kt = o.ias / KT, ft = ac.pos[1] / FT, rot = (n, a) => (n.rotation.z = -a), s = Math.min(1, dt * 6);
    this.vsiF = lerp(this.vsiF || 0, (ac.vel[1] / FT) * 60, Math.min(1, dt * 1.6)); this.tcF = lerp(this.tcF || 0, o.r * Math.cos(e.bank) + o.p * 0.35, s); this.ballF = lerp(this.ballF || 0, clamp(o.lat * -6, -1, 1), s);
    rot(I.asi, asi(kt)); rot(I.a100, ((ft % 1000) / 1000) * TAU); rot(I.a1k, ((ft % 10000) / 10000) * TAU); rot(I.a10k, (ft / 100000) * TAU); rot(I.vsi, vsi(this.vsiF)); I.hdg.rotation.z = e.hdg; rot(I.tc, clamp(this.tcF / 0.0524, -2, 2) * 0.35); I.ball.position.x = this.ballF * -0.017; rot(I.tach, tach(ac.rpm)); I.ai.uB.value = -e.bank; I.ai.uP.value = clamp(e.pitch, -0.5, 0.5);
    this.cmp.offset.x = e.hdg / TAU - 0.11; const lum = 0.55 / exposure, day = 1 - night; I.ai.uL.value = lum * (0.35 + 1.0 * day); for (const m of this.lit) m.emissiveIntensity = lum * (0.10 + 0.38 * night); this.radM.color.setScalar(lum * (0.6 + 0.8 * day));
    this.small[0].rotation.z = -0.7; this.small[1].rotation.z = -0.62; this.small[2].rotation.z = -0.05; this.small[3].rotation.z = -0.2 - ac.rpm / 9000;
    for (const y of this.yokes) { y.rotation.z = -c.roll * 1.15; y.position.z = -0.42 + c.pitch * 0.07; } const tz = -0.55 + 0.02 + (1 - c.throttle) * 0.06; this.thr.position.set(0.055, 0.03, tz + 0.02); this.thrRod.position.set(0.055, 0.03, tz - 0.03); this.thrRod.scale.z = 0.1; this.flapLever.position.y = 0.045 - (c.flaps / 30) * 0.075;
    const fl = String(Math.max(0, Math.round(ft / 100))).padStart(3, '0'), gs = String(Math.round(Math.hypot(ac.vel[0], ac.vel[2]) / KT)).padStart(3, ' '), trk = String(Math.round(((Math.atan2(ac.vel[0], -ac.vel[2]) * 57.2958) + 360) % 360)).padStart(3, '0'), trim = (c.trim >= 0 ? 'UP ' : 'DN ') + Math.abs(c.trim * 100).toFixed(0), key = fl + gs + trk + trim;
    if (inside && key !== this.radKey && this.t - (this.radAt || -1) > 0.33) { this.radAt = this.t; this.radKey = key; const g = this.rad.getContext('2d', { willReadFrequently: true }); // a CPU canvas: uploading a GPU one stalls the frame
      g.fillStyle = '#060707'; g.fillRect(0, 0, 256, 256); const row = (y, l, v, col = '#ff9d2e') => { g.fillStyle = '#9a9a92'; g.font = '15px Arial'; g.fillText(l, 12, y - 24); g.fillStyle = col; g.font = 'bold 32px Consolas, monospace'; g.fillText(v, 12, y + 6); }; row(44, 'COM1   TEB TWR', '119.50 125.10'); row(108, 'XPDR   ALT', `1200 FL${fl}`); row(172, 'GND SPD   TRK', `${gs}KT ${trk}\u00b0`, '#6fe08a'); row(236, 'ELEV TRIM', trim, '#6fe08a'); this.radT.needsUpdate = true; }
  }
}
