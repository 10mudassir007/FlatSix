import { loopDelta, sat, smooth } from '../core/math';
import { CarPose, type CarLook } from '../gfx/car';
import { CarSim } from '../sim/car';
import type { AiDriver } from '../sim/driver';
import { Damage } from '../sim/damage';

const o = { x: 0, y: 0, z: 0 };

/** One entrant: the simulated car, how it looks and how its race is going. */
export class Racer {
  readonly sim = new CarSim();
  readonly pose = new CarPose();
  readonly damage = new Damage();
  /** time of the last crash effects, so one blow does not set them off twice */
  bang = -9;
  ai: AiDriver | null = null;
  id = 0;
  /** laps finished; -1 until the start line is first crossed */
  lap = -1;
  /** laps * length + distance along the lap */
  dist = 0;
  lapStart = 0;
  lastLap = 0;
  bestLap = 0;
  laps: number[] = [];
  splits: number[] = [];
  lastSplits: number[] = [];
  /** race time at the flag, 0 while still running */
  finish = 0;
  place = 1;
  wrong = 0;
  lost = 0;
  offTime = 0;
  private lastS = 0;

  constructor(public name: string, look: CarLook) {
    this.pose.look = look;
  }

  /** Starts counting from where the car stands. Cars behind the line begin at a negative distance. */
  begin(L: number) {
    const s = this.sim.q.s;
    this.lastS = s;
    this.dist = s > L * 0.5 ? s - L : s;
    this.lap = this.dist < 0 ? -1 : 0;
    this.lapStart = 0; this.lastLap = 0; this.bestLap = 0; this.laps = []; this.splits = []; this.lastSplits = [];
    this.finish = 0; this.wrong = this.lost = this.offTime = 0;
  }

  /** Follows progress round the lap. Returns true when a lap has just been completed. */
  advance(t: number, L: number, dt: number) {
    const s = this.sim.q.s, before = this.dist;
    this.dist += loopDelta(s, this.lastS, L);
    this.lastS = s;
    const back = this.dist < before - 1e-4;
    this.wrong = back && this.sim.speed > 3 ? this.wrong + dt : Math.max(0, this.wrong - dt * 3);
    const v = Math.max(1, (this.dist - before) / dt), u = this.dist - Math.max(this.lap, 0) * L;
    for (let k = 1; k < 3; k++) {
      const at = (L * k) / 3;
      if (this.lap >= 0 && this.splits.length === k - 1 && u >= at) this.splits.push(t - (u - at) / v - this.lapStart);
    }
    const b = Math.floor(this.dist / L);
    if (b <= this.lap) return false;
    const cross = t - (this.dist - b * L) / v, first = this.lap < 0;
    this.lap = b;
    if (!first) {
      this.lastLap = cross - this.lapStart;
      this.laps.push(this.lastLap);
      this.lastSplits = [...this.splits, this.lastLap];
      if (!this.bestLap || this.lastLap < this.bestLap) this.bestLap = this.lastLap;
    }
    this.splits = [];
    this.lapStart = cross;
    return !first;
  }

  /** Copies the simulation into the drawable pose, `h` seconds past the last physics step. */
  sync(h: number, dt: number, wet: number) {
    const c = this.sim, p = this.pose;
    c.origin(o);
    p.pos.set(o.x + c.vx * h, o.y + c.vy * h, o.z + c.vz * h);
    const { qx: x, qy: y, qz: z, qw: w } = c, a = c.wx * h * 0.5, b = c.wy * h * 0.5, d = c.wz * h * 0.5;
    p.quat.set(x + a * w + b * z - d * y, y + b * w + d * x - a * z, z + d * w + a * y - b * x, w - a * x - b * y - d * z).normalize();
    for (let i = 0; i < 4; i++) {
      const wh = c.wheels[i]!;
      p.travel[i] = wh.travel;
      p.spin[i] = wh.spin + wh.omega * h;
      p.spinRate[i] = wh.omega;
      p.steer[i] = i < 2 ? c.steerAngle : 0;
    }
    p.brake = c.input.brake > 0.04 || c.frozen ? 1 : 0;
    p.reverse = c.gear === 0 ? 1 : 0;
    p.heat = c.heat;
    p.dmg.set(this.damage.z);
    // Bent suspension leaves the wheel standing at an angle.
    [0, 2, 5, 7].forEach((z, i) => { p.bent[i] = smooth(0.5, 1, this.damage.z[z]!) * 0.12; });
    // Tyres off the road throw mud; rain slowly rinses it away.
    const off = c.wheels.filter((q) => q.ground && q.kind >= 2).length * sat(c.speed / 12);
    p.dirt = Math.min(1, Math.max(0.08, p.dirt + dt * (off * 0.035 - wet * 0.02)));
    p.commit();
  }
}
