// Atmosphere: single-scattering sky computed on the CPU into a small lookup texture, which the sky dome,
// haze and water all sample, plus raymarched low-resolution clouds and the shared material patch.
import * as THREE from '../vendor/three.module.js';
import { clamp, smooth, LAT0 } from './geo.js';

export const WEATHER = {
  clear: { name: 'Clear', cover: 0, base: 1600, thick: 500, vis: 120000, wind: 5, gust: 0.25, dir: 310, overcast: 0 },
  fair: { name: 'Fair-weather cumulus', cover: 0.42, base: 1350, thick: 650, vis: 80000, wind: 8, gust: 0.6, dir: 300, overcast: 0.04 },
  windy: { name: 'Windy, broken clouds', cover: 0.56, base: 1150, thick: 750, vis: 65000, wind: 19, gust: 1.7, dir: 320, overcast: 0.2 },
  overcast: { name: 'Overcast', cover: 0.92, base: 900, thick: 500, vis: 14000, wind: 10, gust: 0.7, dir: 80, overcast: 0.93 },
  mist: { name: 'Misty morning', cover: 0.2, base: 1500, thick: 350, vis: 4500, wind: 2, gust: 0.1, dir: 200, overcast: 0.35 },
};

const SUN = 20, RG = 6360e3, RT = 6420e3, W = 80, H = 40;
const BR = [5.802e-6, 13.558e-6, 33.1e-6], BM = 5e-6, BMX = 5.6e-6, BO = [0.65e-6, 1.881e-6, 0.085e-6];
const depthAt = (h) => [Math.exp(-h / 8000), Math.exp(-h / 1200), Math.max(0, 1 - Math.abs(h - 25000) / 15000)];

// Transmittance from height h towards the direction with cosine mu to the vertical
function transmittance(h, mu) {
  const r = RG + h, b = r * mu, disc = b * b - r * r + RG * RG;
  if (mu < 0 && disc > 0) return [0, 0, 0];
  const L = -b + Math.sqrt(b * b - r * r + RT * RT), n = 24; let dr = 0, dm = 0, dz = 0, t0 = 0;
  for (let i = 1; i <= n; i++) {
    const t1 = L * (i / n) ** 2, t = (t0 + t1) / 2, dt = t1 - t0; t0 = t1;
    const d = depthAt(Math.sqrt(r * r + t * t + 2 * r * mu * t) - RG);
    dr += d[0] * dt; dm += d[1] * dt; dz += d[2] * dt;
  }
  return [0, 1, 2].map((i) => Math.exp(-(BR[i] * dr + BMX * dm + BO[i] * dz)));
}
const TH = 24, TM = 96; let table;
function buildTable() {
  table = new Float32Array(TH * TM * 3);
  for (let i = 0; i < TH; i++) for (let j = 0; j < TM; j++) {
    const m = (j / (TM - 1)) * 2 - 1; // denser near the horizon
    table.set(transmittance(60000 * (i / (TH - 1)) ** 2, Math.sign(m) * m * m), (i * TM + j) * 3);
  }
}
function sunAt(h, mu, out) {
  const i = Math.round(Math.sqrt(clamp(h, 0, 60000) / 60000) * (TH - 1));
  const g = (Math.sign(mu) * Math.sqrt(Math.abs(mu)) * 0.5 + 0.5) * (TM - 1), j = Math.min(TM - 2, Math.floor(g)), f = g - j, k = (i * TM + j) * 3;
  for (let c = 0; c < 3; c++) out[c] = table[k + c] * (1 - f) + table[k + 3 + c] * f;
}

const lut = new Uint16Array(W * H * 4), lutTex = new THREE.DataTexture(lut, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
lutTex.minFilter = lutTex.magFilter = THREE.LinearFilter;

export const U = {
  uSky: { value: lutTex }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uAmb: { value: new THREE.Color() },
  uHaze: { value: new THREE.Vector2(1e-4, 1500) }, uCloud: { value: new THREE.Vector4(0, 1400, 600, 0) }, uCloudOff: { value: new THREE.Vector2() },
  uNoise: { value: null }, uNight: { value: 0 }, uTime: { value: 0 }, uOver: { value: 0 }, uInvExp: { value: 1 },
  uLand: { value: new THREE.Vector4() }, uLandDir: { value: new THREE.Vector3(0, 0, -1) }, // landing light
};

export const SKY_GLSL = /* glsl */`
uniform sampler2D uSky; uniform vec3 uSunDir, uSunCol, uAmb; uniform vec2 uHaze; uniform float uNight, uTime, uOver;
// Aerial photo to albedo: undo the blue cast in photographed shadows and add a little contrast.
vec3 photo(vec3 c){ c.b = min(c.b, mix(c.b, max(c.r, c.g), .8)); float l = dot(c, vec3(.3, .59, .11)); c = mix(vec3(l) * vec3(1.03, 1., .93), c, smoothstep(.0, .12, l) * .75 + .2); return c * mix(.62, 1.05, smoothstep(.0, .35, l)) * vec3(.74, .70, .65); }
vec3 skyColor(vec3 d){
  vec2 a = normalize(d.xz + 1e-6), s = normalize(uSunDir.xz + 1e-6);
  float az = acos(clamp(dot(a, s), -1., 1.)) / 3.14159265;
  float v = sqrt(asin(clamp(d.y, 0., 1.)) / 1.5707963);
  return texture2D(uSky, vec2((sqrt(az) * ${W - 1}. + .5) / ${W}., (v * ${H - 1}. + .5) / ${H}.)).rgb;
}
vec3 hazeExt(vec3 p, vec3 eye){
  float dy = p.y - eye.y, h = uHaze.y, e0 = exp(-max(eye.y, 0.) / h);
  float k = abs(dy) < 1. ? e0 : (e0 - exp(-max(p.y, 0.) / h)) * h / dy;
  return exp(-uHaze.x * max(k, 0.) * distance(p, eye) * vec3(.82, 1., 1.22));
}
vec3 applyHaze(vec3 c, vec3 p, vec3 eye){
  vec3 d = normalize(p - eye);
  return mix(skyColor(vec3(d.x, max(d.y, .012), d.z)), c, hazeExt(p, eye));
}`;
export const CLOUD_GLSL = /* glsl */`
precision highp sampler3D;
uniform sampler3D uNoise; uniform vec4 uCloud; uniform vec2 uCloudOff;
float cloudBase(vec3 p){
  float n = texture(uNoise, vec3(p.xz + uCloudOff, p.y * 1.4).xzy / 5200.).r;
  float big = texture(uNoise, vec3((p.xz + uCloudOff) / 19000., .37).xzy).r;
  return n * .72 + big * .42 - (1. - uCloud.x) * .86 - .12;
}
float cloudShadow(vec3 p, vec3 sun){
  if (uCloud.x < .01 || sun.y < .03) return 1.;
  vec3 q = p + sun * ((uCloud.y + uCloud.z * .3 - p.y) / max(sun.y, .12));
  if (q.y < p.y) return 1.;
  return 1. - .8 * smoothstep(0., .13, cloudBase(q));
}`;

// Adds world position, haze, cloud shadow and optional extras to a built-in material.
// bias: metres (plus fraction of distance) by which the surface is pulled towards the eye in depth only.
let patchId = 0;
export function patch(mat, { uniforms = {}, vertHead = '', vert = '', fragHead = '', color = '', end = '', bias = null, shadow = true } = {}) {
  const key = `p${patchId++}`;
  return (mat.userData.patch = (m) => {
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, U, m.userData.uniforms || uniforms);
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vW, vHz, vEx; varying float vCs;\n${SKY_GLSL}\n${CLOUD_GLSL}\n${vertHead}`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 wp_ = vec4(transformed, 1.);
          #ifdef USE_INSTANCING
          wp_ = instanceMatrix * wp_;
          #endif
          vW = (modelMatrix * wp_).xyz;
          { vec3 hd_ = normalize(vW - cameraPosition); vEx = hazeExt(vW, cameraPosition); vHz = skyColor(vec3(hd_.x, max(hd_.y, .012), hd_.z)) * (1. - vEx); vCs = ${shadow ? 'cloudShadow(vW, uSunDir)' : '1.'}; } // haze and cloud shadow vary slowly, so per vertex is enough\n${vert}
          ${bias ? `{ float d_ = length(mvPosition.xyz); mvPosition.xyz *= 1. - min(.5, (${bias[0].toFixed(3)} + d_ * ${bias[1].toFixed(5)}) / d_); gl_Position = projectionMatrix * mvPosition; }` : ''}`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW, vHz, vEx; varying float vCs; uniform vec4 uLand; uniform vec3 uLandDir;\n${SKY_GLSL}\n${CLOUD_GLSL}\n${fragHead}`)
        .replace('#include <map_fragment>', `#include <map_fragment>\n${color}`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${shadow ? 'reflectedLight.directDiffuse *= vCs;' : ''}`)
        .replace('#include <tonemapping_fragment>', `${end}
          if (uLand.w < 0.) { float lq = distance(vW, uLand.xyz); gl_FragColor.rgb -= diffuseColor.rgb * vEx * vec3(1., .66, .34) * uLand.w / (1. + lq * lq * .3); } // negative strength: a lantern that shines all round
          if (uLand.w > .5) { vec3 ll = vW - uLand.xyz; float ld = length(ll); gl_FragColor.rgb += diffuseColor.rgb * vEx * vec3(1., .94, .82) * smoothstep(.955, .992, dot(ll / ld, uLandDir)) * 260. / (ld * ld + 120.); }\ngl_FragColor.rgb = gl_FragColor.rgb * vEx + vHz;\n#include <tonemapping_fragment>`);
    };
    m.customProgramCacheKey = () => key;
    return m;
  })(mat);
}

const FSQ_VERT = `varying vec3 vDir; uniform mat4 uInvProj, uCamWorld;
void main(){ vec4 v = uInvProj * vec4(position.xy, 1., 1.); vDir = mat3(uCamWorld) * (v.xyz / v.w); gl_Position = vec4(position.xy, 1., 1.); }`;
const tri = new THREE.BufferGeometry();
tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));

export class Atmosphere {
  constructor(renderer, scene, noise, shadowSize) {
    this.r = renderer; this.weather = WEATHER.clear; this.hour = 10; this.exposure = 1; this.cloudScale = 0.33; this.steps = 26;
    const n3 = new THREE.Data3DTexture(noise, 64, 64, 64);
    n3.format = THREE.RGFormat; n3.minFilter = n3.magFilter = THREE.LinearFilter; n3.wrapS = n3.wrapT = n3.wrapR = THREE.RepeatWrapping; n3.unpackAlignment = 1; n3.needsUpdate = true;
    U.uNoise.value = n3; this.initTarget(4);
    buildTable();
    this.cam = { uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() } };
    this.moon = new THREE.Vector3(-0.45, 0.62, 0.3).normalize();

    this.dome = new THREE.Mesh(tri, new THREE.ShaderMaterial({
      uniforms: { ...U, ...this.cam, uMoon: { value: this.moon } }, vertexShader: FSQ_VERT, depthWrite: false,
      fragmentShader: `varying vec3 vDir; uniform vec3 uMoon; ${SKY_GLSL}
        float h31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        void main(){
          vec3 d = normalize(vDir), c = skyColor(d);
          float clear = 1. - uOver, mu = dot(d, uSunDir);
          float limb = smoothstep(.99998, .999991, mu); // slightly enlarged by glare
          c += uSunCol * limb * 900. * clear * step(-.02, d.y) + uSunCol * clear * (pow(max(mu, 0.), 1500.) * 2.2 + pow(max(mu, 0.), 120.) * .05);
          if (uNight > .02 && d.y > 0.) {
            vec3 g = d * 190., id = floor(g); float s = h31(id);
            float r = length(fract(g) - .5 - .25 * (vec3(h31(id + 7.), h31(id + 13.), h31(id + 29.)) - .5));
            c += step(.9965, s) * smoothstep(.22, .0, r) * mix(vec3(1., .8, .6), vec3(.7, .85, 1.), fract(s * 9e3)) * (.03 + .15 * pow(fract(s * 4e4), 5.)) * uNight * clear * smoothstep(0., .3, d.y);
            float m = dot(d, uMoon); c += vec3(.9, .92, 1.) * (smoothstep(.99996, .99998, m) * .55 + pow(max(m, 0.), 900.) * .012) * uNight * clear;
          }
          gl_FragColor = vec4(min(c, 4000.), 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.dome.frustumCulled = false; this.dome.renderOrder = 50; scene.add(this.dome);

    // Clouds: stored as (sun-lit part, ambient part, alpha, distance), so one low-resolution target serves colour and depth.
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.cloudScene = new THREE.Scene();
    this.cloudMat = new THREE.ShaderMaterial({
      uniforms: { ...U, ...this.cam, uSteps: { value: 26 }, uEye: { value: new THREE.Vector3() } }, vertexShader: FSQ_VERT, depthTest: false, depthWrite: false,
      fragmentShader: `varying vec3 vDir; uniform float uSteps; uniform vec3 uEye; ${SKY_GLSL} ${CLOUD_GLSL}
        float dens(vec3 p, float detail){
          float h = (p.y - uCloud.y) / uCloud.z;
          float prof = smoothstep(0., .12, h) * smoothstep(1., .35, h);
          float d = cloudBase(p) - (1. - prof) * .3;
          if (d <= 0. || detail < .5) return max(d, 0.);
          return max(0., d - (1. - texture(uNoise, (vec3(p.xz + uCloudOff * 1.1, p.y).xzy) / 830.).g) * .17);
        }
        void main(){
          vec3 d = normalize(vDir), o = uEye; gl_FragColor = vec4(0.);
          float b = uCloud.y, t = b + uCloud.z;
          if (abs(d.y) < .002) d.y = d.y < 0. ? -.002 : .002;
          float t0 = (b - o.y) / d.y, t1 = (t - o.y) / d.y, a = max(0., min(t0, t1)), z = min(max(t0, t1), 34000.);
          if (a >= z) return;
          z = min(z, a + 7000.);
          float n = uSteps, dt = (z - a) / n, T = 1., ls = 0., la = 0., wd = 0., ws = 0.;
          float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
          float mu = dot(d, uSunDir), ph = mix(.55 / pow(1.36 - 1.2 * mu, 1.5), .75, .6);
          for (float i = 0.; i < n; i++) {
            float s = a + (i + j) * dt; vec3 p = o + d * s;
            float q = dens(p, step(s, 16000.));
            if (q > .002) {
              float tau = q * .075;
              vec3 L = uSunDir;
              float od = (dens(p + L * 70., 0.) * 90. + dens(p + L * 210., 0.) * 190.) * .05;
              float sun = (exp(-od) + .35 * exp(-od * .25)) * (1. - .6 * exp(-q * 22.));
              float h = clamp((p.y - b) / uCloud.z, 0., 1.), k = 1. - exp(-tau * dt);
              ls += T * k * sun * ph; la += T * k * mix(.42, 1., h);
              wd += T * k * s; ws += T * k; T *= 1. - k;
              if (T < .02) break;
            }
          }
          float al = 1. - T; if (al < .004) return;
          gl_FragColor = vec4(ls, la, al, wd / max(ws, 1e-4));
        }`,
    });
    const cm = new THREE.Mesh(tri, this.cloudMat); cm.frustumCulled = false; this.cloudScene.add(cm);
    this.cloudQuad = new THREE.Mesh(tri, new THREE.ShaderMaterial({
      uniforms: { ...U, ...this.cam, uCl: { value: this.rt.texture }, uRes: { value: new THREE.Vector2() }, uEye: this.cloudMat.uniforms.uEye, uNF: { value: new THREE.Vector2() }, uFwd: { value: new THREE.Vector3() } },
      vertexShader: FSQ_VERT, transparent: true, premultipliedAlpha: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      fragmentShader: `varying vec3 vDir; uniform sampler2D uCl; uniform vec2 uRes, uNF; uniform vec3 uEye, uFwd; ${SKY_GLSL}
        void main(){
          vec2 uv = gl_FragCoord.xy / uRes, px = .8 / vec2(textureSize(uCl, 0));
          vec4 c0 = texture2D(uCl, uv + px * vec2(-.5, -1.)), c1 = texture2D(uCl, uv + px * vec2(1., -.5)), c2 = texture2D(uCl, uv + px * vec2(.5, 1.)), c3 = texture2D(uCl, uv + px * vec2(-1., .5));
          vec4 c = (c0 + c1 + c2 + c3) * .25;
          if (c.b < .004) discard;
          float dist = (c0.a*c0.b + c1.a*c1.b + c2.a*c2.b + c3.a*c3.b) / (c0.b + c1.b + c2.b + c3.b); vec3 d = normalize(vDir), p = uEye + d * dist;
          vec3 col = (uSunCol * c.r * .3 + uAmb * c.g * .33) / max(c.b, .01) + vec3(.011, .0075, .005) * uNight;
          vec3 ext = hazeExt(p, uEye) * smoothstep(34000., 14000., dist);
          col = mix(skyColor(d), col, ext);
          float a = c.b * mix(.0, 1., ext.g);
          float zv = dist * dot(d, uFwd), n = uNF.x, f = uNF.y;
          gl_FragDepth = clamp((f + n) / (f - n) * .5 + .5 - f * n / ((f - n) * zv), 0., 1.);
          gl_FragColor = vec4(col, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor = vec4(gl_FragColor.rgb * a, a);
        }`,
    }));
    this.cloudQuad.frustumCulled = false; this.cloudQuad.renderOrder = 60; scene.add(this.cloudQuad);

    this.sun = new THREE.DirectionalLight(0xffffff, 1); this.hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
    this.sun.castShadow = shadowSize > 0; if (shadowSize) this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    Object.assign(this.sun.shadow.camera, { left: -130, right: 130, top: 130, bottom: -130, near: 10, far: 2600 });
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.25;
    scene.add(this.sun, this.sun.target, this.hemi);
    this.envScene = new THREE.Scene(); // sky only, for aircraft reflections
    this.envDome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 24), new THREE.ShaderMaterial({ uniforms: U, side: THREE.BackSide, vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec3 vP; ${SKY_GLSL} void main(){ vec3 d = normalize(vP); vec3 g = (uSunCol * max(uSunDir.y, 0.) + uAmb) * vec3(.10, .11, .08) / 3.14; gl_FragColor = vec4(mix(g, skyColor(d), smoothstep(-.06, .02, d.y)), 1.); }` }));
    this.envScene.add(this.envDome); this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  sunDirection(hour) { // mid-September sun at this latitude, local solar time
    const dec = 0.045, lat = (LAT0 * Math.PI) / 180, ha = ((hour - 12) * Math.PI) / 12;
    const y = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha);
    const n = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(ha), e = -Math.cos(dec) * Math.sin(ha);
    return new THREE.Vector3(e, y, -n).normalize();
  }

  // Recompute everything that depends on sun position or weather. A few milliseconds.
  set(hour, weather) {
    this.hour = hour; this.weather = weather; const o = weather.overcast, sd = this.sunDirection(hour);
    U.uSunDir.value.copy(sd); U.uOver.value = o;
    const night = 1 - smooth(-0.14, 0.02, sd.y); U.uNight.value = night; this.night = night;
    U.uHaze.value.set(3.912 / weather.vis, 1500); U.uCloud.value.set(weather.cover, weather.base, weather.thick, 0);
    const T = transmittance(150, sd.y > -0.005 ? Math.max(sd.y, 0.002) : -1), hz = clamp((sd.y + 0.012) / 0.03, 0, 1), dim = (1 - o) ** 1.5;
    const sun = T.map((t) => SUN * t * hz);
    const rows = new Float32Array(W * H * 3), s = [0, 0, 0], irr = [0, 0, 0], r0 = RG + 200;
    for (let j = 0; j < H; j++) {
      const el = (j / (H - 1)) ** 2 * Math.PI / 2, mu = Math.max(Math.sin(el), 0.004), ce = Math.sqrt(1 - mu * mu);
      const L = -r0 * mu + Math.sqrt(r0 * r0 * mu * mu - r0 * r0 + RT * RT), n = 22;
      for (let i = 0; i < W; i++) {
        const az = (i / (W - 1)) ** 2 * Math.PI, sc = Math.hypot(sd.x, sd.z), cosT = mu * sd.y + ce * sc * Math.cos(az);
        const pr = 0.0596831 * (1 + cosT * cosT), g = 0.78, pm = (0.1193662 * (1 - g * g) * (1 + cosT * cosT)) / ((2 + g * g) * Math.pow(1 + g * g - 2 * g * cosT, 1.5));
        const od = [0, 0, 0], out = [0, 0, 0]; let t0 = 0;
        for (let k = 1; k <= n; k++) {
          const t1 = L * (k / n) ** 2, t = (t0 + t1) / 2, dt = t1 - t0; t0 = t1;
          const r = Math.sqrt(r0 * r0 + t * t + 2 * r0 * mu * t), h = r - RG, d = depthAt(h);
          const muS = (r0 * sd.y + t * cosT) / r; sunAt(h, muS, s);
          for (let c = 0; c < 3; c++) {
            const ext = BR[c] * d[0] + BMX * d[1] + BO[c] * d[2], e = Math.exp(-(od[c] + ext * dt * 0.5)); od[c] += ext * dt;
            out[c] += e * s[c] * dt * (BR[c] * d[0] * (pr + 0.055) + BM * d[1] * (pm + 0.03));
          }
        }
        const glow = 0.0085 * Math.exp(-el / 0.2) + 0.0006, w = Math.cos(el);
        for (let c = 0; c < 3; c++) rows[(j * W + i) * 3 + c] = out[c] * SUN + glow * [1, 0.66, 0.4][c] * (0.4 + 0.6 * night) + [0.0008, 0.0014, 0.0030][c];
        const dEl = ((j + 0.5) ** 2 - Math.max(0, j - 0.5) ** 2) / (H - 1) ** 2 * Math.PI / 2, dAz = 2 * ((i + 0.5) ** 2 - Math.max(0, i - 0.5) ** 2) / (W - 1) ** 2 * Math.PI;
        for (let c = 0; c < 3; c++) irr[c] += rows[(j * W + i) * 3 + c] * w * mu * dEl * dAz;
      }
    }
    // Under an overcast the sky tends to an even grey carrying part of the sun's energy.
    const total = [0, 1, 2].map((c) => irr[c] + sun[c] * Math.max(sd.y, 0.02)), grey = (total[0] * 0.3 + total[1] * 0.55 + total[2] * 0.15) * 0.4 / Math.PI;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) for (let c = 0; c < 4; c++) {
      const v = c < 3 ? rows[(j * W + i) * 3 + c] * (1 - o) + grey * [0.95, 1, 1.07][c] * (0.8 + 0.4 * j / H) * o : 1;
      lut[(j * W + i) * 4 + c] = THREE.DataUtils.toHalfFloat(Math.min(v, 6e4));
    }
    lutTex.needsUpdate = true;
    const amb = irr.map((v, c) => v * (1 - o) + grey * Math.PI * [0.95, 1, 1.07][c] * o);
    const ag = amb[0] * 0.3 + amb[1] * 0.55 + amb[2] * 0.15; for (let c = 0; c < 3; c++) amb[c] = (amb[c] * 0.42 + ag * 0.58) * 1.3; // multiple bounces the single-scattering sky leaves out
    const moonE = [0.018, 0.022, 0.034].map((v) => v * night * (1 - o));
    U.uSunCol.value.setRGB(...sun.map((v) => v * dim)); U.uAmb.value.setRGB(...amb);
    const useMoon = sd.y < -0.03;
    this.lightDir = useMoon ? this.moon : sd;
    this.sun.color.setRGB(...(useMoon ? moonE : sun.map((v) => v * dim))); this.sun.intensity = 1;
    this.hemi.color.setRGB(...amb); this.hemi.groundColor.setRGB(...amb.map((v, c) => (v + sun[c] * dim * Math.max(sd.y, 0)) * [0.13, 0.14, 0.1][c])); this.hemi.intensity = 1;
    const lum = (a) => a[0] * 0.21 + a[1] * 0.72 + a[2] * 0.07;
    this.exposure = clamp(0.40 * Math.pow(22 / (lum(sun) * dim * Math.max(sd.y, 0) + lum(amb) + 0.03), 0.62) * (1 - 0.28 * this.weather.overcast), 0.3, 8);
    this.r.toneMappingExposure = this.exposure; U.uInvExp.value = 1 / this.exposure;
    this.env?.dispose(); this.env = this.pmrem.fromScene(this.envScene, 0, 0.1, 100); return this.env.texture;
  }

  update(dt, cam, focus, windVec) {
    U.uTime.value += dt; U.uCloudOff.value.x -= windVec[0] * dt * 1.4; U.uCloudOff.value.y -= windVec[2] * dt * 1.4;
    this.sun.target.position.copy(focus); this.sun.position.copy(focus).addScaledVector(this.lightDir, 1200);
    this.cam.uInvProj.value.copy(cam.projectionMatrixInverse); this.cam.uCamWorld.value.copy(cam.matrixWorld);
    this.cloudMat.uniforms.uEye.value.copy(cam.position);
    this.cloudQuad.visible = this.weather.cover > 0.01;
  }
  // The world is drawn at a reduced, adjustable resolution in linear light, then sharpened, tone mapped and scaled up.
  initTarget(samples) {
    this.world = new THREE.WebGLRenderTarget(4, 4, { samples, type: THREE.UnsignedInt101111Type, format: THREE.RGBFormat });
    this.present = new THREE.Mesh(tri, new THREE.ShaderMaterial({ uniforms: { t: { value: this.world.texture } }, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 u; void main(){ u = position.xy * .5 + .5; gl_Position = vec4(position.xy, 1., 1.); }',
      fragmentShader: `varying vec2 u; uniform sampler2D t; vec3 q(vec2 o){ vec3 c = texture2D(t, u + o).rgb * toneMappingExposure; return c / (1. + max(c.r, max(c.g, c.b))); }
        void main(){ vec2 p = 1. / vec2(textureSize(t, 0)); vec3 c = q(vec2(0.)), a = q(vec2(p.x, 0.)), b = q(vec2(-p.x, 0.)), d = q(vec2(0., p.y)), e = q(vec2(0., -p.y));
          c = clamp(c + (c - (a + b + d + e) * .25) * .55, min(c, min(min(a, b), min(d, e))), max(c, max(max(a, b), max(d, e))));
          gl_FragColor = vec4(c / (1. - max(c.r, max(c.g, c.b))) / toneMappingExposure, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` })); this.present.frustumCulled = false; this.presentScene = new THREE.Scene(); this.presentScene.add(this.present);
  }
  renderWorld(scene, cam, scale) {
    const s = this.r.getDrawingBufferSize(new THREE.Vector2()), w = Math.round(s.x * scale), h = Math.round(s.y * scale); if (this.world.width !== w || this.world.height !== h) this.world.setSize(w, h);
    this.renderClouds(cam); this.r.setRenderTarget(this.world); this.r.clear(); this.r.render(scene, cam); this.r.setRenderTarget(null); this.r.render(this.presentScene, cam);
  }
  renderClouds(cam) {
    if (!this.cloudQuad.visible) return;
    const s = new THREE.Vector2(this.world.width, this.world.height), w = Math.max(64, Math.round(s.x * this.cloudScale)), h = Math.max(36, Math.round(s.y * this.cloudScale));
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    const q = this.cloudQuad.material.uniforms; q.uRes.value.copy(s); q.uNF.value.set(cam.near, cam.far); cam.getWorldDirection(q.uFwd.value);
    this.cloudMat.uniforms.uSteps.value = this.steps;
    this.r.setRenderTarget(this.rt); this.r.clear(); this.r.render(this.cloudScene, cam);
  }
}
