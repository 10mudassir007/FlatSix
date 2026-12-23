import * as THREE from 'three';
import type { CarPose } from '../gfx/car';
import type { Course } from '../world/course';

const HZ = 20, STRIDE = 21;

/** A recorded lap: pose samples every 50 ms. */
export class Ghost {
  /** x y z, quaternion, steer */
  readonly data: number[] = [];
  time = 0;
  /** seconds at every 10 m of the lap */
  private trace: Float32Array | null = null;
  private a = new THREE.Quaternion();
  private b = new THREE.Quaternion();

  get count() {
    return this.data.length / 8;
  }

  record(t: number, p: CarPose) {
    while (this.count <= t * HZ && this.count < 6000) this.data.push(p.pos.x, p.pos.y, p.pos.z, p.quat.x, p.quat.y, p.quat.z, p.quat.w, p.steer[0]!);
  }

  /** Places `p` where this lap was at time `t`. Returns false once the lap is over. */
  play(t: number, p: CarPose) {
    const f = t * HZ, i = Math.floor(f), d = this.data;
    if (i < 0 || i + 1 >= this.count) return false;
    const u = f - i, a = i * 8, b = a + 8;
    p.pos.set(d[a]! + (d[b]! - d[a]!) * u, d[a + 1]! + (d[b + 1]! - d[a + 1]!) * u, d[a + 2]! + (d[b + 2]! - d[a + 2]!) * u);
    p.quat.copy(this.a.fromArray(d, a + 3)).slerp(this.b.fromArray(d, b + 3), u);
    const v = Math.hypot(d[b]! - d[a]!, d[b + 2]! - d[a + 2]!) * HZ;
    for (let w = 0; w < 4; w++) {
      p.steer[w] = w < 2 ? d[a + 7]! : 0;
      p.spinRate[w] = v / 0.34;
      p.spin[w]! += (v / 0.34) * (1 / 60);
      p.travel[w] = 0;
    }
    p.commit();
    return true;
  }

  /** How long this lap took to reach distance `s`. */
  timeAt(s: number, c: Course) {
    if (!this.trace) {
      const L = c.t.length, n = Math.ceil(L / 10) + 1, tr = (this.trace = new Float32Array(n).fill(NaN)), q = { i: -1, s: 0, d: 0, dist: 0 };
      let last = 0;
      for (let i = 0; i < this.count; i++) {
        c.t.query(this.data[i * 8]!, this.data[i * 8 + 2]!, q.i, q);
        if (i < 40 && q.s > L / 2) continue;
        if (i > 40 && q.s < last - L / 2) break;
        const k = Math.floor(q.s / 10);
        for (let j = Math.floor(last / 10) + 1; j <= k; j++) {
          const u = (j * 10 - last) / Math.max(q.s - last, 0.01);
          tr[j] = (i - 1 + u) / HZ;
        }
        if (q.s > last) last = q.s;
      }
      tr[0] = 0;
      for (let i = 1; i < n; i++) if (Number.isNaN(tr[i]!)) tr[i] = i === n - 1 ? this.time : tr[i - 1]!;
    }
    const f = Math.min(s / 10, this.trace.length - 1.001), i = Math.floor(f);
    return this.trace[i]! + (this.trace[i + 1]! - this.trace[i]!) * (f - i);
  }

  encode() {
    const n = this.count, buf = new DataView(new ArrayBuffer(n * STRIDE));
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE, d = this.data, a = i * 8;
      for (let k = 0; k < 3; k++) buf.setFloat32(o + k * 4, d[a + k]!);
      for (let k = 0; k < 4; k++) buf.setInt16(o + 12 + k * 2, Math.round(d[a + 3 + k]! * 32767));
      buf.setInt8(o + 20, Math.round(d[a + 7]! * 200));
    }
    let s = '';
    const u = new Uint8Array(buf.buffer);
    for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
    return btoa(s);
  }
  static decode(b64: string, time: number) {
    const g = new Ghost();
    g.time = time;
    try {
      const s = atob(b64), u = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      const v = new DataView(u.buffer);
      for (let o = 0; o + STRIDE <= u.length; o += STRIDE) {
        for (let k = 0; k < 3; k++) g.data.push(v.getFloat32(o + k * 4));
        for (let k = 0; k < 4; k++) g.data.push(v.getInt16(o + 12 + k * 2) / 32767);
        g.data.push(v.getInt8(o + 20) / 200);
      }
    } catch { return null; }
    return g.count > 20 ? g : null;
  }
}
