import * as THREE from 'three';
import { clamp, fbm, noise2, Rng, sat, smooth } from '../core/math';
import { loadSheet, Plant, plantDepthMaterial, plantHeight, plantMaterial, plantSheet, plantWidth, type PlantSheet, type SheetId } from '../gfx/plantmat';
import type { Quality } from '../gfx/quality';
import { LAYER_REFLECT } from '../gfx/stage';
import { Solid } from './course';
import type { Theme } from './tracks';
import type { World } from './world';

/** Six corners: a card that narrows towards the top, to waste fewer empty pixels. */
const CARD = (() => {
  const p: number[] = [];
  for (const y of [0, 0.35, 1]) p.push(-1, y, 0, 1, y, 0);
  return { pos: new THREE.BufferAttribute(new Float32Array(p), 3), nor: new THREE.BufferAttribute(new Float32Array(p.map((_, i) => (i % 3 === 1 ? 1 : 0))), 3), idx: new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5]), 1) };
})();

interface Cell {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  x: number;
  y: number;
  z: number;
  r: number;
  n: number;
  /** metres at which nothing is drawn any more, 0 for no limit */
  far: number;
}

export const SHEETS: Record<Theme, SheetId[]> = { alpine: ['fir', 'shrub'], coast: ['oak', 'shrub'], city: ['oak', 'shrub'], sindh: ['oak', 'shrub'], pass: ['fir', 'shrub'], redwood: ['fir', 'shrub'], loch: ['oak', 'shrub'] };
export const loadPlants = (theme: Theme, q: Quality) => Promise.all(SHEETS[theme].map(async (id) => [id, await loadSheet(id, q)] as const)).then((l) => new Map(l));

/** Trees, bushes and grass, batched into square cells. Big ones: a draw call costs more than a few hidden trees. */
export class Plants {
  private bins = new Map<string, { sheet: SheetId; fade: boolean; a: number[]; b: number[]; top: number }>();
  private cells: Cell[] = [];
  private mats = new Map<string, THREE.Material>();
  readonly grassR: number;

  constructor(private world: World, private sheets: Map<SheetId, PlantSheet>) {
    this.grassR = world.stage.q.id === 'medium' ? 62 : world.stage.q.id === 'high' ? 80 : 110;
  }

  /** @param shade 0..1 light reaching the foot of the plant */
  add(p: Plant, x: number, y: number, z: number, scale: number, rng: Rng, o: { wide?: number; tint?: number; shade?: number; crown?: boolean } = {}) {
    const d = this.world.land.distance(x, z), grass = p === Plant.Grass || p === Plant.Heath, size = grass ? 64 : d < 170 ? 210 : 640;
    const sheet = plantSheet(p), k = `${sheet}${grass ? 'g' : ''}${size}|${Math.floor(x / size)}|${Math.floor(z / size)}`;
    let c = this.bins.get(k);
    if (!c) this.bins.set(k, (c = { sheet, fade: grass, a: [], b: [], top: 0 }));
    c.a.push(x, y, z, scale);
    c.b.push(p + Math.min(rng.next(), 0.999), (o.wide ?? 1) * (o.crown ? -1 : 1), o.tint ?? rng.next(), o.shade ?? 0.75);
    c.top = Math.max(c.top, plantHeight(p) * scale);
  }

  private mat(sheet: SheetId, fade: boolean) {
    const k = sheet + fade;
    let m = this.mats.get(k);
    if (!m) {
      const th = this.world.def.theme, alpine = th === 'alpine' || th === 'pass' || th === 'redwood', q = this.world.stage.q, s = this.sheets.get(sheet)!;
      const look = fade
        ? { tint: alpine ? new THREE.Color(...(th === 'redwood' ? [0.8, 1.2, 0.8] as const : [0.92, 1.28, 0.85] as const)) : th === 'loch' ? new THREE.Color(1.6, 1.25, 1.2) : new THREE.Color(1.95, 1.5, 1.7), through: 0.3, sway: 1, up: 0.72 }
        : sheet === 'fir' ? { tint: th === 'redwood' ? new THREE.Color(0.6, 0.86, 0.5) : new THREE.Color(0.72, 0.98, 0.62), through: 0.35, sway: 0.5, up: 0.05 }
        : sheet === 'oak' ? { tint: this.world.def.theme === 'sindh' ? new THREE.Color(0.62, 0.66, 0.5) : new THREE.Color(0.8, 0.95, 0.6), through: 0.6, sway: 0.5, up: 0.08 }
        : { tint: alpine ? new THREE.Color(0.42, 0.62, 0.34) : th === 'loch' ? new THREE.Color(0.7, 0.62, 0.3) : new THREE.Color(0.5, 0.6, 0.38), through: 0.6, sway: 1, up: 0.12 };
      m = this.world.own(plantMaterial(s, sheet, look, q, fade ? this.grassR : 0));
      this.mats.set(k, m);
    }
    return m;
  }

  build() {
    const depth = new Map<SheetId, THREE.Material>();
    const rng = new Rng(4);
    for (const c of this.bins.values()) {
      const n = c.a.length / 4, g = new THREE.InstancedBufferGeometry();
      // Shuffled, so drawing only the first part of a cell thins it evenly.
      for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng.next() * (i + 1)); for (let k = 0; k < 4; k++) for (const l of [c.a, c.b]) { const t = l[i * 4 + k]!; l[i * 4 + k] = l[j * 4 + k]!; l[j * 4 + k] = t; } }
      g.setAttribute('position', CARD.pos); g.setAttribute('normal', CARD.nor); g.setIndex(CARD.idx);
      g.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(c.a), 4));
      g.setAttribute('iB', new THREE.InstancedBufferAttribute(new Float32Array(c.b), 4));
      g.instanceCount = n;
      const box = new THREE.Box3(), v = new THREE.Vector3();
      for (let i = 0; i < n; i++) box.expandByPoint(v.set(c.a[i * 4]!, c.a[i * 4 + 1]!, c.a[i * 4 + 2]!));
      box.max.y += c.top;
      box.expandByScalar(4);
      const s = (g.boundingSphere = box.getBoundingSphere(new THREE.Sphere()));
      const mesh = this.world.add(g, this.mat(c.sheet, c.fade), { cast: !c.fade }) as unknown as Cell['mesh'];
      if (!c.fade) {
        if (!depth.has(c.sheet)) depth.set(c.sheet, this.world.own(plantDepthMaterial(this.sheets.get(c.sheet)!, c.sheet)));
        mesh.customDepthMaterial = depth.get(c.sheet)!;
        mesh.layers.enable(LAYER_REFLECT);
      }
      mesh.renderOrder = c.fade ? 2 : 1;
      this.cells.push({ mesh, x: s.center.x, y: s.center.y, z: s.center.z, r: s.radius, n, far: c.fade ? this.grassR : 0 });
    }
    this.bins.clear();
  }

  /** Thins distant woods and drops grass that is out of range. */
  update(cam: THREE.Vector3) {
    const q = this.world.stage.q, dens = q.id === 'low' ? 0.6 : 1;
    for (const c of this.cells) {
      const d = Math.max(0, Math.hypot(c.x - cam.x, c.z - cam.z) - c.r), g = c.mesh.geometry;
      if (c.far) { c.mesh.visible = d < c.far; continue; }
      c.mesh.visible = d < q.viewDist * 0.6;
      c.mesh.castShadow = d < q.shadow.far;
      g.instanceCount = Math.max(1, Math.round(c.n * dens * (1 - 0.5 * smooth(180, 700, d))));
    }
  }
}

/** Fills the landscape with whatever grows there. */
export function plantLand(w: World, P: Plants) {
  const { land, course: c, def } = w, th = def.theme, q = w.stage.q, rng = new Rng(def.seed + 9);
  if (th !== 'city') {
    const R = 950, B = 36, hw = 14 * B;
    void hw;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < c.t.n; i += 4) { x0 = Math.min(x0, c.t.x[i]!); x1 = Math.max(x1, c.t.x[i]!); z0 = Math.min(z0, c.t.z[i]!); z1 = Math.max(z1, c.t.z[i]!); }
    const tree = (x: number, z: number, d: number, e: number) => {
      const y = land.height(x, z), y2 = land.height(x + 2, z), y3 = land.height(x, z + 2), slope = Math.hypot(y2 - y, y3 - y) / 2;
      if (slope > (th === 'pass' ? 1.5 : 1.05) || w.blocked(x, z, th === 'redwood' ? 1 : 3)) return;
      // Far terrain is drawn with big triangles, so roots go a little deeper there.
      const base = y - 0.25 - slope * 0.9 - smooth(60, 500, d) * 2.4, edge = 1 - smooth(6, 40, e);
      if (th === 'redwood') {
        // Beyond the modelled trunks the whole tree is a picture; small firs fill the gaps between.
        const big = e > (q.id === 'low' ? 44 : 60);
        if (!big && rng.chance(0.55)) return;
        P.add(rng.chance(0.6) ? Plant.FirB : Plant.FirA, x, base, z, big ? rng.range(3.9, 5.8) : rng.range(0.6, 1.5), rng, { wide: big ? rng.range(0.42, 0.58) : rng.range(0.8, 1), shade: big ? 0.3 : 0.5 });
      } else if (th === 'alpine' || th === 'pass') {
        const k = noise2(x / 60, z / 60, 7), sp = k < 0.4 ? Plant.FirA : k < 0.72 ? Plant.FirB : rng.chance(0.5) ? Plant.FirC : Plant.FirA;
        const s = (sp === Plant.FirC ? 1.9 : 1.55) * rng.range(0.72, 1.42) * (1 - 0.25 * edge * rng.next());
        P.add(sp, x, base, z, s, rng, { wide: rng.range(0.82, 1.05), shade: 0.3 + 0.55 * edge });
      } else P.add(Plant.Oak, x, base, z, rng.range(1.15, 2.2), rng, { wide: rng.range(0.85, 1.15), shade: 0.7 });
    };
    for (let bz = z0 - R; bz < z1 + R; bz += B)
      for (let bx = x0 - R; bx < x1 + R; bx += B) {
        const d0 = land.distance(bx + B / 2, bz + B / 2);
        if (d0 > R) continue;
        const step = th === 'redwood' ? (d0 < 75 ? 7 : d0 < 260 ? 9.5 : 15) : th === 'alpine' || th === 'pass' ? (d0 < 75 ? 5.1 : d0 < 260 ? 7.2 : 12) : d0 < 75 ? 9 : d0 < 260 ? 12 : 18, n = Math.ceil(B / step), g = B / n;
        for (let j = 0; j < n; j++)
          for (let i = 0; i < n; i++) {
            const x = bx + (i + rng.range(0.08, 0.92)) * g, z = bz + (j + rng.range(0.08, 0.92)) * g, pick = rng.next();
            const f = land.forest(x, z);
            if (pick > f * q.trees * (th === 'coast' ? 0.62 : 1)) continue;
            const d = land.distance(x, z), e = d < 90 ? land.outside(x, z) : d - 12;
            if (e > 2.2 && !(land.sea > -1 && land.offshore(x, z) > -5)) tree(x, z, d, e);
          }
        // Undergrowth: thick along forest edges, scattered on open ground.
        if (d0 > (th === 'coast' ? 330 : th === 'loch' ? 270 : th === 'redwood' ? 70 : th === 'pass' ? 190 : th === 'sindh' ? 260 : 130)) continue;
        const us = th === 'coast' || th === 'loch' ? (d0 < 90 ? 3.2 : 6.5) : th === 'redwood' ? 2.6 : th === 'pass' ? 5.5 : 4.2, m = Math.ceil(B / us), h = B / m;
        for (let j = 0; j < m; j++)
          for (let i = 0; i < m; i++) {
            const x = bx + (i + rng.next()) * h, z = bz + (j + rng.next()) * h, pick = rng.next();
            const f = land.forest(x, z), k = fbm(x / 26, z / 26, 2, def.seed + 60) * 0.5 + 0.5;
            const want = th === 'sindh' ? smooth(0.56, 0.72, k) * 0.3 + 0.012 : th === 'redwood' ? 0.16 + 0.6 * smooth(0.42, 0.62, k) : th === 'pass' ? smooth(0.6, 0.75, k) * 0.24 + 0.012 : th === 'loch' ? smooth(0.4, 0.6, k) * 0.72 + 0.06 : th === 'coast' ? smooth(0.42, 0.62, k) * 0.8 + 0.1 : smooth(0.05, 0.3, f) * (1 - smooth(0.5, 0.95, f)) * 0.5 + smooth(0.6, 0.75, k) * 0.22;
            if (pick > want * q.trees) continue;
            const e = land.outside(x, z);
            if (e < 0.6 || w.blocked(x, z, 1)) continue;
            const y = land.height(x, z), y2 = land.height(x + 1, z);
            if (th === 'coast' && (y < 2.4 || land.offshore(x, z) > -14)) continue;
            if (th === 'loch' && (y < 1 || land.offshore(x, z) > -5)) continue;
            const sp = rng.chance(0.55) ? Plant.BushA : Plant.BushB, s = rng.range(0.35, 1.05) * (th === 'coast' ? 1 : 0.8);
            P.add(sp, x, y - 0.12 - Math.abs(y2 - y) * 0.4, z, s, rng, { wide: rng.range(0.9, 1.6), shade: 0.7 });
          }
      }
  }
  // Crowns of the big trees, high above their trunks.
  for (const g of w.giants) P.add(rng.chance(0.65) ? Plant.FirB : Plant.FirA, g.x, g.y - 1, g.z, (g.h / 7.4) * rng.range(0.98, 1.1), rng, { wide: rng.range(0.44, 0.6), shade: 0.6, crown: true });
  // Trees within reach of a car: exactly where the physics has them.
  for (const p of c.posts) {
    if (!p.draw) continue;
    const y = p.y - 0.2;
    if (p.kind === Solid.Fir) P.add(rng.chance(0.6) ? Plant.FirB : Plant.FirC, p.x, y, p.z, rng.range(1.05, 1.5), rng, { wide: rng.range(0.75, 0.92), shade: 0.75 });
    else if (p.kind === Solid.Oak) P.add(Plant.Oak, p.x, y, p.z, rng.range(1.2, 1.75), rng, { wide: rng.range(0.85, 1), shade: 0.8 });
  }
  if (q.grass > 0 && th !== 'city' && th !== 'sindh') verges(w, P, rng);
}

/** Tufts of grass along the road, thickest where nobody drives. */
function verges(w: World, P: Plants, rng: Rng) {
  const { course: c, land, def, stage } = w, t = c.t, coast = def.theme === 'coast' || def.theme === 'loch', pt = { x: 0, y: 0, z: 0 };
  const per = 1.15 * Math.min(stage.q.grass * 1.35, 1.8);
  for (const side of [0, 1] as const) {
    const sg = side ? 1 : -1;
    for (let i = 0; i < t.n; i++) {
      const hw = t.w[i]!, W = c.wall[side][i]!, trap = c.trap[side][i]!, reach = 9;
      if (c.built(i)) continue;
      const kb = c.kerb[side][i]! > 0 ? 1.1 : 0.35, width = W + 2.6 + reach - hw - kb;
      const n = width * t.ds * per, m = Math.floor(n) + (rng.next() < n % 1 ? 1 : 0);
      for (let k = 0; k < m; k++) {
        const a = hw + kb + Math.pow(rng.next(), 0.85) * width, s = (i + rng.next()) * t.ds;
        // Bare gravel in the traps, mown grass elsewhere, longer behind the barrier.
        const inside = a < W + 0.3, gravel = smooth(0.3, 0.55, trap) * smooth(hw + 0.9, hw + 1.7, a) * (inside ? 1 : 1 - smooth(W, W + 1.4, a));
        if (rng.next() < gravel * 0.97 || (def.theme === 'redwood' && rng.chance(0.45))) continue;
        t.point(s, sg * a, pt);
        const b = fbm(pt.x / 9, pt.z / 9, 2, def.seed + 31) * 0.5 + 0.5;
        if (rng.next() > (coast ? smooth(0.34, 0.6, b) * 0.8 : 0.45 + 0.55 * smooth(0.3, 0.6, b))) continue;
        const out = a > W + 2.5;
        if (out && land.outside(pt.x, pt.z) < 0.1) continue;
        if (land.sea > -1 && land.offshore(pt.x, pt.z) > -1) continue;
        const y = out ? land.height(pt.x, pt.z) : c.height(s, sg * a, false);
        if (w.blocked(pt.x, pt.z, 0.4)) continue;
        const tall = inside ? rng.range(0.22, 0.5) + 0.25 * smooth(W - 1.6, W, a) : rng.range(0.55, 1.35);
        const heath = coast && rng.chance(0.18);
        P.add(heath ? Plant.Heath : Plant.Grass, pt.x, y - 0.03, pt.z, heath ? rng.range(1, 2) : tall, rng, { wide: inside ? clamp(0.55 / tall, 1, 2.2) : rng.range(0.9, 1.3), tint: sat(0.25 + 0.6 * b + rng.range(-0.2, 0.2)), shade: 0.8 });
      }
    }
  }
}
export { plantWidth };
