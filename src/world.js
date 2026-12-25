// Terrain, imagery streaming, buildings, trees and water.
import * as THREE from '../vendor/three.module.js';
import { Heightfield, HALF, N, CELL, clamp, inRing, bbox } from './geo.js';
import { patch, U, SKY_GLSL, CLOUD_GLSL } from './sky.js';

// The data folder can be redirected (used by the tests to load the synthetic fixtures).
export const DATA = new URL(new URLSearchParams(location.search).get('data') || 'data/', document.baseURI).href.replace(/\/?$/, '/');
export async function load(path, kind = 'json') {
  let r; try { r = await fetch(DATA + path); } catch { throw new Error(`data/${path} could not be fetched. Is the local server still running?`); }
  if (!r.ok) throw new Error(`data/${path} is missing (HTTP ${r.status})`);
  try { return kind === 'json' ? await r.json() : await r.arrayBuffer(); } catch { throw new Error(`data/${path} is damaged`); }
}
let jobId = 0; const jobs = new Map(), workers = [0, 1].map(() => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }));
for (const w of workers) w.onmessage = ({ data }) => { const j = jobs.get(data.id); jobs.delete(data.id); data.error ? j.no(new Error('data/' + data.error)) : j.ok(data); };
for (const w of workers) w.onerror = (e) => { for (const j of jobs.values()) j.no(new Error('worker failed: ' + e.message)); jobs.clear(); };
export const job = (m) => new Promise((ok, no) => { jobs.set(++jobId, { ok, no }); workers[jobId % 2].postMessage({ ...m, id: jobId }); });

const TILE = 2000, Q = 64; // terrain tile size and quads per side at full detail
const NIGHT_GLOW = `uniform sampler2D uGlow;
vec3 streetGlow(vec3 p){ return uNight < .01 ? vec3(0.) : texture2D(uGlow, p.xz / 32000. + .5).r * vec3(1., .67, .36) * uNight; }`;

export class World {
  constructor(scene, renderer, onError) { Object.assign(this, { scene, renderer, onError, tiles: [], queue: [], quality: null, lastStream: -9, detail: 1 }); }

  async init(progress, falls, meta) {
    // Detailed 2 km tiles, as [row, column] counted from x = z = -8000; the plain 8x8 block when the data does not list them.
    const nearSet = new Set((meta.nearTiles || Array.from({ length: 64 }, (_, i) => [i >> 3, i & 7])).map(([r, c]) => `${r}_${c}`));
    const [buf, far, water, trees, treeH, airports, roads] = await Promise.all([
      load('height.bin', 'buffer'), this.photo('imagery/far.jpg', 1024), load('water.json'), load('trees.json'), load('trees_h.json'), load('airports.json'), load('roads.json')]);
    if (treeH.length * 2 !== trees.length) throw new Error('data/trees_h.json does not match data/trees.json');
    progress(0.35);
    this.hf = new Heightfield(new Float32Array(buf)); this.airports = airports; this.roads = roads;
    for (const a of airports) for (const r of a.runways) {
      if (!Number.isFinite(r.elev)) r.elev = this.hf.at((r.x1 + r.x2) / 2, (r.z1 + r.z2) / 2);
      this.hf.flatten(r);
    }
    this.initWater(water); this.cutGorge(falls); this.carveRivers();

    // A smaller copy of the far image serves the minimap and tree tints.
    const cv = document.createElement('canvas'); cv.width = cv.height = 1024; const cx = cv.getContext('2d', { willReadFrequently: true }); const px = far.mini; cx.putImageData(new ImageData(px, 1024, 1024), 0, 0); this.mapCanvas = cv;
    this.pixel = (x, z) => { const i = (clamp(Math.floor((z + HALF) / 31.25), 0, 1023) * 1024 + clamp(Math.floor((x + HALF) / 31.25), 0, 1023)) * 4; return [px[i], px[i + 1], px[i + 2]]; };
    this.farTex = this.texture(far.mips); this.renderer.initTexture(this.farTex);
    this.glow = { value: this.glowTexture(roads) }; this.farRect = new THREE.Vector4(-HALF, -HALF, 1 / (2 * HALF), 0);
    progress(0.5);

    const terrain = (cut) => patch(new THREE.MeshLambertMaterial(), {
      fragHead: `uniform sampler2D uMap; uniform vec4 uRect; ${NIGHT_GLOW} ${cut ? 'uniform sampler2D uCut; uniform vec4 uCutRect;' : ''}`,
      color: `${cut ? 'vec2 cu = (vW.xz - uCutRect.xy) / uCutRect.zw; if (cu.x > 0. && cu.y > 0. && cu.x < 1. && cu.y < 1. && texture2D(uCut, cu).r > .5) discard;' : ''} vec3 ph = photo(texture2D(uMap, (vW.xz - uRect.xy) * uRect.z).rgb); float ed = distance(vW, cameraPosition);
        if (ed < 900.) { float a = texture(uNoise, vec3(vW.xz / 23., .3)).g, b = texture(uNoise, vec3(vW.zx / 3.1, .7)).r; ph *= mix(1., .72 + .3 * a + .26 * b, smoothstep(900., 60., ed)); }
        diffuseColor.rgb = ph;`,
      end: 'gl_FragColor.rgb += (ph * .9 + .02) * streetGlow(vW) * .32;',
    });
    this.terrainMat = terrain(false); const cutMat = terrain(true), cr = this.gorge.rect;
    this.buildingMat = new THREE.MeshLambertMaterial();
    patch(this.buildingMat, {
      vertHead: 'attribute vec4 aCol; attribute vec2 aWin; varying vec4 vC; varying vec2 vWin;', vert: 'vC = aCol; vWin = aWin;',
      fragHead: `uniform sampler2D uMap; uniform vec4 uRect; varying vec4 vC; varying vec2 vWin; ${NIGHT_GLOW}
        float h21(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`,
      color: `vec3 roof = photo(texture2D(uMap, (vW.xz - uRect.xy) * uRect.z).rgb); vec3 lit = vec3(0.);
        if (vC.a > .99) diffuseColor.rgb = roof;
        else {
          vec2 f = fract(vWin), id = floor(vWin), fw = fwidth(vWin); float aa = smoothstep(.55, .2, max(fw.x, fw.y));
          vec2 e = max(fw, .02), w = smoothstep(vec2(.27, .3) - e, vec2(.27, .3) + e, f) * smoothstep(vec2(.73, .78) + e, vec2(.73, .78) - e, f);
          vec2 e2 = e, w2 = smoothstep(vec2(.23, .26) - e2, vec2(.23, .26) + e2, f) * smoothstep(vec2(.77, .82) + e2, vec2(.77, .82) - e2, f);
          float win = mix(.22, w.x * w.y, aa) * step(0., vWin.y), trim = w2.x * w2.y * aa * step(0., vWin.y), s = h21(id + vC.a * 717.);
          vec3 wall = pow(vC.rgb, vec3(2.2)) * .50 * (.78 + .22 * smoothstep(-.1, .7, vWin.y));
          wall *= 1. - .05 * step(.5, fract(vWin.y * 12.)) * aa;
          win *= step(.14, h21(id.yx + vC.a * 311.)); vec3 glass = mix(vec3(.03, .04, .05), vec3(.10, .13, .16), s);
          diffuseColor.rgb = mix(mix(wall, vec3(.62), trim * .7), glass, win);
          lit = win * uNight * mix(step(.62, s), .3, 1. - aa) * mix(vec3(1., .62, .28), vec3(.95, .9, .75), fract(s * 37.)) * (.3 + .55 * fract(s * 91.));
        }`,
      end: `gl_FragColor.rgb += lit * .5 + diffuseColor.rgb * streetGlow(vW) * .28;`,
    });

    for (let r = 0; r < 16; r++) for (let c = 0; c < 16; c++) {
      const near = nearSet.has(`${r - 4}_${c - 4}`), x0 = c * TILE - HALF, z0 = r * TILE - HALF;
      const cut = x0 < cr.x + cr.z && x0 + TILE > cr.x && z0 < cr.y + cr.w && z0 + TILE > cr.y;
      const uniforms = { uMap: { value: this.farTex }, uRect: { value: this.farRect }, uGlow: this.glow, uCut: { value: this.gorge.mask }, uCutRect: { value: cr } };
      const t = { r, c, x0, z0, near, uniforms, mesh: new THREE.Mesh(this.tileGeometry(r, c, 3), this.tileMaterial(cut ? cutMat : this.terrainMat, uniforms)), lods: [], lod: -1, key: near ? `${r - 4}_${c - 4}` : null, bld: null };
      t.mesh.receiveShadow = true; t.mesh.renderOrder = 1; // after buildings and trees, which hide much of it
      t.mesh.position.set(x0, 0, z0); t.lods[3] = t.mesh.geometry; this.scene.add(t.mesh); this.tiles.push(t);
    }
    progress(0.6);
    this.initTrees(trees, treeH);
    const far_ = await job({ type: 'far', url: DATA + 'buildings_far.json', path: 'buildings_far.json' });
    for (const t of far_.out.tiles) this.addBuildings(this.tiles[t.r * 16 + t.c], t, true);
    progress(0.7);
  }

  // Photos arrive from the worker with all mip levels, BC1-compressed where the GPU supports it (nearly every desktop).
  photo(path, mini) { return job({ type: 'photo', url: DATA + path, path, mini, raw: !this.bc }); }
  get bc() { const e = this.renderer.extensions; return e.has('WEBGL_compressed_texture_s3tc') && e.has('WEBGL_compressed_texture_s3tc_srgb'); }
  texture(mips) {
    const n = mips[0].width, t = this.bc ? new THREE.CompressedTexture(mips, n, n, THREE.RGB_S3TC_DXT1_Format) : new THREE.DataTexture(mips[0].data, n, n);
    if (!this.bc) { t.mipmaps = mips; t.magFilter = THREE.LinearFilter; }
    t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true; return t;
  }
  tileMaterial(base, uniforms) { const m = base.clone(); m.userData.uniforms = uniforms; base.userData.patch(m); return m; }

  // Soft light pools along streets, used on the ground at night
  glowTexture(roads) {
    const n = 2048, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#000'; g.fillRect(0, 0, n, n); g.setTransform(n / (2 * HALF), 0, 0, n / (2 * HALF), n / 2, n / 2); g.lineCap = g.lineJoin = 'round'; g.filter = 'blur(1.2px)';
    for (const rank of [0, 1, 2]) {
      g.strokeStyle = ['#3c3c3c', '#8a8a8a', '#c8c8c8'][rank]; g.lineWidth = [22, 34, 46][rank]; g.beginPath();
      for (const r of roads) if (roadRank(r) === rank) for (let i = 0; i < r.p.length; i += 2) i ? g.lineTo(r.p[i], r.p[i + 1]) : g.moveTo(r.p[i], r.p[i + 1]);
      g.stroke();
    }
    const s = g.getImageData(0, 0, n, n).data, d = new Uint8Array(n * n); for (let i = 0; i < d.length; i++) d[i] = s[i * 4];
    const t = new THREE.DataTexture(d, n, n, THREE.RedFormat); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
  }

  // Terrain tile at a level of detail, with skirts that hide the cracks between levels.
  tileGeometry(r, c, lod) {
    const step = [1, 2, 4, 8][lod], n = Q / step, w = n + 1, d = this.hf.d, pos = new Float32Array((w * w + 4 * w) * 3), nor = new Int8Array((w * w + 4 * w) * 4);
    const H = (i, j) => d[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)];
    const put = (k, i, j, drop) => {
      const gi = c * Q + i * step, gj = r * Q + j * step, sx = (H(gi - 1, gj) - H(gi + 1, gj)) / (2 * CELL), sz = (H(gi, gj - 1) - H(gi, gj + 1)) / (2 * CELL), l = 127 / Math.hypot(sx, 1, sz);
      pos.set([i * step * CELL, H(gi, gj) - drop, j * step * CELL], k * 3); nor.set([sx * l, l, sz * l, 0], k * 4);
    };
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) put(j * w + i, i, j, 0);
    const skirt = 12 * step;
    for (let i = 0; i < w; i++) { put(w * w + i, i, 0, skirt); put(w * w + w + i, i, n, skirt); put(w * w + 2 * w + i, 0, i, skirt); put(w * w + 3 * w + i, n, i, skirt); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    g.setIndex((this.index ||= [])[lod] ||= this.tileIndex(n)); g.computeBoundingSphere(); g.computeBoundingBox(); return g;
  }
  tileIndex(n) {
    const w = n + 1, o = [], s = w * w;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * w + i; o.push(a, a + w, a + 1, a + w, a + w + 1, a + 1); }
    for (let i = 0; i < n; i++) {
      const e = [[i, s + i, 0], [n * w + i, s + w + i, 1], [i * w, s + 2 * w + i, 1], [i * w + n, s + 3 * w + i, 0]];
      e.forEach(([a, b, flip], k) => { const st = k < 2 ? 1 : w; flip ? o.push(a, b, a + st, b, b + 1, a + st) : o.push(a, a + st, b, b, a + st, b + 1); });
    }
    return new THREE.BufferAttribute(new Uint16Array(o), 1);
  }

  initWater(list) {
    this.water = []; const pos = [], idx = [], flow = [];
    for (const w of list) {
      if (!w.p || w.p.length < 6) continue;
      const holes = w.holes || [], ys = Array.isArray(w.y) ? w.y : null, yAt = (i) => (ys ? ys[Math.min(i, ys.length - 1)] : w.y);
      const minY = ys ? Math.min(...ys) : w.y, bb = bbox(w.p); w.bb = bb; w.minY = minY; this.water.push(w);
      // Sink the ground under the water. For sloping rivers use the nearest bank vertex level.
      const level = (x, z) => { if (!ys) return w.y; let b = 1e18, y = 0; for (let i = 0; i < w.p.length; i += 2) { const q = (w.p[i] - x) ** 2 + (w.p[i + 1] - z) ** 2; if (q < b) { b = q; y = yAt(i / 2); } } return y; };
      w.level = level;
      this.hf.each(bb[0], bb[1], bb[2], bb[3], (x, z, i) => { if (inRing(w.p, x, z) && !holes.some((h) => inRing(h, x, z))) this.hf.d[i] = Math.min(this.hf.d[i], level(x, z) - 1.6); });
      const v2 = (p) => { const o = []; for (let i = 0; i < p.length; i += 2) o.push(new THREE.Vector2(p[i], p[i + 1])); return o; };
      const ring = v2(w.p), hs = holes.map(v2), base = pos.length / 3; let k = 0;
      const all = [ring, ...hs];
      const tris = THREE.ShapeUtils.triangulateShape(ring, hs);
      for (const rr of all) for (const q of rr) { pos.push(q.x, rr === ring ? yAt(k) : level(q.x, q.y), q.y); k++; }
      for (const [a, b, c] of tris) {
        const A = base + a, B = base + b, C = base + c, up = (pos[B * 3 + 2] - pos[A * 3 + 2]) * (pos[C * 3] - pos[A * 3]) - (pos[B * 3] - pos[A * 3]) * (pos[C * 3 + 2] - pos[A * 3 + 2]);
        up > 0 ? idx.push(A, B, C) : idx.push(A, C, B);
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    const m = new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: `varying vec3 vW; void main(){ vW = position; vec4 mv = modelViewMatrix * vec4(position, 1.); float d = length(mv.xyz); mv.xyz *= 1. - min(.4, (1.5 + d * .008) / d); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec3 vW; ${SKY_GLSL} ${CLOUD_GLSL}
        vec2 wv(vec2 p, vec2 v, float s){ float an = s * 1.7; vec2 q = mat2(cos(an), sin(an), -sin(an), cos(an)) * (p + v * uTime) / s; return vec2(texture(uNoise, vec3(q, .1 + uTime * .013)).r, texture(uNoise, vec3(q.yx + .37, .6 - uTime * .011)).r) - .5; }
        void main(){
          vec3 V = vW - cameraPosition; float d = length(V); V /= d;
          vec2 n = wv(vW.xz, vec2(.5, .3), 61.) * .40 + wv(vW.xz, vec2(-.4, .6), 14.3) * .42 * smoothstep(1400., 100., d) + wv(vW.xz, vec2(.2, -.5), 277.) * .35;
          float amp = .24 * mix(1., .35, smoothstep(200., 5000., d));
          vec3 N = normalize(vec3(n.x * amp, 1., n.y * amp)), R = reflect(V, N); R.y = abs(R.y);
          float F = .02 + .98 * pow(1. - max(dot(-V, N), 0.), 5.); F = mix(F, .55, smoothstep(.5, 1., F) * .3);
          float sh = cloudShadow(vW, uSunDir);
          vec3 body = vec3(.020, .026, .018) * (uSunCol * max(uSunDir.y, 0.) * sh + uAmb) / 3.14;
          vec3 c = mix(body, skyColor(R) * .92, F);
          float g = max(dot(R, uSunDir), 0.); c += uSunCol * sh * F * (pow(g, 420.) * 34. + pow(g, 40.) * .5);
          c += vec3(.012, .009, .006) * uNight * F;
          gl_FragColor = vec4(applyHaze(c, vW, cameraPosition), 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.waterMesh = new THREE.Mesh(g, m); this.waterMesh.frustumCulled = false; this.waterMesh.renderOrder = 5; this.scene.add(this.waterMesh);
  }
  // The chasm below the Great Falls is narrower than the terrain grid. Cut it out of the terrain along the
  // mapped water outline; falls.js adds the rock walls. Grid points inside take the level of the nearest rim.
  cutGorge(f) {
    const c = f.crestLine || f.crest, n = c.length / 2, mx = c.reduce((s, v, i) => s + (i % 2 ? 0 : v), 0) / n, mz = c.reduce((s, v, i) => s + (i % 2 ? v : 0), 0) / n;
    let best, bd = 1e9; for (const w of this.water) { if (Math.abs((Array.isArray(w.y) ? w.y[0] : w.y) - f.bottom) > 1.5) continue; for (let i = 0; i < w.p.length; i += 2) { const d = Math.hypot(w.p[i] - mx, w.p[i + 1] - mz); if (d < bd) { bd = d; best = w; } } }
    if (!best || bd > 200) throw new Error('data/water.json has no water at the foot of the Great Falls');
    const p = best.p, bb = best.bb, inside = [], rim = [], d = this.hf.d;
    this.hf.each(bb[0] - 45, bb[1] - 45, bb[2] + 45, bb[3] + 45, (x, z, i) => (inRing(p, x, z) ? inside : rim).push([x, z, i]));
    const lv = inside.map(([x, z]) => { let b = 1e9, h = 0; for (const r of rim) { const q = Math.hypot(r[0] - x, r[1] - z); if (q < b) { b = q; h = d[r[2]]; } } return h; }); inside.forEach((s, i) => (d[s[2]] = lv[i]));
    const px = 512, cv = document.createElement('canvas'); cv.width = cv.height = px; const g = cv.getContext('2d', { willReadFrequently: true }), rect = new THREE.Vector4(bb[0] - 2, bb[1] - 2, bb[2] - bb[0] + 4, bb[3] - bb[1] + 4);
    g.fillStyle = '#000'; g.fillRect(0, 0, px, px); g.fillStyle = '#fff'; g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(((p[i] - rect.x) / rect.z) * px, ((p[i + 1] - rect.y) / rect.w) * px); g.fill();
    const mask = new THREE.CanvasTexture(cv); mask.flipY = false; mask.generateMipmaps = false; mask.minFilter = THREE.LinearFilter; this.gorge = { ring: p, bb, y: f.bottom, rect, mask };
  }
  ground(x, z) { const g = this.gorge, b = g.bb; return x > b[0] && x < b[2] && z > b[1] && z < b[3] && inRing(g.ring, x, z) ? g.y - 1.6 : this.hf.at(x, z); }
  // Streams narrower than the 31 m height grid can end up under it: lower the cells around any buried stretch.
  // Where the ground is far above the water it is a cliff (the falls) or a culvert, so it stays.
  carveRivers() {
    const S = (2 * HALF) / 1024, d = this.hf.d;
    for (const w of this.water) {
      if (w.p === this.gorge.ring) continue; const n = w.p.length / 2, pts = [];
      const tri = THREE.ShapeUtils.triangulateShape(Array.from({ length: n }, (_, i) => new THREE.Vector2(w.p[i * 2], w.p[i * 2 + 1])), []);
      for (const t of tri) { const P = t.map((i) => [w.p[i * 2], w.p[i * 2 + 1]]), m = Math.min(24, 1 + Math.ceil(Math.max(...P.map((a, i) => Math.hypot(a[0] - P[(i + 1) % 3][0], a[1] - P[(i + 1) % 3][1]))) / 12)); for (let k = 0; k < m; k++) { const f = (k + 0.5) / m; for (let e = 0; e < 3; e++) { const a = P[e], b = P[(e + 1) % 3], c = P[(e + 2) % 3], mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2; pts.push([mx + (c[0] - mx) * f, mz + (c[1] - mz) * f]); } } }
      for (const [x, z] of pts) {
        if ((w.holes || []).some((h) => inRing(h, x, z))) continue; const y = w.level(x, z), over = this.hf.at(x, z) - y; if (over < -0.3 || over > 8) continue;
        const i = Math.floor((x + HALF) / S), j = Math.floor((z + HALF) / S); if (i < 0 || j < 0 || i > 1023 || j > 1023) continue;
        for (const q of [j * 1025 + i, j * 1025 + i + 1, (j + 1) * 1025 + i, (j + 1) * 1025 + i + 1]) if (d[q] - y < 8) d[q] = Math.min(d[q], y - 0.6);
      }
    }
  }
  waterLevel(x, z) {
    for (const w of this.water) if (x > w.bb[0] && x < w.bb[2] && z > w.bb[1] && z < w.bb[3] && inRing(w.p, x, z) && !(w.holes || []).some((h) => inRing(h, x, z))) return w.level(x, z);
    return null;
  }

  initTrees(flat, heights) {
    const crown = (detail) => { // lumpy crown on a short trunk
      const g = new THREE.IcosahedronGeometry(0.5, detail), p = g.attributes.position, o = [], nn = [], c = [];
      const lump = (x, y, z) => 1 + 0.24 * Math.sin(x * 9 + y * 5) * Math.cos(z * 8 - y * 6) + 0.14 * Math.sin(x * 17 - z * 13 + y * 11);
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = lump(x, y, z), l = Math.hypot(x, y, z); o.push(x * k, 0.6 + y * k * 0.84, z * k); nn.push(x / l, y / l * 0.8 + 0.25, z / l); c.push(0.5 + 0.55 * (y + 0.5)); }
      const s = 0.045; for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const q = (i) => [Math.cos(i * 2.094) * s, Math.sin(i * 2.094) * s], [ax, az] = q(a), [bx, bz] = q(b); for (const v of [[bx, -0.06, bz], [ax, -0.06, az], [ax, 0.3, az], [bx, -0.06, bz], [ax, 0.3, az], [bx, 0.3, bz]]) { o.push(...v); nn.push(v[0] / s, 0, v[2] / s); c.push(-1); } }
      const r = new THREE.BufferGeometry(); r.setAttribute('position', new THREE.Float32BufferAttribute(o, 3)); r.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); r.setAttribute('aS', new THREE.Float32BufferAttribute(c, 1)); return r;
    };
    this.treeGeo = [crown(2), crown(1), crown(0)];
    this.treeMat = new THREE.MeshLambertMaterial();
    patch(this.treeMat, { vertHead: 'attribute float aS; varying float vS;', vert: 'vS = aS;', fragHead: `varying float vS; uniform sampler2D uGlow; `, uniforms: { uGlow: this.glow },
      color: 'if (vS < -.5) diffuseColor.rgb = vec3(.10, .075, .055); else { float dc = distance(vW, cameraPosition), tn = texture(uNoise, vW / 5.3).g, t2 = texture(uNoise, vW.zyx / 1.7).g; float rag = abs(dot(normalize(vNormal), normalize(vViewPosition))) + (t2 - .5) * .9; if (dc < 1200. && rag < .2) discard; diffuseColor.rgb *= vS * (.28 + .6 * tn + .4 * t2); }',
      end: 'gl_FragColor.rgb += diffuseColor.rgb * texture2D(uGlow, vW.xz / 32000. + .5).r * vec3(1., .67, .36) * uNight * .35;' });
    const cells = new Map(); this.trees = []; const onRunway = this.runwayTest(40);
    for (let i = 0; i < flat.length; i += 2) {
      const x = flat[i], z = flat[i + 1]; if (Math.abs(x) >= HALF || Math.abs(z) >= HALF || onRunway(x, z)) continue;
      const k = Math.floor((z + HALF) / 1000) * 32 + Math.floor((x + HALF) / 1000); if (!cells.has(k)) cells.set(k, { l: [], hs: [] }); const c = cells.get(k); c.l.push(x, z); c.hs.push(heights[i / 2]);
    }
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color(), tint = new THREE.Color();
    for (const [k, { l, hs }] of cells) {
      const n = l.length / 2, mesh = new THREE.InstancedMesh(this.treeGeo[2], this.treeMat, n), top = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = l[i * 2], z = l[i * 2 + 1], a = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1, h = hs[i], w = Math.min(h * (0.55 + 0.3 * ((a * 7.3) % 1)), 17);
        q.setFromAxisAngle(up, a * 40); M.compose(new THREE.Vector3(x, this.hf.at(x, z) - 0.2, z), q, new THREE.Vector3(w, h, w)); mesh.setMatrixAt(i, M); top[i] = h;
        const [r, g, b] = this.pixel(x, z); tint.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace); col.setRGB(0.075 + a * 0.05, 0.098 + a * 0.015, 0.034).lerp(tint, 0.5); mesh.setColorAt(i, col);
      }
      mesh.computeBoundingSphere(); mesh.visible = false; this.scene.add(mesh); this.trees.push({ mesh, k, l, top, x: (k % 32) * 1000 - HALF + 500, z: Math.floor(k / 32) * 1000 - HALF + 500 });
    }
    this.treeCell = new Map(this.trees.map((t) => [t.k, t]));
  }
  runwayTest(margin) {
    const rs = this.airports.flatMap((a) => a.runways);
    return (x, z) => rs.some((r) => { const dx = r.x2 - r.x1, dz = r.z2 - r.z1, L = Math.hypot(dx, dz), s = ((x - r.x1) * dx + (z - r.z1) * dz) / L, o = Math.abs((x - r.x1) * dz - (z - r.z1) * dx) / L; return s > -margin && s < L + margin && o < r.w / 2 + margin; });
  }

  addBuildings(t, data, far) {
    if (t.bldMat) this.dropBuildings(t);
    t.bldMat = this.tileMaterial(this.buildingMat, t.uniforms); t.hit = data.hit;
    t.bld = data.cells.map((c) => {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(c.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(c.nor, 4, true));
      g.setAttribute('aWin', new THREE.BufferAttribute(c.uv, 2)); g.setAttribute('aCol', new THREE.BufferAttribute(c.col, 4, true)); g.setIndex(new THREE.BufferAttribute(c.idx, 1)); g.computeBoundingSphere();
      const m = new THREE.Mesh(g, t.bldMat); m.position.set(t.x0 + TILE / 2, 0, t.z0 + TILE / 2); m.receiveShadow = true; m.userData = { cut: c.cut, all: c.idx.length }; this.scene.add(m); return m;
    });
  }
  dropBuildings(t) { for (const m of t.bld || []) { this.scene.remove(m); m.geometry.dispose(); } t.bldMat?.dispose(); t.bld = t.bldMat = t.hit = null; }

  setTile(t, tex, hi) {
    t.uniforms.uMap.value = tex; t.uniforms.uRect.value = tex === this.farTex ? this.farRect : (t.rect ||= new THREE.Vector4(t.x0, t.z0, 1 / TILE, 0)); t.hi = hi;
  }
  dist(t, p) { return Math.hypot(Math.max(t.x0 - p.x, 0, p.x - t.x0 - TILE), Math.max(t.z0 - p.z, 0, p.z - t.z0 - TILE), Math.max(0, p.y - 60)); }

  // Decide what each tile should show; requests run in the background, uploads happen one per frame.
  stream(p, q, now) {
    if (now - this.lastStream > 0.25) {
      this.lastStream = now;
      const list = this.tiles.map((t) => ({ t, d: this.dist(t, p) })).sort((a, b) => a.d - b.d); let hi = 0;
      for (const { t, d } of list) {
        t.d = d;
        const lod = d < 2200 ? 0 : d < 5000 ? 1 : d < 10000 ? 2 : 3;
        if (lod !== t.lod) { t.lod = lod; t.mesh.geometry = t.lods[lod] ||= this.tileGeometry(t.r, t.c, lod); }
        if (t.bld) for (const m of t.bld) { m.visible = d < q.buildings; m.geometry.setDrawRange(0, d < q.buildings * 0.36 * this.detail ? m.userData.all : m.userData.cut); m.castShadow = d < 400; }
        if (!t.near) continue;
        const wantHi = d < (q.hiTiles > 12 ? 4000 : 3000) && hi < q.hiTiles; if (wantHi) hi++;
        this.want(t, 'lo', d < 9000); this.want(t, 'hiT', wantHi || (t.hiT && hi < q.hiTiles && d < 4500 && !!++hi));
        if (d < q.buildings && !t.bldReq) { t.bldReq = true; job({ type: 'tile', url: `${DATA}buildings/${t.key}.json`, path: `buildings/${t.key}.json`, cx: t.x0 + 1000, cz: t.z0 + 1000 }).then(({ out }) => { if (t.bldReq) this.queue.push(() => { if (t.bldReq) this.addBuildings(t, out); this.lastStream = -9; }); }, this.onError); }
        else if (t.bldReq && d > q.buildings + 1500) { t.bldReq = false; this.dropBuildings(t); }
      }
      for (const t of this.trees) {
        const d = Math.hypot(Math.max(0, Math.abs(t.x - p.x) - 500), Math.max(0, Math.abs(t.z - p.z) - 500), Math.max(0, p.y - 60)); t.mesh.visible = d < q.trees * this.detail; if (!t.mesh.visible) continue;
        t.mesh.geometry = this.treeGeo[d < 90 ? 0 : d < 700 ? 1 : 2]; t.mesh.castShadow = d < 200;
      }
    }
    this.queue.shift()?.();
  }
  want(t, slot, yes) {
    const rq = slot + 'Req';
    if (yes && !t[rq]) {
      t[rq] = true; const path = `imagery/near_${t.key}${slot === 'lo' ? '_lo' : ''}.jpg`;
      this.photo(path).then(({ mips }) => { if (t[rq]) this.queue.push(() => { if (!t[rq] || t[slot]) return; t[slot] = this.texture(mips); this.renderer.initTexture(t[slot]); this.setTile(t, t.hiT || t.lo); }); }, this.onError);
    } else if (!yes && t[rq]) { t[rq] = false; if (t[slot]) { const old = t[slot]; t[slot] = null; this.setTile(t, t.hiT || t.lo || this.farTex); old.dispose(); } }
  }
  get pending() { return jobs.size + this.queue.length + this.tiles.filter((t) => (t.loReq && !t.lo) || (t.hiTReq && !t.hiT)).length; }

  // What, if anything, a point of the aircraft has run into
  collide(x, y, z) {
    const c = Math.floor((x + HALF) / TILE), r = Math.floor((z + HALF) / TILE), t = this.tiles[r * 16 + c];
    if (r < 0 || c < 0 || r > 15 || c > 15) return null;
    if (t.hit) { const b = t.hit.box, o = t.hit.off; for (let i = 0; i < b.length; i += 6) if (x > b[i] && x < b[i + 2] && z > b[i + 1] && z < b[i + 3] && y < b[i + 5] && y > b[i + 4] && inRing(t.hit.pts.subarray(o[i / 6], o[i / 6 + 1]), x, z)) return 'a building'; }
    const tc = this.treeCell.get(Math.floor((z + HALF) / 1000) * 32 + Math.floor((x + HALF) / 1000));
    if (tc) for (let i = 0; i < tc.l.length; i += 2) if (Math.abs(tc.l[i] - x) < 2.5 && Math.abs(tc.l[i + 1] - z) < 2.5 && y < this.hf.at(x, z) + tc.top[i / 2] * 0.95) return 'a tree';
    return null;
  }
}
export const roadRank = (r) => { const k = r.class || ''; return /motorway|trunk/.test(k) ? 2 : /primary|secondary/.test(k) ? 1 : 0; };
