import { clamp, sat, smooth } from '../core/math';

/** Where a car can be dented, in the order the renderer expects. Left is +x in the car's own frame. */
export const enum Zone { FrontL, Front, FrontR, SideL, SideR, RearL, Rear, RearR }

/** Bent bodywork, zone by zone: 0 is new, 1 is as bad as it gets. */
export class Damage {
  readonly z = new Float32Array(8);

  /**
   * Takes a blow of `v` m/s at (lx, lz) in the car's frame, pushing along (nx, nz).
   * Returns how much it hurt, 0..1.
   */
  take(v: number, lx: number, lz: number, nx: number, nz: number) {
    // Parking knocks leave no mark.
    const k = sat((v - 2.2) / 20);
    if (k <= 0) return 0;
    const add = (i: Zone, w: number) => { const q = k * w; if (q > 0.01) this.z[i] = Math.min(1, Math.max(q, this.z[i]! + q * 0.3)); };
    const end = Math.abs(nz) > 0.62 || Math.abs(lz) > 1.75, near = (c: number) => 1 - smooth(0.25, 1.15, Math.abs(lx - c));
    if (end) {
      const o = lz > 0 ? 0 : 5;
      add(o, near(0.7)); add(o + 1, near(0) * 0.95); add(o + 2, near(-0.7));
    }
    if (Math.abs(nx) > 0.45 && Math.abs(lx) > 0.5) add(lx > 0 ? Zone.SideL : Zone.SideR, (1 - 0.65 * smooth(1.1, 2.1, Math.abs(lz))) * Math.abs(nx));
    return k;
  }

  get front() { return Math.max(this.z[0]!, this.z[1]!, this.z[2]!); }
  get rear() { return Math.max(this.z[5]!, this.z[6]!, this.z[7]!); }
  get worst() { return Math.max(this.front, this.rear, this.z[3]!, this.z[4]!); }

  /** Share of engine power that is left. */
  get power() { return 1 - 0.1 * smooth(0.3, 1, this.front) - 0.16 * smooth(0.3, 1, this.rear); }
  /** Bent steering: constant extra angle at the front wheels, left positive. */
  get pull() { return clamp((this.z[0]! - this.z[2]!) * 0.011 + (this.z[3]! - this.z[4]!) * 0.004, -0.012, 0.012); }

  mend() { this.z.fill(0); }
}
