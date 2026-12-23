import { describe, expect, it } from 'vitest';
import { CarSim, collideCars, type Conditions } from '../src/sim/car';
import { Course } from '../src/world/course';
import { Track } from '../src/world/track';
import type { TrackDef } from '../src/world/tracks';

const DT = 1 / 240;
// A long flat oval: straights for acceleration, wide enough to steer on.
const flat = { id: 'kestrel', name: 'flat', place: '', blurb: '', theme: 'alpine', seed: 1, sky: 0, laps: 1, build: () => Track.fromPoly([[0, 0, 300, 0, 40], [0, 2600, 300, 0, 40], [900, 2600, 300, 0, 40], [900, 0, 300, 0, 40]], 40, { bankGain: 0, start: 600 }) } as TrackDef;
const course = new Course(flat);
const dry: Conditions = { course, grip: 1, offGrip: 1, loose: 0 };
const car = (s = 0, d = 0, v = 0) => { const c = new CarSim(); c.place(course, s, d, v); return c; };
const run = (c: CarSim, secs: number, env = dry, each?: (t: number) => void) => { for (let t = 0; t < secs; t += DT) { each?.(t); c.step(DT, env); } };

describe('vehicle physics', () => {
  it('sits still on its wheels', () => {
    const c = car();
    run(c, 4);
    const o = c.origin({ x: 0, y: 0, z: 0 });
    expect(Math.abs(o.y - course.height(c.q.s, c.q.d))).toBeLessThan(0.02);
    expect(Math.hypot(c.vx, c.vy, c.vz)).toBeLessThan(0.05);
    expect(c.wheels.reduce((s, w) => s + w.load, 0)).toBeCloseTo(1440 * 9.81, -3);
  });
  it('accelerates and tops out like a 500 hp sports car', () => {
    const c = car(0, 0);
    c.input.throttle = 1;
    let t100 = 0, t200 = 0;
    run(c, 30, dry, (t) => { if (!t100 && c.speed > 27.78) t100 = t; if (!t200 && c.speed > 55.56) t200 = t; });
    console.log(`0-100 ${t100.toFixed(2)} s, 0-200 ${t200.toFixed(2)} s, top ${(c.speed * 3.6).toFixed(0)} km/h, gear ${c.gear}`);
    expect(t100).toBeGreaterThan(2.7); expect(t100).toBeLessThan(4.4);
    expect(t200).toBeGreaterThan(8); expect(t200).toBeLessThan(14);
    expect(c.speed * 3.6).toBeGreaterThan(265); expect(c.speed * 3.6).toBeLessThan(320);
  });
  it.each([[1, 28, 40], [0.72, 36, 58], [0.47, 55, 95]])('stops from 100 km/h at grip %f', (grip, lo, hi) => {
    const c = car(0, 0, 27.78);
    c.input.brake = 1;
    const s0 = c.pz;
    // Keep holding it and the car would go on to reverse, so stop the clock at a standstill.
    let dist = 0;
    run(c, 9, { ...dry, grip, loose: grip < 0.5 ? 1 : 0 }, () => { if (!dist && c.speed < 0.3) { dist = Math.abs(c.pz - s0); c.input.brake = 0; } });
    console.log(`braking at grip ${grip}: ${dist.toFixed(1)} m`);
    expect(c.speed).toBeLessThan(0.3);
    expect(dist).toBeGreaterThan(lo); expect(dist).toBeLessThan(hi);
    expect(Math.abs(c.px)).toBeLessThan(1.5);
  });
  it('corners at a believable g and does not spin on throttle lift', () => {
    const c = car(0, 36, 28);
    let peak = 0;
    run(c, 2.7, dry, (t) => {
      c.input.steer = Math.min(t * 0.25, 0.13);
      c.input.throttle = t < 2 ? 0.5 : 0;
      // Sideways part of the measured acceleration.
      peak = Math.max(peak, Math.abs(c.accX * c.vz - c.accZ * c.vx) / Math.hypot(c.vx, c.vz) / 9.81);
    });
    console.log(`cornering ${peak.toFixed(2)} g`);
    expect(peak).toBeGreaterThan(1.05); expect(peak).toBeLessThan(1.9);
    const L = c.axis(0), beta = Math.atan2(c.vx * L[0] + c.vz * L[2], c.speed);
    expect(Math.abs(beta)).toBeLessThan(0.35);
  });
  it('reverses when the brake is held at a standstill', () => {
    const c = car();
    c.input.brake = 1;
    run(c, 3);
    expect(c.gear).toBe(0);
    expect(c.speed).toBeLessThan(-2);
    c.input.brake = 0; c.input.throttle = 1;
    run(c, 4);
    expect(c.speed).toBeGreaterThan(8);
  });
  it('is stopped by barriers without passing through or gaining speed', () => {
    for (const angle of [0.15, 0.6, 1.5]) {
      const c = car(0, course.wallAt(0, 1) - 4, 40);
      const h = c.heading - angle, F = [Math.sin(h), Math.cos(h)];
      const p = c.origin({ x: 0, y: 0, z: 0 });
      c.pose(p.x, p.y, p.z, h, { x: 0, y: 1, z: 0 }, 40);
      expect(F.length).toBe(2);
      let top = 0;
      run(c, 2.5, dry, () => { top = Math.max(top, Math.hypot(c.vx, c.vz)); expect(Math.abs(c.q.d)).toBeLessThan(course.wallAt(c.q.s, 1) + 0.2); });
      expect(top).toBeLessThan(41);
      expect(c.axis(1)[1]).toBeGreaterThan(0.9);
    }
  });
  it('trades momentum between colliding cars', () => {
    const a = car(0, 0, 30), b = car(8, 0.4, 10);
    let hit = 0;
    for (let i = 0; i < 240; i++) { a.step(DT, dry); b.step(DT, dry); hit = Math.max(hit, collideCars(a, b)); }
    console.log(`collision ${hit.toFixed(1)} m/s, after: ${a.speed.toFixed(1)} and ${b.speed.toFixed(1)}`);
    expect(hit).toBeGreaterThan(5);
    // The one in front gains, the one behind loses, and nobody gains energy from nowhere.
    expect(b.speed).toBeGreaterThan(10);
    expect(a.speed).toBeLessThan(26);
    expect(a.speed + b.speed).toBeLessThan(40.5);
  });
});
