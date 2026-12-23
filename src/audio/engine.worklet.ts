import { Biquad, Pipe, pole, White } from './dsp';

declare const sampleRate: number;
declare class AudioWorkletProcessor { constructor(o?: unknown) }
declare function registerProcessor(name: string, p: unknown): void;

const SR = sampleRate;

/**
 * A flat six, worked out one sample at a time. Its two banks of three fire in
 * turn, each pulse running down that bank's exhaust pipe and echoing off the
 * open end. The two pipes are not quite the same length, which gives the engine
 * its growl; at high revs the pulses run together into a howl.
 *
 * Output 0 is the exhaust. Output 1, only made for the player's car, is what is
 * heard from inside: air rushing in, valve gear and singing gears.
 */
class FlatSix extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const p = (name: string, defaultValue: number, maxValue: number) => ({ name, defaultValue, minValue: 0, maxValue, automationRate: 'k-rate' });
    // mesh: how often gear teeth meet, in hertz
    return [p('rpm', 900, 14000), p('load', 0, 1), p('mesh', 0, 12000)];
  }

  private r: White;
  private rpm = 900;
  private load = 0;
  private mesh = 0;
  /** progress to the next firing, 0..1 */
  private fire = 0;
  private cyl = 0;
  /** no two cylinders pull quite alike */
  private bias: number[];
  // Pulses: this sample's share and the next one's, then two smoothing steps, for each bank.
  private now = [0, 0];
  private next = [0, 0];
  private s1 = [0, 0];
  private s2 = [0, 0];
  private pop = [0, 0];
  private echo = [0, 0];
  private pipes: Pipe[];
  private tail: Pipe;
  private tailLp = 0;
  private lastM = 0;
  private lastD = 0;
  private lpM = 0;
  private lpD = 0;
  /** unburnt fuel waiting in the exhaust */
  private hot = 0;
  private eq: Biquad[];
  private gulp1 = 0;
  private gulp2 = 0;
  private lastG = 0;
  private trumpet = new Pipe(0.00175, SR);
  private trumpetLp = 0;
  private rush = new Biquad(SR);
  private honk = new Biquad(SR).band(410, 2.2);
  private tick = 0;
  private tickHp = new Biquad(SR).high(2600);
  private phA = 0;
  private phB = 0;

  constructor(o: { processorOptions?: { seed?: number } }) {
    super();
    const seed = o.processorOptions?.seed ?? 0;
    this.r = new White(7919 * (seed + 1));
    this.bias = Array.from({ length: 6 }, (_, i) => 1 + 0.085 * Math.sin((seed + 1) * 12.9 + i * 4.1));
    // Round trips to the open end and back, in seconds. Rivals' pipes differ a little.
    const k = 1 + 0.07 * Math.sin(seed * 7.7);
    this.pipes = [new Pipe(0.00352 * k, SR), new Pipe(0.00405 * k, SR)];
    this.tail = new Pipe(0.00138 * k, SR);
    this.eq = [new Biquad(SR).peak(235 * k, 1.1, 4), new Biquad(SR).peak(640 * k, 1.3, 4.5), new Biquad(SR).peak(1480 * k, 1.2, 4), new Biquad(SR).peak(3300, 1, 2)];
  }

  process(_: Float32Array[][], outs: Float32Array[][], p: Record<string, Float32Array>) {
    const L = outs[0]![0]!, R = outs[0]![1], inner = outs[1]?.[0], N = L.length, r = this.r;
    const rpmT = p.rpm![0]!, loadT = p.load![0]!, meshT = p.mesh![0]!;
    const { now, next, s1, s2, pop, echo, pipes, tail, eq } = this;
    const kRpm = pole(0.011, SR), kLoad = pole(0.016, SR);
    const hi = Math.min(1, Math.max(0, (this.rpm - 900) / 7900)), ld0 = this.load;
    // Pulses get sharper with throttle and shorter with revs.
    const kA = pole(0.00034 - 0.00023 * ld0 * (0.45 + 0.55 * hi), SR), kB = pole(0.0017 - 0.00085 * hi, SR);
    const kEcho = pole(1 / (2 * Math.PI * 2300), SR), kTail = pole(1 / (2 * Math.PI * 3200), SR), kAir = pole(1 / (2 * Math.PI * (4200 + 3200 * ld0)), SR);
    const kHot = pole(0.9, SR), kCold = pole(1.1, SR), popFall = 1 - pole(0.0065, SR), tickFall = 1 - pole(0.0006, SR);
    const drive = 0.9 + 1.5 * ld0 * (0.35 + 0.65 * hi), out = 0.52 / Math.sqrt(drive), rough = 0.035 + 0.13 * (1 - ld0) * (1 - hi);
    const push = SR * 0.0014, kD = SR / (2 * Math.PI * 420);
    if (inner) this.rush.band(620 + 900 * hi, 0.8);

    for (let n = 0; n < N; n++) {
      this.rpm += (rpmT - this.rpm) * kRpm; this.load += (loadT - this.load) * kLoad; this.mesh += (meshT - this.mesh) * kRpm;
      const ld = this.load, inc = this.rpm / 20 / SR;
      // Heat and fuel build up under power and burn off once the driver lifts.
      const want = ld * hi;
      this.hot += (want - this.hot) * (want > this.hot ? kHot : kCold);
      let suck = 0;
      if ((this.fire += inc) >= 1) {
        this.fire -= 1;
        // The firing fell between two samples; sharing it out keeps high notes clean.
        const late = this.fire / inc, c = (this.cyl = this.cyl === 5 ? 0 : this.cyl + 1), bank = c & 1;
        const a = (0.2 + 0.8 * ld) * this.bias[c]! * (1 + r.next() * rough);
        now[bank]! += a * late; next[bank] = a * (1 - late);
        if (ld < 0.1 && this.hot > 0.12 && hi > 0.22 && r.unit() < this.hot * 0.075) pop[bank] = (0.2 + r.unit() * 0.6) * (0.35 + this.hot);
        suck = 1; this.tick = 1;
      }
      let m = 0, d = 0;
      for (let b = 0; b < 2; b++) {
        s1[b]! += (now[b]! * push - s1[b]!) * kA; now[b] = next[b]!; next[b] = 0;
        s2[b]! += (s1[b]! - s2[b]!) * kB;
        const w = r.next();
        // Turbulence rides on each pulse.
        let q = s2[b]! * (1 + 0.15 * w * (0.4 + 0.6 * ld));
        if (pop[b]! > 0.002) { q += pop[b]! * w; pop[b]! *= popFall; }
        const pipe = pipes[b]!;
        echo[b]! += (pipe.out - echo[b]!) * kEcho;
        const v = q - 0.63 * echo[b]!;
        pipe.push(v);
        m += v; d += b ? -v : v;
      }
      this.tailLp += (tail.out - this.tailLp) * kTail;
      const t = m - 0.42 * this.tailLp;
      tail.push(t);
      // What carries through the air is how fast the flow changes, not the flow itself.
      this.lpM += ((t - this.lastM) * kD - this.lpM) * kAir; this.lastM = t;
      this.lpD += ((d - this.lastD) * kD - this.lpD) * kAir; this.lastD = d;
      let y = this.lpM;
      y = eq[3]!.run(eq[2]!.run(eq[1]!.run(eq[0]!.run(y))));
      y = Math.tanh(y * drive * 0.6) * out;
      if (R) { const s = Math.tanh(this.lpD * 0.5) * 0.11; L[n] = y + s; R[n] = y - s; } else L[n] = y;

      if (inner) {
        const w = r.next(), open = 0.1 + 0.9 * ld;
        // Every firing on one side is a gulp of air on the other.
        this.gulp1 += (suck * push - this.gulp1) * 0.09; this.gulp2 += (this.gulp1 - this.gulp2) * 0.03;
        this.trumpetLp += (this.trumpet.out - this.trumpetLp) * 0.35;
        const g = -this.gulp2 * open - 0.6 * this.trumpetLp;
        this.trumpet.push(g);
        const dg = (g - this.lastG) * kD; this.lastG = g;
        const air = this.rush.run(w * (0.25 + 1.1 * Math.min(this.gulp2, 1.5))) * open * (0.25 + 0.75 * hi);
        this.tick *= tickFall;
        const valves = this.tickHp.run(w * this.tick) * (0.05 + 0.10 * hi);
        const f = this.mesh / SR;
        this.phA += f; if (this.phA > 1) this.phA -= 1;
        this.phB += f * 0.6129; if (this.phB > 1) this.phB -= 1;
        const sing = Math.min(1, this.mesh / 900) * (1 - 0.55 * Math.min(1, this.mesh / 5000)) * (0.3 + 0.7 * ld);
        const gears = (Math.sin(6.28318 * this.phA + 0.5 * Math.sin(6.28318 * this.phB)) * 0.6 + Math.sin(6.28318 * this.phB) * 0.5) * sing * 0.06;
        inner[n] = Math.tanh(dg * 0.55 + this.honk.run(dg) * 0.8 * ld + air * 1.5) * 0.42 + valves + gears;
      }
    }
    return true;
  }
}

registerProcessor('flat-six', FlatSix);
