import * as THREE from 'three';
import { coarse, onView, view } from '../ui/view';
import { clamp, damp, loopDelta, mod, sat, smooth } from '../core/math';
import { CarFleet, CarPose, loadCarAssets, type CarAssets } from '../gfx/car';
import { Effects, type FxCar } from '../gfx/fx';
import { G } from '../gfx/globals';
import { loadLayers, type LayerSet } from '../gfx/layers';
import { noiseAt } from '../gfx/noise';
import { pickQuality, QUALITY } from '../gfx/quality';
import { Stage } from '../gfx/stage';
import { collideCars, type CarSim, type Conditions } from '../sim/car';
import { AiDriver, HELP, HumanSteering, slowForBend, speedProfile } from '../sim/driver';
import { Solid, type Course } from '../world/course';
import { ENV_ORDER, ENVS, localEnv, type EnvDef, type EnvId } from '../world/environments';
import { TRACKS, type TrackId } from '../world/tracks';
import { World } from '../world/world';
import { CameraRig, CAMERAS } from './cameras';
import { Film } from './film';
import { Ghost } from './ghost';
import { Input, type Action } from './input';
import { lastEvent, profile, recordKey, records, set, settings, type EventSetup } from './options';
import { Racer } from './racer';
import { RIVALS, SKILLS } from './rivals';
import { banner, envPanel, hudOn, loading, paused, results, say, screen, type ResultRow } from './state';

/** Physics runs at a fixed rate, whatever the screen does. */
export const STEP = 1 / 240;
export type Phase = 'menu' | 'intro' | 'lights' | 'run' | 'over';

const breathe = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r)));

export class Game {
  world!: World;
  course!: Course;
  fleet: CarFleet;
  readonly fx: Effects;
  rig!: CameraRig;
  readonly input = new Input();
  readonly film = new Film(this);
  readonly me: Racer;
  racers: Racer[] = [];
  /** racers from first to last */
  order: Racer[] = [];
  setup: EventSetup = lastEvent.value;
  phase: Phase = 'menu';
  /** seconds since the lights went out */
  clock = 0;
  /** seconds in the current phase */
  since = 0;
  /** red lights lit on the gantry; 0 once racing */
  lights = 0;
  cond!: Conditions;
  headlights = false;
  wipers = 1;
  ghost: Ghost | null = null;
  ghostPose = new CarPose();
  private recording: Ghost | null = null;
  medals: [number, number, number] = [0, 0, 0];
  fps = 60;
  /** false stops the automatic loop, so tests can step time by hand */
  auto = true;
  private hs = new HumanSteering();
  private acc = 0;
  private last = 0;
  private hold = 1;
  private fadeWant = 0;
  private busy = false;
  private wakeLock: { release(): Promise<void> } | null = null;

  private constructor(readonly stage: Stage, readonly assets: CarAssets, private layers: LayerSet) {
    this.fleet = new CarFleet(stage, assets, 12);
    this.fx = new Effects(stage);
    const tq = { i: -1, s: 0, d: 0, dist: 0 };
    this.fx.ground = (x, z) => {
      // Two carriageways side by side: always look for the nearer one.
      const c = this.course, q = c.t.query(x, z, c.def.theme === 'sindh' ? -1 : tq.i, tq), side = q.d < 0 ? 0 : 1;
      return Math.abs(q.d) < c.wallAt(q.s, side) + 1.5 ? c.height(q.s, q.d) : null;
    };
    this.me = new Racer(profile.value.name, profile.value.look);
    this.fleet.hero = this.me.pose;
    this.wire(this.me);
    stage.post.fade = 1;
    this.input.onAction = (a) => this.action(a);
    onView(() => { stage.resize(view.w, view.h); this.reframe(); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && screen.value === 'drive') this.pause(true);
    });
    const live = () => {
      const s = settings.value;
      stage.post.blurScale = s.motionBlur;
      stage.autoScale = s.dynamicRes;
      if (!s.dynamicRes) stage.setScale(1);
      if (this.rig) { this.rig.mode = s.camera; this.rig.shake = s.shake; this.rig.fovOffset = s.fov; }
      this.me.sim.assists = { abs: s.abs, traction: s.traction, stability: s.stability, autoShift: s.autoShift };
      this.me.sim.gripScale = HELP[s.help]!.grip;
      this.hs.follow = HELP[s.help]!.follow;
      if (!s.damage) this.mend(this.me);
      if (s.damage < 2) { this.me.sim.wear = 1; this.me.sim.pull = 0; }
      if (this.cond) this.plan();
    };
    settings.subscribe(live);
    profile.subscribe((p) => { this.me.pose.look = p.look; this.me.name = p.name; this.fleet.rig.plateText.value = p.name.toUpperCase().slice(0, 9); });
  }

  static async boot(canvas: HTMLCanvasElement) {
    const step = async (text: string, p: number) => { loading.value = { text, p }; await breathe(); };
    await step('Rolling out the car', 0.04);
    // Race numbers are painted from this font, so it has to be ready first.
    await document.fonts.load('800 100px "Archivo Variable"').catch(() => []);
    const q = settings.value.quality, stage = new Stage(canvas, QUALITY[q === 'auto' ? pickQuality() : q]);
    let k = 0;
    const [assets, layers] = await Promise.all([
      loadCarAssets(),
      loadLayers(stage.gl, stage.q, () => (loading.value = { text: 'Laying asphalt', p: 0.08 + 0.32 * Math.min(1, ++k / 26) })),
    ]);
    const g = new Game(stage, assets, layers);
    await g.load(lastEvent.value.track, lastEvent.value.env);
    g.toMenu();
    loading.value = null;
    screen.value = 'menu';
    g.last = performance.now();
    requestAnimationFrame(g.frame);
    return g;
  }

  /** Builds a circuit if it is not the current one, then sets the weather. */
  async load(track: TrackId, env: EnvId) {
    const step = async (text: string, p: number) => { loading.value = { text, p }; await breathe(); };
    if (this.world?.def.id !== track) {
      await step(`Building ${TRACKS[track].name}`, 0.42);
      this.world?.dispose();
      this.world = await World.create(this.stage, TRACKS[track], this.layers, this.assets.lods[1]!.paint);
      this.course = this.world.course;
      if (this.rig) this.rig.course = this.course;
      else this.rig = new CameraRig(this.stage.camera, this.course);
      this.stage.env = null;
      settings.value = { ...settings.value };
    }
    if (this.stage.env?.id !== env) {
      await step(`${ENVS[env].name}`, 0.7);
      await this.applyEnv(env);
      await step('Warming tyres', 0.8);
      await this.stage.gl.compileAsync(this.stage.scene, this.stage.camera);
      await step('Warming tyres', 0.94);
    }
  }

  private async applyEnv(id: EnvId) {
    const e = localEnv(ENVS[id], this.world.def.theme);
    await this.stage.setEnvironment(e, this.world.def.sky, new THREE.Color(1, 1, 1));
    this.world.setEnv(e);
    this.cond = { course: this.course, grip: e.grip, offGrip: e.grip, loose: e.snow, slick: slickness(e) };
    this.fx.reset();
    this.fx.cover = (x, z) => this.world.land.under(x, z);
    this.fx.dirt = this.world.def.theme === 'redwood' ? [0.3, 0.2, 0.13] : this.world.def.theme === 'coast' ? [0.5, 0.4, 0.27] : this.world.def.theme === 'sindh' ? [0.58, 0.45, 0.28] : this.world.def.theme === 'city' ? [0.4, 0.39, 0.37] : [0.4, 0.34, 0.25];
    this.headlights = e.headlights;
    for (const r of this.racers) if (r.ai) r.ai.setProfile(this.profileFor(r));
    this.plan();
    this.loadGhost();
  }

  /** Works out how fast the player's car can take every bend, for the driving help and the line on the road. */
  private plan() {
    const key = `${this.course.def.id}/${this.cond.grip}`;
    if (key === this.planned) return;
    this.planned = key;
    // From normal grip, so the extra grip that comes with the help is there to forgive mistakes.
    this.safe = speedProfile(this.course, this.cond.grip, 0.95);
  }
  private jam = 0;
  private planned = '';
  private safe: Float32Array = new Float32Array(1);

  get env() {
    return ENVS[this.stage.env?.id ?? 'day'];
  }

  /** Changes weather and time of day without leaving the car. */
  async switchEnv(id: EnvId) {
    if (this.busy || this.stage.env?.id === id) return;
    this.busy = true;
    await this.fadeTo(1);
    await this.applyEnv(id);
    this.setup = { ...this.setup, env: id };
    if (screen.value === 'drive') lastEvent.value = { ...lastEvent.value, env: id };
    this.busy = false;
    if (this.starting) return;
    this.fadeWant = 0;
    if (screen.value === 'menu') return this.catchUp();
    if (screen.value === 'drive') say(ENVS[id].name, ENVS[id].blurb, undefined, 2.2);
  }

  private fadeTo(v: number) {
    this.fadeWant = v;
    if (!this.auto) { this.stage.post.fade = v; return Promise.resolve(); }
    return new Promise<void>((r) => {
      const t0 = performance.now(), poll = () => (Math.abs(this.stage.post.fade - v) < 0.02 || performance.now() - t0 > 900 ? r() : void setTimeout(poll, 16));
      poll();
    });
  }

  // ---- screens -------------------------------------------------------------

  /** Parks the car on the grid for the menu to look at. */
  toMenu() {
    this.film.stop();
    this.phase = 'menu';
    this.racers = [this.me];
    this.order = [this.me];
    this.me.ai = null;
    this.me.sim.frozen = true;
    this.me.sim.place(this.course, this.course.t.length - 30, 0);
    this.me.begin(this.course.t.length);
    this.me.pose.dirt = 0.08;
    this.mend(this.me);
    this.input.driving = false;
    this.rig.shot = 'orbit';
    this.fresh();
    banner.value = null;
    paused.value = false; envPanel.value = false;
    void this.wakeLock?.release().catch(() => {});
    this.wakeLock = null;
  }

  async quit() {
    await this.fadeTo(1);
    this.toMenu();
    screen.value = 'menu';
    this.fadeWant = 0;
  }

  /** Shows a different circuit or weather behind the menu. */
  async preview(track: TrackId, env: EnvId) {
    if (this.busy) return;
    if (this.world.def.id === track) return void this.switchEnv(env);
    this.busy = true;
    await this.fadeTo(1);
    await this.load(track, env);
    this.busy = false;
    // Start was pressed meanwhile: the race takes over from here.
    if (this.starting) return;
    this.toMenu();
    loading.value = null;
    this.fadeWant = 0;
    this.catchUp();
  }

  /** Follows choices made in the menu while the last one was still loading. */
  private catchUp() {
    const w = lastEvent.value;
    if (this.world.def.id !== w.track || this.stage.env?.id !== w.env) void this.preview(w.track, w.env);
  }
  private starting = false;

  async start(setup: EventSetup) {
    if (this.starting) return;
    this.starting = true;
    // A circuit may still be loading behind the menu; two loads at once would trip over each other.
    while (this.busy) await new Promise((r) => setTimeout(r, 30));
    this.setup = setup;
    lastEvent.value = setup;
    results.value = null;
    paused.value = false;
    await this.fadeTo(1);
    try { await this.load(setup.track, setup.env); } finally { this.starting = false; }
    this.grid();
    loading.value = null;
    screen.value = 'drive';
    this.fadeWant = 0;
    const lock = (navigator as { wakeLock?: { request(k: string): Promise<{ release(): Promise<void> }> } }).wakeLock;
    this.wakeLock = (await lock?.request('screen').catch(() => null)) ?? null;
  }

  async restart() {
    paused.value = false;
    results.value = null;
    await this.fadeTo(1);
    this.grid();
    screen.value = 'drive';
    this.fadeWant = 0;
  }

  /** Lines everybody up and starts the event. */
  private grid() {
    this.film.stop();
    const { me, setup, course } = this, L = course.t.length;
    me.ai = null;
    me.pose.dirt = 0.08;
    this.racers = [me];
    if (setup.mode === 'race') {
      const start = Math.floor(Math.random() * RIVALS.length), n = clamp(setup.rivals, 1, 9);
      for (let i = 0; i < n; i++) {
        const v = RIVALS[(start + i) % RIVALS.length]!, r = new Racer(v.name, v.look);
        r.id = i + 1;
        r.ai = new AiDriver(r.sim, new Float32Array(1), i * 7.3 + start);
        this.wire(r);
        this.racers.push(r);
      }
      for (const r of this.racers) if (r.ai) r.ai.setProfile(this.profileFor(r));
      // Quickest at the front, you at the back.
      const slots = [...this.racers.slice(1), me];
      slots.forEach((r, i) => r.sim.place(course, this.slot(i), this.lane(i)));
    } else if (setup.mode === 'trial') me.sim.place(course, L - 190, course.t.at(course.line, L - 190), 33);
    else me.sim.place(course, L - 6.4, 0);
    this.clock = 0; this.since = 0; this.lights = 0; this.acc = 0;
    this.hs.reset();
    this.mend(me);
    for (const r of this.racers) { r.begin(L); r.sim.frozen = setup.mode === 'race'; }
    this.order = [...this.racers].sort((a, b) => b.dist - a.dist);
    this.order.forEach((r, i) => (r.place = i + 1));
    this.recording = null;
    this.loadGhost();
    this.medals = medalTimes(course, this.cond.grip);
    this.input.driving = true;
    this.phase = setup.mode === 'race' ? 'intro' : 'run';
    this.rig.shot = this.phase === 'intro' ? 'grid' : 'drive';
    this.fresh();
    hudOn.value = true;
    if (this.phase === 'intro' && settings.value.films) this.film.start(() => this.toLights());
    if (setup.mode === 'trial') say('Out lap', 'The clock starts at the line', undefined, 3);
    if (setup.mode === 'free') say('Free drive', coarse ? 'Change weather and camera at the top right' : 'N changes the weather, C the camera', undefined, 4);
  }

  slot(i: number) {
    return this.course.t.length - 6.4 - i * 8;
  }
  lane(i: number) {
    return (i % 2 ? 1 : -1) * this.course.t.w[0]! * 0.42;
  }

  private profileFor(r: Racer) {
    const k = SKILLS[clamp(this.setup.skill, 0, 3)]!, n = Math.max(1, this.racers.length - 2), rank = clamp((r.id - 1) / n, 0, 1);
    return speedProfile(this.course, this.cond.grip, Math.max(0.6, r === this.me ? 0.9 : k.pace - k.spread * rank));
  }

  pause(on: boolean) {
    if (screen.value !== 'drive') return;
    paused.value = on;
    if (on) envPanel.value = false;
    this.input.driving = !on;
    this.input.release();
  }

  private action(a: Action) {
    if (a === 'pause') {
      if (envPanel.value) envPanel.value = false;
      else if (screen.value === 'drive') this.pause(!paused.value);
      return;
    }
    if (screen.value !== 'drive' || paused.value) return;
    if (a === 'camera') {
      const i = CAMERAS.findIndex((c) => c.id === this.rig.mode), n = CAMERAS[(i + 1) % CAMERAS.length]!;
      set('camera', n.id);
      this.rig.cut();
      this.stage.post.cut();
    } else if (a === 'lights') this.headlights = !this.headlights;
    else if (a === 'wipers') this.wipers = 1 - this.wipers;
    else if (a === 'hud') hudOn.value = !hudOn.value;
    else if (a === 'env' && this.setup.mode === 'free') void this.switchEnv(ENV_ORDER[(ENV_ORDER.indexOf(this.env.id) + 1) % ENV_ORDER.length]!);
    else if (a === 'reset' && this.phase === 'run') void this.rescue();
    else if (a === 'shiftUp' || a === 'shiftDown') { if (!settings.value.autoShift) this.me.sim.shift(a === 'shiftUp' ? 1 : -1); }
  }

  /** Puts the player back on the road, stopped, where they left it. */
  async rescue() {
    if (this.busy) return;
    this.busy = true;
    await this.fadeTo(1);
    this.film.stop();
    this.respawn(this.me, 0);
    this.mend(this.me);
    this.hs.reset();
    this.fresh();
    this.busy = false;
    this.fadeWant = 0;
  }

  private respawn(r: Racer, speed: number) {
    const s = r.sim.q.s;
    r.sim.place(this.course, s, this.course.t.at(this.course.line, s) * 0.8, speed);
    r.lost = 0; r.wrong = 0;
  }

  /** Tells smoothing filters that the picture has jumped. */
  private fresh() {
    for (const r of this.racers) { r.sync(0, 0, 0); r.pose.commit(); }
    this.rig.cut();
    this.fleet.rig.park();
    this.stage.post.cut();
    this.stage.settle();
    this.reframe();
  }
  /** sideways shift of the picture that leaves room for menus */
  frameShift = 0;
  reframe() {
    if (!this.rig) return;
    this.rig.offset(this.phase === 'menu' ? this.frameShift : 0, 0, view.w, view.h);
  }

  // ---- loop ----------------------------------------------------------------

  private frame = (now: number) => {
    requestAnimationFrame(this.frame);
    if (!this.auto) return;
    const ms = now - this.last, cap = settings.value.fpsLimit;
    if (cap && ms < 1000 / cap - 2) return;
    this.last = now;
    if (ms > 0 && ms < 500) this.fps = damp(this.fps, 1000 / ms, 2, ms / 1000);
    this.tick(Math.min(ms / 1000, 0.1));
    if (ms < 250 && !document.hidden) this.stage.adapt(ms, 1000 / (cap || 60));
  };

  tick(dt: number) {
    this.input.update(dt);
    if (!paused.value) this.film.update(dt);
    const world = paused.value ? 0 : dt * this.film.rate;
    if (!paused.value) this.simulate(world);
    this.present(world, dt);
  }

  private simulate(dt: number) {
    const { me, racers, cond } = this, L = this.course.t.length, c = this.input.c, set = settings.value;
    this.since += dt;
    this.flow();
    if (this.phase === 'run' || this.phase === 'over') this.assist(dt);
    this.acc += dt;
    const sims = racers.map((r) => r.sim);
    if (!me.ai) { me.sim.input.throttle = c.throttle; me.sim.input.brake = c.brake; me.sim.input.handbrake = c.handbrake; }
    while (this.acc >= STEP) {
      this.acc -= STEP; this.simTime += STEP;
      if (this.phase === 'run' || this.phase === 'over') this.clock += STEP;
      if (!me.ai) me.sim.input.steer = this.hs.update(STEP, me.sim, clamp(c.steer * set.sensitivity, -1, 1), c.analog, set.steerHelp, cond);
      if (!me.ai && set.help && this.phase === 'run') {
        me.sim.input.throttle = c.throttle; me.sim.input.brake = c.brake;
        slowForBend(me.sim, cond, this.safe, set.help);
      }
      for (const r of racers) { r.ai?.update(STEP, cond, sims); r.sim.step(STEP, cond); }
      for (let i = 0; i < sims.length; i++) for (let j = i + 1; j < sims.length; j++) this.touch(sims[i]!, sims[j]!);
    }
    if (this.phase !== 'run' && this.phase !== 'over') return;
    for (const r of racers) {
      if (r.advance(this.clock, L, dt)) this.lapDone(r);
      else if (r === me && r.lap === 0 && r.dist < 40 && this.setup.mode === 'trial' && !this.recording) this.recording = new Ghost();
      this.watch(r, dt);
    }
    this.order.sort((a, b) => (a.finish && b.finish ? a.finish - b.finish : a.finish ? -1 : b.finish ? 1 : b.dist - a.dist));
    this.order.forEach((r, i) => (r.place = i + 1));
  }

  /** Turns every blow a car takes into dents, sparks and leaves. */
  private wire(r: Racer) {
    const rgb = new THREE.Color();
    r.sim.onHit = (v, x, z, nx, nz, kind) => {
      if (v < 2.2) return;
      const s = r.sim, L = s.axis(0), F = s.axis(2), dx = x - s.px, dz = z - s.pz, set = settings.value;
      if (set.damage) {
        // Cars give way to each other, walls and trees do not.
        r.damage.take(kind === -2 ? v * 0.62 : v, dx * L[0] + dz * L[2], dx * F[0] + dz * F[2], nx * L[0] + nz * L[2], nx * F[0] + nz * F[2]);
        if (r === this.me && set.damage === 2) { s.wear = r.damage.power; s.pull = r.damage.pull; }
      }
      const now = this.simTime;
      if (now - r.bang < 0.14) return;
      r.bang = now;
      if (r === this.me && v > 11 && set.crashCam && this.phase === 'run' && !r.ai) this.film.crash(v, nx, nz);
      if (s.speed * s.speed + v * v > 4 && r.pose.pos.distanceToSquared(this.stage.camera.position) < 140 * 140) {
        rgb.set(r.pose.look.paint);
        const tree = kind === Solid.Fir || kind === Solid.Oak || kind === Solid.OldTree || kind === Solid.Palm;
        this.fx.impact(s, [rgb.r, rgb.g, rgb.b], v, x, z, nx, nz, tree ? 'tree' : kind === -1 ? 'wall' : kind === -2 ? 'car' : 'metal');
      }
    };
  }
  /** seconds of simulated time since the page opened */
  private simTime = 0;

  /** Makes a car as good as new. */
  private mend(r: Racer) {
    r.damage.mend();
    r.sim.wear = 1; r.sim.pull = 0; r.bang = -9;
  }

  private touch(a: CarSim, b: CarSim) {
    const dx = a.px - b.px, dz = a.pz - b.pz;
    if (dx * dx + dz * dz < 24) collideCars(a, b);
  }

  /** Moves the event through its stages. */
  private flow() {
    if (this.phase === 'intro') {
      const eager = this.since > 0.6 && this.input.c.throttle > 0.5 && this.input.device !== 'touch';
      if (this.film.on ? eager : eager || this.since > 3.6) { if (this.film.on) this.film.skip(); else this.toLights(); }
    } else if (this.phase === 'lights') {
      this.lights = Math.min(5, Math.floor(this.since / 0.8));
      if (this.since > this.hold) {
        this.phase = 'run'; this.since = 0; this.lights = 0;
        for (const r of this.racers) r.sim.frozen = false;
        say('Go', '', 'good', 1.1);
      }
    }
  }

  private toLights() {
    this.phase = 'lights'; this.since = 0; this.rig.shot = 'drive';
    this.hold = 5 * 0.8 + 0.5 + Math.random() * 1.1;
  }

  /** Slipstream, and a light touch on rivals to keep the race close. */
  private assist(dt: number) {
    const k = SKILLS[clamp(this.setup.skill, 0, 3)]!;
    for (const r of this.racers) {
      let tow = 0;
      if (r.sim.speed > 28) for (const o of this.racers) {
        if (o === r) continue;
        const ds = loopDelta(o.sim.q.s, r.sim.q.s, this.course.t.length), dd = Math.abs(o.sim.q.d - r.sim.q.d);
        if (ds > 4 && ds < 38) tow = Math.max(tow, (1 - ds / 38) * sat(1.9 - dd) * smooth(28, 48, r.sim.speed));
      }
      let p = 1 + 0.09 * tow;
      if (r.ai && r !== this.me && this.setup.mode === 'race') {
        const gap = r.dist - this.me.dist, help = clamp(-gap / 500, -0.05, 0.05) * (this.setup.skill === 3 ? 0.4 : 1);
        p *= k.power * (1 + help);
        r.ai.pace = damp(r.ai.pace, 1 + help * 0.45, 1, dt);
      }
      r.sim.power = damp(r.sim.power, p, 4, dt);
    }
  }

  /** Frees stuck cars and warns about driving the wrong way. */
  private watch(r: Racer, dt: number) {
    const q = r.sim.q, off = Math.abs(q.d) > this.course.t.w[q.i]! + 1.2;
    if (r.ai && this.since > 3) {
      r.lost = r.sim.speed < 3.5 ? r.lost + dt : off ? r.lost + dt * 0.35 : Math.max(0, r.lost - dt * 2);
      const clear = this.racers.every((o) => o === r || Math.abs(loopDelta(o.sim.q.s, q.s, this.course.t.length)) > 9);
      if (r.lost > 3.2 && (clear || r.lost > 7)) this.respawn(r, 12);
    }
    if (r === this.me && !r.ai && this.phase === 'run') {
      // Nose against something and going nowhere.
      this.jam = r.sim.speed < 1.5 && this.input.c.throttle > 0.4 && this.since > 3 ? this.jam + dt : 0;
      if (this.jam > 1.8 && !banner.value) { this.jam = 0; say('Stuck?', this.input.device === 'pad' ? 'Back button puts you on the road' : this.input.device === 'touch' ? 'Tap reset to get back on the road' : 'Press R to get back on the road', undefined, 2.4); }
    }
    if (r === this.me && r.wrong > 1.2 && this.phase === 'run' && (!banner.value || banner.value.secs === 1.3)) say('Wrong way', '', 'bad', 1.3);
  }

  private lapDone(r: Racer) {
    const { me, setup } = this;
    if (setup.mode === 'race') {
      if (!r.finish && r.lap >= setup.laps) {
        r.finish = r.lapStart;
        if (r === me) this.finished();
      } else if (r === me && r.lap === setup.laps - 1) say('Final lap', fmt(r.lastLap), undefined, 2.4);
      else if (r === me) say(`Lap ${r.lap + 1}`, fmt(r.lastLap), r.lastLap === r.bestLap && r.laps.length > 1 ? 'good' : undefined, 2);
      return;
    }
    if (r !== me) return;
    const key = recordKey(this.course.def.id, this.env.id), old = records.value[key];
    const g = this.recording;
    if (!old || r.lastLap < old.time) {
      if (g) { g.time = r.lastLap; this.ghost = g; }
      records.value = { ...records.value, [key]: { time: r.lastLap, splits: r.lastSplits, date: Date.now(), env: this.env.id, track: this.course.def.id, ghost: g?.encode() } };
      say(fmt(r.lastLap), old ? `New record, ${(old.time - r.lastLap).toFixed(3)} s faster` : 'First time on the board', 'best', 3.4);
    } else say(fmt(r.lastLap), `+${(r.lastLap - old.time).toFixed(3)} to your best`, undefined, 3);
    this.recording = setup.mode === 'trial' ? new Ghost() : null;
  }

  private loadGhost() {
    const r = this.course && records.value[recordKey(this.course.def.id, this.env.id)];
    this.ghost = r?.ghost ? Ghost.decode(r.ghost, r.time) : null;
  }

  private finished() {
    this.phase = 'over';
    this.since = 0;
    const p = this.racers.filter((r) => r.finish && r !== this.me).length + 1;
    say(p === 1 ? 'Winner' : `P${p}`, 'Chequered flag', p <= 3 ? 'best' : undefined, 3.2);
    // The car drives itself home while the results come up.
    this.me.ai = new AiDriver(this.me.sim, this.profileFor(this.me), 3);
    this.input.driving = false;
    const show = () => { if (this.phase === 'over' && screen.value === 'drive') this.showResults(); };
    if (!settings.value.films) return void window.setTimeout(show, 3400);
    if (p === 1) this.film.win(fmt(this.me.finish), show);
    else this.film.loss(p, fmt(this.me.finish), show);
  }

  /** Ends a time trial or free drive session. */
  endSession() {
    paused.value = false;
    this.phase = 'over';
    this.me.ai = new AiDriver(this.me.sim, this.profileFor(this.me), 3);
    this.input.driving = false;
    this.showResults();
  }

  private showResults() {
    const { me, setup } = this, L = this.course.t.length;
    this.rig.shot = 'track';
    this.rig.cut();
    const list = this.order.map((r) => {
      // Anyone still out there gets a time from their pace so far.
      const total = setup.laps * L, est = r.finish || this.clock + (total - r.dist) / Math.max(15, r.dist / Math.max(this.clock, 1));
      return { r, est };
    }).sort((a, b) => a.est - b.est);
    const win = list[0]!;
    const rows: ResultRow[] = list.map(({ r, est }, i) => ({
      place: i + 1, name: r === me ? profile.value.name : r.name, number: r.pose.look.number, paint: r.pose.look.paint, you: r === me, time: est,
      gap: i ? `+${(est - win.est).toFixed(3)}` : '', best: r.bestLap, laps: r.laps.length,
    }));
    const best = me.bestLap, rec = records.value[recordKey(this.course.def.id, this.env.id)];
    results.value = {
      setup, rows, fastest: Math.min(...rows.map((r) => r.best || Infinity)), laps: [...me.laps], best, medals: this.medals,
      record: !!best && !!rec && Math.abs(rec.time - best) < 1e-6,
    };
    screen.value = 'results';
  }

  // ---- drawing -------------------------------------------------------------

  private present(dt: number, real: number) {
    const { stage, me, rig } = this, wet = G.uWx.value.x, h = this.acc;
    const poses: CarPose[] = [];
    for (const r of this.racers) {
      r.sync(h, dt, wet);
      r.pose.head = damp(r.pose.head, this.headlights ? 1 : 0, 9, real);
      r.pose.tail = r.pose.head;
      poses.push(r.pose);
    }
    if (this.setup.mode === 'trial' && this.phase === 'run' && me.lap >= 0) {
      const t = this.clock - me.lapStart;
      this.recording?.record(t, me.pose);
      if (this.ghost && this.ghost !== this.recording && this.ghost.play(t, this.ghostPose)) {
        const d = this.ghostPose.pos.distanceTo(me.pose.pos);
        this.ghostPose.look = me.pose.look;
        this.ghostPose.ghost = 0.35 + 0.3 * smooth(5, 25, d);
        this.ghostPose.visible = d > 3.2;
        poses.push(this.ghostPose);
      }
    }
    rig.update(real, me.pose, me.sim, this.phase === 'run' || this.phase === 'lights' ? this.input.c : null, this.film.on ? this.film.intro : this.phase === 'intro' ? sat(this.since / 3.4) : 0);
    this.fleet.firstPerson = rig.inside;
    this.beams();
    stage.boxes = poses.filter((p) => p.visible).map((p) => ({ p, d: p.pos.distanceToSquared(stage.camera.position) })).sort((a, b) => a.d - b.d).slice(0, 6).map(({ p }) => ({ cur: p.matrix, prev: p.prevMatrix }));
    stage.cubeCenter.copy(me.pose.pos).y += 0.75;
    const v = me.sim, d = this.fleet.dash, k = settings.value.units;
    d.rpm = v.rpm; d.speed = Math.abs(v.speed) * 3.6; d.gear = v.gear; d.mph = k === 'mph';
    d.oil = damp(d.oil, 88 + 34 * v.throttleOut * sat(v.rpm / 8000), 0.12, dt);
    d.time = clockText(me.lap < 0 ? 0 : this.clock - me.lapStart); d.last = me.lastLap ? fmt(me.lastLap) : '–'; d.best = me.bestLap ? fmt(me.bestLap) : '–';
    d.delta = this.setup.mode === 'trial' ? this.delta() : null;
    // The windscreen cracks on the side that took the blow.
    const z = me.damage.z;
    this.fleet.rig.crack(clamp((z[0]! - z[2]!) * 0.5, -0.45, 0.45), smooth(0.45, 1, Math.max(me.damage.front, z[3]! * 0.7, z[4]! * 0.7)));
    d.note = this.setup.mode === 'race' ? `P${me.place}  Lap ${clamp(me.lap + 1, 1, this.setup.laps)}/${this.setup.laps}` : this.env.name;
    this.fleet.wipe = this.wipers * Math.max(G.uWx.value.z, G.uWx.value.w * 0.4);
    this.fleet.dt = dt;
    this.fleet.update(poses, stage.camera);
    this.world.update(stage.camera.position);
    this.fx.update(dt, this.racers.map((r): FxCar => ({ id: r.id, sim: r.sim, pose: r.pose })), poses, rig.inside, me.pose);
    this.world.startOn.value = this.lights;
    const set = settings.value;
    G.uGuide.value.set(!me.ai && (this.phase === 'run' || this.phase === 'lights') ? set.guide : 0, Math.max(me.sim.speed, 0), Math.sqrt(this.cond.grip) * 0.97, me.sim.q.s);
    const f = stage.post;
    f.stillWithin = rig.inside ? 1.35 : 0;
    f.fade = f.fade < this.fadeWant ? Math.min(this.fadeWant, f.fade + real * 4.5) : Math.max(this.fadeWant, f.fade - real * 2.2);
    stage.render(Math.max(real, 1e-3));
    if (me.sim.hit > 1.5) this.input.rumble(me.sim.hit / 12, 0.4, 120);
    this.onFrame(real);
    this.onSound(real);
  }
  /** the HUD hooks in here */
  onFrame: (dt: number) => void = () => {};
  /** and the sound here */
  onSound: (dt: number) => void = () => {};

  private fwd = new THREE.Vector3();
  private up = new THREE.Vector3();
  /** Feeds the nearest cars' lamps to every lit material. */
  private beams() {
    const u = G.uCL.value, cam = this.stage.camera.position, me = this.me;
    const near = this.racers.filter((r) => r.pose.head > 0.01 || r.pose.brake).sort((a, b) => (a === me ? -1 : b === me ? 1 : a.pose.pos.distanceToSquared(cam) - b.pose.pos.distanceToSquared(cam)));
    const n = Math.min(this.stage.q.carLights, near.length), dark = Math.max(G.uNight.value, 0.15);
    for (let i = 0; i < n; i++) {
      const { pose: p } = near[i]!;
      this.fwd.set(0, 0, 1).applyQuaternion(p.quat); this.up.set(0, 1, 0).applyQuaternion(p.quat);
      u[i * 3]!.set(p.pos.x, p.pos.y, p.pos.z, p.head * dark);
      u[i * 3 + 1]!.set(this.fwd.x, this.fwd.y, this.fwd.z, (p.tail * 0.5 + p.brake * 2.4) * dark);
      u[i * 3 + 2]!.set(this.up.x, this.up.y, this.up.z, 0);
    }
    G.uCLn.value = n;
  }

  /** Gap in seconds between two cars, from how long the road between them takes. */
  gap(a: Racer, b: Racer) {
    if (a.finish && b.finish) return b.finish - a.finish;
    return Math.max(0, a.dist - b.dist) / Math.max(12, b.sim.speed);
  }

  /** Time against the reference lap, negative when ahead. */
  delta() {
    const g = this.ghost, me = this.me;
    if (!g || me.lap < 0) return null;
    const s = me.dist - me.lap * this.course.t.length;
    return s > 15 ? this.clock - me.lapStart - g.timeAt(s, this.course) : null;
  }

  distanceTo(s: number) {
    return mod(s - this.me.sim.q.s, this.course.t.length);
  }
}

export const fmt = (t: number) => {
  const ms = Math.max(0, Math.round(t * 1000)), m = Math.floor(ms / 60000), s = (ms % 60000) / 1000;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(3)}`;
};

const clockText = (t: number) => fmt(t).slice(0, -2);

/** Extra slip on standing water or polished ice, read from the same noise that draws it. */
function slickness(e: EnvDef) {
  if (!e.patchy) return undefined;
  const edge = 1.05 - 0.55 * e.puddles;
  return (x: number, z: number) => {
    const u = x * 0.0087, v = z * 0.0087, g = noiseAt(1, u, v);
    if (e.snow) return e.patchy * smooth(0.66, 0.74, noiseAt(2, u, v) * 0.5 + g * 0.5);
    return e.patchy * smooth(0, 0.055, noiseAt(0, u, v) * 0.55 + g * 0.27 + noiseAt(0, x * 0.053, z * 0.053) * 0.18 - edge);
  };
}

/** Gold, silver and bronze lap times, worked out from how fast the car can really go in these conditions. */
export function medalTimes(c: Course, grip: number): [number, number, number] {
  const v = speedProfile(c, grip, 0.97);
  let t = 0;
  for (let i = 0; i < v.length; i++) t += c.t.ds / v[i]!;
  return [t * 1.03, t * 1.075, t * 1.15];
}
