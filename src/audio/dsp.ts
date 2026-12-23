/** Small filters shared by the engine model and the sound-effect generators. */

/** One-pole step size for a time constant in seconds. */
export const pole = (seconds: number, sr: number) => 1 - Math.exp(-1 / (seconds * sr));

/** Two-pole filter, set up as whichever shape is needed. */
export class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private z1 = 0; private z2 = 0;
  constructor(private sr: number) {}

  private put(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number) {
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }
  private w(f: number, q: number): [number, number] {
    const w = (2 * Math.PI * Math.min(f, this.sr * 0.47)) / this.sr;
    return [Math.cos(w), Math.sin(w) / (2 * q)];
  }
  low(f: number, q = 0.707) { const [c, a] = this.w(f, q); return this.put((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a); }
  high(f: number, q = 0.707) { const [c, a] = this.w(f, q); return this.put((1 + c) / 2, -1 - c, (1 + c) / 2, 1 + a, -2 * c, 1 - a); }
  /** peak gain 1 at `f` */
  band(f: number, q = 1) { const [c, a] = this.w(f, q); return this.put(a, 0, -a, 1 + a, -2 * c, 1 - a); }
  peak(f: number, q: number, db: number) {
    const [c, a] = this.w(f, q), g = 10 ** (db / 40);
    return this.put(1 + a * g, -2 * c, 1 - a * g, 1 + a / g, -2 * c, 1 - a / g);
  }

  run(x: number) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/** Fixed delay: sound travelling along a pipe. */
export class Pipe {
  private b: Float32Array;
  private i = 0;
  constructor(seconds: number, sr: number) {
    this.b = new Float32Array(Math.max(1, Math.round(seconds * sr)));
  }
  /** what went in one length ago */
  get out() {
    return this.b[this.i]!;
  }
  push(x: number) {
    this.b[this.i] = x;
    if (++this.i === this.b.length) this.i = 0;
  }
}

/** Fast repeatable noise in -1..1. */
export class White {
  constructor(private s = 1) {}
  next() {
    this.s = (Math.imul(this.s, 1664525) + 1013904223) | 0;
    return this.s / 2147483648;
  }
  /** 0..1 */
  unit() {
    return this.next() * 0.5 + 0.5;
  }
}
