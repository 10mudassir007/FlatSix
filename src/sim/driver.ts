import { clamp, damp, loopDelta, mod, noise2, sat, smooth } from '../core/math';
import type { Course } from '../world/course';
import { engineTorque, GEARS, MU, peakSlip, type CarSim, type Conditions } from './car';

const G = 9.81;

/** Fastest sensible speed at every point of the racing line, for given grip. */
export function speedProfile(c: Course, grip: number, pace: number): Float32Array {
  const t = c.t, n = t.n, v = new Float64Array(n), mu = 1.13 * grip * pace * (grip < 0.55 ? 0.94 : grip < 0.9 ? 0.97 : 1), swing = grip < 0.55 ? 0.34 : 0.05 + (1 - grip) * 0.5;
  for (let i = 0; i < n; i++) {
    const k = c.lineK[i]!;
    // Flicking from one bend to the next costs grip too, more so on loose ground where slides build slowly.
    const flick = Math.abs(c.lineK[(i + 6) % n]! - c.lineK[(i + n - 6) % n]!) / (12 * t.ds);
    let a = Math.abs(k), u = 30;
    for (let r = 0; r < 3; r++) { a = Math.abs(k) + flick * u * swing; u = Math.min(75, Math.sqrt((mu * G) / Math.max(a - mu * 0.00066, 1e-4))); }
    // Mistakes grow with speed, so fast bends keep a little in hand.
    const m = mu * (1 - 0.09 * smooth(34, 54, u));
    // Crests unload the tyres and dips press them down; banking leans the car into or out of the bend.
    const crest = (t.slope[(i + 4) % n]! - t.slope[(i + n - 4) % n]!) / (8 * t.ds), lean = -t.bank[i]! * Math.sign(k);
    // Grip grows with downforce, so solve v^2 (k - mu (crest + rho)) = g (mu + lean).
    v[i] = Math.min(82, Math.sqrt((G * (m + lean)) / Math.max(a - m * (crest + 0.00066), 1e-5)));
    if (crest < -0.0004) v[i] = Math.min(v[i]!, Math.sqrt((G * 0.75) / -crest));
  }
  const brake = 8.8 * Math.min(grip, 1) * (0.72 + 0.28 * pace);
  for (let r = 0; r < 2; r++)
    for (let i = n - 1; i >= 0; i--) {
      const j = (i + 1) % n, lat = Math.min(1, (v[j]! ** 2 * Math.abs(c.lineK[j]!)) / (mu * G * 1.05));
      // Tyres already busy cornering have less left for braking.
      v[i] = Math.min(v[i]!, Math.sqrt(v[j]! ** 2 + 2 * brake * Math.sqrt(Math.max(1 - lat * lat, 0.06)) * t.ds));
    }
  return Float32Array.from(v);
}

/** Computer driver: follows the racing line, brakes from a speed profile, looks for gaps. */
export class AiDriver {
  private bias = 0;
  private want = 0;
  private stuck = 0;
  private backing = 0;
  private hold = 0;
  private t = 0;
  pace = 1;

  constructor(readonly sim: CarSim, private profile: Float32Array, private seed: number) {}

  setProfile(p: Float32Array) {
    this.profile = p;
  }

  update(dt: number, env: Conditions, others: readonly CarSim[]) {
    const { sim } = this, c = env.course, t = c.t, L = t.length, q = sim.q, v = sim.speed, inp = sim.input;
    this.t += dt;
    if (sim.frozen) { inp.steer = 0; inp.brake = 1; inp.throttle = 0.25 + 0.5 * noise2(this.t * 1.7, this.seed); return; }

    // Unstick: back up for a moment, then carry on.
    if (this.backing > 0) {
      this.backing -= dt;
      const e = angleTo(sim, c, q.s + 14, 0);
      inp.steer = clamp(-e, -0.5, 0.5); inp.throttle = 0; inp.brake = 0.75; inp.handbrake = 0;
      return;
    }
    this.stuck = v < 1.2 ? this.stuck + dt : 0;
    if (this.stuck > 1.6) { this.backing = 1.3; this.stuck = 0; }

    // Look for traffic ahead and choose a lane around it.
    const line = t.at(c.line, q.s + 6 + v * 0.5), halfW = t.at(t.w, q.s) - 1.15;
    let gap = Infinity, closing = 0, near = 0, sideL = 9, sideR = 9, safe = Infinity, yieldTo = false;
    for (const o of others) {
      if (o === sim) continue;
      const ds = loopDelta(o.q.s, q.s, L), dd = o.q.d - q.d;
      if (Math.abs(ds) < 5.2) {
        if (v < 9) continue;
        // Alongside: leave room.
        if (dd > 0) sideR = Math.min(sideR, dd); else sideL = Math.min(sideL, -dd);
        if (ds > 0.4) yieldTo = true;
      } else if (ds > 0 && ds < 90 && Math.abs(dd) < 2.1) {
        // Never close faster than the brakes can undo.
        safe = Math.min(safe, Math.sqrt(Math.max(o.speed, 0) ** 2 + 2 * 7.5 * Math.min(env.grip, 1) * Math.max(ds - 5.6, 0)) + 0.4);
      }
      if (ds >= 5.2 && ds < 9 + Math.max(v - o.speed, 0) * 2.2 + v * 0.12 && Math.abs(o.q.d - (line + this.bias)) < 2.5 && ds < gap) {
        gap = ds; closing = v - o.speed; near = o.q.d;
      }
    }
    this.hold -= dt;
    if (gap < Infinity && closing > -1.5) {
      if (this.hold <= 0) {
        // Pass on whichever side has more road, preferring the inside of the next bend.
        const k = t.at(t.k, q.s + 45 + v), right = halfW - near + clamp(k * 220, -1.6, 1.6), left = halfW + near - clamp(k * 220, -1.6, 1.6);
        this.want = (right > left ? near + 2.6 : near - 2.6) - line;
        this.hold = 0.7;
      }
    } else if (this.hold <= 0) this.want = 0;
    if (sideR < 2.9) this.want = Math.min(this.want, this.bias - (2.9 - sideR));
    if (sideL < 2.9) this.want = Math.max(this.want, this.bias + (2.9 - sideL));
    this.bias = damp(this.bias, clamp(this.want, -halfW - line, halfW - line), 2.1, dt);

    const wander = (noise2(this.t * 0.23, this.seed) - 0.5) * 0.5;
    // Path tracking: the line's own curvature a moment ahead, plus a damped pull back onto it.
    const goal = (s: number) => clamp(t.at(c.line, s) + this.bias + wander, -halfW, halfW);
    // Off the line, and most of all along the edge of the road, the path bends more tightly than the line does.
    const H = 9, shifted = Math.abs(this.bias) > 0.25;
    const extra = (s: number) => {
      if (!shifted) return 0;
      const l = t.at(c.line, s), g = goal(s);
      return (goal(s + H) + goal(s - H) - 2 * g - t.at(c.line, s + H) - t.at(c.line, s - H) + 2 * l) / (H * H) + t.at(t.k, s) ** 2 * (g - l);
    };
    const tx = t.tx[q.i]!, tz = t.tz[q.i]!, vs = Math.max(sim.vx * tx + sim.vz * tz, 1), vd = -sim.vx * tz + sim.vz * tx;
    const s1 = q.s + v * 0.1, err = q.d - goal(q.s), drift = clamp(vd / vs - (goal(s1 + 3) - goal(s1 - 3)) / 6, -0.6, 0.6);
    // Slippery roads need a gentler pull: the car answers later, so a stiff one makes it fishtail.
    const om = 1.5 - 0.8 * clamp(1 - env.grip, 0, 0.6);
    const ahead = q.s + v * (0.2 + 0.24 * env.loose) + 1;
    // Rejoin at a shallow angle, shallower still from the grass, so the car doesn't shoot across the road.
    const slant = Math.abs(q.d) > t.at(t.w, q.s) + 0.5 ? 0.07 : 0.17;
    let want = -t.at(c.lineK, ahead) - extra(ahead) + (2 * 0.95 * om * v * (drift + clamp((om * err) / (1.9 * Math.max(v, 7)), -slant, slant))) / Math.max(v * v, 50);
    // At walking pace aim straight for a point on the road ahead instead.
    const Ld = 9, ang = angleTo(sim, c, q.s + Ld, goal(q.s + Ld));
    want += ((2 * Math.sin(ang)) / Ld - want) * (1 - smooth(5, 11, v));
    // Steer for the arc, corrected by how fast the car is really turning. The
    // correction adds lock when it runs wide and takes it off, or reverses it, in a slide.
    const Lx = sim.axis(0), vL = sim.vx * Lx[0] + sim.vz * Lx[2], beta = v > 5 ? Math.atan2(vL, v) : 0;
    const muG = MU * env.grip * G, lim = (muG * 1.08) / Math.max(v * v, 20), arc = clamp(want, -lim, lim);
    const flow = Math.atan2(vL + sim.wy * 1.39, Math.max(v, 4)), most = peakSlip(env.loose) * 1.1;
    let steer = Math.atan(arc * (2.45 + 0.0011 * v * v)) + 0.13 * smooth(5, 14, v) * (v * arc - sim.wy);
    // At speed the tyres need a moment to lean into a turn, so turn in early for the slip angle the arc will ask for.
    const lean = clamp(-(arc * v * v * peakSlip(env.loose)) / (muG * 1.5), -most, most);
    steer += 0.5 * smooth(30 - 8 * env.loose, 52 - 12 * env.loose, v) * clamp(beta - lean, -0.12, 0.12);
    if (v > 8) steer = clamp(steer, flow - most, flow + most);
    inp.steer = damp(inp.steer, clamp(steer, -0.55, 0.55), 18, dt);

    const n = t.n, at = (s: number) => this.profile[Math.floor(mod(s, L) / t.ds) % n]!;
    const mood = 1 + (noise2(this.t * 0.11, this.seed + 31) - 0.5) * 0.024;
    // Off the ideal line corners are tighter, so ease off a little.
    const off = 1 - 0.018 * Math.min(Math.abs(this.bias), 3);
    let vt = Math.min(at(q.s + v * 0.05), at(q.s + v * 0.2 + 2) + 1.2) * this.pace * mood * off;
    vt = Math.min(vt, safe);
    // Two into one won't go: whoever is behind lifts for the next bend.
    if (yieldTo && Math.abs(t.at(c.lineK, q.s + v * 0.9)) > 0.004) vt *= 0.955;
    if (shifted) {
      const mu = 1.06 * env.grip * this.pace, slow = 7.2 * Math.min(env.grip, 1);
      for (let r = 0; r < 6; r++) {
        const dist = 3 + v * r * 0.42, k = Math.abs(t.at(c.lineK, q.s + dist) + extra(q.s + dist));
        vt = Math.min(vt, Math.sqrt((G * mu) / Math.max(k - mu * 0.00066, 1e-4) + 2 * slow * dist));
      }
    }
    if (Math.abs(q.d) > t.at(t.w, q.s) + 0.4) vt = Math.min(vt, 26);
    const e = vt - v;
    // Rear tyres share their grip between turning and driving, so squeeze the throttle in bends.
    const used = Math.min(Math.abs(v * sim.wy) / muG, 1), spare = Math.sqrt(1 - used * used * 0.92);
    // A sliding nose needs weight on it: lift until the front bites again.
    const plough = 1 - 0.85 * smooth(0.86, 1.2, Math.max(sim.wheels[0]!.slip, sim.wheels[1]!.slip));
    const push = (engineTorque(sim.rpm) * Math.abs(GEARS[sim.gear]!) * 0.9) / 0.35, hold = muG * 1440 * 0.6 * spare;
    inp.throttle = e > 0 ? Math.min(sat(0.35 + e * 0.45), sat((hold * 0.95) / push)) * (v > 9 ? plough : 1) * (1 - smooth(0.12, 0.32, Math.abs(beta)) * 0.8) : 0;
    inp.brake = e < -0.6 ? sat((-e - 0.6) * 0.3) : 0;
    inp.handbrake = 0;
  }
}

/** Angle from the nose of the car to a point on the track, left positive. */
function angleTo(sim: CarSim, c: Course, s: number, d: number) {
  const p = c.t.point(s, d), F = sim.axis(2), dx = p.x - sim.px, dz = p.z - sim.pz;
  const fwd = dx * F[0] + dz * F[2], left = dx * F[2] - dz * F[0];
  return Math.atan2(left, fwd);
}

/**
 * Turns a stick or key position into a wheel angle. Full lock asks for exactly
 * as much slip as the tyres can use at that speed, and the wheels lean towards
 * the direction of travel, so letting go of the keys gathers up a slide.
 */
export class HumanSteering {
  private pos = 0;
  angle = 0;
  /** 0..1 how much the wheel follows the road by itself */
  follow = 0;

  reset() {
    this.pos = this.angle = 0;
  }

  /** @param assist 0 raw .. 1 strong counter-steer help */
  update(dt: number, sim: CarSim, want: number, analog: boolean, assist: number, env: Conditions) {
    const v = Math.max(sim.speed, 0);
    if (analog) this.pos = damp(this.pos, want, 26, dt);
    else {
      const back = want === 0 || Math.sign(want) !== Math.sign(this.pos);
      const rate = back ? 10 : 6.4 - 2.6 * smooth(12, 60, v);
      this.pos += clamp(want - this.pos, -rate * dt, rate * dt);
    }
    const L = sim.axis(0), beta = v > 3 ? Math.atan2(sim.vx * L[0] + sim.vy * L[1] + sim.vz * L[2], v) : 0;
    const most = peakSlip(env.loose) * 1.04 + (1.39 * MU * env.grip * G) / Math.max(v * v, 60);
    const lead = this.follow && !sim.frozen ? this.bend(sim, env, v, beta) : 0;
    const free = clamp(this.pos * 0.56 + lead, -0.6, 0.6), fast = clamp(clamp(this.pos * most + lead, -most, most) + beta * (0.45 + 0.45 * assist), -0.62, 0.62);
    this.angle = free + (fast - free) * smooth(6, 15, v);
    return this.angle;
  }

  /** Wheel angle that keeps the car on its way round the bend, for the driver to add to. */
  private bend(sim: CarSim, env: Conditions, v: number, beta: number) {
    const c = env.course, t = c.t, q = sim.q, F = sim.axis(2), w = t.at(t.w, q.s), tx = t.tx[q.i]!, tz = t.tz[q.i]!;
    // Only for a car on the road and pointing roughly along it.
    const along = F[0] * tx + F[2] * tz, on = smooth(0.75, 0.94, along) * (1 - smooth(w + 0.5, w + 3, Math.abs(q.d))) * smooth(5, 12, v);
    if (on <= 0) return 0;
    const s = q.s + v * (0.16 + 0.12 * env.loose) + 1, k = t.at(t.k, s) * 0.6 + t.at(c.lineK, s) * 0.4;
    // Straighten up with the road, and lean away from its edge.
    const vd = -sim.vx * tz + sim.vz * tx, edge = Math.max(Math.abs(q.d) - (w - 2.2), 0) * Math.sign(q.d);
    const steady = (1.5 * v * clamp(vd / Math.max(v, 5), -0.3, 0.3) + 0.8 * edge) / Math.max(v * v, 80);
    const lim = (MU * env.grip * G) / Math.max(v * v, 60), arc = clamp(-k / Math.max(1 - k * q.d, 0.5) - steady, -lim, lim);
    // The wheels already lean towards the direction of travel, so leave out the slip that a steady turn has anyway.
    const angle = Math.atan(arc * (2.45 + 0.0011 * v * v)) - beta * 0.3 * Math.min(1, Math.abs(arc) / lim);
    // A firm hand on the wheel always wins.
    return angle * this.follow * on * (1 - 0.55 * Math.max(-this.pos * Math.sign(arc), 0));
  }
}

/** How much the car helps: extra grip, following bends, slowing for corners. */
export const HELP = [
  { name: 'Off', grip: 1, follow: 0, brake: 0, pace: 1 },
  { name: 'Some', grip: 1.15, follow: 0.72, brake: 0.85, pace: 0.96 },
  { name: 'Full', grip: 1.25, follow: 1, brake: 1, pace: 0.91 },
] as const;

/** Slows the car for the bend ahead when the driver has not. Changes the pedals in place. */
export function slowForBend(sim: CarSim, env: Conditions, profile: Float32Array, level: number) {
  const h = HELP[level]!, v = sim.speed, q = sim.q, t = env.course.t;
  if (!h.brake || v < 12 || sim.gear === 0 || Math.abs(q.d) > t.at(t.w, q.s) + 2.5) return 0;
  const F = sim.axis(2);
  if (F[0] * t.tx[q.i]! + F[2] * t.tz[q.i]! < 0.7) return 0;
  const at = (s: number) => profile[Math.floor(mod(s, t.length) / t.ds) % t.n]!;
  // Away from the racing line the same bend is tighter.
  const wide = 1 - 0.012 * Math.min(Math.abs(q.d - t.at(env.course.line, q.s)), 6);
  const over = v - Math.min(at(q.s + v * 0.12), at(q.s + v * 0.3)) * h.pace * wide;
  if (over <= 0) return 0;
  sim.input.throttle *= 1 - sat(over / 2.2) * (0.4 + 0.6 * h.brake);
  const b = sat((over - 0.8) * 0.24) * h.brake;
  sim.input.brake = Math.max(sim.input.brake, b);
  return b;
}
