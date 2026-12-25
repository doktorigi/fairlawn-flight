// The Great Falls of the Passaic: rock face, falling curtain, plunge-pool foam and drifting mist.
import * as THREE from '../vendor/three.module.js';
import { patch, U, SKY_GLSL } from './sky.js';

export class Falls {
  constructor(scene, world, { crest, top, bottom }) {
    let C = Array.isArray(crest[0]) ? crest.map((c) => [c[0], c[1]]) : crest.reduce((o, v, i) => (i % 2 ? o[o.length - 1].push(v) : o.push([v]), o), []);
    const len = [0]; for (let i = 1; i < C.length; i++) len.push(len[i - 1] + Math.hypot(C[i][0] - C[i - 1][0], C[i][1] - C[i - 1][1]));
    const L = len.at(-1), at = (s) => { let i = 1; while (i < C.length - 1 && len[i] < s) i++; const t = (s - len[i - 1]) / (len[i] - len[i - 1]), a = C[i - 1], b = C[i]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
    const dx = (C.at(-1)[0] - C[0][0]) / L, dz = (C.at(-1)[1] - C[0][1]) / L, n0 = Math.hypot(dx, dz); let ox = -dz / n0, oz = dx / n0;
    const [mx, mz] = at(L / 2), lv = (s) => world.waterLevel(mx + ox * s, mz + oz * s) ?? world.ground(mx + ox * s, mz + oz * s);
    if (lv(14) > lv(-14)) { ox = -ox; oz = -oz; } // point downstream
    this.pos = new THREE.Vector3(mx, (top + bottom) / 2, mz); this.out = [ox, oz]; this.top = top; this.bottom = bottom; this.length = L;
    const jag = (s, k) => Math.sin(s * 0.9 + k * 2.1) * 0.7 + Math.sin(s * 2.3 + k * 5.7) * 0.45;
    const sheet = (n, rows, fn, ext = 0) => {
      const pos = [], uv = [], idx = [], w = n + 1;
      for (let j = 0; j <= rows; j++) for (let i = 0; i <= n; i++) { const s = -ext + ((L + 2 * ext) * i) / n, t = j / rows, [a, b] = at(s), [o, y] = fn(s, t); pos.push(a + ox * o, y, b + oz * o); uv.push(s, t); }
      for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) { const a = j * w + i; idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
    };
    const H = top - bottom;
    const rock = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    patch(rock, { bias: [0.3, 0.003], color: 'float rk = texture(uNoise, vec3(vW.x / 3.1, vW.y / 19., vW.z / 3.1)).g, r2 = texture(uNoise, vW / 13.).r; diffuseColor.rgb = mix(vec3(.05, .042, .036), vec3(.19, .155, .125), rk * .8 + r2 * .35 - .1) * mix(.55, 1., r2);' });
    // Rock walls all round the cut-out gorge, from the rim down into the water, with basalt-like ledges
    const ring = world.gorge.ring, wp = [], wi = [], rows = 9; let area = 0; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) area += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
    const P = []; for (let i = 0; i < ring.length; i += 2) { const k = (i + 2) % ring.length, dx2 = ring[k] - ring[i], dz2 = ring[k + 1] - ring[i + 1], l = Math.hypot(dx2, dz2), m = Math.max(1, Math.round(l / 2.5)); for (let q = 0; q < m; q++) P.push([ring[i] + (dx2 * q) / m, ring[i + 1] + (dz2 * q) / m]); }
    const Np = P.length; P.forEach(([x, z], i) => {
      const a = P[(i + Np - 1) % Np], b = P[(i + 1) % Np], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, sg = area > 0 ? 1 : -1, nx = (-(b[1] - a[1]) / l) * sg, nz = ((b[0] - a[0]) / l) * sg, y0 = world.hf.at(x, z) + 0.15, y1 = bottom - 1.2, drop = Math.max(0, y0 - y1);
      for (let r = 0; r <= rows; r++) { const t = r / rows, o = r === 0 ? -0.5 : (0.15 + 1.5 * t + jag(i * 1.7, r * 2.3) * 0.45) * Math.min(1, drop / 8); wp.push(x + nx * o, y0 - drop * t, z + nz * o); }
      if (Math.hypot(P[i][0] - b[0], P[i][1] - b[1]) < 9) for (let r = 0; r < rows; r++) { const A = i * (rows + 1) + r, B = ((i + 1) % Np) * (rows + 1) + r; wi.push(A, A + 1, B, B, A + 1, B + 1); }
    });
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3)); wg.setIndex(wi); const fg = wg.toNonIndexed(); fg.computeVertexNormals(); const face = new THREE.Mesh(fg, rock); face.receiveShadow = face.castShadow = true;
    const water = new THREE.ShaderMaterial({ uniforms: U, transparent: true, side: THREE.DoubleSide, depthWrite: false,
      vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vW = position; vec4 mv = modelViewMatrix * vec4(position, 1.); float d = length(mv.xyz); mv.xyz *= 1. - min(.4, (1.6 + d * .008) / d); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `precision highp sampler3D; uniform sampler3D uNoise; varying vec2 vUv; varying vec3 vW; ${SKY_GLSL}
        void main(){
          float t = vUv.y, fall = sqrt(t + .03) * 1.9 - uTime * .62;
          float a = texture(uNoise, vec3(vUv.x / 9., fall * .5, .2)).g, b = texture(uNoise, vec3(vUv.x / 2.6, fall * 1.1, .6)).g, c = texture(uNoise, vec3(vUv.x / 31., .5, .1)).r;
          float body = a * .55 + b * .6 + c * .5, edge = smoothstep(0., 4., vUv.x) * smoothstep(${L.toFixed(1)}, ${(L - 4).toFixed(1)}, vUv.x);
          float al = smoothstep(.46 - t * .1, 1., body) * edge * smoothstep(1.0, .93, t);
          vec3 E = (uSunCol * max(uSunDir.y, 0.) * .75 + uAmb) / 3.14 + vec3(.10, .08, .05) * uNight;
          vec3 col = mix(vec3(.20, .24, .22), vec3(.74, .77, .78), smoothstep(.35, 1.05, body + t * .18)) * E;
          gl_FragColor = vec4(applyHaze(col, vW, cameraPosition), clamp(al * 1.25, 0., .97));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` });
    const curtain = new THREE.Mesh(sheet(Math.ceil(L / 1.5), 16, (s, t) => [0.6 + jag(s, 0) * 0.5 + 4.6 * Math.sqrt(t) + jag(s, t * 5) * 0.35 * t, top + 0.15 - H * t]), water); curtain.renderOrder = 7;
    // foam where the water lands
    const foamMat = water.clone(); foamMat.uniforms = U; foamMat.fragmentShader = `precision highp sampler3D; uniform sampler3D uNoise; varying vec2 vUv; varying vec3 vW; ${SKY_GLSL}
        void main(){ float n = texture(uNoise, vec3(vW.xz / 7., uTime * .06)).g * .6 + texture(uNoise, vec3(vW.zx / 19. + uTime * .02, .4)).r * .6; float al = smoothstep(.25, .9, n + .55 * (1. - vUv.y * 1.6)) * smoothstep(1., .5, vUv.y) * smoothstep(-2., 6., vUv.x) * smoothstep(${(L + 2).toFixed(1)}, ${(L - 7).toFixed(1)}, vUv.x);
          vec3 E = (uSunCol * max(uSunDir.y, 0.) * .75 + uAmb) / 3.14 + vec3(.06, .05, .03) * uNight; gl_FragColor = vec4(applyHaze(vec3(.68, .71, .70) * E, vW, cameraPosition), al * .92);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`;
    const foam = new THREE.Mesh(sheet(30, 6, (s, t) => [1 + t * 17, bottom + 0.35], 2), foamMat); foam.renderOrder = 6;
    // mist, animated entirely in the vertex shader
    const N = 130, p = new Float32Array(N * 3), sd = new Float32Array(N * 4); for (let i = 0; i < N; i++) { const [a, b] = at(L * ((i * 0.618) % 1)); p.set([a, bottom, b], i * 3); sd.set([(i * 0.377) % 1, (i * 0.713) % 1, (i * 0.531) % 1, (i * 0.247) % 1], i * 4); }
    const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.BufferAttribute(p, 3)); mg.setAttribute('seed', new THREE.BufferAttribute(sd, 4));
    this.px = { value: 900 };
    const mist = new THREE.Points(mg, new THREE.ShaderMaterial({ uniforms: { ...U, uPx: this.px, uO: { value: new THREE.Vector3(ox, H, oz) } }, transparent: true, depthWrite: false,
      vertexShader: `attribute vec4 seed; uniform float uPx, uTime; uniform vec3 uO; varying float vA; varying vec3 vW;
        void main(){ float t = fract(uTime * (.045 + .035 * seed.x) + seed.y); vec3 q = position + vec3(uO.x, 0., uO.z) * (3. + seed.z * 13. + t * 22.); q.y += t * (.55 + .75 * seed.w) * uO.y * 1.15 + sin(seed.x * 40. + uTime * .5) * 1.2; vW = q;
          vec4 mv = modelViewMatrix * vec4(q, 1.); float d = length(mv.xyz); mv.xyz *= 1. - min(.4, (4. + d * .01) / d); vA = smoothstep(0., .15, t) * pow(1. - t, 1.4) * .26; gl_PointSize = min(uPx * (7. + 15. * t) / d, 420.); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vA; varying vec3 vW; ${SKY_GLSL} void main(){ float r = length(gl_PointCoord - .5) * 2., k = smoothstep(1., 0., r); vec3 E = (uSunCol * .5 * smoothstep(0., .2, uSunDir.y) + uAmb) / 3.14 + vec3(.05, .045, .03) * uNight; gl_FragColor = vec4(applyHaze(E * .95, vW, cameraPosition), vA * k * k * (3. - 2. * k));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` })); mist.frustumCulled = false; mist.renderOrder = 58;
    this.group = new THREE.Group(); this.group.add(face, foam, curtain, mist); scene.add(this.group);
  }
  update(now, eye, px) { const d = this.pos.distanceTo(eye); this.group.visible = d < 9000; if (px) this.px.value = px; }
}
