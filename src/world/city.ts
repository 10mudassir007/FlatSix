import * as THREE from 'three';
import { mod, Rng, smooth } from '../core/math';
import { GeoBuilder } from '../gfx/geo';
import { Layer } from '../gfx/layers';
import { Plant } from '../gfx/plantmat';
import type { Dress } from './dress';
import { Kit, paint, type Paint } from './kit';
import type { Plants } from './plants';

/** Oriented rectangle on the ground: centre, unit vector along the width, half sizes. */
interface Obb { x: number; z: number; ux: number; uz: number; hw: number; hd: number }

const apart = (a: Obb, b: Obb, gap: number) => {
  const dx = b.x - a.x, dz = b.z - a.z;
  if (dx * dx + dz * dz > (Math.hypot(a.hw, a.hd) + Math.hypot(b.hw, b.hd) + gap) ** 2) return true;
  for (const [x, z] of [[a.ux, a.uz], [-a.uz, a.ux], [b.ux, b.uz], [-b.uz, b.ux]] as const) {
    const r = (o: Obb) => o.hw * Math.abs(o.ux * x + o.uz * z) + o.hd * Math.abs(-o.uz * x + o.ux * z);
    if (Math.abs(dx * x + dz * z) > r(a) + r(b) + gap) return true;
  }
  return false;
};

interface Skin { style: number; layer: number; tint: string; floor: number }
const SKINS: Skin[] = [
  { style: 0, layer: Layer.Concrete, tint: '#c9bfae', floor: 3.4 }, { style: 0, layer: Layer.Slab, tint: '#a9a49b', floor: 3.3 }, { style: 0, layer: Layer.Pavers, tint: '#8f5f4a', floor: 3.3 },
  { style: 1, layer: Layer.Concrete, tint: '#d8d4ca', floor: 3.5 }, { style: 1, layer: Layer.Slab, tint: '#7d8084', floor: 3.6 }, { style: 3, layer: Layer.Pavers, tint: '#a0745c', floor: 3.7 },
  { style: 3, layer: Layer.Concrete, tint: '#dccfb6', floor: 3.8 }, { style: 3, layer: Layer.Slab, tint: '#b9ad98', floor: 3.6 }, { style: 2, layer: Layer.Slab, tint: '#3d4349', floor: 3.8 },
  { style: 2, layer: Layer.Slab, tint: '#565b60', floor: 3.9 }, { style: 2, layer: Layer.Slab, tint: '#2b3036', floor: 3.8 },
];
const ROOF = paint('#77756f', { layer: Layer.Concrete, rough: 0.95, k: 0.25 });
const UNIT = paint('#9b9d9e', { rough: 0.6, metal: 0.4 });
const RED = paint('#ff2a14', { glow: 70 });
export const NEONS = ['#ff2d95', '#19e3ff', '#8a4bff', '#ffb02e', '#3dffb0', '#ff4b2e'].map((h) => paint(h, { glow: 150 }));

/** Walls and roofs, gathered into square tiles for culling. */
export class Blocks {
  private walls = new Map<string, GeoBuilder>();
  private roofs = new Map<string, Kit>();
  private neon = new Map<string, Kit>();
  /** facades big enough for a sign: frame at the foot of the wall, width, height */
  readonly fronts: { m: THREE.Matrix4; w: number; h: number; d: number }[] = [];
  private v = new THREE.Vector3();
  private n = new THREE.Vector3();
  constructor(private D: Dress, readonly tile = 190) {}
  private key(m: THREE.Matrix4) {
    return `${Math.floor(m.elements[12]! / this.tile)}|${Math.floor(m.elements[14]! / this.tile)}`;
  }
  private kitOf(map: Map<string, Kit>, m: THREE.Matrix4) {
    const k = this.key(m);
    let b = map.get(k);
    if (!b) map.set(k, (b = new Kit()));
    b.m.copy(m);
    return b;
  }

  /** Box of storeys between two heights, windows on all four sides. */
  mass(m: THREE.Matrix4, cx: number, cz: number, w: number, d: number, y0: number, y1: number, s: Skin, seed: number) {
    const k = this.key(m);
    let b = this.walls.get(k);
    if (!b) this.walls.set(k, (b = new GeoBuilder()));
    const c = new THREE.Color(s.tint), x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
    let u = Math.floor(seed * 40) * 3;
    for (const [ax, az, bx, bz, nx, nz] of [[x0, z1, x1, z1, 0, 1], [x1, z1, x1, z0, 1, 0], [x1, z0, x0, z0, 0, -1], [x0, z0, x0, z1, -1, 0]] as const) {
      const len = Math.hypot(bx - ax, bz - az), base = b.count;
      this.n.set(nx, 0, nz).transformDirection(m);
      for (const [x, z, uu, y] of [[ax, az, u, y0], [bx, bz, u + len, y0], [bx, bz, u + len, y1], [ax, az, u, y1]] as const) {
        this.v.set(x, y, z).applyMatrix4(m);
        b.vert(this.v.x, this.v.y, this.v.z, this.n.x, 0, this.n.z, uu, y);
        b.channel('aFac', 4, true).data.push(seed, s.style / 255, s.floor / 8, s.layer / 255);
        b.channel('aTint', 3, true).data.push(Math.sqrt(c.r), Math.sqrt(c.g), Math.sqrt(c.b));
      }
      b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      u += len;
    }
    const r = this.kitOf(this.roofs, m), trim = paint(s.tint, { gain: 0.9, layer: s.layer, rough: 0.85 }), lip = s.style === 2 ? 0.12 : 0.45, ph = s.style === 2 ? 0.6 : 1.1;
    r.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], ROOF, [0.8, 0.8]);
    for (const [px, pz, pw, pd] of [[cx, z1, w + lip * 2, 0.35], [cx, z0, w + lip * 2, 0.35], [x0, cz, 0.35, d], [x1, cz, 0.35, d]] as const)
      r.box(px + (pw < 1 ? Math.sign(px - cx) * (lip - 0.17) : 0), y1 - 0.35, pz + (pd < 1 ? Math.sign(pz - cz) * (lip - 0.17) : 0), pw, ph, pd, trim, 'lrfbtu', [0.8, 1]);
  }

  build(m: THREE.Matrix4, w: number, d: number, h: number, rng: Rng, o: { far?: boolean; skin?: Skin } = {}) {
    const tall = h > 42, s = o.skin ?? (tall ? rng.pick(SKINS.slice(3)) : rng.pick(SKINS.slice(0, 9))), seed = rng.next(), G = 4.7;
    const snap = (y: number) => G + Math.max(1, Math.round((y - G) / s.floor)) * s.floor;
    let W = w, D = d, top = snap(h), cx = 0, cz = 0;
    const kind = rng.next();
    if (tall && kind < 0.62) {
      const p = snap(rng.range(12, 20));
      this.mass(m, 0, 0, w, d, -3, p, s, seed);
      W = w * rng.range(0.62, 0.8); D = d * rng.range(0.62, 0.82); cx = (w - W) * rng.range(-0.4, 0.4); cz = -(d - D) * 0.35;
      this.mass(m, cx, cz, W, D, p, top, rng.chance(0.5) ? s : rng.pick(SKINS.slice(8)), rng.next());
      if (h > 80) { const t2 = snap(h * rng.range(1.08, 1.2)); this.mass(m, cx, cz, W * 0.7, D * 0.7, top, t2, s, seed); top = t2; W *= 0.7; D *= 0.7; }
    } else if (h > 26 && kind < 0.85) {
      const a = snap(h * rng.range(0.55, 0.75));
      this.mass(m, 0, 0, w, d, -3, a, s, seed);
      W = w * 0.78; D = d * 0.74; cz = -d * 0.1;
      this.mass(m, 0, cz, W, D, a, top, s, seed);
    } else this.mass(m, 0, 0, w, d, -3, top, s, seed);
    this.fronts.push({ m: m.clone(), w, h: Math.min(top, h), d });
    const k = this.kitOf(this.roofs, m);
    if (!o.far) for (let i = 0, n = rng.int(1, 4); i < n; i++) {
      const a = rng.range(1.6, Math.min(5, W * 0.3)), b = rng.range(1.6, Math.min(4, D * 0.3)), x = cx + rng.range(-0.5, 0.5) * (W - a - 1.5), z = cz + rng.range(-0.5, 0.5) * (D - b - 1.5);
      if (rng.chance(0.2) && !tall) { k.tube([x, top + 1.2, z], [x, top + 3.4, z], 1.25, 1.25, 10, paint('#6b5442', { rough: 0.9 }), [0.7, 1], true); for (const [p, q] of [[-0.8, -0.8], [0.8, -0.8], [0.8, 0.8], [-0.8, 0.8]] as const) k.tube([x + p, top, z + q], [x + p, top + 1.3, z + q], 0.07, 0.07, 4, UNIT); }
      else k.box(x, top, z, a, rng.range(1, 2.6), b, UNIT);
    }
    if (tall) { const x = cx + W * 0.2, z = cz; k.tube([x, top, z], [x, top + h * 0.12, z], 0.22, 0.06, 5, UNIT); k.box(x, top + h * 0.12, z, 0.7, 0.7, 0.7, RED, 'lrfbtu', [1, 1]); }
    // Neon outlines for the cyberpunk nights.
    if (rng.chance(o.far ? 0.5 : 0.42)) {
      const q = this.kitOf(this.neon, m), c = rng.pick(NEONS), t = o.far ? 0.9 : 0.22;
      for (const [x, z] of [[cx - W / 2, cz + D / 2], [cx + W / 2, cz + D / 2], [cx + W / 2, cz - D / 2], [cx - W / 2, cz - D / 2]] as const) if (rng.chance(0.7)) q.box(x, o.far ? 0 : 5, z, t, top - (o.far ? 0 : 5), t, c, 'lrfb', [1, 1]);
      for (const y of [top + 0.4]) { q.box(cx, y, cz + D / 2 + 0.3, W, t, t, c, 'fbt', [1, 1]); q.box(cx, y, cz - D / 2 - 0.3, W, t, t, c, 'fbt', [1, 1]); q.box(cx - W / 2 - 0.3, y, cz, t, t, D, c, 'lrt', [1, 1]); q.box(cx + W / 2 + 0.3, y, cz, t, t, D, c, 'lrt', [1, 1]); }
    }
  }

  finish(wall: THREE.Material, prop: THREE.Material, into: THREE.Group, neonInto: THREE.Group, cast: boolean) {
    const w = this.D.w;
    for (const b of this.walls.values()) w.add(b.build(), wall, { cast, reflect: true, order: -9 }, into);
    for (const k of this.roofs.values()) if (!k.empty) w.add(k.build(), prop, { cast, order: -8 }, into);
    for (const k of this.neon.values()) if (!k.empty) w.add(k.build(), prop, { reflect: true }, neonInto);
  }
}

/** Fills the blocks around a street circuit. */
export function city(D: Dress, P: Plants) {
  const { course: c, land, def } = D.w, t = c.t, L = t.length, rng = new Rng(def.seed), B = new Blocks(D), placed: Obb[] = [];
  const free = (o: Obb, gap: number, road: number) => {
    for (const p of placed) if (!apart(o, p, gap)) return false;
    // Corners and edge midpoints have to clear every stretch of road.
    for (let a = -1; a <= 1; a += 0.5) for (const b of [-1, 0, 1]) { const x = o.x + o.ux * o.hw * a - o.uz * o.hd * b, z = o.z + o.uz * o.hw * a + o.ux * o.hd * b; if (land.outside(x, z) < road || D.w.blocked(x, z, 1)) return false; }
    return true;
  };
  const down = (x: number, z: number) => 1 - smooth(60, 520, Math.hypot(x - 330, z - 40));
  // Street walls first, square to the road.
  for (const side of [0, 1] as const) for (let s = 6; s < L - 10; ) {
    const w = rng.range(17, 33), d = rng.range(15, 23), mid = s + w / 2, sg = side ? 1 : -1;
    const set = 5.4 + rng.range(0, 1.5), m = D.facing(mid, side, set + d / 2);
    m.elements[13] = D.ground(mid, sg * c.edgeAt(mid, side));
    const o: Obb = { x: m.elements[12]!, z: m.elements[14]!, ux: m.elements[0]!, uz: m.elements[2]!, hw: w / 2, hd: d / 2 };
    if (Math.abs(t.at(t.k, mid)) < 1 / 130 && free(o, 0.4, 2.2)) {
      placed.push(o);
      const k = down(o.x, o.z), h = 13 + rng.next() * 15 + k * rng.next() * 46 + (rng.chance(0.1) ? 34 : 0);
      B.build(m, w, d, h, rng);
      s += w + (rng.chance(0.24) ? rng.range(5, 10) : 0.5);
    } else s += 6;
  }
  const near = B.fronts.length;
  // Everything behind, on the city grid.
  for (let z = -780; z < 830; z += 31) for (let x = -290; x < 960; x += 31) {
    const w = rng.range(18, 27), d = rng.range(18, 27), cx = x + rng.range(-2, 2), cz = z + rng.range(-2, 2), o: Obb = { x: cx, z: cz, ux: 1, uz: 0, hw: w / 2, hd: d / 2 };
    if (!free(o, 1.5, 5)) continue;
    placed.push(o);
    const k = down(cx, cz), m = new THREE.Matrix4().makeRotationY((rng.int(0, 3) * Math.PI) / 2).setPosition(cx, land.height(cx, cz), cz);
    B.build(m, w, d, 16 + rng.next() * 26 + k * k * rng.range(10, 120), rng);
  }
  // Skyline out to the horizon.
  const far = new Blocks(D, 620);
  for (let r = 620; r < 2100; r += 95) for (let a = 0, n = Math.round((r * 6.283) / 105); a < n; a++) {
    const q = ((a + rng.next() * 0.7) / n) * 6.283, x = 330 + Math.cos(q) * r * 0.95, z = Math.sin(q) * r * 1.15;
    if (x > -315 && x < 985 && z > -805 && z < 855) continue;
    if (rng.chance(0.25)) continue;
    const m = new THREE.Matrix4().makeRotationY(rng.int(0, 3) * 1.5708).setPosition(x, land.height(x, z), z);
    far.build(m, rng.range(26, 52), rng.range(26, 48), 26 + Math.pow(rng.next(), 2.2) * (r < 1300 ? 190 : 260), rng, { far: true, skin: rng.pick(SKINS.slice(3)) });
  }
  // Street trees in the gaps between lamps.
  for (let s = 27.5, i = 0; s < L - 10; s += 13.5, i++) for (const side of [0, 1] as const) {
    if ((i + side) % 2 === 0 || rng.chance(0.2) || (s > L - 150 && s < L - 50)) continue;
    const sg = side ? 1 : -1, d = sg * (c.wallAt(s, side) + 2.5), p = t.point(mod(s, L), d);
    if (land.outside(p.x, p.z) < -0.6 || D.w.blocked(p.x, p.z, 0.8)) continue;
    const y = D.ground(s, d), k = D.kit(s);
    P.add(rng.chance(0.6) ? Plant.BushA : Plant.BushB, p.x, y + 0.2, p.z, rng.range(2.3, 3.1), rng, { wide: rng.range(1, 1.25), shade: 0.8 });
    k.m.makeRotationY(t.heading(s)).setPosition(p.x, y, p.z);
    k.box(0, -0.3, 0, 1.7, 0.72, 1.7, paint('#6d6a64', { layer: Layer.Concrete, rough: 0.9 }));
    k.box(0, 0.3, 0, 1.4, 0.13, 1.4, paint('#2b2018', { rough: 1 }), 't');
  }
  return { B, far, near };
}

/** Megacity on the horizon, shown behind the countryside circuits when the neon is on. */
export function megacity(D: Dress) {
  const { land, def } = D.w, rng = new Rng(def.seed + 400), far = new Blocks(D, 900);
  const coast = def.theme === 'coast';
  for (let i = 0; i < 190; i++) {
    const a = rng.next() * 6.283, r = rng.range(560, 1700), x = land.cx + Math.cos(a) * r, z = land.cz + Math.sin(a) * r, d = land.distance(x, z);
    if (d < 260) continue;
    const y = coast && land.offshore(x, z) > 0 ? -4 : Math.min(land.height(x, z), 90) - 6, h = 70 + Math.pow(rng.next(), 1.7) * 330;
    const m = new THREE.Matrix4().makeRotationY(rng.next() * 6.28).setPosition(x, y, z);
    far.build(m, rng.range(28, 62), rng.range(28, 56), h, rng, { far: true, skin: rng.pick(SKINS.slice(3)) });
  }
  return far;
}
export type { Paint };
