import { describe, expect, it } from 'vitest';
import { CarSim, collideCars, type Conditions } from '../src/sim/car';
import { AiDriver, HumanSteering, speedProfile } from '../src/sim/driver';
import { Course } from '../src/world/course';
import { TRACKS, TRACK_ORDER } from '../src/world/tracks';

const DT = 1 / 240;
const grips = { dry: [1, 0], rain: [0.72, 0], snow: [0.47, 1] } as const;

describe.each(TRACK_ORDER)('AI laps %s', (id) => {
  const course = new Course(TRACKS[id]);
  it.each(Object.keys(grips) as (keyof typeof grips)[])('in the %s', (w) => {
    const [grip, loose] = grips[w], env: Conditions = { course, grip, offGrip: grip, loose };
    const c = new CarSim(), ai = new AiDriver(c, speedProfile(course, grip, 0.97), 3);
    c.place(course, 0, course.line[0]!, 30);
    let t = 0, dist = 0, last = c.q.s, off = 0, hits = 0, vmax = 0;
    while (dist < course.t.length && t < 300) {
      ai.update(DT, env, []);
      c.step(DT, env);
      let d = c.q.s - last; if (d < -course.t.length / 2) d += course.t.length; if (d > course.t.length / 2) d -= course.t.length;
      dist += d; last = c.q.s; t += DT; vmax = Math.max(vmax, c.speed);
      if (Math.abs(c.q.d) > course.t.w[c.q.i]! + 1) off += DT;
      if (c.hit > 1) hits++;
    }
    console.log(`${id} ${w}: ${t.toFixed(1)} s, top ${(vmax * 3.6).toFixed(0)} km/h, off-road ${off.toFixed(1)} s, wall steps ${hits}`);
    expect(t).toBeLessThan(200);
    expect(off).toBeLessThan({ dry: 0.3, rain: 0.5, snow: 1 }[w]);
    expect(hits).toBe(0);
  });
  it('can be driven with four keys', () => {
    // On/off inputs, 200 ms reactions and a rough idea of the line: roughly a person at a keyboard.
    const env: Conditions = { course, grip: 1, offGrip: 1, loose: 0 };
    const c = new CarSim(), hs = new HumanSteering(), prof = speedProfile(course, 1, 0.86), L = course.t.length;
    c.place(course, 0, 0, 20);
    let key = 0, thr = 1, brk = 0, next = 0, t = 0, dist = 0, last = 0, off = 0, spin = 0, flips = 0;
    for (; dist < L && t < 240; t += DT) {
      if (t >= next) {
        next = t + 0.1;
        const v = c.speed, ld = 9 + v * 0.55, p = course.t.point(c.q.s + ld, course.t.at(course.line, c.q.s + ld) * 0.7), F = c.axis(2);
        const dx = p.x - c.px, dz = p.z - c.pz, a = Math.atan2(dx * F[2] - dz * F[0], dx * F[0] + dz * F[2]);
        const k = Math.abs(a) < 0.035 ? 0 : Math.sign(a);
        if (k && key && k !== key) flips++;
        key = k;
        const vt = prof[Math.floor(((c.q.s + v * 0.3) % L) / course.t.ds) % course.t.n]!;
        thr = v < vt ? 1 : 0; brk = v > vt + 2 ? 1 : 0;
      }
      c.input.steer = hs.update(DT, c, key, false, 0.6, env); c.input.throttle = thr; c.input.brake = brk;
      c.step(DT, env);
      let d = c.q.s - last; if (d < -L / 2) d += L; if (d > L / 2) d -= L;
      dist += d; last = c.q.s;
      if (Math.abs(c.q.d) > course.t.w[c.q.i]! + 1) off += DT;
      const X = c.axis(0); if (Math.abs(Math.atan2(c.vx * X[0] + c.vz * X[2], c.speed)) > 0.6 && c.speed > 5) spin += DT;
    }
    console.log(`${id} keyboard: ${t.toFixed(1)} s, off-road ${off.toFixed(1)} s, spinning ${spin.toFixed(1)} s, left-right flips ${flips}`);
    expect(t).toBeLessThan(150);
    // A bot this crude will clip the grass now and then, but it must never lose the car.
    expect(off).toBeLessThan(6);
    expect(spin).toBeLessThan(0.5);
  });
  it('races eight abreast of trouble', () => {
    const env: Conditions = { course, grip: 1, offGrip: 1, loose: 0 };
    const cars = Array.from({ length: 8 }, (_, i) => { const c = new CarSim(); c.place(course, course.t.length - 10 - i * 8, (i % 2 ? 1 : -1) * 2.6); return c; });
    const ais = cars.map((c, i) => new AiDriver(c, speedProfile(course, 1, 0.99 - i * 0.012), i * 7));
    let off = 0, worst = 0;
    const T = 45, t0 = performance.now();
    for (let t = 0; t < T; t += DT) {
      for (const a of ais) a.update(DT, env, cars);
      for (const c of cars) c.step(DT, env);
      for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) worst = Math.max(worst, collideCars(cars[i]!, cars[j]!));
      off += cars.filter((c) => Math.abs(c.q.d) > course.t.w[c.q.i]! + 1.2).length * DT;
    }
    const ms = performance.now() - t0;
    console.log(`${id} pack: off-road ${off.toFixed(1)} car-seconds, worst contact ${worst.toFixed(1)} m/s, ${(ms / T).toFixed(1)} ms per simulated second`);
    for (const c of cars) expect(c.q.s > 500 && c.q.s < course.t.length - 200).toBe(true);
    expect(off / (8 * T)).toBeLessThan(0.05);
  });
});
