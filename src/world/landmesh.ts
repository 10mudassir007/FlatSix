import { clamp } from '../core/math';
import type { Land } from './land';

export interface LandTile {
  pos: Float32Array;
  nor: Int16Array;
  mix: Uint8Array;
  idx: Uint32Array;
  near: boolean;
}

/** Smallest cell; the root is 2^LEVELS of them across. */
const UNIT = 3;
const LEVELS = 11;
const ROOT = UNIT << LEVELS;

/**
 * Builds a static terrain mesh whose triangles shrink towards the road. Cells
 * come from a quadtree in which neighbours differ by at most one level, and
 * larger cells fan around the extra midpoint, so there are no cracks.
 */
export function buildLandMesh(land: Land, detail = 1): LandTile[] {
  const x0 = land.cx - ROOT / 2, z0 = land.cz - ROOT / 2;
  // key = level, ix, iz packed in one number
  const key = (l: number, x: number, z: number) => l * 0x1000000 + z * 0x1000 + x;
  const leaves = new Map<number, [number, number, number]>();
  const drop = new Set<number>();
  const city = land.c.def.theme === 'city' || land.c.def.theme === 'sindh';

  const want = (e: number) => {
    const s = UNIT + Math.max(0, e - 14) * (0.15 / detail);
    return Math.min(s, city ? 400 : e < 2600 ? 50 / Math.min(detail, 1.2) : 110);
  };
  const split = (l: number, x: number, z: number) => {
    const size = ROOT >> l, half = size / 2, px = x0 + (x + 0.5) * size, pz = z0 + (z + 0.5) * size;
    const e = land.outside(px, pz), reach = half * 1.42;
    if (size > UNIT && size > want(Math.max(0, e - reach)) * 1.01) {
      for (let k = 0; k < 4; k++) split(l + 1, x * 2 + (k & 1), z * 2 + (k >> 1));
      return;
    }
    const id = key(l, x, z);
    leaves.set(id, [l, x, z]);
    // Hidden under the road.
    if (e < -reach - 2.5 || (land.c.cave && size <= UNIT * 2.01 && land.mouth(px, pz))) drop.add(id);
  };
  split(0, 0, 0);

  // Restrict neighbours to one level of difference.
  const find = (l: number, x: number, z: number): [number, number, number] | null => {
    const m = 1 << l;
    if (x < 0 || z < 0 || x >= m || z >= m) return null;
    for (let k = l; k >= 0; k--) {
      const f = leaves.get(key(k, x >> (l - k), z >> (l - k)));
      if (f) return f;
    }
    return null;
  };
  const queue = [...leaves.values()];
  while (queue.length) {
    const [l, x, z] = queue.pop()!;
    if (!leaves.has(key(l, x, z))) continue;
    for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const f = find(l, x + a, z + b);
      if (!f || f[0] >= l - 1) continue;
      const [fl, fx, fz] = f, id = key(fl, fx, fz), d = drop.has(id);
      leaves.delete(id); drop.delete(id);
      for (let k = 0; k < 4; k++) {
        const c: [number, number, number] = [fl + 1, fx * 2 + (k & 1), fz * 2 + (k >> 1)];
        leaves.set(key(...c), c);
        if (d) drop.add(key(...c));
        queue.push(c);
      }
      queue.push([l, x, z]);
    }
  }

  // Vertices live on a half-unit lattice so cell centres are exact.
  const vid = new Map<number, number>(), vx: number[] = [], vz: number[] = [], vy: number[] = [];
  const vert = (a: number, b: number) => {
    const k = b * 0x4000 + a;
    let i = vid.get(k);
    if (i === undefined) {
      i = vx.length;
      vid.set(k, i);
      const px = x0 + (a * UNIT) / 2, pz = z0 + (b * UNIT) / 2;
      vx.push(px); vz.push(pz); vy.push(land.height(px, pz));
    }
    return i;
  };
  const tiles = new Map<number, { idx: number[]; near: boolean }>();
  // 384 m near the road, 1.5 km out in the hills: few enough to draw quickly, small enough to skip what is behind you.
  const NEAR = 4, FAR = 2;
  for (const [id, [l, x, z]] of leaves) {
    if (drop.has(id)) continue;
    const s = 2 << (LEVELS - l), ax = x * s, az = z * s, h = s / 2;
    const finer = (dx: number, dz: number) => {
      const nx = x + dx, nz = z + dz, m = 1 << l;
      if (nx < 0 || nz < 0 || nx >= m || nz >= m || l === LEVELS) return false;
      return !leaves.has(key(l, nx, nz)) && !find(l, nx, nz);
    };
    const c = [vert(ax, az), vert(ax + s, az), vert(ax + s, az + s), vert(ax, az + s)];
    const mid = [finer(0, -1) ? vert(ax + h, az) : -1, finer(1, 0) ? vert(ax + s, az + h) : -1, finer(0, 1) ? vert(ax + h, az + s) : -1, finer(-1, 0) ? vert(ax, az + h) : -1];
    const size = ROOT >> l, close = land.outside(x0 + (x + 0.5) * size, z0 + (z + 0.5) * size) < 420, tl = Math.min(l, close ? NEAR : FAR), tk = (l < tl ? 0 : (z >> (l - tl)) * 64 + (x >> (l - tl))) + (close ? 0 : 1e6);
    let t = tiles.get(tk);
    if (!t) tiles.set(tk, (t = { idx: [], near: close }));
    // Counter-clockwise seen from above (+y): x right, z towards the viewer.
    if (mid.every((m) => m < 0)) {
      const d0 = Math.abs(vy[c[0]!]! - vy[c[2]!]!), d1 = Math.abs(vy[c[1]!]! - vy[c[3]!]!);
      if (d0 < d1) t.idx.push(c[0]!, c[3]!, c[2]!, c[0]!, c[2]!, c[1]!);
      else t.idx.push(c[0]!, c[3]!, c[1]!, c[1]!, c[3]!, c[2]!);
    } else {
      const o = vert(ax + h, az + h), ring: number[] = [];
      for (let k = 0; k < 4; k++) { ring.push(c[k]!); if (mid[k]! >= 0) ring.push(mid[k]!); }
      for (let k = 0; k < ring.length; k++) t.idx.push(o, ring[(k + 1) % ring.length]!, ring[k]!);
    }
  }

  // Smooth normals over the whole mesh, so tiles meet without a seam.
  const n = vx.length, nx = new Float32Array(n), ny = new Float32Array(n), nz = new Float32Array(n);
  for (const t of tiles.values())
    for (let i = 0; i < t.idx.length; i += 3) {
      const a = t.idx[i]!, b = t.idx[i + 1]!, c = t.idx[i + 2]!;
      const ux = vx[b]! - vx[a]!, uy = vy[b]! - vy[a]!, uz = vz[b]! - vz[a]!, wx = vx[c]! - vx[a]!, wy = vy[c]! - vy[a]!, wz = vz[c]! - vz[a]!;
      const X = uy * wz - uz * wy, Y = uz * wx - ux * wz, Z = ux * wy - uy * wx;
      for (const v of [a, b, c]) { nx[v]! += X; ny[v]! += Y; nz[v]! += Z; }
    }
  const out: LandTile[] = [];
  const mixOf = new Map<number, number[]>();
  const mixAt = (v: number, y: number) => {
    let m = mixOf.get(v);
    if (!m) {
      const r = land.mix(vx[v]!, vz[v]!, vy[v]!, y);
      mixOf.set(v, (m = [r.dirt, r.rock, r.wood, r.shade].map((q) => Math.round(clamp(q, 0, 1) * 255))));
    }
    return m;
  };
  for (const t of tiles.values()) {
    const map = new Map<number, number>(), pos: number[] = [], nor: number[] = [], mix: number[] = [];
    const idx = new Uint32Array(t.idx.length);
    t.idx.forEach((v, i) => {
      let k = map.get(v);
      if (k === undefined) {
        k = map.size;
        map.set(v, k);
        const l = Math.hypot(nx[v]!, ny[v]!, nz[v]!) || 1;
        pos.push(vx[v]!, vy[v]!, vz[v]!);
        nor.push((nx[v]! / l) * 32767, (ny[v]! / l) * 32767, (nz[v]! / l) * 32767);
        mix.push(...mixAt(v, ny[v]! / l));
      }
      idx[i] = k;
    });
    out.push({ pos: Float32Array.from(pos), nor: Int16Array.from(nor), mix: Uint8Array.from(mix), idx, near: t.near });
  }
  return out;
}
