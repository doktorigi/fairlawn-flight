// Everything heard is synthesised here with WebAudio.
export class Sound {
  constructor() { this.volume = 0.6; this.pos = null; }
  start() {
    if (this.ctx) return this.ctx.resume();
    const c = (this.ctx = new AudioContext()), len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.master = c.createGain(); this.master.gain.value = 0; const comp = c.createDynamicsCompressor(); this.master.connect(comp).connect(c.destination);
    const noise = (type, f, q = 0.7) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(b).connect(g).connect(this.master); s.start(); return { g: g.gain, f: b.frequency }; };
    // Engine: firing pulses with half-order harmonics through a resonant low pass
    const re = new Float32Array(24), im = new Float32Array(24); [0, 0.35, 1, 0.3, 0.7, 0.22, 0.5, 0.15, 0.36, 0.1, 0.26, 0.08, 0.2, 0.06, 0.14, 0.05, 0.1].forEach((v, i) => { im[i] = v * Math.cos(i * 1.7); re[i] = v * Math.sin(i * 1.7); });
    this.eng = c.createOscillator(); this.eng.setPeriodicWave(c.createPeriodicWave(re, im)); this.engF = c.createBiquadFilter(); this.engF.type = 'lowpass'; this.engF.Q.value = 0.8; this.engG = c.createGain(); this.engG.gain.value = 0; this.eng.connect(this.engF).connect(this.engG).connect(this.master); this.eng.start();
    this.mech = noise('bandpass', 320, 0.6); this.wind = noise('bandpass', 500, 0.4); this.ground = noise('lowpass', 130, 0.9); this.falls = noise('lowpass', 700, 0.3);
    const h = c.createOscillator(); h.type = 'sawtooth'; h.frequency.value = 430; const hb = c.createBiquadFilter(); hb.type = 'bandpass'; hb.frequency.value = 1300; hb.Q.value = 2; this.horn = c.createGain(); this.horn.gain.value = 0; h.connect(hb).connect(this.horn).connect(this.master); h.start();
    this.noiseBuf = buf;
  }
  burst(f, dur, vol) { if (!this.ctx) return; const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noiseBuf; const b = c.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = 1.5; const g = c.createGain(); g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur); s.connect(b).connect(g).connect(this.master); s.start(0, Math.random()); s.stop(c.currentTime + dur); }
  update(a, { active, inside, dist, fallsDist, throttle }) {
    if (!this.ctx) return; const t = this.ctx.currentTime, set = (p, v, k = 0.06) => p.setTargetAtTime(v, t, k);
    set(this.master.gain, active ? this.volume : 0, 0.05); const n = a.rpm / 2700, near = inside ? 1 : Math.min(1.2, 14 / Math.max(dist, 10)), run = a.crashed ? 0 : 1;
    set(this.eng.frequency, a.rpm / 60); set(this.engF.frequency, (inside ? 260 : 520) + n * (inside ? 700 : 1500) * (0.5 + 0.5 * throttle)); set(this.engG.gain, run * near * (0.12 + 0.3 * n * (0.55 + 0.45 * throttle)));
    set(this.mech.g, run * near * 0.1 * n); const q = Math.min(1.4, (a.out.ias / 60) ** 2); set(this.wind.g, run * q * (inside ? 0.16 : 0.07)); set(this.wind.f, 350 + a.out.ias * 9);
    const v = Math.hypot(a.vel[0], a.vel[2]); set(this.ground.g, a.onGround ? Math.min(0.5, v * 0.018) : 0); set(this.horn.gain, a.out.stallWarn && !a.onGround && run ? 0.14 : 0, 0.03);
    set(this.falls.g, Math.min(0.5, 25 / Math.max(50, fallsDist)) * (inside ? 0.35 : 1), 0.2);
  }
}
