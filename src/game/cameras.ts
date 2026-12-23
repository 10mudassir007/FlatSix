import * as THREE from 'three';
import { clamp, damp, DEG, lerp, mod, noise2, sat, smooth, wrapAngle } from '../core/math';
import type { CarPose } from '../gfx/car';
import type { CarSim } from '../sim/car';
import type { Course } from '../world/course';
import type { Controls } from './input';

export type CamId = 'chase' | 'far' | 'hood' | 'bumper' | 'cockpit';
export const CAMERAS: { id: CamId; name: string }[] = [
  { id: 'chase', name: 'Chase' }, { id: 'far', name: 'Chase far' }, { id: 'cockpit', name: 'Cockpit' }, { id: 'hood', name: 'Bonnet' }, { id: 'bumper', name: 'Bumper' },
];

/** Driver's eye in car space. */
export const EYE = new THREE.Vector3(0.365, 1.085, -0.115);
const UP = new THREE.Vector3(0, 1, 0);

export type Shot = 'drive' | 'orbit' | 'track' | 'grid' | 'film';

/** Every way of looking at a car: driving views, trackside, menu orbit and the grid fly-in. */
export class CameraRig {
  mode: CamId = 'chase';
  shot: Shot = 'drive';
  fovOffset = 0;
  shake = 1;
  /** menu orbit, in radians and metres */
  orbit = { yaw: 2.5, pitch: 0.16, dist: 6.2, drift: true, side: 0, height: 0.62 };
  /** where the director wants the camera */
  readonly film = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 40 };
  private yaw = 0;
  private y = 0;
  private slope = 0;
  private fov = 60;
  private t = 0;
  private snap = true;
  private head = new THREE.Vector3();
  private headYaw = 0;
  private spot = { s: -1, side: 0, h: 3, until: 0 };
  private d = new THREE.Vector3();
  private v = new THREE.Vector3();
  private look = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private curOrbit = { yaw: 2.5, pitch: 0.16, dist: 6.2, side: 0, height: 0.62 };

  constructor(readonly cam: THREE.PerspectiveCamera, public course: Course) {}

  get inside() {
    return this.shot === 'drive' && this.mode === 'cockpit';
  }

  /** Jump straight to the new view instead of gliding there. */
  cut() {
    this.snap = true;
    this.spot.s = -1;
  }

  update(dt: number, pose: CarPose, sim: CarSim, c: Controls | null, intro = 0) {
    const cam = this.cam, v = Math.abs(sim.speed), F = sim.axis(2);
    this.t += dt;
    let fov = 60, near = 0.25;
    const head = Math.atan2(F[0], F[2]);
    if (this.shot === 'orbit') {
      const o = this.orbit, k = this.curOrbit;
      if (o.drift) o.yaw += dt * 0.055;
      for (const p of ['yaw', 'pitch', 'dist', 'side', 'height'] as const) k[p] = this.snap ? o[p] : damp(k[p], o[p], 5, dt);
      const a = head + k.yaw, cp = Math.cos(k.pitch);
      this.look.copy(pose.pos).y += k.height;
      cam.position.set(this.look.x + Math.sin(a) * cp * k.dist, this.look.y + Math.sin(k.pitch) * k.dist, this.look.z + Math.cos(a) * cp * k.dist);
      this.above(cam.position, 0.28);
      cam.up.copy(UP);
      cam.lookAt(this.look);
      fov = 38;
    } else if (this.shot === 'grid') {
      // A slow pass down the grid that settles behind the player.
      const u = smooth(0, 1, intro), side = sim.q.d > 0 ? -1 : 1, a = head + side * lerp(0.95, Math.PI, u * u), r = lerp(6.4, 5.4, u);
      this.look.copy(pose.pos).addScaledVector(this.v.set(F[0], 0, F[2]), lerp(0.6, 3, u)).y += lerp(0.7, 1.05, u);
      cam.position.set(pose.pos.x + Math.sin(a) * r, pose.pos.y + lerp(0.75, 1.7, u), pose.pos.z + Math.cos(a) * r);
      this.above(cam.position, 0.4);
      cam.up.copy(UP);
      cam.lookAt(this.look);
      fov = lerp(42, 60, u);
      this.yaw = head; this.y = pose.pos.y; this.slope = 0;
    } else if (this.shot === 'film') {
      cam.position.copy(this.film.pos);
      cam.up.copy(UP);
      cam.lookAt(this.film.look);
      this.fov = this.film.fov;
      if (cam.aspect < 1.2) this.fov = Math.min(80, this.fov * 1.5);
      this.lens(this.fov, 0.2);
      this.snap = false;
      return;
    } else if (this.shot === 'track') this.trackside(pose, sim);
    else if (this.mode === 'chase' || this.mode === 'far') {
      const far = this.mode === 'far';
      const vh = v > 4 ? Math.atan2(sim.vx * Math.sign(sim.speed), sim.vz * Math.sign(sim.speed)) : head;
      // Lean towards where the car is going, so slides are seen from behind the slide.
      const want = head + wrapAngle(vh - head) * 0.55 * smooth(4, 14, v);
      const rate = far ? 6.5 : 8.5;
      this.yaw = this.snap ? want : this.yaw + wrapAngle(want - this.yaw) * (1 - Math.exp(-rate * dt));
      this.y = this.snap ? pose.pos.y : damp(this.y, pose.pos.y, 14, dt);
      this.slope = this.snap ? F[1] : damp(this.slope, F[1], 4, dt);
      const back = c?.lookBack ? Math.PI : 0, a = this.yaw + back + (c ? c.lookX * 2.6 : 0);
      const dist = (far ? 7.6 : 5.15) + v * 0.009 + clamp(-sim.accZ * 0.018, -0.18, 0.3), h = far ? 2.35 : 1.62;
      const dx = Math.sin(a), dz = Math.cos(a), sl = this.slope * Math.cos(a - this.yaw);
      cam.position.set(pose.pos.x - dx * dist, this.y + h - sl * dist * 0.85 + (c ? c.lookY * 1.5 : 0), pose.pos.z - dz * dist);
      this.above(cam.position, 0.55);
      this.look.set(pose.pos.x + dx * 4.5, this.y + (far ? 0.95 : 0.98) + sl * 4.5, pose.pos.z + dz * 4.5);
      const s = this.shake * smooth(35, 85, v) * 0.02;
      if (s) { cam.position.x += (noise2(this.t * 13, 1) - 0.5) * s; cam.position.y += (noise2(this.t * 15, 2) - 0.5) * s; }
      cam.up.copy(UP);
      cam.lookAt(this.look);
      fov = 58 + 15 * smooth(8, 78, v);
    } else {
      const inside = this.mode === 'cockpit';
      this.d.copy(inside ? EYE : this.mode === 'hood' ? this.v.set(0, 1.04, 0.62) : this.v.set(0, 0.56, 2.12));
      if (inside) {
        // The head sways against acceleration and turns into the corner.
        this.v.set(clamp(-sim.accX * 0.0022, -0.035, 0.035), clamp(Math.abs(sim.accZ) * -0.0004, -0.008, 0), clamp(-sim.accZ * 0.0028, -0.03, 0.04));
        this.head.lerp(this.v, this.snap ? 1 : 1 - Math.exp(-6 * dt));
        this.d.add(this.head);
      }
      cam.position.copy(this.d).applyMatrix4(pose.matrix);
      const L = sim.axis(0), beta = v > 6 ? Math.atan2(sim.vx * L[0] + sim.vz * L[2], v) : 0;
      const turn = clamp(sim.wy * 0.17 + beta * 0.55, -0.3, 0.3) * (inside ? 1 : 0.35);
      this.headYaw = this.snap ? turn : damp(this.headYaw, turn, 4.5, dt);
      const back = c?.lookBack ? Math.PI : 0;
      this.e.set((inside ? 0.075 : this.mode === 'hood' ? 0.06 : 0.02) - (c ? c.lookY * 0.6 : 0), Math.PI + this.headYaw + back + (c ? c.lookX * 1.9 : 0), 0);
      this.e.x *= back ? -1 : 1;
      // Cameras look down -z and the car faces +z, hence the half turn.
      this.q.setFromEuler(this.e);
      cam.quaternion.copy(pose.quat).multiply(this.q);
      const j = this.shake * (0.0006 + 0.0022 * smooth(30, 85, v));
      cam.rotateX((noise2(this.t * 17, 5) - 0.5) * j);
      cam.rotateZ((noise2(this.t * 14, 6) - 0.5) * j);
      fov = (inside ? 62 : 64) + 9 * smooth(15, 80, v);
      near = inside ? 0.09 : 0.14;
    }
    if (this.shot === 'track') return void (this.snap = false);
    fov += this.shot === 'drive' ? this.fovOffset : 0;
    // Tall phone screens need a wider vertical angle to see the road's edges.
    if (cam.aspect < 1.2) fov = Math.min(95, (2 * Math.atan(Math.tan((fov * DEG) / 2) * Math.min(1.8, 1.45 / cam.aspect))) / DEG);
    this.fov = this.snap ? fov : damp(this.fov, fov, 5, dt);
    this.lens(this.fov, near);
    this.snap = false;
  }

  private lens(fov: number, near: number) {
    const cam = this.cam;
    if (Math.abs(cam.fov - fov) > 0.005 || cam.near !== near) { cam.fov = fov; cam.near = near; cam.far = 9000; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();
  }

  /** Keeps a camera from dipping under the road. */
  private above(p: THREE.Vector3, h: number) {
    const q = this.course.t.query(p.x, p.z, this.hint, this.tq);
    this.hint = q.i;
    if (Math.abs(q.d) < 24) p.y = Math.max(p.y, this.course.height(q.s, q.d) + h);
  }
  private hint = -1;
  private tq = { i: -1, s: 0, d: 0, dist: 0 };

  /** Fixed cameras beside the track that pan with the car. */
  private trackside(pose: CarPose, sim: CarSim) {
    const L = this.course.t.length, sp = this.spot, cam = this.cam, s = sim.q.s;
    const passed = sp.s < 0 ? 999 : mod(s - sp.s + L / 2, L) - L / 2;
    if (passed > 48 || passed < -190 || this.t > sp.until) {
      sp.s = mod(s + clamp(Math.abs(sim.speed) * 1.5, 18, 85), L);
      sp.side = noise2(this.t * 3.1, 77) > 0.5 ? 1 : 0;
      sp.h = lerp(0.9, 4.8, noise2(this.t * 2.3, 99));
      sp.until = this.t + 9;
      this.snap = true;
    }
    const side = sp.side as 0 | 1, w = this.course.world(sp.s, (side ? 1 : -1) * (this.course.wallAt(sp.s, side) - 0.7), { x: 0, y: 0, z: 0 });
    cam.position.set(w.x, w.y + sp.h, w.z);
    this.look.copy(pose.pos).y += 0.6;
    const dist = cam.position.distanceTo(this.look);
    cam.up.copy(UP);
    cam.lookAt(this.look);
    cam.rotateX((noise2(this.t * 0.9, 3) - 0.5) * 0.008); cam.rotateY((noise2(this.t * 0.8, 4) - 0.5) * 0.008);
    const fov = clamp((2 * Math.atan(4.6 / dist)) / DEG, 13, 68);
    this.fov = this.snap ? fov : lerp(this.fov, fov, 0.08);
    this.lens(this.fov, 0.3);
  }

  /** Slides the picture sideways so the car clears a menu panel; -1..1 of the width. */
  offset(x: number, y: number, w: number, h: number) {
    if (Math.abs(x) < 0.001 && Math.abs(y) < 0.001) { if (this.cam.view) this.cam.clearViewOffset(); }
    else this.cam.setViewOffset(w, h, -x * w, -y * h, w, h);
    this.cam.updateProjectionMatrix();
  }
}
