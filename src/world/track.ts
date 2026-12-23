import { clamp, mod } from '../core/math';

export interface TrackQuery {
  /** nearest sample */
  i: number;
  /** distance along the lap, metres */
  s: number;
  /** signed offset from the centre line, right positive */
  d: number;
  /** distance to the centre line point */
  dist: number;
}

export interface TrackOpts {
  bankGain?: number;
  maxBank?: number;
  /** metres over which height changes are eased */
  smoothY?: number;
  ease?: number;
  /** distance along the drawn shape at which the start line sits */
  start?: number;
}
/** [x, z, height, half width?] */
export type SplinePoint = [number, number, number, number?];
/** [x, z, corner radius, height, half width?] */
export type PolyPoint = [number, number, number, number, number?];

/**
 * A closed circuit sampled every `ds` metres.
 *
 * Travel direction is (tx, tz); the right-hand side is (-tz, tx). Offsets are
 * positive to the right, curvature is positive in right-hand corners.
 */
export class Track {
  readonly n: number;
  readonly ds: number;
  readonly length: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  /** dy/ds */
  readonly slope: Float32Array;
  /** dy per metre towards the right */
  readonly bank: Float32Array;
  readonly w: Float32Array;
  readonly k: Float32Array;
  private cells = new Map<number, number[]>();
  private static CELL = 24;

  constructor(raw: { x: number[]; y: number[]; z: number[]; w: number[] }, opts: { bankGain: number; maxBank: number; smoothY: number; start: number }) {
    // Even arc-length resampling.
    const m = raw.x.length;
    const cum = new Float64Array(m + 1);
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      cum[i + 1] = cum[i]! + Math.hypot(raw.x[j]! - raw.x[i]!, raw.z[j]! - raw.z[i]!);
    }
    const L = cum[m]!;
    const n = (this.n = Math.round(L / 2));
    const ds = (this.ds = L / n);
    this.length = L;
    const X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n), W = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const s = mod(i * ds + opts.start, L);
      let j = 0, hi = m;
      while (hi - j > 1) { const c = (j + hi) >> 1; if (cum[c]! <= s) j = c; else hi = c; }
      const t = (s - cum[j]!) / Math.max(cum[j + 1]! - cum[j]!, 1e-9), k = (j + 1) % m;
      X[i] = raw.x[j]! + (raw.x[k]! - raw.x[j]!) * t;
      Y[i] = raw.y[j]! + (raw.y[k]! - raw.y[j]!) * t;
      Z[i] = raw.z[j]! + (raw.z[k]! - raw.z[j]!) * t;
      W[i] = raw.w[j]! + (raw.w[k]! - raw.w[j]!) * t;
    }
    blurLoop(Y, opts.smoothY / ds, 3);
    blurLoop(W, 12 / ds, 2);
    const f = () => new Float32Array(n);
    this.x = Float32Array.from(X); this.y = Float32Array.from(Y); this.z = Float32Array.from(Z); this.w = Float32Array.from(W);
    this.tx = f(); this.tz = f(); this.slope = f(); this.bank = f(); this.k = f();
    const K = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n, b = (i + 1) % n;
      let tx = X[b]! - X[a]!, tz = Z[b]! - Z[a]!;
      const l = Math.hypot(tx, tz);
      tx /= l; tz /= l;
      this.tx[i] = tx; this.tz[i] = tz;
      this.slope[i] = (Y[b]! - Y[a]!) / (2 * ds);
      const ax = (X[b]! - 2 * X[i]! + X[a]!) / (ds * ds), az = (Z[b]! - 2 * Z[i]! + Z[a]!) / (ds * ds);
      K[i] = ax * -tz + az * tx;
    }
    blurLoop(K, 6 / ds, 2);
    for (let i = 0; i < n; i++) this.k[i] = K[i]!;
    // Roads lean into the corner: the outside edge is higher.
    for (let i = 0; i < n; i++) K[i] = clamp(-K[i]! * opts.bankGain, -opts.maxBank, opts.maxBank);
    blurLoop(K, 26 / ds, 3);
    for (let i = 0; i < n; i++) this.bank[i] = K[i]!;
    for (let i = 0; i < n; i++) {
      const key = this.key(Math.floor(this.x[i]! / Track.CELL), Math.floor(this.z[i]! / Track.CELL));
      const c = this.cells.get(key);
      if (c) c.push(i); else this.cells.set(key, [i]);
    }
  }

  private key(a: number, b: number) {
    return (a + 2048) * 4096 + (b + 2048);
  }

  static fromSpline(pts: SplinePoint[], width: number, o: TrackOpts = {}) {
    const x: number[] = [], y: number[] = [], z: number[] = [], w: number[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p = [pts[(i + n - 1) % n]!, pts[i]!, pts[(i + 1) % n]!, pts[(i + 2) % n]!];
      // Centripetal parametrisation: no loops or cusps on uneven spacing.
      const t = [0, 0, 0, 0];
      for (let k = 1; k < 4; k++) t[k] = t[k - 1]! + Math.sqrt(Math.hypot(p[k]![0] - p[k - 1]![0], p[k]![1] - p[k - 1]![1]));
      const steps = Math.ceil(Math.hypot(p[2]![0] - p[1]![0], p[2]![1] - p[1]![1]) / 1.0);
      for (let q = 0; q < steps; q++) {
        const u = t[1]! + ((t[2]! - t[1]!) * q) / steps;
        const val = (c: number) => {
          const g = (k: number) => (c === 3 ? (p[k]![3] ?? width) : p[k]![c as 0 | 1 | 2]);
          const L = (a: number, b: number, ta: number, tb: number) => (a * (tb - u) + b * (u - ta)) / (tb - ta);
          const a1 = L(g(0), g(1), t[0]!, t[1]!), a2 = L(g(1), g(2), t[1]!, t[2]!), a3 = L(g(2), g(3), t[2]!, t[3]!);
          return L(L(a1, a2, t[0]!, t[2]!), L(a2, a3, t[1]!, t[3]!), t[1]!, t[2]!);
        };
        x.push(val(0)); z.push(val(1)); y.push(val(2)); w.push(val(3));
      }
    }
    relax(x, z, 14);
    return new Track({ x, y, z, w }, { bankGain: o.bankGain ?? 5, maxBank: o.maxBank ?? 0.09, smoothY: o.smoothY ?? 36, start: o.start ?? 0 });
  }

  /** Straights joined by arcs, for street circuits. */
  static fromPoly(pts: PolyPoint[], width: number, o: TrackOpts = {}) {
    const x: number[] = [], y: number[] = [], z: number[] = [], w: number[] = [];
    const n = pts.length;
    const corner = pts.map((p, i) => {
      const a = pts[(i + n - 1) % n]!, b = pts[(i + 1) % n]!;
      const u = [a[0] - p[0], a[1] - p[1]], v = [b[0] - p[0], b[1] - p[1]];
      const lu = Math.hypot(u[0]!, u[1]!), lv = Math.hypot(v[0]!, v[1]!);
      const ux = u[0]! / lu, uz = u[1]! / lu, vx = v[0]! / lv, vz = v[1]! / lv;
      const ang = Math.acos(clamp(ux * vx + uz * vz, -1, 1));
      const cut = Math.min(p[2] / Math.tan(ang / 2), lu * 0.48, lv * 0.48), r = cut * Math.tan(ang / 2);
      return { inX: p[0] + ux * cut, inZ: p[1] + uz * cut, outX: p[0] + vx * cut, outZ: p[1] + vz * cut, r, ang, ux, uz, vx, vz, p };
    });
    for (let i = 0; i < n; i++) {
      const c = corner[i]!, d = corner[(i + 1) % n]!;
      const hw = c.p[4] ?? width, hw2 = d.p[4] ?? width;
      // Arc
      const bx = c.ux + c.vx, bz = c.uz + c.vz, bl = Math.hypot(bx, bz) || 1;
      const h = c.r / Math.sin(c.ang / 2), cx = c.p[0] + (bx / bl) * h, cz = c.p[1] + (bz / bl) * h;
      const a0 = Math.atan2(c.inZ - cz, c.inX - cx);
      let da = Math.atan2(c.outZ - cz, c.outX - cx) - a0;
      if (da > Math.PI) da -= Math.PI * 2;
      if (da < -Math.PI) da += Math.PI * 2;
      const na = Math.max(2, Math.ceil(Math.abs(da) * c.r));
      for (let q = 0; q < na; q++) {
        const a = a0 + (da * q) / na;
        x.push(cx + Math.cos(a) * c.r); z.push(cz + Math.sin(a) * c.r); y.push(c.p[3]); w.push(hw);
      }
      const sl = Math.hypot(d.inX - c.outX, d.inZ - c.outZ), ns = Math.max(1, Math.ceil(sl));
      for (let q = 0; q < ns; q++) {
        const t = q / ns;
        x.push(c.outX + (d.inX - c.outX) * t); z.push(c.outZ + (d.inZ - c.outZ) * t);
        y.push(c.p[3] + (d.p[3] - c.p[3]) * t); w.push(hw + (hw2 - hw) * t);
      }
    }
    relax(x, z, o.ease ?? 30);
    return new Track({ x, y, z, w }, { bankGain: o.bankGain ?? 2, maxBank: o.maxBank ?? 0.045, smoothY: o.smoothY ?? 40, start: o.start ?? 0 });
  }

  /**
   * A road with separate carriageways, driven down one side and back up the other.
   * At each end the two sides swing apart and join in a wide loop to the right.
   * @param line middle of the road as [x, z, corner radius, height]
   * @param half distance from the middle to each carriageway's centre
   * @param loop radius of the turnarounds, and of the bends that lead into them
   */
  static fromDual(line: PolyPoint[], half: number, width: number, loop: { r: number; lead: number }, o: TrackOpts = {}) {
    // Middle of the road, a point every metre, with its direction.
    const mx: number[] = [], mz: number[] = [], my: number[] = [];
    let run = [line[0]![0], line[0]![1], line[0]![3]];
    const straight = (x: number, z: number, y: number) => {
      const n = Math.max(1, Math.round(Math.hypot(x - run[0]!, z - run[1]!)));
      for (let q = 0; q < n; q++) { const t = q / n; mx.push(run[0]! + (x - run[0]!) * t); mz.push(run[1]! + (z - run[1]!) * t); my.push(run[2]! + (y - run[2]!) * t); }
      run = [x, z, y];
    };
    for (let i = 1; i < line.length - 1; i++) {
      const [px, pz, r, y] = line[i]!, a = line[i - 1]!, b = line[i + 1]!;
      const lu = Math.hypot(a[0] - px, a[1] - pz), lv = Math.hypot(b[0] - px, b[1] - pz), ux = (a[0] - px) / lu, uz = (a[1] - pz) / lu, vx = (b[0] - px) / lv, vz = (b[1] - pz) / lv;
      const ang = Math.acos(clamp(ux * vx + uz * vz, -1, 1)), cut = Math.min(r / Math.tan(ang / 2), lu * 0.48, lv * 0.48);
      straight(px + ux * cut, pz + uz * cut, y);
      // A quadratic curve through the corner is close to an arc at these gentle angles.
      const n = Math.max(2, Math.round(cut * 2));
      for (let q = 0; q < n; q++) { const t = q / n, k = 1 - t; mx.push(px + (ux * k * k + vx * t * t) * cut); mz.push(pz + (uz * k * k + vz * t * t) * cut); my.push(y); }
      run = [px + vx * cut, pz + vz * cut, y];
    }
    const last = line[line.length - 1]!;
    straight(last[0], last[1], last[3]);
    mx.push(last[0]); mz.push(last[1]); my.push(last[3]);
    const x: number[] = [], y: number[] = [], z: number[] = [], w: number[] = [], m = mx.length;
    const put = (a: number, b: number, h: number) => { x.push(a); z.push(b); y.push(h); w.push(width); };
    const side = (back: boolean) => {
      let dx = 0, dz = 0;
      for (let q = 0; q < m; q++) {
        const i = back ? m - 1 - q : q, a = Math.max(0, i - 1), b = Math.min(m - 1, i + 1), s = back ? -1 : 1;
        dx = (mx[b]! - mx[a]!) * s; dz = (mz[b]! - mz[a]!) * s;
        const l = Math.hypot(dx, dz); dx /= l; dz /= l;
        // The driver keeps left, so the middle of the road is on the right.
        put(mx[i]! + dz * half, mz[i]! - dx * half, my[i]!);
      }
      // Out to the left, round to the right, and back in on the other carriageway.
      const e = back ? 0 : m - 1, { r, lead } = loop, far = Math.sqrt((r + lead) ** 2 - (half + lead) ** 2), open = Math.asin(far / (r + lead));
      const at = (u: number, v: number) => put(mx[e]! + dx * u - dz * v, mz[e]! + dz * u + dx * v, my[e]!);
      for (let a = 0; a < open; a += 1 / lead) at(Math.sin(a) * lead, -(half + lead) + Math.cos(a) * lead);
      const from = Math.PI / 2 + (Math.PI / 2 - open);
      for (let a = from; a > -from; a -= 1 / r) { const q = a; at(far + Math.cos(q) * r, -Math.sin(q) * r); }
      for (let a = open; a > 0; a -= 1 / lead) at(Math.sin(a) * lead, half + lead - Math.cos(a) * lead);
    };
    side(false); side(true);
    relax(x, z, o.ease ?? 30);
    return new Track({ x, y, z, w }, { bankGain: o.bankGain ?? 1.6, maxBank: o.maxBank ?? 0.04, smoothY: o.smoothY ?? 12, start: o.start ?? 0 });
  }

  /** Nearest point on the centre line. Pass the last index as `hint` to track a moving car cheaply. */
  query(px: number, pz: number, hint = -1, out: TrackQuery = { i: 0, s: 0, d: 0, dist: 0 }): TrackQuery {
    const n = this.n;
    let best = -1, bd = Infinity;
    if (hint >= 0) {
      let i = hint, d = this.d2(i, px, pz);
      for (const dir of [1, -1]) {
        for (let step = 0; step < 60; step++) {
          const j = (i + dir + n) % n, e = this.d2(j, px, pz);
          if (e >= d) break;
          i = j; d = e;
        }
      }
      best = i; bd = d;
    }
    // Fall back to the grid when there is no hint or the car is far from where it was.
    if (best < 0 || bd > 45 * 45) {
      const C = Track.CELL, cx = Math.floor(px / C), cz = Math.floor(pz / C);
      for (let r = 0; r < 60; r++) {
        let any = false;
        for (let a = -r; a <= r; a++)
          for (let b = -r; b <= r; b++) {
            if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue;
            const c = this.cells.get(this.key(cx + a, cz + b));
            if (!c) continue;
            for (const i of c) {
              const e = this.d2(i, px, pz);
              if (e < bd) { bd = e; best = i; any = true; }
            }
          }
        if (best >= 0 && !any && r * C > Math.sqrt(bd)) break;
      }
    }
    const rx = px - this.x[best]!, rz = pz - this.z[best]!;
    const tx = this.tx[best]!, tz = this.tz[best]!;
    const along = clamp(rx * tx + rz * tz, -this.ds, this.ds);
    out.i = best;
    out.s = mod(best * this.ds + along, this.length);
    // Offset measured from the point `along` further on, so it stays smooth between samples.
    const kk = this.k[best]!;
    out.d = rx * -tz + rz * tx - 0.5 * kk * along * along;
    out.dist = Math.sqrt(bd);
    return out;
  }
  private d2(i: number, px: number, pz: number) {
    const a = this.x[i]! - px, b = this.z[i]! - pz;
    return a * a + b * b;
  }

  /** Interpolates a per-sample array at distance `s`. */
  at(arr: ArrayLike<number>, s: number) {
    const f = mod(s, this.length) / this.ds, i = Math.floor(f) % this.n, t = f - Math.floor(f);
    return arr[i]! + (arr[(i + 1) % this.n]! - arr[i]!) * t;
  }

  /** World position of (s, d) on the road plane. */
  point(s: number, d: number, out: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 }) {
    const tx = this.at(this.tx, s), tz = this.at(this.tz, s), l = Math.hypot(tx, tz) || 1;
    out.x = this.at(this.x, s) - (tz / l) * d;
    out.z = this.at(this.z, s) + (tx / l) * d;
    out.y = this.at(this.y, s) + this.at(this.bank, s) * d;
    return out;
  }
  heading(s: number) {
    return Math.atan2(this.at(this.tx, s), this.at(this.tz, s));
  }
}

/** Repeated box blur on a loop; `r` is the half window in samples. */
export function blurLoop(a: Float64Array | Float32Array, r: number, passes = 2) {
  const n = a.length, w = Math.max(1, Math.round(r));
  for (let p = 0; p < passes; p++) {
    const src = a.slice();
    let sum = 0;
    for (let i = -w; i <= w; i++) sum += src[(i + n * 4) % n]!;
    for (let i = 0; i < n; i++) {
      a[i] = sum / (2 * w + 1);
      sum += src[(i + w + 1) % n]! - src[(i - w + n) % n]!;
    }
  }
}

/** Smooths a closed polyline, so arcs ease in and out like real corners. */
function relax(x: number[], z: number[], passes: number) {
  const n = x.length;
  for (let p = 0; p < passes; p++) {
    const ox = x.slice(), oz = z.slice();
    for (let i = 0; i < n; i++) {
      const a = (i + n - 2) % n, b = (i + 2) % n;
      x[i] = ox[i]! * 0.5 + (ox[a]! + ox[b]!) * 0.25;
      z[i] = oz[i]! * 0.5 + (oz[a]! + oz[b]!) * 0.25;
    }
  }
}

/**
 * Racing line: offsets from the centre that minimise squared curvature within
 * the track edges. Solved coarse to fine, because plain relaxation at full
 * resolution takes thousands of passes to move a long corner.
 */
export function racingLine(t: Track, margin = 1.35): Float32Array {
  const L = t.length;
  let prev: Float64Array | null = null;
  for (const step of [36, 18, 9, 4.5, 0]) {
    const m = step ? Math.round(L / step) : t.n, ds = L / m;
    const cx = new Float64Array(m), cz = new Float64Array(m), nx = new Float64Array(m), nz = new Float64Array(m), lim = new Float64Array(m);
    const d = new Float64Array(m), X = new Float64Array(m), Z = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const s = i * ds, tx = t.at(t.tx, s), tz = t.at(t.tz, s), l = Math.hypot(tx, tz) || 1;
      cx[i] = t.at(t.x, s); cz[i] = t.at(t.z, s); nx[i] = -tz / l; nz[i] = tx / l;
      lim[i] = Math.max(t.at(t.w, s) - margin, 0.2);
      if (prev) {
        const f = (i / m) * prev.length, a = Math.floor(f) % prev.length;
        d[i] = clamp(prev[a]! + (prev[(a + 1) % prev.length]! - prev[a]!) * (f - Math.floor(f)), -lim[i]!, lim[i]!);
      }
      X[i] = cx[i]! + nx[i]! * d[i]!; Z[i] = cz[i]! + nz[i]! * d[i]!;
    }
    const iters = step > 20 ? 1500 : step > 10 ? 700 : step > 5 ? 300 : 120;
    for (let q = 0; q < iters; q++)
      for (let i = 0; i < m; i++) {
        const a = (i + m - 1) % m, b = (i + 1) % m, a2 = (i + m - 2) % m, b2 = (i + 2) % m;
        // Give this point the curvature its neighbours suggest, measured on the real spacing.
        const ax = X[a]!, az = Z[a]!, bx = X[b]!, bz = Z[b]!;
        const lp = Math.hypot(X[i]! - ax, Z[i]! - az), ln = Math.hypot(bx - X[i]!, bz - Z[i]!), f = lp / (lp + ln);
        const k = curv(X[a2]!, Z[a2]!, ax, az, X[i]!, Z[i]!) * (1 - f) + curv(X[i]!, Z[i]!, bx, bz, X[b2]!, Z[b2]!) * f;
        const cl = Math.hypot(bx - ax, bz - az), bulge = (k * lp * ln) / 2 / cl;
        const mx = ax + (bx - ax) * f + (bz - az) * bulge, mz = az + (bz - az) * f - (bx - ax) * bulge;
        const nd = (mx - cx[i]!) * nx[i]! + (mz - cz[i]!) * nz[i]!;
        d[i] = clamp(d[i]! + (nd - d[i]!) * 1.15, -lim[i]!, lim[i]!);
        X[i] = cx[i]! + nx[i]! * d[i]!; Z[i] = cz[i]! + nz[i]! * d[i]!;
      }
    prev = d;
  }
  blurLoop(prev!, 3, 2);
  return Float32Array.from(prev!);
}

/** Signed curvature through three points, right-hand turns positive. */
function curv(ax: number, az: number, bx: number, bz: number, cx: number, cz: number) {
  const ux = bx - ax, uz = bz - az, vx = cx - bx, vz = cz - bz;
  return (2 * (ux * vz - uz * vx)) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) * Math.hypot(cx - ax, cz - az) + 1e-9);
}

/** Signed curvature of a line at the given offsets, smoothed. */
export function lineCurvature(t: Track, d: ArrayLike<number>): Float32Array {
  const n = t.n, k = new Float64Array(n);
  const px = (i: number) => t.x[i]! - t.tz[i]! * d[i]!, pz = (i: number) => t.z[i]! + t.tx[i]! * d[i]!;
  const h = 3;
  for (let i = 0; i < n; i++) {
    const a = (i + n - h) % n, b = (i + h) % n;
    k[i] = curv(px(a), pz(a), px(i), pz(i), px(b), pz(b));
  }
  blurLoop(k, 3, 2);
  return Float32Array.from(k);
}
