import * as THREE from 'three';
import { Rng } from '../core/math';
import { patch } from './chunks';

export const enum Bit { Shard, Glass, Leaf, Bark, Paper }
const DRAG = [0.25, 0.3, 2.6, 0.5, 2.8], LIFE = [7, 4, 6, 6, 8], BOUNCE = [0.34, 0.3, 0, 0.25, 0];

/** Loose pieces after a crash: bodywork, broken glass, leaves and bark, all in one draw call. */
export class Debris {
  readonly mesh: THREE.InstancedMesh;
  private s: { k: Bit; p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; size: THREE.Vector3; life: number; rest: boolean }[] = [];
  private at = 0;
  private r = new Rng(23);
  private m = new THREE.Matrix4();
  private dq = new THREE.Quaternion();
  private sv = new THREE.Vector3();
  private col = new THREE.Color();

  constructor(private n: number) {
    // A bent scrap: two triangles folded along the diagonal, with one corner torn off.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, -0.5, 0.5, 0.12, -0.35, 0.36, 0, 0.5, -0.42, 0.16, 0.38]), 3));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    g.computeVertexNormals();
    const mat = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.4, metalness: 0.15 }), { key: 'debris', wet: 0.3 });
    this.mesh = new THREE.InstancedMesh(g, mat, n);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, this.col.set(1, 1, 1));
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.visible = false;
  }

  /** Throws `n` pieces from a point. `out` is how wildly they scatter, `size` in metres. */
  burst(k: Bit, n: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, out: number, size: number, c: readonly [number, number, number], spread = 0.25) {
    const r = this.r, j = (a: number) => (r.next() - 0.5) * 2 * a;
    for (let i = 0; i < n; i++) {
      const o = (this.s[this.at] ??= { k, p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), size: new THREE.Vector3(), life: 0, rest: false });
      o.k = k; o.life = LIFE[k]! * (0.6 + 0.5 * r.next()); o.rest = false;
      o.p.set(x + j(spread), y + j(spread), z + j(spread));
      o.v.set(vx * (0.4 + 0.7 * r.next()) + j(out), vy + r.next() * out * 0.8, vz * (0.4 + 0.7 * r.next()) + j(out));
      o.q.set(j(1), j(1), j(1), j(1)).normalize();
      o.w.set(j(14), j(14), j(14));
      const s = size * (0.35 + 1.1 * r.next() ** 2);
      o.size.set(s, s * (k === Bit.Shard ? 0.8 : 0.4), s * (0.4 + 0.7 * r.next()));
      const f = 0.75 + 0.5 * r.next();
      this.mesh.setColorAt(this.at, this.col.setRGB(c[0] * f, c[1] * f, c[2] * f));
      this.at = (this.at + 1) % this.n;
    }
    this.mesh.instanceColor!.needsUpdate = true;
  }

  update(dt: number, wind: THREE.Vector2, floor: (x: number, z: number) => number | null) {
    let live = 0;
    const M = this.m;
    this.s.forEach((o, i) => {
      if (o.life <= 0) { M.makeScale(0, 0, 0).toArray(this.mesh.instanceMatrix.array, i * 16); return; }
      live++;
      if (dt > 0 && !o.rest) {
        const e = Math.exp(-DRAG[o.k]! * dt), leaf = o.k === Bit.Leaf || o.k === Bit.Paper, wx = leaf ? wind.x * 0.4 : 0, wz = leaf ? wind.y * 0.4 : 0;
        o.v.x = wx + (o.v.x - wx) * e; o.v.z = wz + (o.v.z - wz) * e; o.v.y = o.v.y * e - (leaf ? 3.4 : 9.8) * dt;
        o.p.addScaledVector(o.v, dt);
        const l = o.w.length();
        if (l > 0.01) o.q.premultiply(this.dq.setFromAxisAngle(this.sv.copy(o.w).divideScalar(l), l * dt)).normalize();
        const y = floor(o.p.x, o.p.z);
        if (y !== null && o.p.y < y + 0.015) {
          o.p.y = y + 0.015;
          if (Math.abs(o.v.y) < 0.9 || leaf) {
            // Slides to a stop lying flat.
            o.v.y = 0; o.v.x *= Math.exp(-dt * 9); o.v.z *= Math.exp(-dt * 9); o.w.set(0, 0, 0);
            const a = 2 * Math.atan2(o.q.y, o.q.w); o.q.set(0, Math.sin(a / 2), 0, Math.cos(a / 2));
            if (o.v.lengthSq() < 0.02) o.rest = true;
          } else { o.v.y *= -BOUNCE[o.k]!; o.v.x *= 0.72; o.v.z *= 0.72; o.w.multiplyScalar(0.7); }
        }
      }
      o.life -= dt;
      const k = Math.min(1, o.life * 2);
      M.compose(o.p, o.q, this.sv.copy(o.size).multiplyScalar(Math.max(k, 0.001))).toArray(this.mesh.instanceMatrix.array, i * 16);
    });
    this.mesh.count = live ? this.s.length : 0;
    this.mesh.visible = live > 0;
    if (live) this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() { for (const o of this.s) o.life = 0; }
  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.dispose(); }
}
