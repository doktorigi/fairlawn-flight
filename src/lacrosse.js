// Ten-a-side field lacrosse, simulated in field metres: a along the field, b across it. No three.js here, so node can test it.
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const FIELD = { L: 50.3, W: 24.4, goal: 36.6, crease: 2.74 }; // half length, half width, goal line from the centre, crease radius
// Attacking team 0 plays towards +a. Home spots are for team 0 and mirrored for team 1.
const ROLES = [['G', -36.2, 0], ['D', -27, -9], ['D', -30, 0], ['D', -27, 9], ['M', -3, -13], ['M', -2, 0], ['M', -3, 13], ['A', 27, -10], ['A', 41, 0], ['A', 27, 10]];
const OFFENCE = { M: [[21, -14], [19, 0], [21, 14]], A: [[33, -13], [43, 3], [33, 13]] };

export class Lacrosse {
  constructor(rnd = Math.random) {
    this.rnd = rnd; this.score = [0, 0]; this.clock = 12 * 60; this.quarter = 1; this.events = [];
    this.p = [0, 1].flatMap((t) => ROLES.map(([role, a, b], i) => ({ t, role, i, k: (i - 1) % 3, a: a * (t ? -1 : 1), b, va: 0, vb: 0, face: t ? Math.PI : 0, act: '', actT: 0 })));
    this.refs = [{ a: 3, b: -9, va: 0, vb: 0, face: 0 }, { a: -20, b: 15, va: 0, vb: 0, face: 0 }];
    this.ball = { a: 0, b: 0, h: 0.05, va: 0, vb: 0, vh: 0, by: null, to: null }; this.faceoff();
  }
  say(e) { this.events.push(e); }
  faceoff() { this.phase = 'line'; this.wait = 5; Object.assign(this.ball, { a: 0, b: 0, h: 0.05, va: 0, vb: 0, vh: 0, by: null, to: null }); this.last = null; }
  give(p) { const b = this.ball; b.by = p; b.to = null; this.last = p.t; this.hold = 1 + this.rnd() * 2.2; p.act = 'cradle'; }
  send(p, a, b, speed, h = 1.5) { // release so that the ball reaches (a, b) at height h
    const B = this.ball, d = Math.max(1, Math.hypot(a - p.a, b - p.b)), T = d / speed; Object.assign(B, { a: p.a, b: p.b, h: 1.9, va: (a - p.a) / T, vb: (b - p.b) / T, vh: (h - 1.9 + 4.9 * T * T) / T, by: null, from: p }); p.act = 'throw'; p.actT = 0.5; p.face = Math.atan2(b - p.b, a - p.a);
  }
  near(a, b, f = () => true) { let m = null, d = 1e9; for (const p of this.p) { if (!f(p)) continue; const q = Math.hypot(p.a - a, p.b - b); if (q < d) { d = q; m = p; } } return [m, d]; }

  target(p) {
    const s = p.t ? -1 : 1, B = this.ball, poss = B.by ? B.by.t : this.last;
    if (this.phase === 'line') { const [, a, b] = ROLES[p.i]; return p.role === 'M' && p.k === 1 ? [-0.75 * s, 0, 1] : [a * s, b * (p.role === 'M' ? 1.35 : 1), 0.7]; }
    if (this.phase === 'cheer') return p.t === this.scorer.t && p.role !== 'G' ? [this.scorer.a + Math.cos(p.i * 1.3) * 1.5, this.scorer.b + Math.sin(p.i * 1.3) * 1.5, 0.7] : [p.a, p.b, 0.2];
    if (p.role === 'G') { const gx = -FIELD.goal * s, an = Math.atan2(B.b, B.a - gx), r = 1.1; return [gx + Math.cos(an) * r, Math.sin(an) * r, 0.6]; }
    if (B.to === p) return [B.ta, B.tb, 1];
    if (B.by === p) { // carry towards goal, bending round the nearest defender
      const g = FIELD.goal * s, [d, q] = this.near(p.a, p.b, (o) => o.t !== p.t), side = d && q < 5 ? Math.sign(p.b - d.b || 1) * (5 - q) * 1.6 : 0, w = Math.sin(this.t * 0.7 + p.i) * 6;
      if (p.role === 'D' && p.a * s > -4) return [-4 * s, p.b, 0.6]; if ((p.a - g) * s > -4) return [g - 7 * s, p.b * 1.2 + side, 0.8]; return [g - 6 * s, p.b * 0.6 + w + side, 0.85];
    }
    if (poss === null || (!B.by && !B.to)) { const chase = this.near(B.a, B.b, (o) => o.t === p.t && o.role !== 'G')[0]; if (chase === p) return [B.a, B.b, 1]; }
    if (poss === p.t || poss === null) { if (p.role === 'D') return [clamp((B.a * s) - 22, -28, -5) * s, (p.k - 1) * 10, 0.55]; const [a, b] = OFFENCE[p.role][p.k], f = B.a * s > -8 || p.role === 'A' ? 1 : 0.45; return [(a * f + Math.sin(this.t * 0.5 + p.i * 2) * 3.5) * s, b + Math.cos(this.t * 0.43 + p.i) * 3.5, 0.75]; }
    if (p.role === 'A') return [clamp(B.a * s + 20, 4, 30) * s, (p.k - 1) * 11, 0.5]; // stay up field
    const m = this.p.find((o) => o.t !== p.t && o.role === (p.role === 'D' ? 'A' : 'M') && o.k === p.k), gx = -FIELD.goal * s, on = B.by === m; // goal side of the opposite number
    const tt = on ? 0.1 : 0.28; return [m.a + (gx - m.a) * tt, m.b * (1 - tt), on ? 1 : 0.85];
  }

  step(dt, others = []) {
    this.t = (this.t || 0) + dt; const B = this.ball;
    for (const p of [...this.p, ...this.refs]) {
      const ref = !p.role, [ta, tb, eff] = ref ? (p === this.refs[0] ? [B.a * 0.8 - 6, clamp(B.b * 0.6 - 9, -20, 20), 0.6] : [B.a * 0.7 + 9, clamp(B.b * 0.5 + 12, -20, 20), 0.6]) : this.target(p);
      let da = ta - p.a, db = tb - p.b; const d = Math.hypot(da, db), top = (p.role === 'G' ? 3.5 : 7) * eff, v = Math.min(top, d * 2.2); if (d > 1e-3) { da = (da / d) * v; db = (db / d) * v; }
      for (const o of [...this.p, ...others]) { if (o === p) continue; const x = p.a - o.a, y = p.b - o.b, r = o.r || 1.1, q = Math.hypot(x, y); if (q < r && q > 1e-3) { da += (x / q) * (r - q) * 7; db += (y / q) * (r - q) * 7; } }
      const k = Math.min(1, dt * 4.5); p.va += (da - p.va) * k; p.vb += (db - p.vb) * k; p.a = clamp(p.a + p.va * dt, -FIELD.L + 0.5, FIELD.L - 0.5); p.b = clamp(p.b + p.vb * dt, -FIELD.W + 0.5, FIELD.W - 0.5);
      if (p.role && p.role !== 'G') for (const g of [-FIELD.goal, FIELD.goal]) { const x = p.a - g, q = Math.hypot(x, p.b); if (q < FIELD.crease + 0.3 && q > 1e-3) { const r = (FIELD.crease + 0.3) / q; p.a = g + x * r; p.b *= r; } } // nobody but goalies in the crease
      const sp = Math.hypot(p.va, p.vb), want = sp > 1.4 ? Math.atan2(p.vb, p.va) : Math.atan2(B.b - p.b, B.a - p.a), df = Math.atan2(Math.sin(want - p.face), Math.cos(want - p.face)); p.face += clamp(df, -9 * dt, 9 * dt); p.speed = sp;
      if (p.actT > 0 && (p.actT -= dt) <= 0) p.act = ''; if (p.act === 'cradle' && B.by !== p) p.act = '';
    }
    if (this.phase === 'cheer') { if ((this.wait -= dt) <= 0) this.faceoff(); return; }
    if (this.phase === 'line') { this.wait -= dt; if (this.wait <= 0 && this.p.every((p) => p.role !== 'M' || p.k !== 1 || Math.hypot(p.a, p.b) < 1.8)) { this.phase = 'play'; this.say('whistle'); const w = this.p.find((p) => p.role === 'M' && p.k === 1 && p.t === (this.rnd() < 0.5 ? 0 : 1)) || this.p[5]; Object.assign(B, { va: (this.rnd() - 0.5) * 9, vb: (w.t ? 1 : -1) * (3 + this.rnd() * 3), vh: 1.5 }); } return; }
    this.clock -= dt; if (this.clock <= 0) { this.quarter = this.quarter % 4 + 1; this.clock = 720; if (this.quarter === 1) this.score = [0, 0]; this.say('horn'); return this.faceoff(); }
    if (B.by) this.carry(dt); else this.fly(dt);
  }
  carry(dt) {
    const B = this.ball, p = B.by, s = p.t ? -1 : 1, g = FIELD.goal * s, dist = Math.hypot(g - p.a, p.b); B.a = p.a + Math.cos(p.face) * 0.35; B.b = p.b + Math.sin(p.face) * 0.35; B.h = 1.7; this.hold -= dt;
    const [d, q] = this.near(p.a, p.b, (o) => o.t !== p.t && o.role !== 'G'); if (q < 1.5 && this.rnd() < dt * 0.22) { d.act = 'check'; d.actT = 0.4; this.say('check'); B.by = null; B.from = p; Object.assign(B, { va: (this.rnd() - 0.5) * 8, vb: (this.rnd() - 0.5) * 8, vh: 2 }); this.last = null; return; }
    const front = (g - p.a) * s; if (p.role !== 'G' && dist < 13 && front > 2.5 && this.hold < 0.8 && this.rnd() < dt * 1.6) { this.shot = p; B.to = null; this.send(p, g, (this.rnd() - 0.5) * 2.9, 30, 0.2 + this.rnd() * 1.7); this.say('shot'); return; }
    if (this.hold > 0) return; let best = null, bs = -1e9;
    for (const o of this.p) { if (o === p || o.t !== p.t || o.role === 'G') continue; const l = Math.hypot(o.a - p.a, o.b - p.b); if (l < 5 || l > 34) continue; const open = this.near(o.a, o.b, (x) => x.t !== p.t)[1], v = Math.min(open, 6) + (o.a - p.a) * s * 0.12 + this.rnd() * 4 - (o === B.from ? 2 : 0); if (v > bs) { bs = v; best = o; } }
    if (!best) { this.hold = 0.5; return; } const T = Math.hypot(best.a - p.a, best.b - p.b) / 19; B.ta = clamp(best.a + best.va * T, -48, 48); B.tb = clamp(best.b + best.vb * T, -22, 22); B.to = best; this.send(p, B.ta, B.tb, 19);
  }
  fly(dt) {
    const B = this.ball, a0 = B.a; B.a += B.va * dt; B.b += B.vb * dt; B.h += B.vh * dt; B.vh -= 9.8 * dt;
    if (B.h < 0.04) { B.h = 0.04; B.vh = Math.abs(B.vh) > 1 ? -B.vh * 0.45 : 0; const f = Math.exp(-dt * 1.4); B.va *= f; B.vb *= f; if (B.to && Math.abs(B.vh) < 1) { B.to = null; this.last = null; } }
    for (const g of [-FIELD.goal, FIELD.goal]) if ((a0 - g) * (B.a - g) <= 0 && a0 !== B.a && Math.sign(B.va) === Math.sign(g) && this.shot) {
      const b = B.b, h = B.h, t = g > 0 ? 0 : 1; if (t !== this.shot.t) continue; const keeper = this.p[t ? 0 : 10], on = Math.abs(b) < 0.91 && h < 1.83; this.shot.shots = (this.shot.shots || 0) + 1;
      if (on && this.rnd() < 0.52) { this.score[t]++; this.scorer = this.shot; this.shot = null; this.phase = 'cheer'; this.wait = 6; Object.assign(B, { a: g + Math.sign(g) * 0.9, h: 0.05, va: 0, vb: 0, vh: 0, to: null }); this.say('goal'); return; }
      this.shot = null; if (on) { keeper.act = 'save'; keeper.actT = 0.6; this.say('save'); this.give(keeper); this.hold = 1.5; return; }
    }
    if (Math.abs(B.a) > FIELD.L || Math.abs(B.b) > FIELD.W) { // out of play: nearest player restarts, usually the side that did not touch it last
      const side = B.from ? 1 - B.from.t : 0; this.shot = null; B.a = clamp(B.a, -FIELD.L + 1, FIELD.L - 1); B.b = clamp(B.b, -FIELD.W + 1, FIELD.W - 1); this.say('whistle'); const [p] = this.near(B.a, B.b, (o) => o.t === side && o.role !== 'G'); Object.assign(B, { va: 0, vb: 0, vh: 0, h: 0.05, to: p, ta: B.a, tb: B.b }); this.last = side; return;
    }
    if (this.shot && Math.hypot(B.va, B.vb) > 8) return; this.shot = null; if (B.h > 2.4) return;
    const [p, q] = this.near(B.a, B.b, (o) => o !== B.from || Math.hypot(B.va, B.vb) < 3); const r = p === B.to ? 1.5 : Math.hypot(B.va, B.vb) > 8 ? 0.7 : 1.1; if (q < r && this.rnd() < dt * (p === B.to ? 30 : 9)) this.give(p);
  }
}
