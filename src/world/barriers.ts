import { mod, Rng, smooth } from '../core/math';
import { banner, BANNERS } from '../gfx/signs';
import { Layer } from '../gfx/layers';
import type { Dress, Profile } from './dress';
import { paint } from './kit';

export const STEEL = paint('#a9afb3', { rough: 0.42, metal: 0.82, layer: Layer.Concrete, k: 0.7 });
const POST = paint('#7f868b', { rough: 0.5, metal: 0.75 });
const RUBBER = paint('#191a1c', { rough: 0.82 });
const STONE = paint('#b7a98f', { layer: Layer.Slab, rough: 0.9, k: 0.55 });
const CAP = paint('#cfc4ae', { layer: Layer.Concrete, rough: 0.85, k: 0.5 });
const CONC = paint('#b3b0a8', { layer: Layer.Concrete, rough: 0.88, k: 0.25 });
const DARK = paint('#2a2a2b', { rough: 0.95 });

const beam = (h: number): Profile => [[0.07, h], [0, h + 0.08], [0.07, h + 0.155], [0, h + 0.23], [0.07, h + 0.31]];

/** Runs of samples where `on` holds, as [from, to] distances. Loops are cut at the start line. */
export function runs(n: number, ds: number, on: (i: number) => boolean, min: number): [number, number][] {
  const out: [number, number][] = [];
  let a = -1;
  for (let i = 0; i <= n; i++) {
    const v = i < n && on(i);
    if (v && a < 0) a = i;
    if (!v && a >= 0) { if ((i - a) * ds >= min) out.push([a * ds, i * ds]); a = -1; }
  }
  return out;
}

/** Protective walls along both edges, exactly where the physics puts them. */
export function barriers(D: Dress) {
  const { course: c, def } = D.w, t = c.t, L = t.length, rng = new Rng(def.seed + 3);
  const runs2 = (on: (i: number) => boolean, min: number) => runs(t.n, t.ds, on, min);
  const every = (s0: number, s1: number, step: number, f: (s: number) => void) => { for (let s = Math.ceil(s0 / step) * step; s < s1; s += step) f(s); };
  if (def.theme === 'city') {
    const wall: Profile = [[0.02, 0], [0, 0.1], [0, 0.88], [0.05, 0.95], [0.33, 0.95], [0.38, 0.88], [0.38, 0]];
    const mesh: Profile = [[0.19, 0.95], [0.19, 3.1], [-0.4, 3.65]];
    for (const side of [0, 1] as const) {
      D.sweep(side, 0, L, wall, CONC, { flat: true });
      D.fence(side, 0, L, mesh);
      every(0, L, 4, (s) => {
        // Joint between two blocks, and the fence post that stands on it.
        const k = D.kit(s);
        k.m.copy(D.facing(s, side, 0));
        k.box(0, 0, 0.004, 0.035, 0.94, 0.01, DARK, 'f', [1, 1]);
        k.tube([0, 0.95, -0.19], [0, 3.1, -0.19], 0.035, 0.035, 5, POST);
        k.tube([0, 3.1, -0.19], [0, 3.65, 0.4], 0.03, 0.03, 4, POST);
      });
      // Outside of the corners: warning stripes. Everywhere else: sponsors.
      const bend = runs(t.n, t.ds, (i) => { let m = 0; for (let j = -4; j <= 8; j += 2) m = Math.max(m, -t.k[mod(i - j, t.n)]! * (side ? 1 : -1)); return m > 1 / 60; }, 12);
      for (const [a, b] of bend) for (let s = a; s < b - 3; s += 8) D.banner(side, s, 8, 0.12, 0.86, -0.012, banner(9), {});
      every(0, L - 10, 12, (s) => {
        if (bend.some(([a, b]) => s + 9 > a && s < b) || rng.chance(0.22)) return;
        D.banner(side, s + 0.3, 7.4, 0.12, 0.86, -0.012, banner(Math.floor(s / 96) % 3 ? rng.int(0, 8) : (Math.floor(s / 288) * 5 + side * 3) % 9));
      });
    }
    return;
  }
  if (def.theme === 'coast') {
    for (const side of [0, 1] as const) {
      const sg = side ? 1 : -1;
      // Stone parapet where the drop is real, steel rail on the hill side.
      const stone = new Uint8Array(t.n);
      for (let i = 0; i < t.n; i++) {
        const p = t.point(i * t.ds, sg * (c.wall[side][i]! + 14)), drop = t.y[i]! - D.w.land.natural(p.x, p.z);
        stone[i] = drop > 3.2 || D.w.land.offshore(p.x, p.z) > -4 || c.trap[side][i]! > 0.75 ? 1 : 0;
      }
      const near = (i: number, v: number) => { for (let j = -6; j <= 6; j++) if (stone[mod(i + j, t.n)] === v) return true; return false; };
      const S = runs(t.n, t.ds, (i) => near(i, 1), 8), R = runs(t.n, t.ds, (i) => !near(i, 1), 1);
      for (const [a, b] of S) {
        D.sweep(side, a, b, [[0.03, -0.1], [0, 0.72]], STONE, {});
        D.sweep(side, a, b, [[-0.05, 0.7], [-0.05, 0.86], [0.5, 0.86], [0.5, -0.6]], CAP, { flat: true });
        // Whitewashed kerb stones on the outside of tight bends.
        for (let s = a; s < b - 2; s += 4) if (Math.abs(t.at(t.k, s)) > 1 / 70 && c.trap[side][Math.floor(s / t.ds) % t.n]! > 0.4)
          D.sweep(side, s, s + 2, [[-0.056, 0.7], [-0.056, 0.866], [0.3, 0.866]], paint('#e9e6df', { rough: 0.7 }), { flat: true, step: 2 });
      }
      for (const [a, b] of R) {
        D.sweep(side, a, b, beam(0.42), STEEL, {});
        every(a, b, 4, (s) => {
          const k = D.kit(s);
          k.m.copy(D.facing(s, side, 0));
          k.box(0, -0.2, -0.13, 0.11, 0.98, 0.12, POST, 'lrft');
          if (Math.round(s / 4) % 3 === 0) k.box(0, 0.76, -0.04, 0.09, 0.09, 0.02, paint(side ? '#ff5a3c' : '#f4f4f0', { rough: 0.2, glow: 9 }), 'fb', [1, 1]);
        });
      }
    }
    return;
  }
  // GOR Road has kerbs and walls instead, see sindh.ts.
  if (def.theme === 'sindh') return;
  if (def.theme === 'pass' || def.theme === 'loch' || def.theme === 'redwood') return highway(D, runs2, every);
  // Alpine circuit: twin rails, tyre walls and debris fence where cars go off.
  for (const side of [0, 1] as const) {
    const zones = runs(t.n, t.ds, (i) => c.trap[side][i]! > 0.62, 18);
    const back = (s: number) => { let m = 0; for (const [a, b] of zones) m = Math.max(m, smooth(a - 9, a - 0.5, s) * (1 - smooth(b + 0.5, b + 9, s))); return m * 1.2; };
    D.sweep(side, 0, L, beam(0.1), STEEL, { shift: back });
    D.sweep(side, 0, L, beam(0.52), STEEL, { shift: back });
    every(0, L, 4, (s) => {
      const k = D.kit(s);
      k.m.copy(D.facing(s, side, back(s)));
      k.box(0, -0.2, -0.14, 0.12, 1.13, 0.12, POST, 'lrft');
    });
    for (const [a, b] of zones) {
      for (let s = a, i = 0; s < b - 1; s += 6, i++) {
        const e = Math.min(b, s + 6), col = i % 2 ? '#d9d7d0' : '#b3201a';
        D.sweep(side, s, e, [[0, 0.02], [0, 0.98], [0.07, 1.05]], RUBBER, { step: 2 });
        D.sweep(side, s, e, [[-0.008, 0.74], [-0.008, 0.98]], paint(col, { rough: 0.6 }), { step: 2, ao: [1, 1] });
      }
      // Tyres seen from above, two deep.
      every(a, b, 0.68, (s) => {
        const k = D.kit(s);
        k.m.copy(D.facing(s, side, 0));
        for (const z of [-0.4, -0.98]) {
          k.tube([0, 0.98, z], [0, 1.08, z], 0.33, 0.29, 8, RUBBER, [0.6, 1]);
          const n = k.g.count;
          for (let i = 0; i <= 8; i++) for (const r of [0.29, 0.17]) { const q = (i / 8) * 6.2832, v = D.spot(k.m, Math.sin(q) * r, r > 0.2 ? 1.08 : 1.04, z + Math.cos(q) * r); k.raw(v.x, v.y, v.z, 0, 1, 0, 0, 0, RUBBER, r > 0.2 ? 1 : 0.2); }
          for (let i = 0; i < 8; i++) k.g.idx.push(n + i * 2, n + i * 2 + 2, n + i * 2 + 1, n + i * 2 + 1, n + i * 2 + 2, n + i * 2 + 3);
        }
      });
      for (let s = a + 4; s < b - 12; s += 16) D.banner(side, s, 7, 0.08, 0.7, -0.014, banner(rng.int(0, 8)));
    }
    // Fences stand behind the zones and along the pit straight.
    for (const [a, b] of [...zones.map(([a, b]) => [Math.max(0, a - 12), Math.min(L, b + 12)] as [number, number]), [0, 190], [L - 330, L]] as [number, number][]) {
      D.fence(side, a, b, [[0.55, 0.05], [0.55, 3.1]], (s) => back(s) + 0.4);
      every(a, b, 4, (s) => { const k = D.kit(s); k.m.copy(D.facing(s, side, back(s) + 0.4)); k.tube([0, -0.2, -0.58], [0, 3.2, -0.58], 0.04, 0.04, 5, POST); });
    }
    const straight = (s: number) => { let m = 0; for (let q = -20; q <= 40; q += 10) m = Math.max(m, Math.abs(t.at(t.k, s + q))); return m < 1 / 300; };
    every(0, L - 10, 10, (s) => {
      if (!straight(s) || zones.some(([a, b]) => s + 12 > a - 10 && s < b + 10)) return;
      const pit = s < 200 || s > L - 330;
      if (!pit && (Math.floor(s / 60) + side) % 3) return;
      D.banner(side, s + 0.6, 8.4, 0.12, 0.82, -0.012, banner(pit ? Math.floor(s / 10) % 4 === 0 ? 0 : rng.int(0, 8) : (Math.floor(s / 60) * 7 + side) % 9));
    });
  }
}
const LOG = paint('#7a5a40', { layer: Layer.OldAsphalt, rough: 0.9, k: 0.35 });
const LOGPOST = paint('#5d4431', { layer: Layer.OldAsphalt, rough: 0.92, k: 0.35 });
const BLOCK = paint('#a9a295', { layer: Layer.Slab, rough: 0.92, k: 0.5 });

/** Open roads: a rail along each edge, a low wall below the rock face, nothing where a bridge brings its own. */
function highway(D: Dress, runs2: (on: (i: number) => boolean, min: number) => [number, number][], every: (s0: number, s1: number, step: number, f: (s: number) => void) => void) {
  const { course: c, def } = D.w, t = c.t, wood = def.theme === 'redwood';
  for (const side of [0, 1] as const) {
    const wall = (i: number) => side === 0 && c.cut[i]! > 0.45, rng = new Rng(def.seed + side);
    for (const [a, b] of runs2((i) => wall(i), 6)) {
      D.sweep(side, a, b, [[0, -0.1], [0, 0.2], [0.09, 0.42], [0.13, 0.8], [0.32, 0.8], [0.36, 0]], CONC, { flat: true });
      every(a, b, 6, (s) => { const k = D.kit(s); k.m.copy(D.facing(s, side, 0)); k.box(0, 0, 0.004, 0.035, 0.2, 0.01, DARK, 'f', [1, 1]); k.box(0, 0.81, -0.22, 0.1, 0.1, 0.06, paint('#ffb52e', { glow: 6, rough: 0.2 }), 'fb', [1, 1]); });
    }
    for (const [a, b] of runs2((i) => !wall(i) && !c.built(i), 4)) {
      if (wood) {
        for (const h of [0.34, 0.68]) D.sweep(side, a, b, [[0.02, h], [-0.05, h + 0.06], [-0.05, h + 0.17], [0.02, h + 0.23], [0.13, h + 0.23]], LOG, { ao: [0.8, 1] });
        every(a, b, 4, (s) => { const k = D.kit(s); k.m.copy(D.facing(s, side, 0)); k.box(0, -0.3, -0.16, 0.24, 1.32 + rng.next() * 0.06, 0.22, LOGPOST, 'lrfbt'); });
      } else {
        D.sweep(side, a, b, beam(0.42), STEEL, {});
        every(a, b, 4, (s) => { const k = D.kit(s); k.m.copy(D.facing(s, side, 0)); k.box(0, -0.3, -0.13, 0.1, 1.06, 0.12, POST, 'lrft'); });
      }
      // Marker posts with reflectors; at bends they stand closer together.
      let last = -99;
      every(a, b, 4, (s) => {
        const gap = Math.abs(t.at(t.k, s)) > 1 / 130 ? 12 : 28;
        if (s - last < gap) return;
        last = s;
        const k = D.kit(s); k.m.copy(D.facing(s, side, 0.34));
        k.box(0, -0.2, 0, 0.12, 1.3, 0.05, paint('#e6e5e0', { rough: 0.5 }), 'lrfbt'); k.box(0, 0.86, 0, 0.125, 0.16, 0.055, DARK, 'lrfb', [1, 1]);
        k.box(0, 0.9, 0.03, 0.05, 0.09, 0.01, paint(side ? '#ff7a3c' : '#f4f4f0', { rough: 0.2, glow: 8 }), 'f', [1, 1]);
      });
    }
    // Rocks lined up along the grass, as on old mountain roads.
    if (def.theme === 'pass') for (const [a, b] of runs2((i) => Math.abs(t.k[i]!) > 1 / 60 && (t.k[i]! > 0) === (side === 1), 10)) every(a, b, 5, (s) => { const k = D.kit(s); k.m.copy(D.facing(s, side, 0.9)); k.box(0, -0.4, 0, 0.7 + rng.next() * 0.3, 0.95 + rng.next() * 0.2, 0.5, BLOCK, 'lrfbt'); });
  }
}
void BANNERS;
