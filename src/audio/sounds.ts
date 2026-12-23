import { Biquad, pole, White } from './dsp';

/**
 * Every sound effect, worked out from noise and simple tones when the game
 * starts, so there is nothing to download.
 */
type Make = (sr: number, r: White) => Float32Array;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const buf = (sr: number, secs: number) => new Float32Array(Math.round(sr * secs));
const TAU = Math.PI * 2;

/** Blends the end of a recording into its start, so it repeats without a click. */
function seam(x: Float32Array, sr: number, secs = 0.3) {
  const n = Math.round(secs * sr), len = x.length - n, y = x.slice(0, len);
  for (let i = 0; i < n; i++) y[i] = y[i]! * Math.sqrt(i / n) + x[len + i]! * Math.sqrt(1 - i / n);
  return y;
}
/** Scales a sound to a given average loudness, holding down the odd spike. */
function level(x: Float32Array, rms: number) {
  let s = 0;
  for (const v of x) s += v * v;
  const k = rms / Math.sqrt(s / x.length + 1e-12);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i]! * k);
  return x;
}
function peak(x: Float32Array, to: number) {
  let m = 1e-9;
  for (const v of x) m = Math.max(m, Math.abs(v));
  for (let i = 0; i < x.length; i++) x[i]! *= to / m;
  return x;
}
/** Noise that falls off evenly towards the treble, like wind. */
function pink(r: White) {
  let a = 0, b = 0, c = 0;
  return () => {
    const w = r.next();
    a = 0.99765 * a + w * 0.099046; b = 0.963 * b + w * 0.2965164; c = 0.57 * c + w * 1.0526913;
    return (a + b + c + w * 0.1848) * 0.2;
  };
}
/** Slowly wandering value in -1..1, changing about `hz` times a second. */
function drift(r: White, sr: number, hz: number) {
  let from = 0, to = r.next(), k = 0;
  const step = hz / sr;
  return () => {
    if ((k += step) >= 1) { k -= 1; from = to; to = r.next(); }
    const u = k * k * (3 - 2 * k);
    return from + (to - from) * u;
  };
}

const air: Make = (sr, r) => {
  const x = buf(sr, 5.3), p = pink(r);
  for (let i = 0; i < x.length; i++) x[i] = p();
  return level(seam(x, sr), 0.25);
};

/** Rubber sliding on tarmac: two unsteady howls and a rasp. */
const squeal: Make = (sr, r) => {
  const x = buf(sr, 4.3), hp = new Biquad(sr).high(420), rasp = new Biquad(sr).band(2300, 0.8), body = new Biquad(sr).peak(1250, 1.4, 5);
  const v = [690, 905].map((f) => ({ f, ph: r.unit(), slow: drift(r, sr, 6), fast: drift(r, sr, 70), amp: drift(r, sr, 17) }));
  for (let i = 0; i < x.length; i++) {
    let y = 0;
    for (const o of v) {
      o.ph += (o.f * (1 + 0.045 * o.slow() + 0.022 * o.fast())) / sr;
      const s = Math.sin(TAU * o.ph);
      y += Math.tanh(2.6 * s + 0.9 * Math.sin(2 * TAU * o.ph + 0.7)) * (0.62 + 0.38 * o.amp());
    }
    x[i] = body.run(hp.run(y * 0.4 + rasp.run(r.next()) * 1.1));
  }
  return level(seam(x, sr), 0.22);
};

/** Loose stones thrown at the floor. Slowed and muffled, it also serves as packed snow. */
const gravel: Make = (sr, r) => {
  const x = buf(sr, 3.3), a = new Biquad(sr).band(620, 1.1), b = new Biquad(sr).band(2100, 1.4), low = new Biquad(sr).low(130), p = pink(r);
  for (let i = 0; i < x.length; i++) {
    const g = r.unit() < 1100 / sr ? r.next() * (0.4 + 2.2 * r.unit() ** 4) * 22 : 0;
    x[i] = a.run(g) + 0.7 * b.run(g) + low.run(p()) * 2.4 + p() * 0.1;
  }
  return level(seam(x, sr), 0.24);
};

/** Tyres drumming over a ridged kerb, 25 ridges a second at normal speed. */
const kerb: Make = (sr, r) => {
  const x = buf(sr, 1), hp = new Biquad(sr).high(60);
  for (let k = 0; k < 25; k++) {
    const at = (k / 25) * sr, a = 0.8 + 0.3 * r.unit();
    for (let i = 0; i < sr * 0.09; i++) {
      const t = i / sr, n = Math.floor(at + i) % x.length;
      x[n]! += a * (Math.sin(TAU * 74 * t) * Math.exp(-t * 42) + 0.45 * Math.sin(TAU * 205 * t) * Math.exp(-t * 70) + 0.3 * r.next() * Math.exp(-t * 260));
    }
  }
  for (let i = 0; i < x.length; i++) hp.run(x[i]!);
  for (let i = 0; i < x.length; i++) x[i] = hp.run(x[i]!);
  return level(x, 0.26);
};

/** Bodywork dragged along a barrier. */
const scrape: Make = (sr, r) => {
  const x = buf(sr, 3.3), f = [840, 1370, 2210, 3050, 4630].map((q) => new Biquad(sr).band(q, 14)), amp = drift(r, sr, 34), slow = drift(r, sr, 5), hp = new Biquad(sr).high(300);
  for (let i = 0; i < x.length; i++) {
    const n = r.next() * (0.35 + 0.65 * Math.abs(amp())) * (0.8 + 0.4 * slow());
    let y = n * 0.12;
    f.forEach((q, k) => (y += q.run(n) * (1.5 - k * 0.18)));
    x[i] = hp.run(y);
  }
  return level(seam(x, sr), 0.24);
};

/** Drops landing: each a tiny ring, on top of a wash of the ones too small to tell apart. */
const drops = (rate: number, lo: number, hi: number, ring: number, wash: number, cut: number): Make => (sr, r) => {
  const x = buf(sr, 4.3), lp = new Biquad(sr).low(cut), hp = new Biquad(sr).high(250), p = pink(r);
  for (let i = 0; i < x.length; i++) x[i] = p() * wash;
  for (let k = 0; k < rate * 4.3; k++) {
    const at = Math.floor(r.unit() * x.length), f = lo * (hi / lo) ** r.unit(), a = 0.12 + 0.9 * r.unit() ** 5, tau = ring * (0.5 + r.unit());
    for (let i = 0, n = Math.min(x.length - at, tau * 6 * sr); i < n; i++) { const t = i / sr; x[at + i]! += a * Math.sin(TAU * f * t) * Math.exp(-t / tau); }
  }
  for (let i = 0; i < x.length; i++) x[i] = lp.run(hp.run(x[i]!));
  return level(seam(x, sr), 0.2);
};

const waves: Make = (sr, r) => {
  const x = buf(sr, 19), lp = new Biquad(sr).low(900), hiss = new Biquad(sr).band(2600, 0.6), p = pink(r);
  for (let i = 0; i < x.length; i++) {
    const t = i / sr; let e = 0.16;
    for (const [at, len] of [[0.6, 7], [6.8, 8], [13.2, 6.4]] as const) { const u = (t - at) / len; if (u > 0 && u < 1) e += (u < 0.3 ? (u / 0.3) ** 2 : ((1 - u) / 0.7) ** 1.6) * 0.95; }
    const n = p();
    x[i] = lp.run(n) * e + hiss.run(n) * e * e * 0.7;
  }
  return level(seam(x, sr, 1), 0.16);
};

const birds: Make = (sr, r) => {
  const x = buf(sr, 14);
  for (let k = 0; k < 17; k++) {
    const at = r.unit() * 12.4, base = 2600 + 2300 * r.unit(), n = 2 + Math.floor(r.unit() * 5), gap = 0.09 + 0.12 * r.unit(), a = 0.2 + 0.8 * r.unit() ** 2, up = r.next();
    for (let j = 0; j < n; j++) {
      const s = Math.floor((at + j * gap) * sr), len = 0.05 + 0.05 * r.unit(); let ph = 0;
      for (let i = 0; i < len * sr; i++) { const u = i / (len * sr); ph += (base * (1 + 0.16 * up * u + 0.05 * Math.sin(u * 19))) / sr; x[s + i]! += a * Math.sin(TAU * ph) * Math.sin(Math.PI * u) ** 2; }
    }
  }
  return peak(x, 0.35);
};

const crickets: Make = (sr, r) => {
  const x = buf(sr, 6);
  for (const [f, rate, a, off] of [[4250, 2.5, 1, 0], [4620, 2, 0.6, 0.31], [3980, 3, 0.45, 0.12]] as const)
    for (let i = 0; i < x.length; i++) { const u = ((i / sr) * rate + off) % 1, g = u < 0.36 ? Math.max(0, Math.sin(TAU * (u / 0.36) * 4)) : 0; x[i]! += a * g * Math.sin((TAU * f * i) / sr); }
  for (let i = 0; i < x.length; i++) x[i]! += r.next() * 0.02;
  return peak(x, 0.3);
};

/** A town a few streets away. */
const city: Make = (sr, r) => {
  const x = buf(sr, 11), lp = new Biquad(sr).low(210), p = pink(r), swell = drift(r, sr, 0.35), far = new Biquad(sr).band(520, 0.7), s2 = drift(r, sr, 0.6);
  for (let i = 0; i < x.length; i++) { const n = p(), t = i / sr; x[i] = lp.run(n) * (1.6 + 0.8 * swell()) + far.run(n) * (0.2 + 0.2 * s2()) + 0.02 * Math.sin(TAU * 50 * t) + 0.012 * Math.sin(TAU * 100 * t); }
  return level(seam(x, sr, 1), 0.14);
};

const crowd: Make = (sr, r) => {
  const x = buf(sr, 9), f = [430, 760, 1180, 2300].map((q) => new Biquad(sr).band(q, 1.7)), p = pink(r), a = [0, 1, 2, 3].map(() => drift(r, sr, 7)), swell = drift(r, sr, 0.4);
  for (let i = 0; i < x.length; i++) { const n = p(); let y = 0; for (let k = 0; k < 4; k++) y += f[k]!.run(n) * (0.7 + 0.5 * a[k]!()) * (1 - k * 0.16); x[i] = y * (0.8 + 0.35 * swell()); }
  return level(seam(x, sr, 0.8), 0.18);
};

const thunder = (seed: number): Make => (sr) => {
  const r = new White(seed), x = buf(sr, 7), lp = new Biquad(sr).low(170), mid = new Biquad(sr).band(420, 0.6), rolls = Array.from({ length: 9 }, (_, i) => [i === 0 ? 0.02 : r.unit() * 3.6, 0.35 + r.unit() * 1.1, 0.35 + 0.65 * r.unit()] as const);
  for (let i = 0; i < x.length; i++) {
    const t = i / sr, n = r.next(); let e = 0;
    for (const [at, len, a] of rolls) if (t > at) e += a * Math.min(1, (t - at) / 0.05) * Math.exp(-(t - at) / len);
    x[i] = (lp.run(n) * 5 * e + mid.run(n) * e * Math.exp(-t * 1.1) * 1.2) * clamp01((7 - t) / 1.5);
  }
  return level(x, 0.24);
};

/** A knock between cars or into a barrier: thud, crumpling, bits falling. */
const impact = (seed: number): Make => (sr) => {
  const r = new White(seed), x = buf(sr, 0.9), a = new Biquad(sr).band(720 + 300 * r.unit(), 0.9), b = new Biquad(sr).band(2300 + 900 * r.unit(), 1.2), re = [0, 0.018 + 0.02 * r.unit(), 0.05 + 0.03 * r.unit(), 0.1 + 0.05 * r.unit()];
  let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / sr, n = r.next(); let e = 0;
    re.forEach((at, k) => { if (t > at) e += Math.exp(-(t - at) * (30 + k * 9)) * (1 - k * 0.2); });
    ph += (48 + 95 * Math.exp(-t * 28)) / sr;
    const bits = t > 0.12 && r.unit() < 70 / sr ? r.next() * 9 : 0;
    x[i] = Math.sin(TAU * ph) * Math.exp(-t * 15) * 1.1 + a.run(n) * e * 1.6 + b.run(n * e + bits * Math.exp(-t * 4)) * 0.9;
  }
  return peak(level(x, 0.2), 0.95);
};

const clunk: Make = (sr, r) => {
  const x = buf(sr, 0.16), b = new Biquad(sr).band(1500, 1.4);
  for (let i = 0; i < x.length; i++) { const t = i / sr, u = Math.max(0, t - 0.024); x[i] = Math.sin(TAU * 96 * t) * Math.exp(-t * 48) + b.run(r.next()) * (Math.exp(-t * 150) + (u > 0 ? 0.8 * Math.exp(-u * 110) : 0)); }
  return peak(x, 0.8);
};

/** Exhaust crack on a full-throttle upshift. */
const crack: Make = (sr, r) => {
  const x = buf(sr, 0.22), a = new Biquad(sr).band(310, 0.8), b = new Biquad(sr).band(1300, 0.7);
  for (let i = 0; i < x.length; i++) { const t = i / sr, n = r.next(); x[i] = a.run(n) * Math.exp(-t * 26) * 2 + b.run(n) * Math.exp(-t * 60); }
  return peak(x, 0.9);
};

/** Notes: frequency, start, length, strength. */
const tones = (secs: number, notes: [number, number, number, number][], edge = 0.004, bright = 0.25): Make => (sr) => {
  const x = buf(sr, secs);
  for (const [f, at, len, a] of notes)
    for (let i = Math.floor(at * sr); i < x.length; i++) {
      const t = i / sr - at, e = Math.min(1, t / edge) * Math.exp((-t * 4.2) / len) * clamp01((secs - at - t) / 0.02);
      x[i]! += a * e * (Math.sin(TAU * f * t) + bright * Math.sin(TAU * 2 * f * t) + bright * 0.4 * Math.sin(TAU * 3 * f * t));
    }
  return peak(x, 0.6);
};
const held = (secs: number, f: number): Make => (sr) => {
  const x = buf(sr, secs);
  for (let i = 0; i < x.length; i++) { const t = i / sr; x[i] = clamp01(t / 0.006) * clamp01((secs - t) / 0.05) * (Math.sin(TAU * f * t) + 0.3 * Math.sin(TAU * 3 * f * t)) * 0.45; }
  return x;
};

const FULL = 48000, HALF = 24000;
const LIST = {
  air: [FULL, air], squeal: [FULL, squeal], gravel: [FULL, gravel], kerb: [FULL, kerb], scrape: [FULL, scrape],
  rainOut: [FULL, drops(260, 1300, 6500, 0.003, 0.9, 9000)], rainIn: [FULL, drops(210, 420, 2100, 0.011, 0.22, 5200)],
  waves: [HALF, waves], birds: [HALF, birds], crickets: [HALF, crickets], city: [HALF, city], crowd: [HALF, crowd],
  thunder0: [HALF, thunder(11)], thunder1: [HALF, thunder(29)],
  impact0: [FULL, impact(3)], impact1: [FULL, impact(8)], impact2: [FULL, impact(21)], clunk: [FULL, clunk], crack: [FULL, crack],
  tick: [FULL, tones(0.05, [[1650, 0, 0.03, 1]], 0.001, 0.1)], pick: [FULL, tones(0.2, [[740, 0, 0.09, 0.8], [1108, 0.055, 0.12, 1]], 0.002)], back: [FULL, tones(0.2, [[740, 0, 0.09, 1], [494, 0.055, 0.12, 0.9]], 0.002)],
  light: [FULL, held(0.24, 466)], go: [FULL, held(0.85, 932)],
  best: [FULL, tones(1.3, [[659, 0, 0.4, 0.7], [880, 0.11, 0.5, 0.8], [1319, 0.22, 0.9, 1]], 0.004, 0.3)], wrong: [FULL, tones(0.5, [[311, 0, 0.18, 1], [233, 0.2, 0.25, 1]], 0.004, 0.5)],
} satisfies Record<string, [number, Make]>;

export type SoundId = keyof typeof LIST;

/** @param breathe lets the page draw between sounds */
export async function makeSounds(breathe: () => Promise<unknown>) {
  const out = {} as Record<SoundId, AudioBuffer>;
  let seed = 101;
  for (const [id, [sr, make]] of Object.entries(LIST) as [SoundId, [number, Make]][]) {
    const x = make(sr, new White((seed += 977)));
    const b = new AudioBuffer({ length: x.length, sampleRate: sr, numberOfChannels: 1 });
    b.copyToChannel(x as Float32Array<ArrayBuffer>, 0);
    out[id] = b;
    await breathe();
  }
  return out;
}

/** An echoing space, for buildings and hillsides: noise dying away over `secs`. */
export function echoes(sr: number, secs: number) {
  const b = new AudioBuffer({ length: Math.round(sr * secs), sampleRate: sr, numberOfChannels: 2 });
  for (let c = 0; c < 2; c++) {
    const x = b.getChannelData(c), r = new White(51 + c * 17);
    let lp = 0;
    for (let i = 0; i < x.length; i++) {
      const t = i / sr;
      // Treble dies first.
      lp += (r.next() - lp) * pole(1 / (TAU * (5200 * Math.exp(-t * 2.6) + 500)), sr);
      x[i] = lp * Math.exp((-t * 6.5) / secs) * clamp01(t / 0.012);
    }
  }
  return b;
}
