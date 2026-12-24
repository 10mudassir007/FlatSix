import { clamp, mod, noise2, Rng, sat, smooth } from '../core/math';
import { blurLoop, lineCurvature, racingLine, Track, type TrackQuery } from './track';
import type { TrackDef } from './tracks';
import { lochShore } from './waters';

/** What a tyre is standing on. */
export const enum Surf {
  Road, Kerb, Gravel, Grass, Paved,
}

export interface SurfaceHit {
  y: number;
  nx: number;
  ny: number;
  nz: number;
  kind: Surf;
  /** kerb rumble or off-road roughness, metres of bump amplitude */
  bump: number;
}

/** Width of the flat strip beside the tarmac that keeps the road's slope. */
const LIP = 1.2;
/** How far the drivable ribbon carries on behind the barrier, unless another carriageway is in the way. */
const BEHIND = 2.6;
export const KERB_W = 1.05;

/** What stands beside the road within reach of a car. */
export const enum Solid {
  Fir, Oak, Palm, Pole, OldTree, Car, Rickshaw, Redwood,
}
/** Something upright that a car can hit, treated as a post of radius `r`. */
export interface Post {
  x: number;
  y: number;
  z: number;
  r: number;
  kind: Solid;
  /** distance along the lap and offset from the centre */
  s: number;
  d: number;
  /** false for the extra posts that fill out something long, such as a parked car */
  draw: boolean;
}
const TRUNK: Record<Solid, number> = { [Solid.Fir]: 0.34, [Solid.Oak]: 0.36, [Solid.Palm]: 0.3, [Solid.Pole]: 0.17, [Solid.OldTree]: 0.52, [Solid.Car]: 0.86, [Solid.Rickshaw]: 0.72, [Solid.Redwood]: 1.05 };
/** A stretch of road under a hill: part of a circle, so a shader can tell what is inside it. */
export interface Cave { cx: number; cz: number; r: number; /** direction from the centre to the middle of the tunnel */ dx: number; dz: number; /** half the angle it covers */ half: number; s0: number; s1: number }
/** Height of the tunnel's roof above the road. */
export const CAVE_H = 7.6;
/** What the roadside looks like, on the road with separate carriageways. */
export type Zone = '' | 'open' | 'wall' | 'shops' | 'dip' | 'loop';

/**
 * A track plus everything beside it that a car can touch: verges, kerbs and
 * barriers. Pure maths, shared by physics, the AI and the mesh builder, so what
 * you see is exactly what you drive on.
 */
export class Course {
  readonly t: Track;
  /** racing line offset and its curvature */
  readonly line: Float32Array;
  readonly lineK: Float32Array;
  /** barrier distance from the centre line: [left, right] */
  readonly wall: [Float32Array, Float32Array];
  /** 0..1 kerb height factor */
  readonly kerb: [Float32Array, Float32Array];
  /** height gained from the road edge to the back of the verge */
  readonly rise: [Float32Array, Float32Array];
  /** 0 grass .. 1 gravel trap */
  readonly trap: [Float32Array, Float32Array];
  /** how far the drivable ribbon carries on behind the barrier */
  readonly back: [Float32Array, Float32Array];
  /** sample beside this one on the other carriageway, -1 where there is none */
  readonly twin: Int32Array;
  readonly zone: Zone[] = [];
  /** 1, 2..: which bridge this sample is on, 0 for solid ground */
  readonly span: Uint8Array;
  /** 1 inside the tunnel */
  readonly inCave: Uint8Array;
  readonly cave: Cave | null = null;
  /** 0..1 how far the road is cut into the hill on its left */
  readonly cut: Float32Array;
  /** 0..1 how much the ground beside the road follows it; 0 next to bridges and the tunnel */
  readonly tie: Float32Array;
  readonly posts: Post[] = [];
  private cells = new Map<number, Post[]>();

  constructor(readonly def: TrackDef) {
    const t = (this.t = def.build());
    const n = t.n;
    this.line = racingLine(t);
    this.lineK = lineCurvature(t, this.line);
    const f = () => [new Float32Array(n), new Float32Array(n)] as [Float32Array, Float32Array];
    this.wall = f(); this.kerb = f(); this.rise = f(); this.trap = f(); this.back = f();
    this.twin = new Int32Array(n).fill(-1);
    this.span = new Uint8Array(n); this.inCave = new Uint8Array(n); this.cut = new Float32Array(n); this.tie = new Float32Array(n).fill(1);
    if (def.theme === 'loch') { this.placeSpans(); this.cave = this.placeCave(1405, 1655); }
    if (def.theme === 'pass') for (let i = 0; i < n; i++) { const s = i * t.ds; this.cut[i] = smooth(2990, 3080, s) * (1 - smooth(3690, 3790, s)); }
    if (def.theme === 'sindh') this.placeZones();
    this.placeKerbs();
    this.placeWalls();
    this.placePosts();
  }

  /** Finds the two carriageways and decides what each stretch of roadside is. */
  private placeZones() {
    const { t } = this, n = t.n;
    let start = -1;
    for (let i = 0; i < n; i++) {
      let best = 18, at = -1;
      for (let j = 0; j < n; j++) {
        const gap = Math.abs(i - j);
        if (Math.min(gap, n - gap) < 45) continue;
        const d = Math.hypot(t.x[j]! - t.x[i]!, t.z[j]! - t.z[i]!);
        if (d < best && t.tx[i]! * t.tx[j]! + t.tz[i]! * t.tz[j]! < -0.8) { best = d; at = j; }
      }
      this.twin[i] = at;
      if (at < 0) start = i;
    }
    void start;
    for (let i = 0; i < n; i++) {
      const out = t.tz[i]! > 0;
      this.zone.push(this.twin[i]! < 0 ? 'loop' : t.y[i]! < 1.25 ? 'dip' : out ? 'open' : t.x[i]! > 262 ? 'shops' : 'wall');
    }
  }

  /** Bridges wherever the ground falls well below the road. */
  private placeSpans() {
    const { t, def, span, tie } = this, n = t.n, p = { x: 0, y: 0, z: 0 }, low = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let gap = Infinity;
      for (const d of [-9, 0, 9]) { t.point(i * t.ds, d, p); gap = Math.min(gap, t.y[i]! - lochShore(p.x, p.z, def.seed)); }
      if (gap > 2.4) low[i] = 1;
    }
    let id = 0;
    for (let i = 1; i < n; i++) {
      if (!low[i] || low[i - 1]) continue;
      let j = i, last = i;
      while (j < n && j - last < 14) { if (low[j]) last = j; j++; }
      if ((last - i) * t.ds < 60) continue;
      id++;
      for (let k = i; k <= last; k++) { span[k] = id; low[k] = 1; }
      i = last;
    }
    for (let i = 0; i < n; i++) if (span[i]) for (let k = -12; k <= 12; k++) { const j = mod(i + k, n); tie[j] = Math.min(tie[j]!, Math.abs(k) / 12); }
  }

  /** A tunnel between two distances, with the circle that best fits it. */
  private placeCave(s0: number, s1: number): Cave {
    const { t, tie } = this, i0 = Math.round(s0 / t.ds), i1 = Math.round(s1 / t.ds), m = (i0 + i1) >> 1;
    // Circle through both ends and the middle.
    const ax = t.x[i0]!, az = t.z[i0]!, bx = t.x[m]!, bz = t.z[m]!, cx = t.x[i1]!, cz = t.z[i1]!;
    const D = 2 * (ax * (bz - cz) + bx * (cz - az) + cx * (az - bz)), A = ax * ax + az * az, B = bx * bx + bz * bz, C = cx * cx + cz * cz;
    const ox = (A * (bz - cz) + B * (cz - az) + C * (az - bz)) / D, oz = (A * (cx - bx) + B * (ax - cx) + C * (bx - ax)) / D, r = Math.hypot(ax - ox, az - oz);
    const dx = (bx - ox) / r, dz = (bz - oz) / r, half = Math.acos(clamp(((ax - ox) * dx + (az - oz) * dz) / r, -1, 1));
    for (let i = i0; i <= i1; i++) this.inCave[i] = 1;
    for (let i = i0 - 10; i <= i1 + 10; i++) tie[i] = Math.min(tie[i]!, i < i0 ? (i0 - i) / 10 : i > i1 ? (i - i1) / 10 : 0);
    return { cx: ox, cz: oz, r, dx, dz, half, s0: i0 * t.ds, s1: i1 * t.ds };
  }

  /** On a bridge or in the tunnel, where there is no verge. */
  built(i: number) {
    return this.span[i]! > 0 || this.inCave[i]! > 0;
  }

  private placeKerbs() {
    const { t, line } = this, n = t.n;
    for (const side of [0, 1] as const) {
      const sg = side ? 1 : -1, k = this.kerb[side];
      for (let i = 0; i < n; i++) {
        // Kerbs go where the racing line runs up against the edge of a real corner.
        let bend = 0;
        for (let j = -12; j <= 12; j += 3) bend = Math.max(bend, Math.abs(t.k[mod(i + j, n)]!));
        if (line[i]! * sg > t.w[i]! - 2.3 && bend > 1 / 170 && !this.built(i)) k[i] = 1;
      }
      // Join near misses and drop slivers.
      for (const [val, len] of [[0, 9], [1, 7]] as const) {
        for (let i = 0; i < n; i++) {
          if (k[i] !== val || k[mod(i - 1, n)] === val) continue;
          let m = 0;
          while (m < n && k[(i + m) % n] === val) m++;
          if (m < len) for (let j = 0; j < m; j++) k[(i + j) % n] = 1 - val;
        }
      }
      const soft = Float32Array.from(k);
      blurLoop(soft, 2, 1);
      for (let i = 0; i < n; i++) k[i] = k[i]! ? soft[i]! : 0;
    }
  }

  private placeWalls() {
    const { t, def } = this, n = t.n;
    const base = { city: 1.15, coast: 2.3, pass: 3.1, loch: 2.6, redwood: 3.6, alpine: 4.6, sindh: 0 }[def.theme];
    const run = { city: 3.4, coast: 5, pass: 6.5, loch: 5, redwood: 6, alpine: 9.5, sindh: 0 }[def.theme], traps = def.theme === 'alpine' || def.theme === 'coast';
    if (def.theme === 'sindh') return this.placeSides();
    const wide = this.woods();
    for (const side of [0, 1] as const) {
      const sg = side ? 1 : -1, w = this.wall[side], trap = this.trap[side];
      for (let i = 0; i < n; i++) {
        // Cars leave the road on the outside, just past where they should have turned.
        let out = 0;
        for (let j = -34; j <= 10; j += 2) {
          const k = -t.k[mod(i + j, n)]! * sg;
          out = Math.max(out, k * (1 - Math.abs(j + 12) / 40));
        }
        const o = smooth(1 / 190, 1 / 45, out);
        trap[i] = traps ? o : 0;
        w[i] = t.w[i]! + base + run * o + (def.theme === 'city' ? 0 : (noise2(i * 0.02, side * 9, def.seed) - 0.3) * 2.2);
        w[i] = w[i]! + 6.5 * wide[side][i]!;
        // The rock face comes close to the road.
        if (!side) w[i] = w[i]! + (t.w[i]! + 2.5 - w[i]!) * this.cut[i]!;
        if (this.built(i)) w[i] = t.w[i]! + 1.05;
      }
      blurLoop(w, 9, 2);
      blurLoop(trap, 6, 2);
      for (let i = 0; i < n; i++) {
        w[i] = Math.max(w[i]!, t.w[i]! + (this.kerb[side][i]! > 0 ? 1.35 : 0.9));
        // Inside a hairpin the barrier must not reach past the centre of the turn.
        const k = t.k[i]! * sg;
        if (k > 0) w[i] = Math.min(w[i]!, 0.68 / k);
        w[i] = Math.max(w[i]!, t.w[i]! + 0.8);
      }
      blurLoop(w, 3, 1);
      this.back[side].fill(BEHIND);
      for (let i = 0; i < n; i++) if (this.built(i)) { w[i] = t.w[i]! + 1.05; this.back[side][i] = 0.5; }
    }
  }

  /** 0..1 where the barrier steps back and trees stand between it and the road. */
  private woods(): [Float32Array, Float32Array] {
    const { t, def } = this, n = t.n, out: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)];
    if (def.theme === 'city') return out;
    for (const side of [0, 1] as const) {
      const o = out[side];
      for (let i = 0; i < n; i++) {
        // Never where cars are expected to run wide, and not beside the grid and stands.
        let bend = 0;
        for (let j = -45; j <= 24; j += 3) bend = Math.max(bend, Math.abs(t.k[mod(i + j, n)]!));
        const s = i * t.ds, clear = s > 230 && s < t.length - 380, sea = def.theme === 'coast' && side === 0 && (s < 960 || s > t.length - 260);
        o[i] = clear && !sea && this.tie[i]! >= 1 && !(side === 0 && this.cut[i]! > 0) && bend < 1 / 95 && noise2(i * 0.011, 5 + side * 7, def.seed) > (def.theme === 'pass' ? 0.72 : def.theme === 'loch' ? 0.7 : def.theme === 'redwood' ? 0.16 : 0.34) ? 1 : 0;
      }
      blurLoop(o, 8, 2);
    }
    return out;
  }

  /** Edges of the road with separate carriageways: a narrow median on one side, open ground or walls on the other. */
  private placeSides() {
    const { t } = this, n = t.n;
    for (let i = 0; i < n; i++) {
      const z = this.zone[i]!, w = t.w[i]!;
      this.wall[0][i] = w + (z === 'dip' ? 1.5 : z === 'open' ? 8.6 : z === 'shops' ? 7.4 : z === 'wall' ? 6.6 : 5.6);
      this.wall[1][i] = w + (this.twin[i]! < 0 ? 3.4 : 0.95);
    }
    for (const side of [0, 1] as const) { blurLoop(this.wall[side], 5, 2); this.back[side].fill(BEHIND); }
    for (let i = 0; i < n; i++) {
      // The two ribbons meet in the middle of the median, wherever it is narrow.
      let gap = Infinity;
      for (let j = 0; j < n; j += 1) {
        const a = Math.abs(i - j);
        if (Math.min(a, n - a) < 45) continue;
        const rx = t.x[j]! - t.x[i]!, rz = t.z[j]! - t.z[i]!;
        if (Math.abs(rx * t.tx[i]! + rz * t.tz[i]!) < 2) { const d = rx * -t.tz[i]! + rz * t.tx[i]!; if (d > 0) gap = Math.min(gap, d); }
      }
      this.wall[1][i] = Math.max(w1(t.w[i]!), Math.min(this.wall[1][i]!, gap / 2 - 0.9));
      this.back[1][i] = clamp(gap / 2 - this.wall[1][i]! - 0.02, 0.4, BEHIND);
    }
  }

  /** Trees, palms and poles that stand where a car can reach them. */
  private placePosts() {
    const { t, def } = this, n = t.n, rng = new Rng(def.seed + 501), L = t.length, p = { x: 0, y: 0, z: 0 };
    const put = (kind: Solid, s: number, d: number, draw = true) => {
      t.point(s, d, p);
      const post: Post = { x: p.x, y: this.height(s, d, false), z: p.z, r: TRUNK[kind], kind, s: mod(s, L), d, draw }, k = cell(p.x, p.z);
      this.posts.push(post);
      const c = this.cells.get(k);
      if (c) c.push(post); else this.cells.set(k, [post]);
    };
    if (def.theme === 'sindh') {
      const at = (s: number) => this.zone[Math.floor(mod(s, L) / t.ds) % n]!, all = (s: number, z: Zone) => at(s - 5) === z && at(s) === z && at(s + 5) === z;
      const edge = (s: number) => t.at(t.w, s);
      for (let s = 4; s < L; s += 2) {
        const z = at(s), r = rng.next();
        // Old shade trees line both sides, thickest beside the colony walls.
        if (all(s, 'wall') && Math.round(s / 2) % 6 === 0 && r < 0.78) put(Solid.OldTree, s + r * 4, -(edge(s) + rng.range(3.1, 4.4)));
        if (all(s, 'open') && Math.round(s / 2) % 9 === 0 && r < 0.5 && noise2(s * 0.006, 3, 11) > 0.42) put(Solid.OldTree, s + r * 6, -(edge(s) + rng.range(4.2, 6.6)));
        if (all(s, 'open') && Math.round(s / 2) % 21 === 5) put(Solid.Pole, s, -(edge(s) + 3.1));
        if (all(s, 'wall') && Math.round(s / 2) % 20 === 9) put(Solid.Pole, s, -(edge(s) + 2.3));
        if (all(s, 'shops') && Math.round(s / 2) % 20 === 9) put(Solid.Pole, s, -(edge(s) + 2.2));
        if (all(s, 'shops') && Math.round(s / 2) % 4 === 0 && r < 0.72) {
          const small = rng.chance(0.4), k = small ? Solid.Rickshaw : Solid.Car, d = -(edge(s) + rng.range(4.3, 4.9));
          put(k, s, d);
          for (const o of small ? [-0.7, 0.7] : [-1.25, 1.25]) put(k, s + o, d, false);
        }
        if (z === 'loop' && Math.round(s / 2) % 11 === 0 && r < 0.6) put(Solid.OldTree, s, -(edge(s) + rng.range(4, 4.8)));
      }
      return;
    }
    if (def.theme === 'city') return;
    const wide = this.woods();
    for (const side of [0, 1] as const) {
      let next = 0;
      for (let s = 0; s < L; s += 1) {
        const i = Math.floor(s / t.ds) % n;
        if (s < next || wide[side][i]! < 0.75) continue;
        const w = t.w[i]!, W = this.wall[side][i]!, lo = w + 5, hi = W - 1.1;
        if (hi < lo) continue;
        const kind = { alpine: Solid.Fir, pass: Solid.Fir, redwood: Solid.Redwood }[def.theme as string] ?? Solid.Oak;
        put(kind, s, (side ? 1 : -1) * (lo + (hi - lo) * rng.next()));
        next = s + (kind === Solid.Fir ? rng.range(5, 15) : kind === Solid.Redwood ? rng.range(6, 15) : rng.range(11, 26));
      }
    }
  }

  /** Calls `f` for every post near a point, until it returns true. */
  near(x: number, z: number, f: (p: Post) => void) {
    if (!this.posts.length) return;
    const a = Math.floor(x / CELL), b = Math.floor(z / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const c = this.cells.get((a + i + 2048) * 4096 + b + j + 2048); if (c) for (const p of c) f(p); }
  }

  /**
   * Fits the outer edge of each verge to the land around it.
   * @param natural height of the untouched ground
   */
  fitVerges(natural: (x: number, z: number) => number) {
    const { t } = this, n = t.n, p = { x: 0, y: 0, z: 0 };
    for (const side of [0, 1] as const) {
      const sg = side ? 1 : -1, r = this.rise[side];
      for (let i = 0; i < n; i++) {
        const D = this.wall[side][i]! + this.back[side][i]!, e = t.w[i]! + LIP;
        t.point(i * t.ds, sg * D, p);
        const edge = t.y[i]! + t.bank[i]! * sg * e, lim = (D - e) * 0.13;
        r[i] = this.built(i) ? 0 : clamp(natural(p.x, p.z) - edge, -lim, lim);
      }
      blurLoop(r, 7, 3);
      for (let i = 0; i < n; i++) if (this.built(i)) r[i] = 0;
    }
  }

  /** Height of the drivable ribbon at distance `s`, `d` metres right of the centre. */
  height(s: number, d: number, kerbs = true) {
    const t = this.t, f = mod(s, t.length) / t.ds, i = Math.floor(f) % t.n, j = (i + 1) % t.n, u = f - Math.floor(f);
    const side = d < 0 ? 0 : 1, a = Math.abs(d), sg = side ? 1 : -1;
    const y = t.y[i]! + (t.y[j]! - t.y[i]!) * u, b = t.bank[i]! + (t.bank[j]! - t.bank[i]!) * u, w = t.w[i]! + (t.w[j]! - t.w[i]!) * u;
    const e = w + LIP;
    if (a <= w - 0.12) return y + b * d;
    let h = y + b * sg * Math.min(a, e);
    if (a > e) {
      const W = this.wall[side][i]! + (this.wall[side][j]! - this.wall[side][i]!) * u + this.back[side][i]! + (this.back[side][j]! - this.back[side][i]!) * u;
      const r = this.rise[side][i]! + (this.rise[side][j]! - this.rise[side][i]!) * u;
      const q = sat((a - e) / Math.max(W - e, 0.5));
      h += r * q * q * (3 - 2 * q);
    }
    const kb = this.kerb[side][i]! + (this.kerb[side][j]! - this.kerb[side][i]!) * u;
    if (kb > 0) h += kerbs ? kb * kerbProfile(a - w) : -0.03;
    else if (this.def.theme !== 'city') h -= 0.025 * smooth(0, 0.12, a - w);
    return h;
  }

  private tmp = { x: 0, y: 0, z: 0 };

  /** Ground under a point, given its position relative to the track. */
  surface(q: TrackQuery, out: SurfaceHit): SurfaceHit {
    const t = this.t, i = q.i, d = q.d, a = Math.abs(d), side = d < 0 ? 0 : 1, w = t.at(t.w, q.s);
    out.y = this.height(q.s, d);
    const dh = (this.height(q.s, d + 0.12) - this.height(q.s, d - 0.12)) / 0.24;
    const ds = (this.height(q.s + 0.5, d) - this.height(q.s - 0.5, d)) / Math.max(1 - d * t.k[i]!, 0.2);
    const tx = t.tx[i]!, tz = t.tz[i]!;
    // Right is (-tz, tx).
    const gx = ds * tx - dh * tz, gz = ds * tz + dh * tx, l = Math.sqrt(gx * gx + gz * gz + 1);
    out.nx = -gx / l; out.ny = 1 / l; out.nz = -gz / l;
    const kb = this.kerb[side][i]!;
    if (a < w - 0.05) {
      out.kind = Surf.Road;
      out.bump = 0.0016;
    } else if (kb > 0.05 && a < w + KERB_W) {
      out.kind = Surf.Kerb;
      out.bump = 0.012 * kb;
    } else if (this.def.theme === 'city' || this.built(i) || (this.def.theme === 'sindh' && (a < w + 2.6 || this.zone[i] !== 'open'))) {
      out.kind = Surf.Paved;
      out.bump = 0.004;
    } else {
      out.kind = this.trap[side][i]! > 0.55 && a > w + 1.4 ? Surf.Gravel : Surf.Grass;
      out.bump = out.kind === Surf.Gravel ? 0.022 : 0.026;
    }
    return out;
  }

  /** Barrier distance on one side at distance `s`. */
  wallAt(s: number, side: 0 | 1) {
    return this.t.at(this.wall[side], s);
  }

  /** Outer edge of the drivable ribbon on one side at distance `s`. */
  edgeAt(s: number, side: 0 | 1) {
    return this.t.at(this.wall[side], s) + this.t.at(this.back[side], s);
  }

  /** Upward unit normal of the ribbon. */
  normal(s: number, d: number, out: { x: number; y: number; z: number }) {
    const t = this.t, e = 0.4;
    const dh = (this.height(s, d + e, false) - this.height(s, d - e, false)) / (2 * e);
    const k = t.at(t.k, s), ds = (this.height(s + 1, d, false) - this.height(s - 1, d, false)) / (2 * Math.max(1 - d * k, 0.2));
    const tx = t.at(t.tx, s), tz = t.at(t.tz, s), m = Math.hypot(tx, tz) || 1;
    const gx = (ds * tx - dh * tz) / m, gz = (ds * tz + dh * tx) / m, l = Math.sqrt(gx * gx + gz * gz + 1);
    out.x = -gx / l; out.y = 1 / l; out.z = -gz / l;
    return out;
  }

  world(s: number, d: number, out = this.tmp) {
    this.t.point(s, d, out);
    out.y = this.height(s, d);
    return out;
  }
}

const CELL = 8;
const cell = (x: number, z: number) => (Math.floor(x / CELL) + 2048) * 4096 + Math.floor(z / CELL) + 2048;
const w1 = (w: number) => w + 0.7;

/** Kerb cross-section: a ramp up from the road, a gently rising top, a steep back. */
export function kerbProfile(x: number) {
  if (x < -0.12 || x > KERB_W) return 0;
  if (x < 0.22) return 0.042 * smooth(-0.12, 0.22, x);
  if (x < 0.76) return 0.042 + 0.018 * ((x - 0.22) / 0.54);
  return 0.06 * (1 - smooth(0.76, KERB_W, x)) - 0.02 * smooth(0.76, KERB_W, x);
}

