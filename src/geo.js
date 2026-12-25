// Coordinates and terrain height sampling. No three.js here, so node can test it.
export const LAT0 = 40.9404, LON0 = -74.1318, MX = 84210, MZ = 111053;
export const HALF = 16000, N = 1025, CELL = (2 * HALF) / (N - 1);
export const toXZ = (lat, lon) => [(lon - LON0) * MX, -(lat - LAT0) * MZ];
export const toLatLon = (x, z) => [LAT0 - z / MZ, LON0 + x / MX];
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export class Heightfield {
  constructor(data) {
    if (data.length !== N * N) throw new Error(`height data has ${data.length} samples, expected ${N * N}`);
    this.d = data;
  }
  // Same triangle split as the full-detail terrain mesh, so wheels rest on what is drawn.
  at(x, z) {
    const gx = clamp((x + HALF) / CELL, 0, N - 1.0001), gz = clamp((z + HALF) / CELL, 0, N - 1.0001);
    const c = Math.floor(gx), r = Math.floor(gz), fx = gx - c, fz = gz - r, i = r * N + c, d = this.d;
    const h10 = d[i + 1], h01 = d[i + N];
    if (fx + fz <= 1) return d[i] + (h10 - d[i]) * fx + (h01 - d[i]) * fz;
    const h11 = d[i + N + 1];
    return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }
  // Level the ground under and beside a runway, blending out to natural terrain.
  flatten(rw, flat = 75, blend = 190) {
    const dx = rw.x2 - rw.x1, dz = rw.z2 - rw.z1, L2 = dx * dx + dz * dz;
    const pad = blend + 60;
    this.each(Math.min(rw.x1, rw.x2) - pad, Math.min(rw.z1, rw.z2) - pad, Math.max(rw.x1, rw.x2) + pad, Math.max(rw.z1, rw.z2) + pad, (x, z, i) => {
      const t = clamp(((x - rw.x1) * dx + (z - rw.z1) * dz) / L2, 0, 1);
      const dist = Math.hypot(x - rw.x1 - t * dx, z - rw.z1 - t * dz);
      const k = 1 - smooth(flat, blend, dist);
      this.d[i] += (rw.elev - this.d[i]) * k;
    });
  }
  each(x0, z0, x1, z1, fn) {
    const c0 = Math.max(0, Math.floor((x0 + HALF) / CELL)), c1 = Math.min(N - 1, Math.ceil((x1 + HALF) / CELL));
    const r0 = Math.max(0, Math.floor((z0 + HALF) / CELL)), r1 = Math.min(N - 1, Math.ceil((z1 + HALF) / CELL));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) fn(c * CELL - HALF, r * CELL - HALF, r * N + c);
  }
}

// Even-odd test on a flat [x0,z0,x1,z1,...] ring.
export function inRing(p, x, z) {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const zi = p[i + 1], zj = p[j + 1];
    if ((zi > z) !== (zj > z) && x < ((p[j] - p[i]) * (z - zi)) / (zj - zi) + p[i]) inside = !inside;
  }
  return inside;
}
export function bbox(p) {
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
  for (let i = 0; i < p.length; i += 2) { a = Math.min(a, p[i]); c = Math.max(c, p[i]); b = Math.min(b, p[i + 1]); d = Math.max(d, p[i + 1]); }
  return [a, b, c, d];
}
