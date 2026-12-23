import * as THREE from 'three';
import { GeoBuilder } from '../gfx/geo';
import { NO_LAYER } from '../gfx/layers';

/** How a surface looks; every vertex carries one of these. */
export interface Paint {
  /** square roots of the linear colour, which is how the shader stores it */
  c: [number, number, number];
  layer: number;
  rough: number;
  metal: number;
  /** 1..100 lamps at night, 101..200 neon, 201..255 always */
  glow: number;
  /** texture repeats per metre */
  k: number;
}
const col = new THREE.Color();
export function paint(hex: THREE.ColorRepresentation, o: Partial<Omit<Paint, 'c'>> & { gain?: number } = {}): Paint {
  col.set(hex).multiplyScalar(o.gain ?? 1);
  return { c: [Math.sqrt(Math.min(1, col.r)), Math.sqrt(Math.min(1, col.g)), Math.sqrt(Math.min(1, col.b))], layer: o.layer ?? NO_LAYER, rough: o.rough ?? 0.6, metal: o.metal ?? 0, glow: o.glow ?? 0, k: o.k ?? 0.4 };
}

type V3 = readonly [number, number, number];

/** Builds props from boxes, tubes and sheets in a movable local frame. */
export class Kit {
  readonly g = new GeoBuilder();
  /** local frame: x right, y up, z towards the viewer */
  readonly m = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private n = new THREE.Vector3();
  private e1 = new THREE.Vector3();
  private e2 = new THREE.Vector3();
  private tint = this.g.channel('aTint', 4, true);
  private prop = this.g.channel('aProp', 4, true);

  get empty() {
    return !this.g.idx.length;
  }

  /** Adds a vertex in world space. */
  raw(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, p: Paint, ao = 1) {
    this.tint.data.push(p.c[0], p.c[1], p.c[2], ao);
    this.prop.data.push(p.layer / 255, p.rough, p.metal, p.glow / 255);
    return this.g.vert(x, y, z, nx, ny, nz, u, v);
  }
  private put(a: V3, n: THREE.Vector3, u: number, v: number, p: Paint, ao: number) {
    this.v.set(a[0], a[1], a[2]).applyMatrix4(this.m);
    return this.raw(this.v.x, this.v.y, this.v.z, n.x, n.y, n.z, u, v, p, ao);
  }

  /** Four corners, counter-clockwise from the bottom left as seen from the front. */
  quad(a: V3, b: V3, c: V3, d: V3, p: Paint, ao: [number, number] = [1, 1], uv?: [number, number, number, number]) {
    this.e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); this.e2.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const w = this.e1.length(), h = this.e2.length();
    this.n.crossVectors(this.e1, this.e2).transformDirection(this.m);
    const [u0, v0, u1, v1] = uv ?? [0, 0, w * p.k, h * p.k];
    const i = this.put(a, this.n, u0, v0, p, ao[0]);
    this.put(b, this.n, u1, v0, p, ao[0]); this.put(c, this.n, u1, v1, p, ao[1]); this.put(d, this.n, u0, v1, p, ao[1]);
    this.g.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** Box centred on x and z, standing on y. `faces` lists which sides to draw: l r f b t u(nder). */
  box(x: number, y: number, z: number, w: number, h: number, d: number, p: Paint, faces = 'lrfbt', ao: [number, number] = [0.7, 1]) {
    const x0 = x - w / 2, x1 = x + w / 2, y1 = y + h, z0 = z - d / 2, z1 = z + d / 2;
    for (const f of faces) {
      if (f === 'f') this.quad([x0, y, z1], [x1, y, z1], [x1, y1, z1], [x0, y1, z1], p, ao);
      else if (f === 'b') this.quad([x1, y, z0], [x0, y, z0], [x0, y1, z0], [x1, y1, z0], p, ao);
      else if (f === 'r') this.quad([x1, y, z1], [x1, y, z0], [x1, y1, z0], [x1, y1, z1], p, ao);
      else if (f === 'l') this.quad([x0, y, z0], [x0, y, z1], [x0, y1, z1], [x0, y1, z0], p, ao);
      else if (f === 't') this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], p, [ao[1], ao[1]]);
      else if (f === 'u') this.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], p, [ao[0] * 0.7, ao[0] * 0.7]);
    }
  }

  /** Round bar between two points, tapering from r0 to r1. */
  tube(a: V3, b: V3, r0: number, r1: number, sides: number, p: Paint, ao: [number, number] = [1, 1], cap = false) {
    const A = new THREE.Vector3(...a).applyMatrix4(this.m), B = new THREE.Vector3(...b).applyMatrix4(this.m);
    const d = B.clone().sub(A), len = d.length();
    d.divideScalar(len || 1);
    const s = this.e1.set(0, 1, 0);
    if (Math.abs(d.y) > 0.9) s.set(1, 0, 0);
    const X = s.clone().cross(d).normalize(), Y = d.clone().cross(X), base = this.g.count;
    for (const [P, r, v, o] of [[A, r0, 0, ao[0]], [B, r1, len * p.k, ao[1]]] as const)
      for (let i = 0; i <= sides; i++) {
        const t = (i / sides) * Math.PI * 2, c = Math.cos(t), q = Math.sin(t);
        const nx = X.x * c + Y.x * q, ny = X.y * c + Y.y * q, nz = X.z * c + Y.z * q;
        this.raw(P.x + nx * r, P.y + ny * r, P.z + nz * r, nx, ny, nz, (i / sides) * 6.28 * r0 * p.k, v, p, o);
      }
    for (let i = 0; i < sides; i++) this.g.idx.push(base + i, base + i + 1, base + sides + 1 + i, base + sides + 1 + i, base + i + 1, base + sides + 2 + i);
    if (cap) {
      const c = this.raw(B.x, B.y, B.z, d.x, d.y, d.z, 0, 0, p, ao[1]);
      for (let i = 0; i <= sides; i++) { const q = base + sides + 1 + i; this.raw(this.g.pos[q * 3]!, this.g.pos[q * 3 + 1]!, this.g.pos[q * 3 + 2]!, d.x, d.y, d.z, 0, 0, p, ao[1]); }
      for (let i = 0; i < sides; i++) this.g.idx.push(c, c + 1 + i, c + 2 + i);
    }
  }

  /** Any three.js geometry, painted one colour. */
  mesh(g: THREE.BufferGeometry, m: THREE.Matrix4 | null, p: Paint, ao = 1) {
    const M = m ? new THREE.Matrix4().multiplyMatrices(this.m, m) : this.m;
    this.g.add(g, M, () => { this.tint.data.push(p.c[0], p.c[1], p.c[2], ao); this.prop.data.push(p.layer / 255, p.rough, p.metal, p.glow / 255); });
  }

  build() {
    return this.g.build();
  }
}
