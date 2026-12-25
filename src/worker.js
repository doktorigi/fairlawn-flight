// Background work: cloud noise volume, building geometry per tile, and photo decoding with BC1 compression.
import { ShapeUtils, Vector2 } from '../vendor/three.core.js';

const hash = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };

function noiseVolume(n = 64) {
  const out = new Uint8Array(n * n * n * 2);
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const grids = (f) => Array.from({ length: f * f * f }, () => [rnd(), rnd(), rnd()]);
  const worley = (f) => { const g = grids(f); return (x, y, z) => {
    x *= f; y *= f; z *= f; const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z); let m = 9;
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) {
      const X = xi + a, Y = yi + b, Z = zi + c, p = g[((X + f) % f) * f * f + ((Y + f) % f) * f + ((Z + f) % f)];
      const dx = X + p[0] - x, dy = Y + p[1] - y, dz = Z + p[2] - z, d = dx * dx + dy * dy + dz * dz; if (d < m) m = d;
    }
    return 1 - Math.min(1, Math.sqrt(m));
  }; };
  const value = (f) => { const g = grids(f).map((v) => v[0]); return (x, y, z) => {
    x *= f; y *= f; z *= f; const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), s = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    const u = s(x - xi), v = s(y - yi), w = s(z - zi), at = (a, b, c) => g[((xi + a) % f) * f * f + ((yi + b) % f) * f + ((zi + c) % f)], L = (a, b, t) => a + (b - a) * t;
    return L(L(L(at(0, 0, 0), at(1, 0, 0), u), L(at(0, 1, 0), at(1, 1, 0), u), v), L(L(at(0, 0, 1), at(1, 0, 1), u), L(at(0, 1, 1), at(1, 1, 1), u), v), w);
  }; };
  const w4 = worley(4), w8 = worley(8), w16 = worley(16), v4 = value(4), v8 = value(8), v16 = value(16);
  let i = 0;
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = x / n, b = y / n, c = z / n, A = w4(a, b, c), B = w8(a, b, c), D = w16(a, b, c);
    const soft = v4(a, b, c) * 0.55 + v8(a, b, c) * 0.3 + v16(a, b, c) * 0.15;
    out[i++] = Math.max(0, Math.min(255, 255 * ((soft * 0.5 + (A * 0.62 + B * 0.27 + D * 0.11) * 0.75) * 1.5 - 0.42)));
    out[i++] = Math.max(0, Math.min(255, 255 * (B * 0.6 + D * 0.4)));
  }
  return out;
}

const SIDING = [[226, 222, 212], [205, 198, 182], [188, 193, 196], [160, 172, 182], [214, 205, 178], [236, 235, 230], [134, 96, 82], [150, 116, 98], [176, 166, 150], [142, 152, 138]];
const BRICK = [[126, 84, 70], [140, 100, 82], [160, 136, 114], [178, 168, 152], [118, 80, 68], [186, 178, 166]];
const PLAIN = [[196, 194, 188], [170, 170, 168], [206, 196, 176], [150, 156, 162], [140, 102, 84], [182, 178, 170]];

function build(list, cx, cz, grid) {
  // Sort by size, so that distant tiles can draw only the leading, prominent part.
  const items = list.map((b) => {
    let p = b.p, A = 0; const n = p.length;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) A += p[j] * p[i + 1] - p[i] * p[j + 1];
    A /= 2;
    if (A < 0) { const q = []; for (let i = n - 2; i >= 0; i -= 2) q.push(p[i], p[i + 1]); p = q; A = -A; }
    return { p, A, h: Math.max(2.2, b.h), b: b.b, t: b.t };
  }).filter((b) => b.A > 6 && b.p.length >= 6).sort((a, b) => b.A * b.h - a.A * a.h);

  const cells = Array.from({ length: grid * grid }, () => ({ pos: [], nor: [], uv: [], col: [], idx: [], cut: 0, n: 0 }));
  const hit = { box: new Float32Array(items.length * 6), off: new Uint32Array(items.length + 1), pts: [] };
  let cell;
  const vert = (x, y, z, nx, ny, nz, u, v, c, a) => { cell.pos.push(x - cx, y, z - cz); cell.nor.push(nx * 127, ny * 127, nz * 127, 0); cell.uv.push(u, v); cell.col.push(c[0], c[1], c[2], a); return cell.pos.length / 3 - 1; };

  items.forEach((b, bi) => {
    const p = b.p, n = p.length; let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (let i = 0; i < n; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); }
    hit.box.set([x0, z0, x1, z1, b.b - 3, b.b + b.h], bi * 6); hit.off[bi] = hit.pts.length; for (const v of p) hit.pts.push(v);
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, g = (v, c) => Math.max(0, Math.min(grid - 1, Math.floor(((v - c) / 2000 + 0.5) * grid)));
    cell = cells[g(mz, cz) * grid + g(mx, cx)];
    const s1 = hash(mx * 0.37 + mz * 1.71), s2 = hash(mx * 2.13 - mz * 0.77), seed = Math.floor(s2 * 250);
    const small = b.t === 'house' || (b.t === 'other' && b.A < 260) || b.t === 'church' || (b.t === 'apartment' && b.A < 420);
    const pal = small ? SIDING : b.t === 'industrial' || b.t === 'commercial' ? PLAIN : BRICK;
    const base = pal[Math.floor(s1 * pal.length)], k = 0.9 + s2 * 0.2, col = base.map((v) => Math.min(255, v * k));
    const floor = small ? 2.9 : b.t === 'industrial' ? 6 : 3.6, gap = small ? 3.1 : b.t === 'industrial' ? 9 : 3.4;

    // Ridge along the longer side of a box aligned with the longest wall
    let lx = 1, lz = 0, ll = 0;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) { const dx = p[i] - p[j], dz = p[i + 1] - p[j + 1], l = dx * dx + dz * dz; if (l > ll) { ll = l; const q = Math.sqrt(l); lx = dx / q; lz = dz / q; } }
    const ext = (ax, az) => { let a = 1e9, c = -1e9; for (let i = 0; i < n; i += 2) { const d = p[i] * ax + p[i + 1] * az; a = Math.min(a, d); c = Math.max(c, d); } return [a, c]; };
    let ea = ext(lx, lz), eb = ext(-lz, lx);
    if (ea[1] - ea[0] < eb[1] - eb[0]) { [lx, lz] = [-lz, lx]; ea = ext(lx, lz); eb = ext(-lz, lx); }
    const hw = (eb[1] - eb[0]) / 2, mid = (eb[0] + eb[1]) / 2, across = (x, z) => -lz * x + lx * z - mid;
    const pitched = small && hw < 11, rise = pitched ? Math.min(hw * (b.t === 'church' ? 1 : 0.55 + s2 * 0.2), b.t === 'church' ? 8 : 3.6) : 0;
    const eave = b.b + (pitched ? Math.max(2.3, b.h - rise * 0.8) : b.h), top = (v) => eave + rise * (1 - Math.abs(v) / hw), bottom = b.b - 2.5;

    const wall = (ax, az, bx, bz, nx, nz, u0, u1) => {
      const ta = top(across(ax, az)), tb = top(across(bx, bz)), vb = (bottom - b.b) / floor;
      const a = vert(ax, bottom, az, nx, 0, nz, u0, vb, col, seed), c = vert(bx, bottom, bz, nx, 0, nz, u1, vb, col, seed);
      const d = vert(bx, tb, bz, nx, 0, nz, u1, (tb - b.b) / floor, col, seed), e = vert(ax, ta, az, nx, 0, nz, u0, (ta - b.b) / floor, col, seed);
      cell.idx.push(c, a, e, c, e, d);
    };
    for (let j = 0; j < n; j += 2) {
      const i = (j + 2) % n, ax = p[j], az = p[j + 1], bx = p[i], bz = p[i + 1], dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz); if (len < 0.05) continue;
      const nx = dz / len, nz = -dx / len, cnt = len > gap * 0.75 ? Math.max(1, Math.round(len / gap)) : 0;
      const va = across(ax, az), vb = across(bx, bz);
      if (pitched && va * vb < -0.01) { const t = va / (va - vb), qx = ax + dx * t, qz = az + dz * t; wall(ax, az, qx, qz, nx, nz, 0, cnt * t); wall(qx, qz, bx, bz, nx, nz, cnt * t, cnt); }
      else wall(ax, az, bx, bz, nx, nz, 0, cnt);
    }
    const roof = (ring, sgn) => {
      if (ring.length < 3) return;
      const sl = rise / hw, il = 1 / Math.hypot(1, sl), nx = pitched ? -lz * sl * sgn * il : 0, nz = pitched ? lx * sl * sgn * il : 0, ny = pitched ? il : 1;
      const id = ring.map((q) => vert(q.x, top(across(q.x, q.y)), q.y, nx, ny, nz, 0, 0, col, 255));
      for (const [a, c, d] of ShapeUtils.triangulateShape(ring, [])) {
        const A = ring[a], C = ring[c], D = ring[d], up = (C.y - A.y) * (D.x - A.x) - (C.x - A.x) * (D.y - A.y);
        up > 0 ? cell.idx.push(id[a], id[c], id[d]) : cell.idx.push(id[a], id[d], id[c]);
      }
    };
    const ring = []; const sc = pitched ? 1 + 0.4 / hw : 1;
    for (let i = 0; i < n; i += 2) ring.push(new Vector2(mx + (p[i] - mx) * sc, mz + (p[i + 1] - mz) * sc));
    if (!pitched) roof(ring, 0);
    else for (const sgn of [1, -1]) { // split along the ridge
      const half = [];
      for (let i = 0; i < ring.length; i++) {
        const A = ring[i], C = ring[(i + 1) % ring.length], a = across(A.x, A.y) * sgn, c = across(C.x, C.y) * sgn;
        if (a >= 0) half.push(A);
        if (a * c < 0) { const t = a / (a - c); half.push(new Vector2(A.x + (C.x - A.x) * t, A.y + (C.y - A.y) * t)); }
      }
      roof(half, sgn);
    }
    if (b.t === 'church' && b.A > 150) { // steeple at one end of the ridge
      const e = ea[1] - 2.5, sx = lx * e - lz * mid, sz = lz * e + lx * mid, w = 2, y1 = b.b + b.h + 7, tip = y1 + 11;
      const q = [[-w, -w], [w, -w], [w, w], [-w, w]].map(([a, c]) => [sx + a * lx - c * lz, sz + a * lz + c * lx]);
      for (let j = 0; j < 4; j++) {
        const [ax, az] = q[j], [bx, bz] = q[(j + 1) % 4], nx = (bz - az) / (2 * w), nz = -(bx - ax) / (2 * w), white = [232, 230, 224];
        const a = vert(ax, b.b, az, nx, 0, nz, 0, -1, white, 1), c = vert(bx, b.b, bz, nx, 0, nz, 0, -1, white, 1), d = vert(bx, y1, bz, nx, 0, nz, 0, -1, white, 1), f = vert(ax, y1, az, nx, 0, nz, 0, -1, white, 1);
        cell.idx.push(c, a, f, c, f, d);
        const g1 = [92, 96, 100], A = vert(ax, y1, az, nx * 0.97, 0.24, nz * 0.97, 0, -1, g1, 1), C = vert(bx, y1, bz, nx * 0.97, 0.24, nz * 0.97, 0, -1, g1, 1), D = vert(sx, tip, sz, nx * 0.97, 0.24, nz * 0.97, 0, -1, g1, 1);
        cell.idx.push(C, A, D);
      }
    }
    cell.n++;
    if (bi < items.length * 0.2) cell.cut = cell.idx.length; // the prominent part
  });
  hit.off[items.length] = hit.pts.length; hit.pts = new Float32Array(hit.pts);
  const out = cells.filter((c) => c.idx.length).map((c) => ({ pos: new Float32Array(c.pos), nor: new Int8Array(c.nor), uv: new Float32Array(c.uv), col: new Uint8Array(c.col), idx: new Uint32Array(c.idx), cut: c.cut }));
  return { cells: out, hit, count: items.length };
}

// BC1 (DXT1) block compression: bounding-box endpoints, corrected for the sign of the colour correlation.
function bc1(px, w, h) {
  const bw = Math.max(1, w >> 2), bh = Math.max(1, h >> 2), out = new Uint8Array(bw * bh * 8); let o = 0; const R = new Int32Array(16), G = new Int32Array(16), B = new Int32Array(16);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let r0 = 255, g0 = 255, b0 = 255, r1 = 0, g1 = 0, b1 = 0, mr = 0, mg = 0, mb = 0;
    for (let i = 0; i < 16; i++) { const q = (Math.min(h - 1, by * 4 + (i >> 2)) * w + Math.min(w - 1, bx * 4 + (i & 3))) * 4, r = px[q], g = px[q + 1], b = px[q + 2]; R[i] = r; G[i] = g; B[i] = b; mr += r; mg += g; mb += b; if (r < r0) r0 = r; if (r > r1) r1 = r; if (g < g0) g0 = g; if (g > g1) g1 = g; if (b < b0) b0 = b; if (b > b1) b1 = b; }
    let crg = 0, cbg = 0; for (let i = 0; i < 16; i++) { const g = G[i] * 16 - mg; crg += (R[i] * 16 - mr) * g; cbg += (B[i] * 16 - mb) * g; }
    const ir = (r1 - r0) >> 4, ig = (g1 - g0) >> 4, ib = (b1 - b0) >> 4; r0 += ir; r1 -= ir; g0 += ig; g1 -= ig; b0 += ib; b1 -= ib;
    if (crg < 0) { const t = r0; r0 = r1; r1 = t; } if (cbg < 0) { const t = b0; b0 = b1; b1 = t; }
    const pack = (r, g, b) => (((r * 31 + 127) / 255) | 0) << 11 | (((g * 63 + 127) / 255) | 0) << 5 | (((b * 31 + 127) / 255) | 0);
    let c1 = pack(r1, g1, b1), c0 = pack(r0, g0, b0), bits = 0; if (c1 < c0) { let t = c1; c1 = c0; c0 = t; t = r0; r0 = r1; r1 = t; t = g0; g0 = g1; g1 = t; t = b0; b0 = b1; b1 = t; }
    if (c1 !== c0) { const dr = r1 - r0, dg = g1 - g0, db = b1 - b0, k = 3 / (dr * dr + dg * dg + db * db || 1); for (let i = 15; i >= 0; i--) { const t = Math.round(((R[i] - r0) * dr + (G[i] - g0) * dg + (B[i] - b0) * db) * k); bits = (bits << 2) | (t >= 3 ? 0 : t <= 0 ? 1 : t === 2 ? 2 : 3); } }
    out[o++] = c1 & 255; out[o++] = c1 >> 8; out[o++] = c0 & 255; out[o++] = c0 >> 8; out[o++] = bits & 255; out[o++] = (bits >> 8) & 255; out[o++] = (bits >> 16) & 255; out[o++] = (bits >> 24) & 255;
  }
  return out;
}
async function photo(m) {
  const res = await fetch(m.url); if (!res.ok) throw new Error(`${m.path}: HTTP ${res.status}`);
  let bmp; try { bmp = await createImageBitmap(await res.blob()); } catch { throw new Error(`${m.path}: not a readable image`); }
  const n = bmp.width, g = new OffscreenCanvas(n, n).getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0); bmp.close();
  let px = g.getImageData(0, 0, n, n).data, w = n, mini = null; const mips = [];
  for (;;) {
    if (m.mini === w) mini = px;
    mips.push({ data: m.raw ? new Uint8Array(px) : bc1(px, w, w), width: w, height: w }); if (w === 1) break;
    const h = w >> 1, q = new Uint8ClampedArray(h * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) { const a = (y * 2 * w + x * 2) * 4, b = a + w * 4, d = (y * h + x) * 4; for (let c = 0; c < 4; c++) q[d + c] = (px[a + c] + px[a + 4 + c] + px[b + c] + px[b + 4 + c] + 2) >> 2; } px = q; w = h;
  }
  postMessage({ id: m.id, mips, mini }, [...new Set([...mips.map((k) => k.data.buffer), ...(mini ? [mini.buffer] : [])])]);
}

onmessage = async ({ data: m }) => {
  try {
    if (m.type === 'noise') { const v = noiseVolume(); return postMessage({ id: m.id, noise: v }, [v.buffer]); }
    if (m.type === 'photo') return await photo(m);
    const res = await fetch(m.url); if (!res.ok) throw new Error(`${m.path}: HTTP ${res.status}`);
    let list; try { list = await res.json(); } catch { throw new Error(`${m.path}: not valid JSON`); }
    let out;
    if (m.type === 'tile') out = build(list, m.cx, m.cz, 2);
    else { // far buildings, grouped into the outer 2 km tiles
      const groups = new Map();
      for (const b of list) { const c = Math.floor((b.p[0] + 16000) / 2000), r = Math.floor((b.p[1] + 16000) / 2000), k = r * 16 + c; if (r < 0 || c < 0 || r > 15 || c > 15) continue; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(b); }
      out = { tiles: [...groups].map(([k, l]) => { const r = k >> 4, c = k & 15; return { r, c, ...build(l, c * 2000 - 15000, r * 2000 - 15000, 1) }; }) };
    }
    const bufs = []; for (const t of out.tiles || [out]) { for (const c of t.cells) bufs.push(c.pos.buffer, c.nor.buffer, c.uv.buffer, c.col.buffer, c.idx.buffer); bufs.push(t.hit.box.buffer, t.hit.off.buffer, t.hit.pts.buffer); }
    postMessage({ id: m.id, out }, bufs);
  } catch (e) { postMessage({ id: m.id, error: String(e.message || e) }); }
};
