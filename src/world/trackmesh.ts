import * as THREE from 'three';
import { clamp, mod, sat, smooth } from '../core/math';
import { KERB_W, kerbProfile, type Course } from './course';
import type { Land } from './land';

/** Length of road drawn as one piece, for culling. */
export const CHUNK = 160;

/** Grid of quads between rows of vertices, with free-form attributes. */
export class Strip {
  pos: number[] = [];
  nor: number[] = [];
  att: Record<string, { size: number; data: number[]; norm: boolean }> = {};
  idx: number[] = [];
  private prev = -1;
  private cols = 0;

  constructor(attrs: Record<string, [size: number, norm: boolean]>) {
    for (const [k, [size, norm]] of Object.entries(attrs)) this.att[k] = { size, data: [], norm };
  }
  /** Starts a new, unconnected strip. */
  cut() {
    this.prev = -1;
  }
  row(verts: { p: [number, number, number]; n: [number, number, number]; a: Record<string, number[]> }[]) {
    const base = this.pos.length / 3;
    for (const v of verts) {
      this.pos.push(...v.p);
      this.nor.push(...v.n);
      for (const k in this.att) this.att[k]!.data.push(...v.a[k]!);
    }
    if (this.prev >= 0 && this.cols === verts.length)
      for (let c = 0; c < verts.length - 1; c++) {
        const a = this.prev + c, b = base + c;
        this.idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    this.prev = base;
    this.cols = verts.length;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Int16Array.from(this.nor, (v) => Math.round(v * 32767)), 3, true));
    for (const [k, a] of Object.entries(this.att))
      g.setAttribute(k, a.norm ? new THREE.BufferAttribute(Uint8Array.from(a.data, (v) => Math.round(sat(v) * 255)), a.size, true) : new THREE.BufferAttribute(new Float32Array(a.data), a.size));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.idx), 1) : new THREE.BufferAttribute(new Uint16Array(this.idx), 1));
    g.computeBoundingSphere();
    return g;
  }
}

export interface TrackChunk {
  road: THREE.BufferGeometry;
  verge: THREE.BufferGeometry;
  kerb: THREE.BufferGeometry | null;
}

/** Sample indices to build rows at: every 2 m in bends, every 4 m on straights. */
export function stations(c: Course, i0: number, i1: number) {
  const out: number[] = [];
  for (let i = i0; i <= i1; i++) {
    const k = Math.max(Math.abs(c.t.k[mod(i, c.t.n)]!), Math.abs(c.t.k[mod(i + 1, c.t.n)]!));
    if (i === i0 || i === i1 || k > 1 / 220 || (i - i0) % 2 === 0) out.push(i);
  }
  return out;
}

/** How hard cars brake (0..1) and turn (0..1) at each sample, from the line's speed profile. */
export function heatMap(c: Course) {
  const t = c.t, n = t.n, v = new Float64Array(n), brake = new Float32Array(n), load = new Float32Array(n);
  for (let i = 0; i < n; i++) v[i] = Math.min(74, Math.sqrt(12.5 / Math.max(Math.abs(c.lineK[i]!), 1e-4)));
  const cap = v.slice();
  for (let r = 0; r < 2; r++)
    for (let i = n - 1; i >= 0; i--) v[i] = Math.min(v[i]!, Math.sqrt(v[(i + 1) % n]! ** 2 + 2 * 10.5 * t.ds));
  // The fastest a car may go here and still make the next bend, whatever speed it can really reach.
  const limit = Float32Array.from(v);
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < n; i++) v[(i + 1) % n] = Math.min(v[(i + 1) % n]!, Math.sqrt(v[i]! ** 2 + 2 * Math.min(7.5, 235 / v[i]!) * t.ds));
  for (let i = 0; i < n; i++) {
    const dec = (v[i]! ** 2 - v[(i + 1) % n]! ** 2) / (2 * t.ds);
    brake[i] = sat(dec / 9);
    load[i] = sat((v[i]! ** 2 * Math.abs(c.lineK[i]!)) / 12.5) * (v[i]! < cap[i]! * 1.02 ? 1 : 0.9);
  }
  // Marks start before the driver reaches full pressure and linger past the apex.
  for (const a of [brake, load]) for (let p = 0; p < 3; p++) { const s = a.slice(); for (let i = 0; i < n; i++) a[i] = (s[mod(i - 2, n)]! + s[mod(i - 1, n)]! + s[i]! + s[(i + 1) % n]! + s[(i + 2) % n]!) / 5; }
  return { brake, load, v, limit };
}

export function buildTrackMesh(c: Course, land: Land): TrackChunk[] {
  const t = c.t, count = Math.max(1, Math.round(t.length / CHUNK)), out: TrackChunk[] = [];
  const heat = heatMap(c), nrm = { x: 0, y: 1, z: 0 }, pt = { x: 0, y: 0, z: 0 };
  const theme = c.def.theme;
  for (let k = 0; k < count; k++) {
    const i0 = Math.round((k * t.n) / count), i1 = Math.round(((k + 1) * t.n) / count);
    const road = new Strip({ aRoad: [4, false], aHeat: [4, true] });
    const vergeL = new Strip({ aMix: [4, true], aEdge: [1, true] }), vergeR = new Strip({ aMix: [4, true], aEdge: [1, true] });
    const kerb = new Strip({ aKerb: [2, false] });
    for (const i of stations(c, i0, i1)) {
      const j = mod(i, t.n), s = i * t.ds, w = t.w[j]!;
      const at = (d: number, kerbs = false) => {
        t.point(s, d, pt);
        c.normal(s, d, nrm);
        return { p: [pt.x, c.height(s, d, kerbs), pt.z] as [number, number, number], n: [nrm.x, nrm.y, nrm.z] as [number, number, number] };
      };
      road.row([-1, -0.5, 0, 0.5, 1].map((f) => ({ ...at(f * w), a: { aRoad: [f * w, s, c.line[j]!, w], aHeat: [heat.brake[j]!, heat.load[j]!, heat.limit[j]! / 80, 0] } })));
      for (const side of [0, 1] as const) {
        // Bridges and the tunnel have their own floor.
        if (c.built(j) && c.built(mod(j - 1, t.n)) && c.built(mod(j + 1, t.n))) { (side ? vergeR : vergeL).cut(); continue; }
        const sg = side ? 1 : -1, W = c.wall[side][j]! + c.back[side][j]!, e = w + 1.2, trap = c.trap[side][j]!;
        const ds = [w - 0.03, w + 0.13, w + 0.62, e, e + (W - e) * 0.34, e + (W - e) * 0.67, W];
        const row = ds.map((a) => {
          const v = at(sg * a);
          const m = land.mix(v.p[0], v.p[2], v.p[1], Math.max(v.n[1], 0.94));
          let g = theme === 'city' ? 0 : Math.max((1 - smooth(w + 0.35, w + 1.25, a)) * 0.95, smooth(0.25, 0.6, trap) * smooth(w + 0.9, w + 1.7, a) * (1 - smooth(c.wall[side][j]! - 0.4, c.wall[side][j]! + 1.4, a)));
          // Block paving laid beside the new road, all the way to the shop fronts.
          if (theme === 'sindh') g = side && c.twin[j]! >= 0 ? 1 - smooth(w + 0.8, w + 1.2, a) : c.zone[j] === 'open' ? 1 - smooth(w + 2.2, w + 2.9, a) : c.zone[j] === 'wall' ? 1 - 0.8 * smooth(w + 2.8, w + 4.4, a) : 1;
          if (theme === 'coast') g = Math.max(g, 0.5 * (1 - smooth(w + 1, w + 3, a)));
          return { ...v, a: { aMix: [clamp(m.dirt, 0, 0.8), Math.min(m.rock, 0.3), 0, 1], aEdge: [g] } };
        });
        const last = row[row.length - 1]!;
        t.point(s, sg * (W + 0.45), pt);
        row.push({ p: [pt.x, last.p[1] - 1.5, pt.z], n: last.n, a: last.a });
        if (side) vergeR.row(row);
        else vergeL.row(row.reverse());
      }
    }
    // Kerbs get their own finer rows, a metre apart.
    for (const side of [0, 1] as const) {
      const sg = side ? 1 : -1;
      kerb.cut();
      let on = false;
      for (let h = i0 * 2; h <= i1 * 2; h++) {
        const s = (h / 2) * t.ds, kb = t.at(c.kerb[side], s);
        const near = kb > 0 || t.at(c.kerb[side], s + t.ds) > 0 || t.at(c.kerb[side], s - t.ds) > 0;
        if (!near) { if (on) kerb.cut(); on = false; continue; }
        on = true;
        const w = t.at(t.w, s), xs = [-0.12, 0.05, 0.22, 0.76, 0.86, 0.96, KERB_W];
        const row = xs.map((x, q) => {
          t.point(s, sg * (w + x), pt);
          c.normal(s, sg * (w + 0.4), nrm);
          const x0 = xs[Math.max(q - 1, 0)]!, x1 = xs[Math.min(q + 1, xs.length - 1)]!;
          const g = (kb * (kerbProfile(x1) - kerbProfile(x0))) / (x1 - x0), rx = -t.at(t.tz, s) * sg, rz = t.at(t.tx, s) * sg;
          const n: [number, number, number] = [nrm.x - rx * g, nrm.y, nrm.z - rz * g], l = Math.hypot(...n);
          const flat = t.at(t.y, s) + t.at(t.bank, s) * sg * (w + x);
          return { p: [pt.x, flat + kb * kerbProfile(x) + 0.006 - (kb < 0.05 ? 0.05 : 0), pt.z] as [number, number, number], n: [n[0] / l, n[1] / l, n[2] / l] as [number, number, number], a: { aKerb: [x, s] } };
        });
        kerb.row(side ? row : row.reverse());
      }
    }
    const verge = mergeStrips([vergeL, vergeR]);
    out.push({ road: road.build(), verge, kerb: kerb.idx.length ? kerb.build() : null });
  }
  return out;
}

function mergeStrips(list: Strip[]) {
  const a = list[0]!;
  for (const b of list.slice(1)) {
    const base = a.pos.length / 3;
    for (const v of b.pos) a.pos.push(v);
    for (const v of b.nor) a.nor.push(v);
    for (const k in a.att) for (const v of b.att[k]!.data) a.att[k]!.data.push(v);
    for (const i of b.idx) a.idx.push(i + base);
  }
  return a.build();
}
