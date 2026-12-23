import * as THREE from 'three';
import { clamp, lerp, mod, noise2, Rng, sat, smooth } from '../core/math';
import { Bit } from '../gfx/debris';
import type { Grade } from '../gfx/post';
import { ENVS } from '../world/environments';
import type { Game } from './game';
import type { Racer } from './racer';
import { filmCard } from './state';

export type FilmKind = 'start' | 'win' | 'loss' | 'crash';

/** One camera shot. `rate` is how fast the world runs, from start to end. */
interface Part {
  secs: number;
  rate: [number, number];
  fov: [number, number];
  /** places the camera and what it looks at; without it the ordinary grid view takes over */
  at?: (u: number, cam: THREE.Vector3, look: THREE.Vector3) => void;
  title?: string;
  sub?: string;
  tone?: 'best' | 'dim';
  /** runs once as the shot begins */
  go?: () => void;
  /** slides the subject to the right of the frame, clear of the title, as a share of the half width */
  aside?: number;
  /** how unsteady the hand holding the camera is */
  hand?: number;
}

const CONFETTI: [number, number, number][] = [[0.9, 0.2, 0.05], [0.95, 0.7, 0.08], [0.9, 0.9, 0.86], [0.1, 0.45, 0.8], [0.12, 0.6, 0.3]];

/** Directs the short films around a race: the grid, the finish and heavy crashes. */
export class Film {
  kind: FilmKind | null = null;
  /** how fast the world runs right now */
  rate = 1;
  /** progress of the grid view that ends the opening film */
  intro = 0;
  private parts: Part[] = [];
  private i = 0;
  private t = 0;
  private clock = 0;
  private done: (() => void) | null = null;
  private grade: Grade | null = null;
  private gloom = 0;
  private r = new Rng(5);
  private last = -99;
  private v = new THREE.Vector3();

  constructor(private g: Game) {}

  get on() { return this.kind !== null; }

  /** World position at a distance and offset on the lap. */
  private pt(s: number, d: number, up: number, out: THREE.Vector3) {
    const c = this.g.course, L = c.t.length, S = mod(s, L), side = d < 0 ? 0 : 1, m = c.wallAt(S, side) - 0.6, o = { x: 0, y: 0, z: 0 };
    c.world(S, clamp(d, -m, m), o);
    return out.set(o.x, o.y + up, o.z);
  }
  /** Position relative to a car: metres to its left, up and ahead. */
  private by(r: Racer, l: number, up: number, f: number, out: THREE.Vector3) {
    const h = r.sim.heading, s = Math.sin(h), c = Math.cos(h), p = r.pose.pos;
    return out.set(p.x + c * l + s * f, p.y + up, p.z - s * l + c * f);
  }

  /** Before the lights: the place, the field, your car. */
  start(done: () => void) {
    const { g } = this, L = g.course.t.length, n = g.racers.length, me = g.me, set = g.setup, w = g.course.t.w[0]!;
    const back = g.slot(n - 1), side = me.sim.q.d > 0 ? 1 : -1;
    this.begin('start', [
      {
        secs: 3, rate: [1, 1], fov: [46, 40], title: g.course.def.name, sub: `${g.course.def.place}. ${ENVS[g.env.id].name}, ${set.laps} ${set.laps === 1 ? 'lap' : 'laps'}`, hand: 0.4,
        at: (u, c, k) => { const e = smooth(0, 1, u); this.pt(L + lerp(74, 34, e), lerp(-w * 0.9, -w * 0.4, e), lerp(15, 4.6, e), c); this.pt(lerp(L + 6, L - 12, e), 0, 0.8, k); },
      },
      {
        // Back between the two rows, from the front of the grid.
        secs: 2.7, rate: [1, 1], fov: [52, 46], hand: 0.8,
        at: (u, c, k) => { const s = lerp(L + 4, Math.max(back + 6, L - 46), u); this.pt(s, side * 0.35, 0.72, c); this.pt(s - 7, -side * lerp(1.9, 2.2, u), 0.6, k); },
      },
      {
        secs: 2.1, rate: [1, 1], fov: [34, 29], title: me.name, sub: `Starting P${n} of ${n}`, hand: 0.7, aside: 0.42,
        at: (u, c, k) => { this.by(me, -side * lerp(2.5, 1.7, u), 0.62, lerp(5.6, 5, u), c); this.above(c, 0.35); this.by(me, 0, 0.62, 0.7, k); },
      },
      { secs: 2.6, rate: [1, 1], fov: [60, 60] },
    ], done);
  }

  /** First over the line. */
  win(time: string, done: () => void) {
    const { g } = this, me = g.me, L = g.course.t.length, side = me.sim.q.d > 0 ? -1 : 1, w = g.course.t.w[0]!;
    this.begin('win', [
      {
        secs: 2.7, rate: [0.16, 0.3], fov: [40, 26], title: 'Winner', sub: time, tone: 'best', hand: 0.5,
        go: () => this.confetti(-4, 40, 240), aside: 0.2,
        at: (u, c, k) => { this.pt(L + 19, side * (w + 1.2), lerp(0.42, 0.7, u), c); k.copy(me.pose.pos).y += 0.7; },
      },
      {
        secs: 2.5, rate: [0.55, 0.7], fov: [36, 32], title: 'Winner', sub: time, tone: 'best', hand: 1, aside: 0.26,
        go: () => this.confetti(me.dist + 2, 60, 240),
        at: (u, c, k) => { this.by(me, side * lerp(1.7, 0.5, u), 0.5, lerp(5.4, 6.4, u), c); this.above(c, 0.32); this.by(me, 0, 0.72, 0, k); },
      },
      {
        secs: 3.8, rate: [0.8, 1], fov: [42, 46], tone: 'best', hand: 0.5,
        go: () => this.confetti(me.dist + 4, 110, 420),
        at: (u, c, k) => { const a = lerp(0.6, 2.5, u) * side, d = lerp(6, 8.6, u); this.by(me, Math.sin(a) * d, lerp(1.2, 3.6, u), Math.cos(a) * d, c); this.above(c, 0.6); this.by(me, 0, 0.7, 0, k); },
      },
    ], done);
  }

  /** Somebody else got there first. */
  loss(place: number, time: string, done: () => void) {
    const { g } = this, me = g.me, L = g.course.t.length, side = me.sim.q.d > 0 ? -1 : 1, w = g.course.t.w[0]!;
    const best = [...g.racers].filter((r) => r.finish && r !== me).sort((a, b) => a.finish - b.finish)[0];
    const parts: Part[] = [
      {
        secs: 2.6, rate: [0.1, 0.3], fov: [44, 19], title: `P${place}`, sub: time, tone: 'dim', hand: 0.6, aside: 0.25,
        at: (u, c, k) => { this.pt(L - 5, side * (w + 0.9), lerp(1, 0.6, u), c); k.copy(me.pose.pos).y += 0.62; },
      },
    ];
    if (best) parts.push({
      secs: 2.6, rate: [0.6, 0.8], fov: [34, 30], title: best.name, sub: `Wins by ${(me.finish - best.finish).toFixed(2)} s`, hand: 0.9, aside: 0.42,
      at: (u, c, k) => { this.by(best, lerp(2.4, 1.2, u), 0.58, lerp(4.8, 6, u), c); this.above(c, 0.32); this.by(best, 0, 0.7, 0, k); },
    });
    parts.push({
      // Left alone: the camera lets the car drive away.
      secs: 3, rate: [0.7, 0.9], fov: [40, 44], title: `P${place}`, sub: place <= 3 ? 'On the podium, not on the top step' : 'Better luck next time', tone: 'dim', hand: 0.4, aside: 0.25,
      at: (u, c, k) => { this.by(me, side * 1.4, lerp(1.1, 4.4, smooth(0, 1, u)), lerp(-5, -11, u), c); this.above(c, 0.6); this.by(me, 0, 0.8, 3, k); },
    });
    this.begin('loss', parts, done);
  }

  /** Slow motion around a heavy blow. (nx, nz) points from what was hit into the car. */
  crash(v: number, nx: number, nz: number) {
    if (this.on || this.clock - this.last < 7) return;
    const me = this.g.me, a0 = Math.atan2(nx, nz), turn = me.sim.wy > 0 ? 1 : -1, far = lerp(4.6, 6, sat((v - 11) / 20));
    this.last = this.clock;
    this.begin('crash', [{
      secs: 1.9, rate: [0.09, 0.55], fov: [48, 40], hand: 2.2,
      at: (u, c, k) => {
        const a = a0 + turn * lerp(0.95, 0.35, smooth(0, 1, u));
        c.set(me.pose.pos.x + Math.sin(a) * far, me.pose.pos.y + lerp(0.7, 1.5, u), me.pose.pos.z + Math.cos(a) * far);
        this.above(c, 0.4);
        k.copy(me.pose.pos).y += 0.6;
      },
    }], () => {});
  }

  /** Paper in the air over a stretch of the road. */
  private confetti(s: number, long: number, n: number) {
    const w = this.g.course.t.w[0]!, r = this.r;
    for (let i = 0; i < n; i++) {
      this.pt(s + r.next() * long, (r.next() - 0.5) * 2.2 * w, 1 + r.next() * 5.5, this.v);
      this.g.fx.debris.burst(Bit.Paper, 1, this.v.x, this.v.y, this.v.z, 0, 0.5, 0, 1.6, 0.17, CONFETTI[i % 5]!, 0.2);
    }
  }

  /** Keeps a camera out of the ground. */
  private above(p: THREE.Vector3, h: number) {
    const q = this.g.course.t.query(p.x, p.z, this.g.me.sim.q.i);
    if (Math.abs(q.d) < 24) p.y = Math.max(p.y, this.g.course.height(q.s, q.d) + h);
  }

  private begin(kind: FilmKind, parts: Part[], done: () => void) {
    this.stop();
    this.kind = kind; this.parts = parts; this.done = done; this.i = -1; this.t = 0; this.intro = 0; this.gloom = 0;
    if (kind === 'loss') this.grade = structuredClone(this.g.stage.grade);
    this.next();
  }

  private next() {
    const p = this.parts[++this.i];
    if (!p) { const d = this.done; this.stop(); d?.(); return; }
    this.t = 0;
    p.go?.();
    this.rate = p.rate[0];
    const { rig, stage } = this.g;
    rig.shot = p.at ? 'film' : 'grid';
    rig.cut(); stage.post.cut();
    filmCard.value = { id: this.i, title: p.title ?? '', sub: p.sub ?? '', tone: p.tone, skip: this.kind !== 'crash' };
  }

  /** Jumps to whatever follows the film. */
  skip() {
    if (!this.on || this.kind === 'crash') return;
    const d = this.done;
    this.stop();
    d?.();
  }

  /** Ends without going on to what comes next. */
  stop() {
    if (!this.on) return;
    const { rig, stage } = this.g;
    this.kind = null; this.rate = 1; this.done = null; this.parts = [];
    if (this.grade) { stage.grade = this.grade; this.grade = null; }
    filmCard.value = null;
    rig.shot = 'drive';
    rig.cut(); stage.post.cut();
  }

  /** Moves on by `dt` real seconds. */
  update(dt: number) {
    this.clock += dt;
    if (!this.on) return;
    this.t += dt;
    if (this.t >= this.parts[this.i]!.secs) this.next();
    const p = this.parts[this.i];
    if (!p) return;
    const u = sat(this.t / p.secs), { rig, stage } = this.g;
    this.rate = lerp(p.rate[0], p.rate[1], u * u);
    if (!p.at) { this.intro = u; return; }
    const f = rig.film, h = (p.hand ?? 0) * 0.02, T = this.clock;
    p.at(u, f.pos, f.look);
    f.fov = lerp(p.fov[0], p.fov[1], smooth(0, 1, u));
    if (p.aside && f.pos.distanceToSquared(f.look) > 1) {
      const dx = f.look.x - f.pos.x, dz = f.look.z - f.pos.z, a = p.aside * Math.tan((f.fov * Math.PI) / 360) * Math.min(1.9, this.g.stage.camera.aspect);
      f.look.x += dz * a; f.look.z -= dx * a;
    }
    f.look.x += (noise2(T * 1.3, 11) - 0.5) * h * 4; f.look.y += (noise2(T * 1.6, 12) - 0.5) * h * 4; f.look.z += (noise2(T * 1.2, 13) - 0.5) * h * 4;
    if (this.grade) {
      // Losing drains the colour.
      this.gloom = Math.min(1, this.gloom + dt * 0.8);
      stage.grade.saturation = this.grade.saturation * (1 - 0.62 * this.gloom);
      stage.grade.vignette = this.grade.vignette + 0.3 * this.gloom;
      stage.grade.exposure = this.grade.exposure * (1 - 0.12 * this.gloom);
    }
  }
}
