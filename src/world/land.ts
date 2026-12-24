import { clamp, fbm, mod, noise2, ridged, sat, smooth } from '../core/math';
import { type Course } from './course';
import type { TrackQuery } from './track';
import { lochOff, lochShore } from './waters';

/** Pond on the open side of GOR Road: centre and half sizes. */
export const POND = [392, -366, 158, 78] as const;
const CELL = 16;
const N = 288;

/** Material mix baked into each terrain vertex. */
export interface LandMix {
  dirt: number;
  rock: number;
  wood: number;
  shade: number;
}

/** How far behind the front of the tunnel the hill starts. */
const LIP = 2.6;

/**
 * The land a circuit sits in. Ground height is a smooth surface stretched over
 * the track's own profile, plus hills and mountains that grow with distance, so
 * the road always looks cut into the terrain instead of floating on it.
 */
export class Land {
  /** corner of the coarse grids */
  readonly ox: number;
  readonly oz: number;
  readonly cx: number;
  readonly cz: number;
  private dist = new Float32Array(N * N);
  private near = new Int32Array(N * N).fill(-1);
  private base = new Float32Array(N * N);
  private rivals: number[][] = [];
  /** sea level, or -Infinity where there is none */
  readonly sea: number;
  private coast: [number, number][] = [];
  private coastD = new Float32Array(0);
  /** how far each spot belongs to the rock face beside the road */
  private face = new Float32Array(0);

  constructor(readonly c: Course) {
    const t = c.t, th = c.def.theme;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < t.n; i++) {
      x0 = Math.min(x0, t.x[i]!); x1 = Math.max(x1, t.x[i]!); z0 = Math.min(z0, t.z[i]!); z1 = Math.max(z1, t.z[i]!);
    }
    this.cx = (x0 + x1) / 2; this.cz = (z0 + z1) / 2;
    this.ox = this.cx - (N * CELL) / 2; this.oz = this.cz - (N * CELL) / 2;
    this.sea = th === 'coast' || th === 'loch' ? 0 : -Infinity;
    this.buildDistance();
    this.buildBase();
    if (th === 'coast') this.buildCoast();
    if (th === 'pass') this.buildFace();
    // Other parts of the lap that pass close by, for hairpins and parallel legs.
    for (let i = 0; i < t.n; i++) {
      const r: number[] = [];
      if (i % 4 === 0) {
        let run = Infinity, at = -1;
        for (let k = 26; k <= t.n - 26; k++) {
          const j = (i + k) % t.n, d = Math.hypot(t.x[j]! - t.x[i]!, t.z[j]! - t.z[i]!);
          if (d < 130) { if (d < run) { run = d; at = j; } }
          else if (at >= 0) { r.push(at); at = -1; run = Infinity; }
        }
        if (at >= 0) r.push(at);
      }
      this.rivals.push(i % 4 === 0 ? r : this.rivals[i - (i % 4)]!);
    }
    c.fitVerges((x, z) => this.natural(x, z));
  }

  private buildDistance() {
    const t = this.c.t, { near, dist } = this;
    dist.fill(1e9);
    const relax = (k: number, i: number, gx: number, gz: number) => {
      if (i < 0) return;
      const d = Math.hypot(t.x[i]! - (this.ox + gx * CELL), t.z[i]! - (this.oz + gz * CELL));
      if (d < dist[k]!) { dist[k] = d; near[k] = i; }
    };
    for (let i = 0; i < t.n; i++) {
      const gx = Math.round((t.x[i]! - this.ox) / CELL), gz = Math.round((t.z[i]! - this.oz) / CELL);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) relax((gz + b) * N + gx + a, i, gx + a, gz + b);
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
        const k = z * N + x;
        if (x) relax(k, near[k - 1]!, x, z);
        if (z) { relax(k, near[k - N]!, x, z); if (x) relax(k, near[k - N - 1]!, x, z); if (x < N - 1) relax(k, near[k - N + 1]!, x, z); }
      }
      for (let z = N - 1; z >= 0; z--) for (let x = N - 1; x >= 0; x--) {
        const k = z * N + x;
        if (x < N - 1) relax(k, near[k + 1]!, x, z);
        if (z < N - 1) { relax(k, near[k + N]!, x, z); if (x) relax(k, near[k + N - 1]!, x, z); if (x < N - 1) relax(k, near[k + N + 1]!, x, z); }
      }
    }
  }

  /** Stretches a smooth membrane over the track's heights. */
  private buildBase() {
    const t = this.c.t, b = this.base, fixed = new Uint8Array(N * N), cnt = new Uint16Array(N * N);
    let mean = 0;
    for (let i = 0; i < t.n; i++) mean += t.y[i]! / t.n;
    const rim = this.c.def.theme === 'city' ? 2 : mean * 0.7;
    b.fill(rim);
    for (let k = 0; k < N * N; k++) if (this.dist[k]! > 900) fixed[k] = 1;
    const sum = new Float32Array(N * N);
    for (let i = 0; i < t.n; i++) {
      const k = Math.round((t.z[i]! - this.oz) / CELL) * N + Math.round((t.x[i]! - this.ox) / CELL);
      sum[k]! += t.y[i]!; cnt[k]!++;
    }
    for (let k = 0; k < N * N; k++) if (cnt[k]) { b[k] = sum[k]! / cnt[k]!; fixed[k] = 1; }
    // Seed the interior with the nearest road height so relaxation starts close.
    for (let k = 0; k < N * N; k++) if (!fixed[k]) b[k] = t.y[this.near[k]!]! + (rim - t.y[this.near[k]!]!) * smooth(60, 900, this.dist[k]!);
    for (let it = 0; it < 160; it++)
      for (let z = 1; z < N - 1; z++)
        for (let x = 1 + ((z + it) & 1); x < N - 1; x += 2) {
          const k = z * N + x;
          if (!fixed[k]) b[k]! += 1.75 * ((b[k - 1]! + b[k + 1]! + b[k - N]! + b[k + N]!) * 0.25 - b[k]!);
        }
  }

  private bil(a: Float32Array, x: number, z: number) {
    const fx = clamp((x - this.ox) / CELL, 0, N - 1.001), fz = clamp((z - this.oz) / CELL, 0, N - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * N + i;
    return (a[k]! * (1 - u) + a[k + 1]! * u) * (1 - v) + (a[k + N]! * (1 - u) + a[k + N + 1]! * u) * v;
  }

  /** Distance to the centre line, accurate to about a metre near the road. */
  distance(x: number, z: number) {
    const ax = x - this.cx, az = z - this.cz, lim = (N * CELL) / 2 - CELL * 2;
    const over = Math.max(Math.abs(ax) - lim, Math.abs(az) - lim, 0);
    return this.bil(this.dist, x, z) + over;
  }

  hint(x: number, z: number) {
    const i = clamp(Math.round((x - this.ox) / CELL), 0, N - 1), j = clamp(Math.round((z - this.oz) / CELL), 0, N - 1);
    return this.near[j * N + i]!;
  }

  private buildFace() {
    const t = this.c.t, f = (this.face = new Float32Array(N * N)), g = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i, a = this.near[k]!, x = this.ox + i * CELL, z = this.oz + j * CELL;
      f[k] = (x - t.x[a]!) * t.tz[a]! - (z - t.z[a]!) * t.tx[a]! > 0 ? this.c.cut[a]! : 0;
    }
    for (let p = 0; p < 10; p++) {
      for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) { const k = j * N + i; g[k] = (f[k]! * 2 + f[k - 1]! + f[k + 1]! + f[k - N]! + f[k + N]!) / 6; }
      f.set(g);
    }
  }
  private fq: TrackQuery = { i: 0, s: 0, d: 0, dist: 0 };
  /** 0..1 on the hill side of the stretch that is blasted out of the rock. */
  private rockface(x: number, z: number, d: number) {
    if (d > 330) return 0;
    const far = this.bil(this.face, x, z) * (1 - smooth(130, 330, d)), u = smooth(45, 80, d);
    if (u >= 1) return far;
    const q = this.c.t.query(x, z, this.hint(x, z), this.fq), k = q.d < 0 ? this.c.t.at(this.c.cut, q.s) : 0;
    return k + (far - k) * u;
  }

  /** Follows the seaward side of the opening straight and headland. */
  private buildCoast() {
    const { t } = this.c, L = t.length, pts = this.coast;
    pts.push([1100, -2600], [560, -1700], [250, -1050], [150, -760]);
    const from = -205, to = 905;
    for (let s = from; s <= to; s += 14) {
      const o = this.c.wallAt(mod(s, L), 0) + 6.5 + 9 * noise2(s * 0.013, 3.3, 9) + 4 * noise2(s * 0.05, 1.1, 5);
      const p = t.point(s, -o);
      pts.push([p.x, p.z]);
    }
    pts.push([20, 1010], [-70, 1260], [30, 1650], [-160, 2100], [140, 2900]);
    void L;
    // Signed distance on the coarse grid: positive out at sea.
    this.coastD = new Float32Array(N * N);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) this.coastD[j * N + i] = this.coastSigned(this.ox + i * CELL, this.oz + j * CELL);
  }

  private coastSigned(x: number, z: number) {
    const p = this.coast;
    let best = Infinity, sg = 1;
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, az] = p[i]!, [bx, bz] = p[i + 1]!;
      const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez;
      const u = sat(((x - ax) * ex + (z - az) * ez) / l2);
      const dx = x - ax - ex * u, dz = z - az - ez * u, d = dx * dx + dz * dz;
      if (d < best) { best = d; sg = ex * dz - ez * dx < 0 ? 1 : -1; }
    }
    return Math.sqrt(best) * sg;
  }

  /** Metres out to sea, negative inland. */
  offshore(x: number, z: number) {
    if (this.c.def.theme === 'loch') return lochOff(x, z, this.c.def.seed);
    if (!this.coastD.length) return -1e9;
    const g = this.bil(this.coastD, x, z);
    return Math.abs(g) < 60 ? this.coastSigned(x, z) : g;
  }

  /**
   * Where a point lies relative to the tunnel.
   * @returns metres inside its nearer end (negative outside), and distance from its middle line, outwards positive
   */
  private bore(x: number, z: number): [along: number, off: number] {
    const c = this.c.cave!, vx = x - c.cx, vz = z - c.cz, r = Math.hypot(vx, vz), a = Math.atan2(c.dx * vz - c.dz * vx, c.dx * vx + c.dz * vz);
    return [(c.half - Math.abs(a)) * c.r, r - c.r];
  }
  /** 0..1 how far inside the tunnel a point on the road is. */
  under(x: number, z: number) {
    if (!this.c.cave) return 0;
    const [a, d] = this.bore(x, z);
    return Math.abs(d) < 11 ? smooth(-3, 7, a) : 0;
  }
  /** Whether the hill's edge would hang across the mouth of the tunnel here. */
  mouth(x: number, z: number) {
    if (!this.c.cave) return false;
    const [a, d] = this.bore(x, z);
    return Math.abs(a - LIP) < 2.3 && Math.abs(d) < this.c.t.w[Math.round(this.c.cave.s0 / this.c.t.ds)]! + 15;
  }

  /** Ground height before the road is cut in. */
  natural(x: number, z: number): number {
    const th = this.c.def.theme, seed = this.c.def.seed, d = this.distance(x, z);
    let h = this.bil(this.base, x, z);
    if (th === 'city') return h;
    if (th === 'sindh') {
      // The river plain: flat, a little rubbly, with a shallow pond on the open side.
      const p = Math.hypot((x - POND[0]) / POND[2], (z - POND[1]) / POND[3]) + fbm(x / 40, z / 40, 2, seed + 8) * 0.22;
      return 2 + fbm(x / 70, z / 70, 3, seed) * 0.9 * smooth(16, 70, d) + fbm(x / 15, z / 15, 2, seed + 5) * 0.28 * smooth(12, 34, d) - 2.4 * (1 - smooth(0.62, 1.06, p));
    }
    h += fbm(x / 150, z / 150, 4, seed) * (th === 'coast' ? 8 : 11) * smooth(16, 150, d);
    h += fbm(x / 34, z / 34, 3, seed + 5) * 1.5 * smooth(11, 46, d);
    if (th === 'alpine') {
      const ax = x - this.cx, az = z - this.cz, r = Math.hypot(ax, az) || 1;
      const side = 0.5 + 0.5 * ((ax * 0.72 + az * 0.7) / r);
      // Broad massifs first, then ridges carved into them, so peaks belong to ranges.
      const m = smooth(90, 1700, d) * (0.4 + 0.6 * side);
      const wx = fbm(x / 620, z / 620, 3, seed + 40) * 210, wz = fbm(x / 620, z / 620, 3, seed + 41) * 210;
      const massif = 0.35 + 0.65 * noise2((x + wx) / 1500, (z + wz) / 1500, seed + 50);
      const R = ridged((x + wx) / 1450, (z + wz) / 1450, 7, seed + 77);
      const gully = ridged((x - wz * 0.5) / 310, (z + wx * 0.5) / 310, 4, seed + 90);
      h += m * (massif * 330 * (0.35 + R) + R * 210 + (gully - 0.35) * 95 * (0.3 + R)) + smooth(900, 2600, d) * 60;
      return h;
    }
    const ax = x - this.cx, az = z - this.cz, r = Math.hypot(ax, az) || 1;
    if (th === 'pass') {
      // A long trough: steep green sides east and west, open towards the south, closed by a ring of peaks.
      const flank = Math.min(1, Math.abs(ax) / r + 0.35 * smooth(0, -1, az / r)), out = smooth(70, 1150, d);
      const wx = fbm(x / 520, z / 520, 3, seed + 40) * 150, wz = fbm(x / 520, z / 520, 3, seed + 41) * 150;
      const R = ridged((x + wx) / 1300, (z + wz) / 1300, 6, seed + 77), spur = ridged((x - wz) / 420, (z + wx) / 420, 4, seed + 90);
      const crag = smooth(700, 2000, d);
      h += out * (0.25 + 0.75 * flank) * (190 + 150 * R + spur * 90) + crag * (R * 420 + spur * 130) * (0.35 + 0.65 * flank);
      h += fbm(x / 62, z / 62, 3, seed + 12) * 5 * smooth(20, 90, d);
      // The rock face above the descent.
      const k = this.rockface(x, z, d);
      if (k > 0) {
        const jag = fbm(x / 9, z / 9, 3, seed + 14) * 3.4 + fbm(x / 31, z / 31, 2, seed + 15) * 6;
        h += k * (smooth(8, 38, d + jag * 0.8) * 33 + jag * smooth(14, 26, d) * (1 - smooth(60, 120, d)));
      }
      return h;
    }
    if (th === 'redwood') {
      h += fbm(x / 230, z / 230, 4, seed + 2) * 26 * smooth(30, 260, d);
      return h + smooth(160, 1900, d) * (90 + 260 * ridged(x / 1300, z / 1300, 5, seed + 9));
    }
    if (th === 'loch') {
      const o = lochOff(x, z, seed), wx = fbm(x / 600, z / 600, 3, seed + 40) * 160;
      // Worn-down hills with bare, rocky tops.
      h += smooth(90, 1500, d) * smooth(-60, -900, o) * (60 + 330 * ridged((x + wx) / 1500, (z - wx) / 1500, 5, seed + 9));
      h += fbm(x / 80, z / 80, 3, seed + 13) * 7 * smooth(18, 80, d);
      if (this.c.cave) {
        const [a, e] = this.bore(x, z), y = this.c.t.y[this.hint(x, z)]!;
        // The headland the tunnel runs through; it slopes off towards the water.
        const over = smooth(-26, 46, a) * (e < 0 ? 1 - smooth(20, 120, -e) : 1 - smooth(35, 190, e));
        const roof = y + 11.5 + 17 * smooth(0, 60, a) + fbm(x / 30, z / 30, 3, seed + 17) * 4;
        if (over > 0) h += Math.max(0, roof - h) * over;
      }
      return Math.min(h, lochShore(x, z, seed, o));
    }
    // Coast: dry hills inland, cliffs down to the water.
    const inland = smooth(60, 1100, d);
    h += inland * (ridged(x / 900, z / 900, 5, seed + 9) * 230 + 30) * smooth(40, 500, -this.offshore(x, z));
    const o = this.offshore(x, z);
    if (o > -70) {
      const jag = fbm(x / 21, z / 21, 3, seed + 3) * 7;
      const cliff = smooth(-4, 15, o + jag);
      const floor = -9 - smooth(20, 300, o) * 22 + 6.5 * Math.max(0, fbm(x / 13, z / 13, 3, seed + 60)) * smooth(60, 10, o);
      h += (floor - h) * cliff;
    }
    return h;
  }

  private q: TrackQuery = { i: 0, s: 0, d: 0, dist: 0 };

  /**
   * Position relative to the drivable ribbon nearest this point.
   * @returns metres outside the ribbon's edge, negative on it
   */
  outside(x: number, z: number) {
    if (this.distance(x, z) > 90) return this.distance(x, z) - 12;
    const q = this.c.t.query(x, z, this.hint(x, z), this.q);
    let e = Math.abs(q.d) - this.c.edgeAt(q.s, q.d < 0 ? 0 : 1);
    if (q.dist > Math.abs(q.d) + 3) e = Math.max(e, q.dist - 14);
    // Open ground carries on over the tunnel and under the bridges, though nothing grows below a deck.
    if (this.c.inCave[q.i]) e = Math.max(e, 3);
    else if (this.c.span[q.i]) e = Math.max(e, -0.5);
    const r = this.rivals[q.i]!;
    for (const h of r) {
      const b = this.c.t.query(x, z, h, this.q);
      let f = Math.max(Math.abs(b.d), b.dist - 2) - this.c.edgeAt(b.s, b.d < 0 ? 0 : 1);
      if (this.c.inCave[b.i]) f = Math.max(f, 3);
      else if (this.c.span[b.i]) f = Math.max(f, -0.5);
      e = Math.min(e, f);
    }
    return e;
  }

  /** Height of the terrain mesh, with the road cut in. */
  height(x: number, z: number): number {
    const nat = this.natural(x, z);
    if (this.distance(x, z) > 85) return nat;
    const c = this.c, t = c.t;
    const first = t.query(x, z, this.hint(x, z), this.q).i;
    let W = 0, H = 0, top = 0;
    // Hills ease into the road over a long way, but sea cliffs start right behind the wall.
    let ease = this.coastD.length ? 38 - 31 * smooth(-34, -3, this.offshore(x, z)) : 38;
    if (c.def.theme === 'loch') ease = 26;
    if (c.def.theme === 'pass') ease = 17;
    // On the plain the ground meets the road at once; in the underpass it stops at the top of the wall.
    if (c.def.theme === 'sindh') ease = 1.2 + 10 * smooth(0.6, 1.7, t.y[first]!);
    for (const h of [first, ...this.rivals[first]!]) {
      const q = t.query(x, z, h, this.q);
      const side = q.d < 0 ? 0 : 1, D = c.edgeAt(q.s, side), e = Math.max(Math.abs(q.d), q.dist - 2) - D;
      if (c.inCave[q.i]) {
        // Low ground runs on just behind the portal; from there the hill lies over the roof and slides off to the sides.
        const a = this.bore(x, z)[0];
        if (a > LIP) { if (e < 16) return Math.max(nat, c.height(q.s, 0, false) + 9.4 - 9 * smooth(2, 16, e)); continue; }
      }
      if (c.span[q.i]) { if (e < 3) return Math.min(nat, c.height(q.s, 0, false) - 3.2); continue; }
      if (e < 0) return c.height(q.s, q.d, false) - 0.55;
      let edge = 0;
      if (c.cave) { const a = this.bore(x, z)[0]; if (a > -14) edge = smooth(-14, -4, a) * (1 - smooth(0.5, 7, e)); }
      const w = Math.max(edge, (1 - smooth(0, side ? ease : ease + (5 - ease) * c.cut[q.i]!, e)) * c.tie[q.i]!);
      if (w <= 0) continue;
      W += w; top = Math.max(top, w);
      H += w * c.height(q.s, Math.sign(q.d) * D, false);
    }
    return W ? nat + (H / W - nat) * top : nat;
  }

  /** Which ground textures belong here, given the finished height and slope. */
  mix(x: number, z: number, y: number, ny: number): LandMix {
    const th = this.c.def.theme, seed = this.c.def.seed, d = this.distance(x, z);
    const a = noise2(x / 46, z / 46, seed + 21), b = noise2(x / 13, z / 13, seed + 22);
    const slope = 1 - ny;
    let rock = smooth(0.16, 0.34, slope + (b - 0.5) * 0.12), dirt = smooth(0.55, 0.8, a * 0.7 + b * 0.35), wood = 0;
    if (th === 'alpine') {
      wood = this.forest(x, z);
      // Mown grass by the track gives way to needles and earth under the trees.
      dirt = Math.max(dirt * 0.5, wood * 0.9) * (0.12 + 0.88 * smooth(17, 34, d));
      // Bare scree and rock above the tree line.
      rock = Math.max(rock, smooth(230, 420, y + (a - 0.5) * 120));
    } else if (th === 'coast') {
      wood = this.forest(x, z) * 0.7;
      const o = this.offshore(x, z);
      if (o > -40) rock = Math.max(rock, smooth(-14, 4, o + (b - 0.5) * 14));
    } else if (th === 'pass') {
      wood = this.forest(x, z);
      const face = this.rockface(x, z, d);
      dirt = Math.max(dirt * 0.4, wood * 0.8);
      rock = Math.max(smooth(0.22, 0.4, slope + (b - 0.5) * 0.14), smooth(330, 560, y + (a - 0.5) * 160));
      // Loose earth and stones at the foot of the rock face.
      if (face > 0.2 && d < 90) { rock = Math.max(rock, smooth(0.07, 0.2, slope + (b - 0.5) * 0.1)); dirt = Math.max(dirt, 0.8 * face * (1 - smooth(20, 40, d))); }
    } else if (th === 'redwood') {
      wood = this.forest(x, z);
      // Needles everywhere but for a strip of grass and ferns by the road.
      dirt = Math.max(0.35 + 0.6 * smooth(0.25, 0.6, a * 0.5 + b * 0.5), wood * smooth(14, 26, d)) * (0.45 + 0.55 * smooth(11, 17, d));
    } else if (th === 'loch') {
      wood = this.forest(x, z) * 0.6;
      const o = this.offshore(x, z);
      if (o > -26) rock = Math.max(rock, smooth(-9, 0, o + (b - 0.5) * 12));
      rock = Math.max(rock, smooth(150, 300, y + (a - 0.5) * 130) * 0.8);
      dirt = Math.max(dirt * 0.9, smooth(0.5, 0.62, a));
    } else if (th === 'sindh') {
      rock = 0; wood = 0;
      // Bare sand by the road, trodden rubble by the houses, reeds and damp earth round the pond.
      const p = Math.hypot((x - POND[0]) / POND[2], (z - POND[1]) / POND[3]);
      dirt = Math.max(dirt * 0.5, 1 - smooth(1.0, 1.35, p + (b - 0.5) * 0.3));
    } else { rock = 0; dirt = 0; }
    return { dirt, rock, wood, shade: 1 - 0.35 * wood * smooth(20, 80, d) };
  }

  /** 0..1 how thickly trees grow. */
  forest(x: number, z: number) {
    const th = this.c.def.theme, seed = this.c.def.seed;
    if (th === 'city') return 0;
    if (th === 'sindh') return smooth(0.5, 0.66, fbm(x / 150, z / 150, 3, seed + 300) * 0.5 + 0.5) * smooth(60, 160, this.distance(x, z)) * 0.55;
    const d = this.distance(x, z), y = this.bil(this.base, x, z);
    const n = fbm(x / 170, z / 170, 3, seed + 300) * 0.5 + 0.5;
    if (th === 'redwood') return smooth(0.16, 0.34, n + 0.12) * (1 - smooth(1500, 2300, d));
    if (th === 'loch') return smooth(0.6, 0.72, n) * smooth(12, 40, -lochOff(x, z, seed)) * (1 - smooth(500, 1100, d));
    if (th === 'pass') {
      // Copses on the slopes, and a dark belt of firs above the rock face.
      const belt = this.rockface(x, z, d) * smooth(26, 40, d);
      return Math.max(belt * smooth(0.3, 0.5, n), smooth(0.6, 0.7, n + 0.05 * smooth(200, 500, d)) * smooth(26, 60, d) * (1 - smooth(1000, 1700, d)));
    }
    if (th === 'alpine') return smooth(0.36, 0.56, n + smooth(60, 260, d) * 0.16) * (1 - smooth(1500, 2300, d)) * (y > -50 ? 1 : 0);
    return smooth(0.5, 0.68, n) * smooth(18, 60, -this.offshore(x, z));
  }
}
