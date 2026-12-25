// Six-degree-of-freedom light single (Cessna 172 class) in SI units. No three.js here, so node can test it.
// World: x east, y up, z south. Body: x right, y up, -z forward (three.js convention).
// Aerodynamic terms use the usual names: p roll right, q pitch up, r yaw right, alpha, beta.
import { clamp } from './geo.js';
export const KT = 0.514444, FT = 0.3048, G = 9.80665, RHO0 = 1.225, DEG = Math.PI / 180;

const M = 1000, S = 16.2, B = 11.0, C = 1.49, Ixx = 1285, Iyy = 1825, Izz = 2667;
const CL0 = 0.31, CLA = 4.9, CD0 = 0.0365, K = 0.058, PANEL_Y = 0.22 * B;
const PROP_D = 1.93, PROP_A = Math.PI * PROP_D * PROP_D / 4, P_MAX = 134000, RPM_MAX = 2700, I_ENG = 1.9;
export const EYE_HEIGHT = 1.32; // CG above the ground at rest

// position, spring N/m, damper N s/m
const GEAR = [
  { p: [0, -1.32, -1.3], k: 36000, c: 3200, nose: true },
  { p: [-1.28, -1.32, 0.36], k: 60000, c: 6500 },
  { p: [1.28, -1.32, 0.36], k: 60000, c: 6500 },
];
const HULL = [
  { p: [-5.45, 0.75, -0.2], n: 'wing' }, { p: [5.45, 0.75, -0.2], n: 'wing' }, { p: [0, -1.05, -2.15], n: 'propeller' },
  { p: [0, -0.62, 0.9], n: 'belly' }, { p: [0, 1.6, 4.9], n: 'tail fin' }, { p: [0, -0.35, 4.7], n: 'tail', soft: true },
];

export const density = (y) => RHO0 * Math.pow(Math.max(0.1, 1 - 2.25577e-5 * y), 4.2559);
export const stallAngle = (flaps) => (17.6 - flaps * 0.055) * DEG;

// Lift curve with a smooth break into flat-plate behaviour. Returns [CL, separation 0..1].
export function liftCoef(a, flaps) {
  const as = stallAngle(flaps), neg = -12 * DEG, w = 0.75 * DEG;
  const s = 1 / (1 + Math.exp(clamp(-(a - as) / w, -50, 50))) + 1 / (1 + Math.exp(clamp((a - neg) / w, -50, 50)));
  const lin = CL0 + CLA * a + flaps * 0.026 * (1 - flaps * 0.004);
  return [(1 - s) * lin + s * 1.05 * Math.sin(2 * a), s];
}

export function rotate(q, v) {
  const [x, y, z, w] = q, [a, b, c] = v;
  const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx];
}
const conj = (q) => [-q[0], -q[1], -q[2], q[3]];
const mulQ = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
// heading clockwise from north, pitch up, bank right
export function attitude(hdg, pitch, bank = 0) {
  const ax = (i, t) => { const q = [0, 0, 0, Math.cos(t / 2)]; q[i] = Math.sin(t / 2); return q; };
  return mulQ(mulQ(ax(1, -hdg), ax(0, pitch)), ax(2, -bank));
}

function propeller(rpm, V, rho) {
  const n = Math.max(rpm, 60) / 60, J = Math.max(0, V) / (n * PROP_D);
  const ct = Math.max(-0.06, 0.1 - 0.0217 * J - 0.0626 * J * J);
  const e = Math.max(0, J - 0.85), cp = Math.max(-0.03, 0.062 - 0.0309 * J * J - 0.143 * e * e);
  return { T: ct * rho * n * n * PROP_D ** 4, Q: (cp * rho * n * n * PROP_D ** 5) / (2 * Math.PI) };
}
function engineTorque(rpm, thr, rho) {
  const full = (P_MAX * (rho / RHO0)) / ((RPM_MAX * Math.PI) / 30);
  const over = rpm > 2750 ? (rpm - 2750) / 150 : 0;
  return full * (0.1 + 0.9 * thr - over);
}

export class Aircraft {
  constructor() {
    this.ctl = { pitch: 0, roll: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }; // flaps in degrees, trim -1..1
    this.reset();
  }
  reset(o = {}) {
    this.pos = [...(o.pos || [0, EYE_HEIGHT, 0])];
    this.vel = [...(o.vel || [0, 0, 0])];
    this.q = o.q || attitude(o.hdg || 0, 0);
    this.w = [0, 0, 0];
    this.rpm = o.rpm ?? 700;
    this.flaps = this.ctl.flaps;
    this.crashed = null; this.onGround = false; this.gearLoad = [0, 0, 0]; this.sink = 0;
    this.gust = [0, 0, 0, 0]; this.nz = 1;
    this.out = {};
    this.evaluate({ ground: () => -1e4, wind: [0, 0, 0] });
  }

  // Forces and moments at the current state. Returns world acceleration and body angular acceleration.
  evaluate(env) {
    const c = this.ctl, y = this.pos[1], rho = density(y), ground = env.ground(this.pos[0], this.pos[2]);
    const agl = y - ground;
    // Wind falls off towards the ground (1/7 power law, reference 300 m).
    const shear = Math.pow(clamp(agl, 2, 300) / 300, 1 / 7), wd = env.wind;
    const va = rotate(conj(this.q), [
      this.vel[0] - wd[0] * shear - this.gust[0], this.vel[1] - wd[1] - this.gust[1], this.vel[2] - wd[2] * shear - this.gust[2]]);
    const u = -va[2], v = va[0], w = -va[1], V = Math.hypot(u, v, w);
    const p = -this.w[2] + this.gust[3], q = this.w[0], r = -this.w[1];
    const alpha = V > 1 ? Math.atan2(w, u) : 0, beta = V > 1 ? Math.asin(clamp(v / V, -1, 1)) : 0;
    const qbar = 0.5 * rho * V * V, dampV = 0.25 * rho * V;

    let Fx = 0, Fy = 0, Fz = 0, L = 0, Mm = 0, Nn = 0; // aerodynamic axes: forward, right, down

    // Wing as two panels, which yields roll damping, yaw-roll coupling and wing drop at the stall.
    const hb = Math.max(0.05, (agl + 0.8) / B), ge = (16 * hb) ** 2 / (1 + (16 * hb) ** 2);
    let sep = 0, CLm = 0;
    for (const side of [-1, 1]) {
      const yp = side * PANEL_Y, ul = u - r * yp, wl = w + p * yp, a = V > 1 ? Math.atan2(wl, ul) : 0;
      const [cl0, s] = liftCoef(a, this.flaps), cl = cl0 * (1 + 0.08 * (1 - ge));
      const qs = 0.5 * rho * (ul * ul + wl * wl) * (S / 2);
      const cd = CD0 + K * cl * cl * ge + this.flaps * 0.0013 + s * 1.1 * Math.sin(a) ** 2;
      const Lf = qs * cl, D = qs * cd, sa = Math.sin(a), ca = Math.cos(a);
      const f = Lf * sa - D * ca, d = -Lf * ca - D * sa;
      Fx += f; Fz += d; L += yp * d; Nn += -yp * f; sep += s / 2; CLm += cl / 2;
    }

    const prop = propeller(this.rpm, u, rho);
    Fx += prop.T;
    const qTail = qbar + 0.55 * Math.max(0, prop.T) / PROP_A; // slipstream over the tail
    const de = -(c.pitch * 0.42 + c.trim * 0.3), da = c.roll * 0.3, dr = c.yaw * 0.3;
    const side = u >= 0 ? 1 : 0.3;
    Fz += -qTail * S * 0.43 * de;
    Fy += qbar * S * -0.31 * beta - qTail * S * 0.187 * dr;
    L += qbar * S * B * (-0.089 * beta + 0.178 * da * (1 - 0.65 * sep)) - prop.Q;
    Mm += qbar * S * C * (0.012 - 0.89 * clamp(alpha, -0.6, 0.6) - 0.0022 * this.flaps - 0.16 * sep) * side + qTail * S * C * -1.28 * de;
    Mm += dampV * S * C * C * -16 * q;
    Nn += qbar * S * B * (0.065 * beta - 0.016 * da) + qTail * S * B * 0.0657 * dr + dampV * S * B * B * -0.099 * r;
    Nn -= prop.T * (0.03 + 0.35 * clamp(alpha, 0, 0.3)); // P-factor and spiral slipstream, nose left
    if (V < 8) { L -= 400 * p; Mm -= 400 * q; Nn -= 400 * r; } // residual air damping when almost still

    // Back to body axes, then add ground contact in world axes.
    const F = rotate(this.q, [Fy, -Fz, -Fx]);
    const T = [Mm, -Nn, -L];
    const aeroNz = -Fz / (M * G);
    this.contact = false;
    if (agl < 8) this.groundForces(env, F, T);

    // Euler's equations about the principal axes
    const wx = this.w[0], wy = this.w[1], wz = this.w[2];
    const acc = [F[0] / M, F[1] / M - G, F[2] / M];
    const dw = [(T[0] - (Ixx - Izz) * wy * wz) / Iyy, (T[1] - (Iyy - Ixx) * wz * wx) / Izz, (T[2] - (Izz - Iyy) * wx * wy) / Ixx];
    const o = this.out;
    o.tas = V; o.ias = Math.sqrt(2 * qbar / RHO0) * (u < 0 ? 0 : 1); o.alpha = alpha; o.beta = beta; o.agl = agl; o.cl = CLm; o.sep = sep;
    o.thrust = prop.T; o.propQ = prop.Q; o.rho = rho; o.p = p; o.q = q; o.r = r; o.aeroNz = aeroNz;
    o.stallWarn = V > 14 && alpha > stallAngle(this.flaps) - 4.5 * DEG;
    o.lat = Fy / (M * G);
    return { acc, dw };
  }

  groundForces(env, F, T) {
    const c = this.ctl;
    const fwd = rotate(this.q, [0, 0, -1]);
    for (let i = 0; i < 3; i++) {
      const g = GEAR[i], arm = rotate(this.q, g.p), px = this.pos[0] + arm[0], pz = this.pos[2] + arm[2];
      const pen = env.ground(px, pz) - (this.pos[1] + arm[1]);
      this.gearLoad[i] = 0;
      if (pen <= 0) continue;
      this.contact = true;
      const ww = rotate(this.q, this.w);
      const vp = [this.vel[0] + ww[1] * arm[2] - ww[2] * arm[1], this.vel[1] + ww[2] * arm[0] - ww[0] * arm[2], this.vel[2] + ww[0] * arm[1] - ww[1] * arm[0]];
      const N = Math.max(0, g.k * pen - g.c * vp[1] + (pen > 0.25 ? (pen - 0.25) * 400000 : 0));
      this.gearLoad[i] = N;
      if (-vp[1] > this.sink) this.sink = -vp[1];
      // Wheel direction on the ground plane. The nose wheel steers less as speed rises.
      let hx = fwd[0], hz = fwd[2]; const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl;
      if (g.nose) {
        const st = c.yaw * 0.42 / (1 + Math.hypot(this.vel[0], this.vel[2]) / 9), cs = Math.cos(st), sn = Math.sin(st);
        [hx, hz] = [hx * cs - hz * sn, hx * sn + hz * cs];
      }
      const vl = vp[0] * hx + vp[2] * hz, vs = -vp[0] * hz + vp[2] * hx; // along and to the right of the wheel
      const paved = env.paved ? env.paved(px, pz) : true;
      const roll = (paved ? 0.018 : 0.06) + (g.nose ? 0 : c.brake * (paved ? 0.45 : 0.3));
      const fl = -roll * N * vl / (Math.abs(vl) + 0.15);
      const fs = -(paved ? 0.75 : 0.5) * N * clamp(vs / (0.14 * Math.abs(vl) + 0.35), -1, 1);
      const f = [fl * hx - fs * hz, N, fl * hz + fs * hx];
      F[0] += f[0]; F[1] += f[1]; F[2] += f[2];
      const m = rotate(conj(this.q), [arm[1] * f[2] - arm[2] * f[1], arm[2] * f[0] - arm[0] * f[2], arm[0] * f[1] - arm[1] * f[0]]);
      T[0] += m[0]; T[1] += m[1]; T[2] += m[2];
      if (pen > 0.55) this.crashed = 'Landing gear collapsed';
    }
    for (const h of HULL) {
      const arm = rotate(this.q, h.p), pen = env.ground(this.pos[0] + arm[0], this.pos[2] + arm[2]) - (this.pos[1] + arm[1]);
      if (pen <= 0) continue;
      if (h.soft && pen < 0.4) { // tail skid: springy, survivable
        const N = 30000 * pen, m = rotate(conj(this.q), [-arm[2] * N, 0, arm[0] * N]);
        F[1] += N; T[0] += m[0]; T[2] += m[2]; continue;
      }
      this.crashed = `Hit the ground (${h.n})`;
    }
  }

  step(dt, env) {
    if (this.crashed) return;
    const c = this.ctl;
    this.flaps += clamp(c.flaps - this.flaps, -5 * dt, 5 * dt); // flap motor, about 5 degrees a second
    // Turbulence: first-order filtered noise, scaled by airspeed over a length scale.
    const tb = env.turb || 0;
    if (tb > 0) {
      const V = Math.max(10, this.out.tas), ls = clamp(this.out.agl, 30, 300), a = Math.exp(-V * dt / ls), b = Math.sqrt(1 - a * a);
      const rnd = env.random || Math.random, n = () => (rnd() + rnd() + rnd() - 1.5) * 2;
      const fade = clamp(this.out.agl / 12, 0.15, 1);
      for (let i = 0; i < 3; i++) this.gust[i] = this.gust[i] * a + b * n() * tb * (i === 1 ? 0.7 : 1) * fade;
      this.gust[3] = this.gust[3] * a + b * n() * tb * 0.035 * fade;
    } else this.gust = [0, 0, 0, 0];

    const { acc, dw } = this.evaluate(env);
    const wEng = (this.rpm * Math.PI) / 30;
    this.rpm = clamp(((wEng + ((engineTorque(this.rpm, c.throttle, this.out.rho) - this.out.propQ) / I_ENG) * dt) * 30) / Math.PI, 300, 3000);
    for (let i = 0; i < 3; i++) { this.vel[i] += acc[i] * dt; this.w[i] = clamp(this.w[i] + dw[i] * dt, -8, 8); }
    for (let i = 0; i < 3; i++) this.pos[i] += this.vel[i] * dt;
    const [x, y, z] = this.w, dq = mulQ(this.q, [x * dt / 2, y * dt / 2, z * dt / 2, 0]);
    const q = this.q.map((v, i) => v + dq[i]), l = Math.hypot(...q);
    this.q = q.map((v) => v / l);
    this.onGround = this.contact;
    if (!this.contact) this.sink = 0;
    else if (this.sink > 4.2) this.crashed = `Hard landing (${Math.round(this.sink / FT * 60)} ft/min)`;
    const up = rotate(this.q, [0, 1, 0]);
    const g = ((acc[0]) * up[0] + (acc[1] + G) * up[1] + acc[2] * up[2]) / G;
    this.nz += (g - this.nz) * Math.min(1, dt * 12);
    if (!Number.isFinite(this.pos[0] + this.pos[1] + this.pos[2] + this.q[3] + this.rpm)) throw new Error('flight model produced a non-finite state');
  }

  get euler() {
    const f = rotate(this.q, [0, 0, -1]), r = rotate(this.q, [1, 0, 0]), u = rotate(this.q, [0, 1, 0]);
    return { hdg: (Math.atan2(f[0], -f[2]) + 2 * Math.PI) % (2 * Math.PI), pitch: Math.asin(clamp(f[1], -1, 1)), bank: Math.atan2(-r[1], u[1]) };
  }

  // Set up steady level flight at a true airspeed: Newton on pitch, throttle and elevator trim.
  trimLevel(V, pos, hdg, wind = [0, 0, 0]) {
    const c = this.ctl, air = { ground: () => -1e4, wind: [0, 0, 0] };
    const dir = [Math.sin(hdg), 0, -Math.cos(hdg)];
    this.reset({ pos });
    this.pos = [...pos]; this.flaps = c.flaps; c.pitch = c.roll = c.yaw = 0;
    const residual = (s) => {
      this.q = attitude(hdg, s[0]); this.vel = [dir[0] * V, 0, dir[2] * V]; this.w = [0, 0, 0];
      c.throttle = s[1]; c.trim = s[2];
      let lo = 300, hi = 3000;
      for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; engineTorque(m, s[1], density(pos[1])) > propeller(m, V, density(pos[1])).Q ? (lo = m) : (hi = m); }
      this.rpm = lo;
      const { acc, dw } = this.evaluate(air);
      return [acc[0] * dir[0] + acc[2] * dir[2], acc[1], dw[0]];
    };
    let s = [0.03, 0.6, 0];
    for (let it = 0; it < 30; it++) {
      const f = residual(s), e = 1e-5;
      if (Math.max(...f.map(Math.abs)) < 1e-7) break;
      const J = [0, 1, 2].map((j) => { const t = [...s]; t[j] += e; return residual(t).map((v, i) => (v - f[i]) / e); }); // J[col][row]
      const [a, b, d] = J, det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const D = det([a, b, d]);
      s = [s[0] - det([f, b, d]) / D, s[1] - det([a, f, d]) / D, s[2] - det([a, b, f]) / D];
    }
    const err = Math.max(...residual(s).map(Math.abs));
    this.vel = [this.vel[0] + wind[0], wind[1], this.vel[2] + wind[2]];
    this.out.agl = 1000;
    return { pitch: s[0], throttle: s[1], trim: s[2], rpm: this.rpm, err };
  }
}
