import { clamp, damp, sat, smooth } from '../core/math';
import { Surf, type Course, type SurfaceHit } from '../world/course';
import type { TrackQuery } from '../world/track';

export interface CarInput {
  /** angle of the front wheels in radians, left positive */
  steer: number;
  throttle: number;
  brake: number;
  handbrake: number;
}

export interface Assists {
  abs: boolean;
  traction: boolean;
  /** 0 off .. 1 strong yaw correction */
  stability: number;
  autoShift: boolean;
}

/** Track conditions that change how tyres behave. */
export interface Conditions {
  course: Course;
  /** dry road is 1 */
  grip: number;
  offGrip: number;
  /** 0 firm .. 1 loose snow: slip peaks later and falls away less */
  loose: number;
  /** extra slip at a point, 0..1, for puddles and ice */
  slick?(x: number, z: number): number;
}

const G = 9.81;
/** Wheel hubs in model space, FL FR RL RR; x left, y up, z forward. */
const HUB = [[0.78, 0.335, 1.33], [-0.78, 0.335, 1.33], [0.805, 0.35, -1.12], [-0.805, 0.35, -1.12]] as const;
const RAD = [0.335, 0.335, 0.35, 0.35];
export const CAR = {
  mass: 1440, cgY: 0.44, cgZ: -0.06, base: 2.45,
  /** pitch, yaw, roll */
  inertia: [1950, 2050, 520] as const,
  halfW: 0.94, front: 2.2, rear: -2.2,
};
/** Total reduction in each gear; index 0 is reverse. */
export const GEARS = [-13.2, 14.6, 9.7, 7.15, 5.6, 4.58, 3.82];
export const RPM_IDLE = 950, RPM_SHIFT = 8450, RPM_MAX = 8800;
const TORQUE: [number, number][] = [[0, 230], [1000, 285], [2000, 345], [3000, 385], [4000, 425], [5000, 458], [6000, 478], [7000, 474], [8000, 452], [8500, 430], [8800, 400], [9200, 0]];
export const engineTorque = (rpm: number) => {
  for (let i = 1; i < TORQUE.length; i++)
    if (rpm < TORQUE[i]![0]) { const [a, b] = [TORQUE[i - 1]!, TORQUE[i]!]; return a[1] + ((b[1] - a[1]) * (rpm - a[0])) / (b[0] - a[0]); }
  return 0;
};

const FRONT_SHARE = (CAR.cgZ - HUB[2][2]) / CAR.base;
const STATIC = [0, 0, 1, 1].map((r) => (CAR.mass * G * (r ? 1 - FRONT_SHARE : FRONT_SHARE)) / 2);
const SPRING = [61000, 61000, 84000, 84000], DAMP_B = [4300, 4300, 5400, 5400], DAMP_R = [5600, 5600, 6900, 6900];
const ARB = [31000, 15000];
export const MU = 1.39;
/** Slip angle at which the front tyres grip hardest. */
export const peakSlip = (loose: number) => 0.128 + 0.06 * loose;
/** Tyre force shape: 1 at normalised slip 1, easing down to `tail`. */
const shape = (s: number, tail: number) => (s < 1 ? s * (1.5 - 0.5 * s * s) : tail + (1 - tail) / (1 + ((s - 1) * (s - 1)) / 5));

/** How much of a bump gets past the tyre's own springiness, by how fast it arrives (rad/s). */
const swallow = (w: number) => 70 / Math.sqrt(4900 + w * w);

export class WheelState {
  /** hub movement relative to the body, up positive */
  travel = 0;
  spin = 0;
  omega = 0;
  load = 0;
  slip = 0;
  slipLong = 0;
  slipLat = 0;
  kind: Surf = Surf.Road;
  ground = true;
  x = 0;
  y = 0;
  z = 0;
  nx = 0;
  ny = 1;
  nz = 0;
}

/** Rigid body on four sprung wheels with a slip-based tyre model. */
export class CarSim {
  // centre of gravity
  px = 0; py = 0; pz = 0;
  vx = 0; vy = 0; vz = 0;
  qx = 0; qy = 0; qz = 0; qw = 1;
  wx = 0; wy = 0; wz = 0;
  readonly wheels = [0, 1, 2, 3].map(() => new WheelState());
  readonly input: CarInput = { steer: 0, throttle: 0, brake: 0, handbrake: 0 };
  assists: Assists = { abs: true, traction: true, stability: 0.5, autoShift: true };
  gear = 1;
  rpm = RPM_IDLE;
  /** seconds left in the current gear change */
  shifting = 0;
  steerAngle = 0;
  throttleOut = 0;
  /** forward speed, m/s */
  speed = 0;
  /** nearest point on the lap */
  readonly q: TrackQuery = { i: -1, s: 0, d: 0, dist: 0 };
  /** strongest impact this step, m/s, with its position */
  hit = 0;
  hitX = 0;
  hitZ = 0;
  scrape = 0;
  /** what was hit in the strongest impact: -2 a car, -1 a barrier, otherwise a kind of post */
  hitKind = -1;
  /** called for every solid contact with its closing speed in m/s, before damage from the next one */
  onHit: ((v: number, x: number, z: number, nx: number, nz: number, kind: number) => void) | null = null;
  heat = 0;
  accX = 0;
  accZ = 0;
  /** scales engine torque, for difficulty and catch-up */
  power = 1;
  gripScale = 1;
  /** what crash damage leaves of the engine's power, and how far bent steering pulls to one side (radians, left positive) */
  wear = 1;
  pull = 0;
  frozen = false;
  private wantUp = 0;
  private surf: SurfaceHit = { y: 0, nx: 0, ny: 1, nz: 0, kind: Surf.Road, bump: 0 };
  private wq: TrackQuery[] = [0, 1, 2, 3, 4].map(() => ({ i: -1, s: 0, d: 0, dist: 0 }));
  private comp = [0, 0, 0, 0];

  /** Puts the car on the road at (s, d), facing along the lap. */
  place(c: Course, s: number, d: number, speed = 0) {
    const w = c.world(s, d, { x: 0, y: 0, z: 0 }), n = c.normal(s, d, { x: 0, y: 1, z: 0 }), h = c.t.heading(s);
    this.pose(w.x, w.y, w.z, h, n, speed);
    c.t.query(w.x, w.z, -1, this.q);
    for (const q of this.wq) q.i = this.q.i;
  }

  pose(x: number, y: number, z: number, heading: number, n: { x: number; y: number; z: number }, speed = 0) {
    // Heading about y, then tilt onto the ground normal.
    const hy = Math.sin(heading / 2), hw = Math.cos(heading / 2);
    const l = Math.sqrt((1 + n.y) * 2), ax = n.z / l, az = -n.x / l, aw = l / 2;
    this.qx = ax * hw - az * hy; this.qy = aw * hy; this.qz = az * hw + ax * hy; this.qw = aw * hw;
    this.normalise();
    const F = this.axis(2), U = this.axis(1);
    this.px = x + U[0] * CAR.cgY + F[0] * CAR.cgZ; this.py = y + U[1] * CAR.cgY + F[1] * CAR.cgZ; this.pz = z + U[2] * CAR.cgY + F[2] * CAR.cgZ;
    this.vx = F[0] * speed; this.vy = F[1] * speed; this.vz = F[2] * speed;
    this.wx = this.wy = this.wz = 0;
    this.speed = speed;
    this.wheels.forEach((w, i) => { w.omega = speed / RAD[i]!; w.travel = 0; this.comp[i] = 0; });
    this.gear = 1;
    if (speed > 1) while (this.gear < 6 && this.coupledRpm(this.gear, speed) > 7000) this.gear++;
    this.rpm = Math.max(RPM_IDLE, this.coupledRpm(this.gear, speed));
    this.shifting = 0; this.steerAngle = 0; this.throttleOut = 0; this.hit = 0; this.scrape = 0;
  }

  private coupledRpm(gear: number, speed: number) {
    return (Math.abs(speed / RAD[2]! * GEARS[gear]!) * 60) / (2 * Math.PI);
  }

  /** Body axis in world space: 0 left, 1 up, 2 forward. */
  axis(k: 0 | 1 | 2): [number, number, number] {
    const { qx: x, qy: y, qz: z, qw: w } = this;
    if (k === 0) return [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)];
    if (k === 1) return [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
    return [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
  }

  /** Position of the model origin (on the ground between the wheels). */
  origin(out: { x: number; y: number; z: number }) {
    const U = this.axis(1), F = this.axis(2);
    out.x = this.px - U[0] * CAR.cgY - F[0] * CAR.cgZ;
    out.y = this.py - U[1] * CAR.cgY - F[1] * CAR.cgZ;
    out.z = this.pz - U[2] * CAR.cgY - F[2] * CAR.cgZ;
    return out;
  }
  get heading() {
    const F = this.axis(2);
    return Math.atan2(F[0], F[2]);
  }
  private normalise() {
    const l = Math.hypot(this.qx, this.qy, this.qz, this.qw) || 1;
    this.qx /= l; this.qy /= l; this.qz /= l; this.qw /= l;
  }

  shift(dir: 1 | -1) {
    const g = clamp(this.gear + dir, 0, 6);
    if (g === this.gear || this.shifting > 0) return;
    if (g === 0 && this.speed > 2.5) return;
    if (g > 0 && dir < 0 && this.coupledRpm(g, this.speed) > RPM_MAX + 150) return;
    this.gear = g;
    this.shifting = dir > 0 ? 0.075 : 0.1;
  }

  private autoShift(dt: number) {
    const { throttle, brake } = this.input, g = this.gear;
    // Reverse: hold the brake once stopped.
    if (g > 0 && this.speed < 1.2 && brake > 0.3 && throttle < 0.05) {
      this.wantUp += dt;
      if (this.wantUp > 0.18) { this.gear = 0; this.wantUp = 0; }
      return;
    }
    if (g === 0) {
      if (throttle > 0.05 && this.speed > -1.5) this.gear = 1;
      return;
    }
    this.wantUp = 0;
    if (this.shifting > 0) return;
    const slipping = Math.max(this.wheels[2]!.slipLong, this.wheels[3]!.slipLong) > 0.35;
    const up = RPM_SHIFT - (1 - this.throttleOut) * 2600;
    if (g < 6 && this.rpm > up && !slipping) this.shift(1);
    else if (g > 1) {
      const lower = this.coupledRpm(g - 1, this.speed);
      if (lower < (brake > 0.2 ? 7900 : 5200 + throttle * 1500)) this.shift(-1);
    }
  }

  step(dt: number, env: Conditions) {
    const inp = this.input, c = env.course;
    const L = this.axis(0), U = this.axis(1), F = this.axis(2);
    const m = CAR.mass;
    this.hit *= Math.exp(-dt * 30);
    this.scrape *= Math.exp(-dt * 14);
    c.t.query(this.px, this.pz, this.q.i, this.q);
    const vF = (this.speed = this.vx * F[0] + this.vy * F[1] + this.vz * F[2]);
    const vL = this.vx * L[0] + this.vy * L[1] + this.vz * L[2];
    if (this.assists.autoShift) this.autoShift(dt);
    this.shifting = Math.max(0, this.shifting - dt);

    let fx = 0, fy = -m * G, fz = 0, tx = 0, ty = 0, tz = 0;
    // Air: drag along the velocity, downforce into the road.
    const v2 = this.vx * this.vx + this.vy * this.vy + this.vz * this.vz, v = Math.sqrt(v2);
    fx -= 0.43 * v * this.vx; fy -= 0.43 * v * this.vy; fz -= 0.43 * v * this.vz;
    const down = 0.95 * vF * vF, dF = down * 0.44, dR = down * 0.56;

    // Reversing swaps the pedals.
    const rev = this.gear === 0;
    const auto = this.assists.autoShift;
    let thr = rev && auto ? inp.brake : inp.throttle, brk = rev && auto ? inp.throttle : inp.brake;
    if (this.frozen) { brk = 1; }

    this.steerAngle = inp.steer + this.pull * sat(this.speed / 6);
    const peakA = peakSlip(env.loose), peakK = 0.105 + 0.11 * env.loose;

    // Suspension first: loads decide how much each tyre can do.
    const comp = this.comp, vel = [0, 0, 0, 0], rel: number[][] = [];
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i]!, h = HUB[i]!, hx = h[0], hy = h[1] - CAR.cgY, hz = h[2] - CAR.cgZ;
      const rx = L[0] * hx + U[0] * hy + F[0] * hz, ry = L[1] * hx + U[1] * hy + F[1] * hz, rz = L[2] * hx + U[2] * hy + F[2] * hz;
      const X = this.px + rx, Y = this.py + ry, Z = this.pz + rz;
      const q = c.t.query(X, Z, this.wq[i]!.i < 0 ? this.q.i : this.wq[i]!.i, this.wq[i]!);
      const g = c.surface(q, this.surf);
      // A little texture so the body never rides perfectly still.
      const bump = g.bump * sat(v / 5) * (Math.sin(q.s * 1.7 + i * 2.1) * swallow(1.7 * v) + Math.sin(q.s * 4.3 + q.d * 3.1) * 0.6 * swallow(4.3 * v) + Math.sin(q.s * 10.5 + i) * 0.45 * swallow(10.5 * v));
      const gap = (Y - (g.y + bump)) * g.ny;
      let x = RAD[i]! - gap / Math.max(U[1], 0.4);
      w.kind = g.kind; w.nx = g.nx; w.ny = g.ny; w.nz = g.nz;
      w.x = X; w.y = g.y; w.z = Z;
      w.ground = x > -0.095;
      x = clamp(x, -0.095, 0.16);
      vel[i] = clamp((x - comp[i]!) / dt, -4, 4);
      comp[i] = x;
      w.travel = damp(w.travel, clamp(x, -0.09, 0.07), 60, dt);
      // Contact point relative to the centre of gravity, raised to a roll centre for lateral force.
      rel.push([rx - g.nx * (RAD[i]! - x), ry - g.ny * (RAD[i]! - x), rz - g.nz * (RAD[i]! - x)]);
    }
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i]!;
      if (!w.ground) { w.load = 0; continue; }
      const x = comp[i]!, roll = (x - comp[i ^ 1]!) * ARB[i >> 1]!;
      // Digressive dampers: firm against body movement, soft against sharp bumps.
      const vd = vel[i]!, damper = ((vd > 0 ? DAMP_B[i]! : DAMP_R[i]!) * vd) / (1 + Math.abs(vd) / 0.55);
      let N = STATIC[i]! + SPRING[i]! * x + damper + roll + (i < 2 ? dF : dR) * 0.5;
      if (x > 0.075) N += (x - 0.075) * 260000 + Math.max(vd, 0) * 2500;
      w.load = clamp(N, 0, m * G * 2.6);
    }

    // Engine and gearbox.
    const ratio = GEARS[this.gear]!, drv = (this.wheels[2]!.omega + this.wheels[3]!.omega) / 2;
    let thrOut = thr;
    if (this.assists.traction && !rev) {
      // Judge by total slip once the tyre is driving, so power never pushes the tail out mid-corner.
      let k = 0;
      for (const w of [this.wheels[2]!, this.wheels[3]!]) k = Math.max(k, w.slipLong / peakK, w.slipLong > peakK * 0.25 ? w.slip * 0.95 : 0);
      thrOut *= 1 - smooth(1.02, 2.3, k) * 0.93;
    }
    if (this.frozen) thrOut = thr;
    this.throttleOut = damp(this.throttleOut, thrOut, 28, dt);
    const coupled = (drv * ratio * 60) / (2 * Math.PI);
    let clutch = this.shifting > 0 || this.frozen ? 0 : 1, target: number;
    if (clutch === 0) target = this.frozen ? RPM_IDLE + this.throttleOut * 6200 : Math.max(coupled, RPM_IDLE);
    else {
      // Slip the clutch when pulling away, so the engine never bogs down.
      const launch = RPM_IDLE + this.throttleOut * 4200;
      target = Math.max(coupled, RPM_IDLE, Math.abs(this.gear) <= 1 ? launch : 0);
      if (coupled < target) clutch = 0.92;
    }
    this.rpm = clamp(damp(this.rpm, target, this.frozen ? 6 : this.shifting > 0 ? 22 : 45, dt), 600, RPM_MAX + 80);
    const cut = this.rpm > RPM_MAX ? 0 : 1;
    let torque = engineTorque(this.rpm) * this.throttleOut * cut * this.power * this.wear;
    torque -= (1 - this.throttleOut) * (18 + this.rpm * 0.0105) * (coupled > RPM_IDLE * 1.05 ? 1 : 0);
    const axle = torque * ratio * 0.9 * clutch;

    // Limited-slip differential.
    const dw = this.wheels[2]!.omega - this.wheels[3]!.omega;
    const lock = clamp(dw * 160, -1, 1) * Math.min(Math.abs(dw) * 90, 130 + Math.abs(axle) * 0.42);

    // The road stays dry in a tunnel.
    const steer = this.steerAngle, dry = env.course.inCave[this.q.i] === 1;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i]!, r = rel[i]!, R = RAD[i]!, rear = i > 1;
      // Ackermann: the inner front wheel turns a little further.
      const st = rear ? 0 : steer * (1 + (i === 0 ? 1 : -1) * steer * 0.14);
      const cs = Math.cos(st), sn = Math.sin(st);
      let dx = F[0] * cs + L[0] * sn, dy = F[1] * cs + L[1] * sn, dz = F[2] * cs + L[2] * sn;
      const dn = dx * w.nx + dy * w.ny + dz * w.nz;
      dx -= dn * w.nx; dy -= dn * w.ny; dz -= dn * w.nz;
      const dl = Math.hypot(dx, dy, dz) || 1;
      dx /= dl; dy /= dl; dz /= dl;
      // side = normal x forward, pointing left
      const sx = w.ny * dz - w.nz * dy, sy = w.nz * dx - w.nx * dz, sz = w.nx * dy - w.ny * dx;
      const cvx = this.vx + this.wy * r[2]! - this.wz * r[1]!, cvy = this.vy + this.wz * r[0]! - this.wx * r[2]!, cvz = this.vz + this.wx * r[1]! - this.wy * r[0]!;
      const vlong = cvx * dx + cvy * dy + cvz * dz, vlat = cvx * sx + cvy * sy + cvz * sz;

      let mu = MU * this.gripScale * (rear ? 1 : 1.05), drag = 0.011, tail = 0.8;
      switch (w.kind) {
        case Surf.Road: case Surf.Paved: mu *= dry ? Math.max(env.grip, 0.98) : env.grip; break;
        case Surf.Kerb: mu *= env.grip * (env.grip < 0.95 ? 0.82 : 0.96); break;
        case Surf.Grass: mu *= 0.6 * env.offGrip; drag = 0.05; tail = 0.9; break;
        case Surf.Gravel: mu *= 0.62 * env.offGrip; drag = 0.24; tail = 0.95; break;
      }
      if (env.slick && !dry && w.kind !== Surf.Gravel) mu *= 1 - env.slick(w.x, w.z);
      if (!dry) tail += (0.95 - tail) * env.loose * 0.8;
      const N = w.load, cap = mu * N * (1 - 0.07 * (N / STATIC[i]! - 1));

      // Braking and drive torque on this wheel.
      let brake = brk * (rear ? 2150 : 3550) * (rev ? 0.5 : 1);
      if (this.assists.abs && Math.abs(vlong) > 3) brake *= 1 - smooth(peakK * 0.95, peakK * 2.2, -w.slipLong * Math.sign(vlong)) * 0.9;
      if (rear) brake += inp.handbrake * 3600;
      const drive = rear ? axle * 0.5 + (i === 2 ? -lock : lock) : 0;

      const ref = Math.max(Math.abs(vlong), 2.6);
      const force = (om: number) => {
        const k = (om * R - vlong) / ref, a = -vlat / (ref + 0.3);
        const nx = k / peakK, ny = a / peakA, s = Math.hypot(nx, ny);
        if (s < 1e-6) return [0, 0, s] as const;
        const f = (cap * shape(s, tail)) / s;
        return [nx * f, ny * f, s] as const;
      };
      const I = rear ? 1.5 + (clutch ? 0.13 * ratio * ratio * 0.5 : 0) : 1.25;
      const [f0] = force(w.omega), [f1] = force(w.omega + 0.5);
      const J = Math.max((f1 - f0) / 0.5, 0) * R;
      let om = w.omega + ((dt / I) * (drive - R * f0)) / (1 + (dt / I) * J);
      // Brakes can stop the wheel but never drive it backwards.
      const bmax = ((dt / I) * brake) / (1 + (dt / I) * J);
      om = Math.abs(om) <= bmax ? 0 : om - Math.sign(om) * bmax;
      w.omega = om;
      let [fl, fs, sl] = force(om);
      // Near standstill a slip model chatters; cap forces at what would just stop the tyre.
      const stop = ((m * 0.25) / dt) * 0.6;
      if (Math.abs(vlat) < 2) fs = clamp(fs, -Math.abs(vlat) * stop - 40, Math.abs(vlat) * stop + 40);
      if (om === 0 && Math.abs(vlong) < 1.2) fl = clamp(fl, -Math.abs(vlong) * stop, Math.abs(vlong) * stop);
      fl -= Math.sign(vlong) * Math.min(Math.abs(vlong) * 300, N * drag * (1 + (w.kind === Surf.Gravel ? sat(v / 22) : 0)));
      w.slipLong = (om * R - vlong) / ref;
      w.slipLat = vlat;
      w.slip = N > 200 ? sl : 0;
      w.spin += om * dt;
      if (w.spin > 1e4) w.spin -= 1e4 - (1e4 % (Math.PI * 2));

      const Fx = dx * fl + sx * fs + w.nx * N, Fy = dy * fl + sy * fs + w.ny * N, Fz = dz * fl + sz * fs + w.nz * N;
      fx += Fx; fy += Fy; fz += Fz;
      // In-plane forces act at the roll centre, a little above the road, which calms body roll.
      const lift = 0.16;
      const px = dx * fl + sx * fs, py = dy * fl + sy * fs, pz = dz * fl + sz * fs;
      const ax = r[0]! + w.nx * lift, ay = r[1]! + w.ny * lift, az = r[2]! + w.nz * lift;
      tx += ay * pz - az * py; ty += az * px - ax * pz; tz += ax * py - ay * px;
      tx += r[1]! * w.nz * N - r[2]! * w.ny * N; ty += r[2]! * w.nx * N - r[0]! * w.nz * N; tz += r[0]! * w.ny * N - r[1]! * w.nx * N;
    }

    // Stability control trims yaw that the driver did not ask for.
    if (this.assists.stability > 0 && vF > 7) {
      const max = (MU * env.grip * G * 0.92) / vF;
      const want = clamp((vF * Math.tan(steer)) / (CAR.base * (1 + vF * vF * 0.0011)), -max, max);
      const yaw = this.wx * U[0] + this.wy * U[1] + this.wz * U[2], beta = Math.atan2(vL, Math.abs(vF));
      const err = yaw - want, over = err * Math.sign(yaw) > 0 ? smooth(0.05, 0.2, Math.abs(beta) + Math.abs(err) * 0.12) : 0;
      const M = clamp(-err * 3.2 * over * this.assists.stability, -3, 3) * CAR.inertia[1];
      tx += U[0] * M; ty += U[1] * M; tz += U[2] * M;
      if (over > 0.4) { const b = over * this.assists.stability * m * 1.1; fx -= F[0] * b; fz -= F[2] * b; }
    }

    // Integrate.
    const ox = this.vx, oz = this.vz;
    this.vx += (fx / m) * dt; this.vy += (fy / m) * dt; this.vz += (fz / m) * dt;
    this.accX = damp(this.accX, (this.vx - ox) / dt, 20, dt); this.accZ = damp(this.accZ, (this.vz - oz) / dt, 20, dt);
    const [Ip, Iy, Ir] = CAR.inertia;
    const aL = (tx * L[0] + ty * L[1] + tz * L[2]) / Ip, aU = (tx * U[0] + ty * U[1] + tz * U[2]) / Iy, aF = (tx * F[0] + ty * F[1] + tz * F[2]) / Ir;
    this.wx += (L[0] * aL + U[0] * aU + F[0] * aF) * dt; this.wy += (L[1] * aL + U[1] * aU + F[1] * aF) * dt; this.wz += (L[2] * aL + U[2] * aU + F[2] * aF) * dt;
    const dampW = Math.exp(-dt * 0.35);
    this.wx *= dampW; this.wy *= dampW; this.wz *= dampW;

    // Settle completely when parked.
    if (v < 0.25 && thr < 0.05 && !rev) {
      const k = Math.exp(-dt * 12);
      this.vx *= k; this.vz *= k; this.wy *= k;
    }
    if (this.frozen) { this.vx = this.vz = 0; this.wy = 0; }
    this.px += this.vx * dt; this.py += this.vy * dt; this.pz += this.vz * dt;
    const hx = this.wx * dt * 0.5, hy = this.wy * dt * 0.5, hz = this.wz * dt * 0.5;
    const { qx, qy, qz, qw } = this;
    this.qx += hx * qw + hy * qz - hz * qy; this.qy += hy * qw + hz * qx - hx * qz;
    this.qz += hz * qw + hx * qy - hy * qx; this.qw += -hx * qx - hy * qy - hz * qz;
    this.normalise();

    this.collideWalls(c);
    this.collidePosts(c);
    this.keepUpright(c);
    this.heat = clamp(this.heat + (brk * Math.abs(vF) * 0.0065 - this.heat * 0.28) * dt, 0, 1);
  }

  /** Applies a horizontal impulse at a point, changing speed and yaw. */
  impulse(jx: number, jz: number, atX: number, atZ: number) {
    this.vx += jx / CAR.mass; this.vz += jz / CAR.mass;
    this.wy += ((atZ - this.pz) * jx - (atX - this.px) * jz) / CAR.inertia[1];
  }

  /** Resistance of the car to an impulse along (nx, nz) at a point. */
  invMass(nx: number, nz: number, atX: number, atZ: number) {
    const r = (atZ - this.pz) * nx - (atX - this.px) * nz;
    return 1 / CAR.mass + (r * r) / CAR.inertia[1];
  }

  private collideWalls(c: Course) {
    const L = this.axis(0), F = this.axis(2), q = this.wq[4]!;
    const mid = c.t;
    if (Math.abs(this.q.d) + 3 < Math.min(c.wall[0][this.q.i]!, c.wall[1][this.q.i]!)) return;
    for (let k = 0; k < 4; k++) {
      const lx = (k & 1 ? -1 : 1) * CAR.halfW, lz = (k & 2 ? CAR.rear : CAR.front) * 0.97;
      const X = this.px + L[0] * lx + F[0] * lz, Z = this.pz + L[2] * lx + F[2] * lz;
      mid.query(X, Z, this.q.i, q);
      const side = q.d < 0 ? 0 : 1, over = Math.abs(q.d) - c.wallAt(q.s, side);
      if (over <= 0) continue;
      // Normal points back towards the road, following the angle of the barrier.
      const sg = side ? -1 : 1, i = q.i, n = mid.n;
      const slope = (c.wall[side][(i + 1) % n]! - c.wall[side][(i + n - 1) % n]!) / (2 * mid.ds);
      let nx = -mid.tz[i]! * sg + mid.tx[i]! * slope, nz = mid.tx[i]! * sg + mid.tz[i]! * slope;
      const nl = Math.hypot(nx, nz);
      nx /= nl; nz /= nl;
      this.px += nx * over; this.pz += nz * over;
      const rx = X - this.px, rz = Z - this.pz;
      const cvx = this.vx + this.wy * rz, cvz = this.vz - this.wy * rx, vn = cvx * nx + cvz * nz;
      if (vn >= 0) continue;
      const j = (-(1 + (vn < -6 ? 0.22 : 0.05)) * vn) / this.invMass(nx, nz, X, Z);
      this.impulse(nx * j, nz * j, X, Z);
      const tx = -nz, tz = nx, vt = cvx * tx + cvz * tz;
      const jt = clamp(-vt / this.invMass(tx, tz, X, Z), -0.24 * j, 0.24 * j);
      this.impulse(tx * jt, tz * jt, X, Z);
      this.struck(-vn, X, Z, nx, nz, -1);
      this.scrape = Math.max(this.scrape, sat(Math.abs(vt) / 30));
    }
  }

  /** Records an impact; (nx, nz) points into the car. */
  struck(v: number, x: number, z: number, nx: number, nz: number, kind: number) {
    if (v > this.hit) { this.hit = v; this.hitX = x; this.hitZ = z; this.hitKind = kind; }
    this.onHit?.(v, x, z, nx, nz, kind);
  }

  /** Tree trunks, poles and parked cars: round posts that never move. */
  private collidePosts(c: Course) {
    if (!c.posts.length) return;
    const L = this.axis(0), F = this.axis(2), ll = Math.hypot(L[0], L[2]) || 1, fl = Math.hypot(F[0], F[2]) || 1;
    const lx = L[0] / ll, lz = L[2] / ll, fx = F[0] / fl, fz = F[2] / fl;
    c.near(this.px, this.pz, (p) => {
      const dx = p.x - this.px, dz = p.z - this.pz;
      if (dx * dx + dz * dz > 14 || Math.abs(p.y - this.py) > 3) return;
      // Nearest point of the car's outline to the middle of the trunk.
      const u = dx * lx + dz * lz, v = dx * fx + dz * fz, W = CAR.halfW, a = clamp(u, -W, W), b = clamp(v, CAR.rear, CAR.front);
      let ox = u - a, oz = v - b, l = Math.hypot(ox, oz), over = p.r - l;
      if (over <= 0) return;
      if (l < 1e-4) {
        // The middle is already inside: leave by the shortest way.
        const sx = W - Math.abs(u), sz = Math.min(CAR.front - v, v - CAR.rear);
        if (sx < sz) { ox = Math.sign(u) || 1; oz = 0; over = p.r + sx; } else { ox = 0; oz = v > 0 ? 1 : -1; over = p.r + sz; }
        l = 1;
      }
      ox /= l; oz /= l;
      const nx = -(lx * ox + fx * oz), nz = -(lz * ox + fz * oz), X = this.px + lx * a + fx * b, Z = this.pz + lz * a + fz * b;
      this.px += nx * over; this.pz += nz * over;
      const rx = X - this.px, rz = Z - this.pz, cvx = this.vx + this.wy * rz, cvz = this.vz - this.wy * rx, vn = cvx * nx + cvz * nz;
      if (vn >= 0) return;
      // Bodywork soaks up a hard hit, so the car barely bounces.
      const j = (-(1 + (vn < -5 ? 0.12 : 0.04)) * vn) / this.invMass(nx, nz, X, Z), tx = -nz, tz = nx, vt = cvx * tx + cvz * tz;
      this.impulse(nx * j, nz * j, X, Z);
      const jt = clamp(-vt / this.invMass(tx, tz, X, Z), -0.35 * j, 0.35 * j);
      this.impulse(tx * jt, tz * jt, X, Z);
      this.struck(-vn, X, Z, nx, nz, p.kind);
    });
  }

  private keepUpright(c: Course) {
    const U = this.axis(1);
    // Nothing on these tracks should flip a car; if a freak bounce does, set it down again.
    const floor = c.height(this.q.s, this.q.d);
    if (U[1] < 0.35 || this.py < floor - 1.5 || this.py > floor + 14 || !isFinite(this.px + this.vx + this.qw)) {
      const s = this.q.s, d = isFinite(this.q.d) ? clamp(this.q.d, -c.wallAt(s, 0) + 1.4, c.wallAt(s, 1) - 1.4) : 0;
      this.place(c, isFinite(s) ? s : 0, d, 0);
    }
  }
}

/** Pushes two overlapping cars apart and trades momentum between them. Returns impact speed. */
export function collideCars(a: CarSim, b: CarSim): number {
  const dx = b.px - a.px, dz = b.pz - a.pz;
  if (dx * dx + dz * dz > 24 || Math.abs(a.py - b.py) > 1.6) return 0;
  const ax = [a.axis(0), a.axis(2)], bx = [b.axis(0), b.axis(2)];
  const half = [CAR.halfW, CAR.front];
  let depth = Infinity, nx = 0, nz = 0;
  for (const e of [ax[0]!, ax[1]!, bx[0]!, bx[1]!]) {
    const l = Math.hypot(e[0], e[2]) || 1, ex = e[0] / l, ez = e[2] / l;
    const ra = half[0]! * Math.abs(ax[0]![0] * ex + ax[0]![2] * ez) + half[1]! * Math.abs(ax[1]![0] * ex + ax[1]![2] * ez);
    const rb = half[0]! * Math.abs(bx[0]![0] * ex + bx[0]![2] * ez) + half[1]! * Math.abs(bx[1]![0] * ex + bx[1]![2] * ez);
    const d = dx * ex + dz * ez, o = ra + rb - Math.abs(d);
    if (o <= 0) return 0;
    if (o < depth) { depth = o; nx = d < 0 ? -ex : ex; nz = d < 0 ? -ez : ez; }
  }
  // Contact point: the middle of the overlap, from every corner that is inside the other car.
  let X = 0, Z = 0, n = 0;
  for (const [c, axs, o, ox] of [[a, ax, b, bx], [b, bx, a, ax]] as const)
    for (const u of [-1, 1]) for (const v of [-1, 1]) {
      const x = c.px + axs[0]![0] * half[0]! * u + axs[1]![0] * half[1]! * v, z = c.pz + axs[0]![2] * half[0]! * u + axs[1]![2] * half[1]! * v;
      const rx = x - o.px, rz = z - o.pz;
      if (Math.abs(rx * ox[0]![0] + rz * ox[0]![2]) < half[0]! + 0.05 && Math.abs(rx * ox[1]![0] + rz * ox[1]![2]) < half[1]! + 0.05) { X += x; Z += z; n++; }
    }
  if (n) { X /= n; Z /= n; } else { X = (a.px + b.px) / 2; Z = (a.pz + b.pz) / 2; }
  const push = depth * 0.5;
  a.px -= nx * push; a.pz -= nz * push; b.px += nx * push; b.pz += nz * push;
  const vax = a.vx + a.wy * (Z - a.pz), vaz = a.vz - a.wy * (X - a.px), vbx = b.vx + b.wy * (Z - b.pz), vbz = b.vz - b.wy * (X - b.px);
  const vn = (vbx - vax) * nx + (vbz - vaz) * nz;
  if (vn >= 0) return 0;
  const j = (-1.18 * vn) / (a.invMass(nx, nz, X, Z) + b.invMass(nx, nz, X, Z));
  a.impulse(-nx * j, -nz * j, X, Z); b.impulse(nx * j, nz * j, X, Z);
  const tx = -nz, tz = nx, vt = (vbx - vax) * tx + (vbz - vaz) * tz;
  const jt = clamp(-vt / (a.invMass(tx, tz, X, Z) + b.invMass(tx, tz, X, Z)), -0.2 * j, 0.2 * j);
  a.impulse(-tx * jt, -tz * jt, X, Z); b.impulse(tx * jt, tz * jt, X, Z);
  // Each car absorbs about half of the closing speed.
  a.struck(-vn, X, Z, -nx, -nz, -2); b.struck(-vn, X, Z, nx, nz, -2);
  return -vn;
}
