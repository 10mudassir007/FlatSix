import * as THREE from 'three';
import { mod } from '../core/math';
import { GeoBuilder } from '../gfx/geo';
import type { Slot } from '../gfx/signs';
import { Kit, type Paint } from './kit';
import { CHUNK } from './trackmesh';
import type { World } from './world';

/** Which conditions a prop belongs to. */
export type Group = 'base' | 'cyber';
/** Spectators get their own meshes, because they are too small to need shadows or reflections. */
type Bin = Group | 'crowd';

export interface Lamp {
  x: number; y: number; z: number;
  /** reach, metres */
  r: number;
  /** linear colour times brightness */
  c: [number, number, number];
  /** beam direction and cosine of its edge, for spots */
  dir?: [number, number, number];
  cos?: number;
  /** half length along `dir`, for tubes */
  tube?: number;
  /** night: ordinary lamps. cyber: neon. both: lit in either */
  on: 'night' | 'cyber' | 'both';
  /** size of the glow drawn around the lamp itself, 0 for none */
  halo?: number;
}

/** [offset outwards from the barrier line, height above ground] */
export type Profile = [number, number][];

/** Collects everything beside the track into meshes cut to the same lengths as the road. */
export class Dress {
  readonly count: number;
  private kits = new Map<string, Kit>();
  private signsB = new Map<string, GeoBuilder>();
  private fenceB = new Map<string, GeoBuilder>();
  readonly lamps: Lamp[] = [];
  private p = { x: 0, y: 0, z: 0 };

  constructor(readonly w: World) {
    this.count = Math.max(1, Math.round(w.course.t.length / CHUNK));
  }

  private key(s: number, g: Bin) {
    const L = this.w.course.t.length;
    return `${g}|${Math.min(this.count - 1, Math.floor((mod(s, L) / L) * this.count))}`;
  }
  /** Mesh builder for props near distance `s`. */
  kit(s: number, g: Bin = 'base') {
    const k = this.key(s, g);
    let b = this.kits.get(k);
    if (!b) this.kits.set(k, (b = new Kit()));
    b.m.identity();
    return b;
  }
  private signs(s: number, g: Group) {
    const k = this.key(s, g);
    let b = this.signsB.get(k);
    if (!b) this.signsB.set(k, (b = new GeoBuilder()));
    return b;
  }

  /** Ground height, on or off the drivable ribbon. */
  ground(s: number, d: number) {
    const c = this.w.course;
    if (Math.abs(d) <= c.edgeAt(s, d < 0 ? 0 : 1)) return c.height(s, d, false);
    c.t.point(s, d, this.p);
    return this.w.land.height(this.p.x, this.p.z);
  }

  /** Local frame at (s, d): x right, y up, z towards oncoming drivers. */
  frame(s: number, d: number, up = 0, yaw = 0, out = new THREE.Matrix4()) {
    const c = this.w.course, h = c.t.heading(s);
    c.t.point(s, d, this.p);
    // x = (-tz, tx), z = -(tx, tz)
    out.makeRotationY(h + Math.PI + yaw).setPosition(this.p.x, this.ground(s, d) + up, this.p.z);
    return out;
  }
  /** Frame behind the barrier with z facing the road. */
  facing(s: number, side: 0 | 1, off: number, up = 0) {
    const sg = side ? 1 : -1;
    return this.frame(s, sg * (this.w.course.wallAt(s, side) + off), up, side ? -Math.PI / 2 : Math.PI / 2);
  }

  /** Extrudes a profile along one barrier line between two distances. */
  sweep(side: 0 | 1, s0: number, s1: number, prof: Profile, p: Paint, o: { step?: number; shift?: (s: number) => number; flat?: boolean; g?: Group; ao?: [number, number] } = {}) {
    const c = this.w.course, t = c.t, sg = side ? 1 : -1, step = o.step ?? 4;
    // Normals per profile point: averaged for rounded shapes, split for hard edges.
    const pts: { o: number; h: number; n: [number, number]; v: number }[] = [];
    let run = 0;
    const seg = prof.slice(1).map((q, i) => { const a = prof[i]!, dx = q[0] - a[0], dh = q[1] - a[1], l = Math.hypot(dx, dh) || 1; return { n: [-dh / l, dx / l] as [number, number], l }; });
    const strips: number[][] = [];
    if (o.flat) seg.forEach((g, i) => { strips.push([pts.length, pts.length + 1]); pts.push({ o: prof[i]![0], h: prof[i]![1], n: g.n, v: run }, { o: prof[i + 1]![0], h: prof[i + 1]![1], n: g.n, v: (run += g.l) }); });
    else prof.forEach((q, i) => {
      const a = seg[Math.max(i - 1, 0)]!, b = seg[Math.min(i, seg.length - 1)]!, x = a.n[0] + b.n[0], y = a.n[1] + b.n[1], l = Math.hypot(x, y) || 1;
      if (i) { run += seg[i - 1]!.l; strips.push([pts.length - 1, pts.length]); }
      pts.push({ o: q[0], h: q[1], n: [x / l, y / l], v: run });
    });
    const top = Math.max(...prof.map((q) => q[1])), [a0, a1] = o.ao ?? [0.65, 1], q = this.p;
    const L = t.length / this.count;
    // Break at chunk borders so each piece is culled with its stretch of road.
    for (let at = s0; at < s1 - 0.01; ) {
      const end = Math.min(s1, (Math.floor(at / L + 1e-6) + 1) * L), n = Math.max(1, Math.round((end - at) / step)), k = this.kit(at + 0.5, o.g), g = k.g;
      let prev = -1;
      for (let i = 0; i <= n; i++) {
        const s = at + ((end - at) * i) / n, h = t.heading(s), rx = -Math.cos(h) * sg, rz = Math.sin(h) * sg, W = c.wallAt(s, side), shift = o.shift?.(s) ?? 0;
        const y = c.height(s, sg * (W + shift), false), base = g.count;
        for (const v of pts) {
          t.point(s, sg * (W + shift + v.o), q);
          k.raw(q.x, y + v.h, q.z, rx * v.n[0], v.n[1], rz * v.n[0], s * p.k, v.v * p.k, p, a0 + (a1 - a0) * (top > 0 ? Math.min(1, Math.max(0, v.h / Math.min(top, 0.8))) : 0));
        }
        if (prev >= 0) for (const [j, m] of strips) {
          const A = prev + j!, B = base + j!, C = base + m!, D = prev + m!;
          if (side) g.idx.push(B, A, D, B, D, C); else g.idx.push(A, B, C, A, C, D);
        }
        prev = base;
      }
      at = end;
    }
  }

  /** Printed panel in a local frame, corners as in Kit.quad. */
  sign(s: number, m: THREE.Matrix4, x0: number, y0: number, x1: number, y1: number, z: number, [ax, ay, aw, ah]: Slot, glow = 0, g: Group = 'base') {
    const b = this.signs(s, g), v = new THREE.Vector3(), n = new THREE.Vector3(0, 0, 1).transformDirection(m), base = b.count, e = 1.5;
    for (const [x, y, u, w] of [[x0, y0, ax + e, ay + ah - e], [x1, y0, ax + aw - e, ay + ah - e], [x1, y1, ax + aw - e, ay + e], [x0, y1, ax + e, ay + e]] as const) {
      v.set(x, y, z).applyMatrix4(m);
      b.vert(v.x, v.y, v.z, n.x, n.y, n.z, u / 2048, w / 2048);
      b.channel('aGlow', 1).data.push(glow);
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Printed sheet that follows the barrier, reading left to right from the road. */
  banner(side: 0 | 1, s: number, len: number, h0: number, h1: number, off: number, [ax, ay, aw, ah]: Slot, o: { glow?: number; shift?: (s: number) => number; g?: Group } = {}) {
    const c = this.w.course, t = c.t, sg = side ? 1 : -1, n = Math.max(1, Math.round(len / 2.5)), b = this.signs(s + len / 2, o.g ?? 'base'), base = b.count, q = this.p, e = 1.5;
    for (let i = 0; i <= n; i++) {
      const f = i / n, at = s + len * f, h = t.heading(at), W = c.wallAt(at, side) + (o.shift?.(at) ?? 0), y = c.height(at, sg * W, false), u = side ? 1 - f : f;
      t.point(at, sg * (W + off), q);
      for (const [yy, v] of [[h0, ay + ah - e], [h1, ay + e]] as const) {
        b.vert(q.x, y + yy, q.z, Math.cos(h) * sg, 0, -Math.sin(h) * sg, (ax + e + (aw - 2 * e) * u) / 2048, v / 2048);
        b.channel('aGlow', 1).data.push(o.glow ?? 0);
      }
      if (i) { const a = base + i * 2 - 2; if (side) b.idx.push(a + 2, a, a + 1, a + 2, a + 1, a + 3); else b.idx.push(a, a + 2, a + 3, a, a + 3, a + 1); }
    }
  }

  /** Wire mesh hung along the barrier line. */
  fence(side: 0 | 1, s0: number, s1: number, prof: Profile, shift?: (s: number) => number) {
    const c = this.w.course, t = c.t, sg = side ? 1 : -1, L = t.length / this.count, q = this.p;
    for (let at = s0; at < s1 - 0.01; ) {
      const end = Math.min(s1, (Math.floor(at / L + 1e-6) + 1) * L), n = Math.max(1, Math.round((end - at) / 4)), k = this.key(at + 0.5, 'base');
      let b = this.fenceB.get(k);
      if (!b) this.fenceB.set(k, (b = new GeoBuilder()));
      for (let i = 0; i <= n; i++) {
        const s = at + ((end - at) * i) / n, h = t.heading(s), W = c.wallAt(s, side) + (shift?.(s) ?? 0), y = c.height(s, sg * W, false);
        let v = 0;
        prof.forEach(([o, hh], j) => {
          if (j) v += Math.hypot(o - prof[j - 1]![0], hh - prof[j - 1]![1]);
          t.point(s, sg * (W + o), q);
          b!.vert(q.x, y + hh, q.z, Math.cos(h) * sg, 0, -Math.sin(h) * sg, s, v);
        });
        if (i) for (let j = 0; j < prof.length - 1; j++) { const A = b.count - prof.length * 2 + j, B = A + prof.length; b.idx.push(A, B, B + 1, A, B + 1, A + 1); }
      }
      at = end;
    }
  }

  lamp(l: Lamp) {
    this.lamps.push(l);
  }
  /** World position of a point in a local frame. */
  spot(m: THREE.Matrix4, x: number, y: number, z: number) {
    return new THREE.Vector3(x, y, z).applyMatrix4(m);
  }

  build(prop: THREE.Material, sign: THREE.Material, fence: THREE.Material, groups: Record<Group, THREE.Group>) {
    const g = (k: string) => groups[k.startsWith('cyber') ? 'cyber' : 'base'];
    for (const [k, b] of this.kits) if (!b.empty) this.w.add(b.build(), prop, { cast: k.startsWith('base'), reflect: !k.startsWith('crowd'), order: -8 }, g(k));
    for (const [k, b] of this.signsB) this.w.add(b.build(), sign, { reflect: true, order: -8 }, g(k));
    for (const [k, b] of this.fenceB) this.w.add(b.build(), fence, { order: 14 }, g(k)).receiveShadow = false;
    this.kits.clear(); this.signsB.clear(); this.fenceB.clear();
  }
}
