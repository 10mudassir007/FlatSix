export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const sat = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number) => (v - a) / (b - a);
export const remap = (v: number, a: number, b: number, c: number, d: number) => c + (d - c) * sat((v - a) / (b - a));
export const smooth = (a: number, b: number, v: number) => {
  const t = sat((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential approach. `rate` is per second. */
export const damp = (cur: number, target: number, rate: number, dt: number) => target + (cur - target) * Math.exp(-rate * dt);
export const approach = (cur: number, target: number, step: number) =>
  cur < target ? Math.min(cur + step, target) : Math.max(cur - step, target);
export const mod = (a: number, n: number) => ((a % n) + n) % n;
/** Signed shortest difference a-b on a loop of length n. */
export const loopDelta = (a: number, b: number, n: number) => {
  let d = (a - b) % n;
  if (d > n / 2) d -= n;
  else if (d < -n / 2) d += n;
  return d;
};
export const wrapAngle = (a: number) => {
  a = (a + Math.PI) % TAU;
  return a < 0 ? a + Math.PI : a - Math.PI;
};

/** Small fast seeded generator, so every client builds the same world. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  next() {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number) {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.min(list.length - 1, Math.floor(this.next() * list.length))]!;
  }
  chance(p: number) {
    return this.next() < p;
  }
  gauss() {
    return Math.sqrt(-2 * Math.log(1 - this.next())) * Math.cos(TAU * this.next());
  }
}

const hash2 = (x: number, y: number, seed: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 974634777);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Value noise with quintic interpolation, range 0..1. */
export function noise2(x: number, y: number, seed = 0) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Fractal noise, roughly -1..1. */
export function fbm(x: number, y: number, oct: number, seed = 0, gain = 0.5) {
  let s = 0, a = 1, n = 0;
  for (let i = 0; i < oct; i++) {
    s += a * (noise2(x, y, seed + i * 17) * 2 - 1);
    n += a;
    a *= gain;
    // Rotate each octave so the lattice directions do not line up.
    const t = x * 1.6 + y * 1.2;
    y = -x * 1.2 + y * 1.6;
    x = t;
  }
  return s / n;
}

/** Ridged fractal noise for mountains, 0..1. */
export function ridged(x: number, y: number, oct: number, seed = 0) {
  let s = 0, a = 1, n = 0, w = 1;
  for (let i = 0; i < oct; i++) {
    let v = 1 - Math.abs(noise2(x, y, seed + i * 31) * 2 - 1);
    v *= v;
    s += a * v * w;
    w = sat(v * 1.6);
    n += a;
    a *= 0.5;
    const t = x * 1.6 + y * 1.2;
    y = -x * 1.2 + y * 1.6;
    x = t;
  }
  return s / n;
}

export const fmtTime = (ms: number | null | undefined, plus = false) => {
  if (ms == null || !isFinite(ms)) return '--:--.---';
  const neg = ms < 0;
  const t = Math.round(Math.abs(ms));
  const m = Math.floor(t / 60000), s = Math.floor((t % 60000) / 1000), f = t % 1000;
  const sign = neg ? '-' : plus ? '+' : '';
  return plus && m === 0
    ? `${sign}${s}.${String(f).padStart(3, '0')}`
    : `${sign}${m}:${String(s).padStart(2, '0')}.${String(f).padStart(3, '0')}`;
};
