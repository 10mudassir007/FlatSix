import { effect } from '@preact/signals';
import * as THREE from 'three';
import { clamp, damp, sat, smooth } from '../core/math';
import { G } from '../gfx/globals';
import type { Game } from '../game/game';
import { settings } from '../game/options';
import type { Racer } from '../game/racer';
import { banner, paused, screen } from '../game/state';
import { RPM_MAX } from '../sim/car';
import { Surf } from '../world/course';
import engineUrl from './engine.worklet?worker&url';
import { renderMusic } from './music';
import { echoes, makeSounds, type SoundId } from './sounds';

/** Speed of sound, m/s. */
const C = 340;
/** Rivals heard at once. */
const NEARBY = 3;

/** A gain or filter setting that glides to its value and is left alone while nothing changes. */
class Knob {
  private last = NaN;
  constructor(private p: AudioParam, private tau = 0.03) {}
  to(v: number) {
    if (!(Math.abs(v - this.last) > Math.abs(this.last) * 0.004 + 1e-5) && this.last === this.last) return;
    this.last = v;
    this.p.setTargetAtTime(v, 0, this.tau);
  }
}

/** Endless sound with its own volume, tone and pitch. */
interface Loop { vol: Knob; tone: Knob; rate: Knob }
interface Engine { rpm: AudioParam; load: AudioParam; mesh: AudioParam; out: Knob; tone: Knob; pan: Knob; echo: Knob; inner?: Knob; innerTone?: Knob; car: Racer | null; far: number; shift: number }

/** Everything heard. It watches the game from outside; the game does not know it is there. */
export class GameAudio {
  ctx: AudioContext | null = null;
  private sounds: Record<SoundId, AudioBuffer> | null = null;
  private music: AudioBuffer | null = null;
  private world!: GainNode;
  private ui!: GainNode;
  private fx!: GainNode;
  private engines!: GainNode;
  private room!: GainNode;
  private knobs!: { master: Knob; world: Knob; engines: Knob; fx: Knob; music: Knob; room: Knob };
  private loops = {} as Record<string, Loop>;
  private me: Engine | null = null;
  private near: Engine[] = [];
  private hits = new Map<number, { last: number; at: number }>();
  private gear = 1;
  private lit = 0;
  private phase = '';
  private kerbT = 0;
  private lastTick = 0;
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();

  constructor(private game: Game) {
    // Sounds are worked out while the menu is up; browsers only let them play after a first click or key.
    const idle = () => new Promise((r) => ('requestIdleCallback' in window ? requestIdleCallback(r, { timeout: 400 }) : setTimeout(r, 30)));
    const made = makeSounds(idle);
    const wake = () => {
      removeEventListener('pointerdown', wake, true); removeEventListener('keydown', wake, true); removeEventListener('gamepadconnected', wake, true);
      void this.open(made);
    };
    addEventListener('pointerdown', wake, true); addEventListener('keydown', wake, true); addEventListener('gamepadconnected', wake, true);
    document.addEventListener('visibilitychange', () => void (document.hidden ? this.ctx?.suspend() : this.ctx?.resume()));
    game.fx.onThunder = (d) => this.thunder(d);
    this.buttons();
    effect(() => {
      const tone = banner.value?.tone;
      if (tone === 'best') this.play('best', 0.5, this.ui);
      else if (tone === 'bad') this.play('wrong', 0.35, this.ui);
    });
  }

  private async open(made: Promise<Record<SoundId, AudioBuffer>>) {
    const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' }));
    void ctx.resume();
    const gain = (v: number, to: AudioNode) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
    // A limiter keeps a full grid, thunder and a crash from ever clipping.
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -9; limit.knee.value = 8; limit.ratio.value = 14; limit.attack.value = 0.004; limit.release.value = 0.16;
    limit.connect(ctx.destination);
    const master = gain(0, limit), music = gain(0, master);
    this.world = gain(0, master);
    this.ui = gain(0.5, master);
    this.engines = gain(1, this.world);
    this.fx = gain(1, this.world);
    const verb = ctx.createConvolver();
    verb.buffer = echoes(ctx.sampleRate, 1.7);
    this.room = gain(0, verb);
    verb.connect(this.world);
    this.knobs = {
      master: new Knob(master.gain, 0.05), world: new Knob(this.world.gain, 0.09), engines: new Knob(this.engines.gain), fx: new Knob(this.fx.gain),
      music: new Knob(music.gain, 0.6), room: new Knob(this.room.gain, 0.3),
    };
    const sounds = (this.sounds = await made);

    const loop = (name: string, id: SoundId, kind: BiquadFilterType, f: number, q = 0.7, pan = 0) => {
      const s = ctx.createBufferSource(), t = ctx.createBiquadFilter(), g = gain(0, this.fx);
      s.buffer = sounds[id]; s.loop = true; t.type = kind; t.frequency.value = f; t.Q.value = q;
      s.connect(t);
      if (pan) { const p = ctx.createStereoPanner(); p.pan.value = pan; t.connect(p).connect(g); } else t.connect(g);
      s.start(0, Math.random() * sounds[id].duration);
      this.loops[name] = { vol: new Knob(g.gain, 0.045), tone: new Knob(t.frequency, 0.06), rate: new Knob(s.playbackRate, 0.05) };
    };
    loop('roar', 'air', 'bandpass', 200, 0.6); loop('hiss', 'air', 'highpass', 2100); loop('wind', 'air', 'bandpass', 500, 0.5);
    loop('squealF', 'squeal', 'lowpass', 7000); loop('squealR', 'squeal', 'lowpass', 5500); loop('loose', 'gravel', 'lowpass', 8000); loop('kerb', 'kerb', 'lowpass', 3000);
    loop('scrape', 'scrape', 'lowpass', 7500); loop('rainOut', 'rainOut', 'lowpass', 9000); loop('rainIn', 'rainIn', 'lowpass', 6000);
    loop('waves', 'waves', 'lowpass', 5000, 0.7, 0.35); loop('birds', 'birds', 'lowpass', 9000, 0.7, -0.3); loop('crickets', 'crickets', 'lowpass', 8000, 0.7, 0.4); loop('city', 'city', 'lowpass', 2400); loop('crowd', 'crowd', 'lowpass', 4500);

    try {
      await ctx.audioWorklet.addModule(engineUrl);
      this.me = this.engine(0);
      this.near = Array.from({ length: this.game.stage.q.id === 'low' ? 2 : NEARBY }, (_, i) => this.engine(i + 1));
    } catch (e) {
      // Engines need a secure page (https or localhost). Everything else still plays.
      console.warn('No engine sound:', e);
    }
    if (!settings.value.music) await new Promise<void>((r) => { const off = settings.subscribe((s) => { if (s.music) { r(); setTimeout(() => off()); } }); });
    this.music = await renderMusic();
    const m = ctx.createBufferSource();
    m.buffer = this.music; m.loop = true;
    m.connect(music); m.start();
  }

  private engine(i: number): Engine {
    const ctx = this.ctx!, mine = i === 0;
    const n = new AudioWorkletNode(ctx, 'flat-six', { numberOfInputs: 0, numberOfOutputs: mine ? 2 : 1, outputChannelCount: mine ? [2, 1] : [1], processorOptions: { seed: i * 3 } });
    const tone = ctx.createBiquadFilter(), g = ctx.createGain(), pan = ctx.createStereoPanner(), echo = ctx.createGain();
    tone.type = 'lowpass'; tone.Q.value = 0.5; g.gain.value = 0; echo.gain.value = 0;
    n.connect(tone, 0).connect(g).connect(pan).connect(this.engines);
    g.connect(echo).connect(this.room);
    const p = (k: string) => n.parameters.get(k)!;
    const e: Engine = { rpm: p('rpm'), load: p('load'), mesh: p('mesh'), out: new Knob(g.gain), tone: new Knob(tone.frequency), pan: new Knob(pan.pan), echo: new Knob(echo.gain, 0.2), car: mine ? this.game.me : null, far: 0, shift: 1 };
    if (mine) {
      const t2 = ctx.createBiquadFilter(), g2 = ctx.createGain();
      t2.type = 'lowpass'; t2.Q.value = 0.5; g2.gain.value = 0;
      n.connect(t2, 1).connect(g2).connect(this.engines);
      e.inner = new Knob(g2.gain); e.innerTone = new Knob(t2.frequency);
    }
    return e;
  }

  private play(id: SoundId, vol: number, to: AudioNode = this.fx, rate = 1, pan = 0, after = 0, cut = 0) {
    const { ctx, sounds } = this;
    if (!ctx || !sounds || ctx.state !== 'running' || vol < 0.003) return;
    const s = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner();
    s.buffer = sounds[id]; s.playbackRate.value = rate; g.gain.value = vol; p.pan.value = clamp(pan, -1, 1);
    let from: AudioNode = s;
    if (cut) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cut; from = s.connect(f); }
    from.connect(g).connect(p).connect(to);
    s.start(after ? ctx.currentTime + after : 0);
  }

  /** @param d metres to the flash; the sound takes its time getting here */
  private thunder(d: number) {
    const inside = this.game.rig.inside ? 0.6 : 1;
    this.play(Math.random() < 0.5 ? 'thunder0' : 'thunder1', (1.5 / (1 + d / 900)) * inside, this.fx, 0.85 + Math.random() * 0.25, Math.random() * 1.2 - 0.6, d / C, 5200 / (1 + d / 450));
  }

  /** Soft clicks for the menus, whether by mouse, keys or pad. */
  private buttons() {
    const el = (e: Event) => (e.target as Element | null)?.closest?.('button, input[type=range]') ?? null;
    let last: Element | null = null;
    const over = (e: Event) => {
      const b = el(e), t = performance.now();
      if (!b || b === last || b.closest('.touch')) { if (!b) last = null; return; }
      last = b;
      if (t - this.lastTick < 45) return;
      this.lastTick = t;
      this.play('tick', 0.22, this.ui);
    };
    document.addEventListener('pointerover', over);
    document.addEventListener('focusin', over);
    document.addEventListener('click', (e) => {
      const b = el(e);
      if (b && !b.closest('.touch') && b.tagName === 'BUTTON') this.play(b.classList.contains('back') ? 'back' : 'pick', 0.4, this.ui);
    });
  }

  /** Where a car is heard from: distance, side, and how its approach bends the pitch. */
  private hear(e: Engine, car: Racer, dt: number, jump: boolean) {
    const cam = this.game.stage.camera;
    this.a.copy(car.pose.pos).sub(cam.position);
    const d = this.a.length(), side = this.a.dot(this.b.setFromMatrixColumn(cam.matrixWorld, 0)) / Math.max(d, 2.5), ahead = -this.a.dot(this.b.setFromMatrixColumn(cam.matrixWorld, 2)) / Math.max(d, 2.5);
    const v = jump || dt <= 0 ? 0 : clamp((d - e.far) / dt, -110, 110);
    e.far = d;
    e.shift = jump ? 1 : damp(e.shift, C / (C + v), 9, dt);
    return { d, side, ahead };
  }

  /** @param dt real seconds since the last call */
  update(dt: number) {
    const { ctx, game: g, loops: L } = this;
    if (!ctx || !this.sounds || !L.crowd) return;
    const s = settings.value, k = this.knobs, me = g.me, v = me.sim, scr = screen.value, driving = scr === 'drive', inside = g.rig.inside;
    k.master.to(s.master ** 1.6 * 1.15); k.engines.to(s.engine ** 1.6); k.fx.to(s.effects ** 1.6);
    k.music.to(!driving || paused.value ? s.music ** 1.6 * 0.55 : 0);
    k.world.to(paused.value ? 0 : driving ? 1 : scr === 'results' ? 0.35 : 0.5);
    const theme = g.world.def.theme, wx = G.uWx.value, wet = wx.x, snow = wx.w, night = G.uNight.value;
    const roof = g.world.shelter;
    k.room.to(((theme === 'city' ? 0.5 : theme === 'coast' || theme === 'loch' ? 0.1 : theme === 'pass' ? 0.28 : 0.2) * (1 - 0.6 * snow)) * (1 - roof) + 1.1 * roof);

    // ---- engines
    const onboard = g.rig.shot === 'drive', cam = g.rig.mode, chase = onboard && (cam === 'chase' || cam === 'far');
    const running = g.phase !== 'menu';
    if (this.me) {
      const e = this.me, h = this.hear(e, me, dt, onboard);
      e.rpm.value = v.rpm * e.shift;
      e.load.value = v.shifting > 0 || v.rpm > RPM_MAX ? 0 : v.throttleOut;
      e.mesh.value = ((Math.abs(v.speed) / 0.335 / (2 * Math.PI)) * 3.44 * 27) * e.shift;
      e.out.to(!running ? 0 : inside ? 0.5 : chase ? (cam === 'far' ? 0.62 : 0.72) : onboard ? 0.5 : 4.5 / (4 + h.d));
      e.tone.to(inside ? 1500 : chase ? 9500 : onboard ? 3400 : 15000 / (1 + h.d / 30));
      e.pan.to(onboard ? 0 : clamp(h.side, -0.8, 0.8));
      e.echo.to(!running ? 0 : inside ? 0.12 : 0.5);
      e.inner!.to(!running ? 0 : inside ? 0.85 : chase ? 0.2 : onboard ? 0.5 : 0);
      e.innerTone!.to(inside ? 7500 : 4000);
    }
    const others = running ? g.racers.filter((r) => r !== me).map((r) => ({ r, d: r.pose.pos.distanceTo(g.stage.camera.position) - (this.near.some((n) => n.car === r) ? 6 : 0) })).filter((o) => o.d < 220).sort((a, b) => a.d - b.d).slice(0, this.near.length) : [];
    for (const n of this.near) if (n.car && !others.some((o) => o.r === n.car)) n.car = null;
    for (const { r } of others) if (!this.near.some((n) => n.car === r)) { const n = this.near.find((q) => !q.car); if (n) { n.car = r; n.far = -1; } }
    for (const e of this.near) {
      if (!e.car) { e.out.to(0); e.echo.to(0); continue; }
      const q = e.car.sim, h = this.hear(e, e.car, dt, e.far < 0);
      e.rpm.value = q.rpm * e.shift; e.load.value = q.shifting > 0 ? 0 : q.throttleOut;
      // Exhausts point backwards, so a car ahead is louder than one behind.
      e.out.to((0.62 * (0.72 + 0.28 * h.ahead)) / (1 + (h.d / 7.5) ** 1.35) * (inside ? 0.6 : 1));
      e.tone.to((inside ? 2600 : 11000) / (1 + h.d / 45));
      e.pan.to(clamp(h.side * 0.85, -0.85, 0.85));
      e.echo.to(0.35 / (1 + h.d / 60));
    }

    // ---- tyres and air
    const sp = Math.abs(v.speed), here = onboard ? 1 : 0.5 * sat(1 - (g.stage.camera.position.distanceTo(me.pose.pos) - 6) / 60);
    let road = 0, loose = 0, kerb = 0, sf = 0, sr = 0;
    v.wheels.forEach((w, i) => {
      if (!w.ground) return;
      if (w.kind === Surf.Gravel || w.kind === Surf.Grass) { loose += w.kind === Surf.Gravel ? 0.25 : 0.14; return; }
      road += 0.25;
      if (w.kind === Surf.Kerb) kerb += 0.34;
      const slide = Math.hypot(w.slipLat, w.slipLong * Math.max(sp, 2.6)), q = smooth(0.85, 1.9, w.slip) * smooth(1.2, 7, slide) * sat(w.load / 3800);
      if (i < 2) sf = Math.max(sf, q); else sr = Math.max(sr, q);
    });
    const dry = (1 - wet * 0.92) * (1 - snow), on = running ? here : 0, near = inside ? 0.62 : 1;
    L.roar!.vol.to(on * road * (sp / 62) ** 1.15 * (1 - 0.65 * snow) * (inside ? 0.62 : 0.4)); L.roar!.tone.to(130 + sp * (inside ? 3.2 : 5.5));
    L.hiss!.vol.to(on * road * wet * sat(sp / 48) ** 1.2 * (inside ? 0.12 : 0.24));
    L.wind!.vol.to(on * (sp / 78) ** 2 * (inside ? 0.42 : chase ? 0.36 : onboard ? 0.7 : 0)); L.wind!.tone.to(260 + sp * 9);
    L.squealF!.vol.to(on * sf * dry * 0.42 * near); L.squealF!.rate.to(0.92 + 0.2 * sat(sp / 55) + 0.12 * sf);
    L.squealR!.vol.to(on * sr * dry * 0.42 * near); L.squealR!.rate.to(0.76 + 0.2 * sat(sp / 55) + 0.12 * sr);
    const crunch = snow * road * (0.35 + 0.65 * Math.max(sf, sr));
    L.loose!.vol.to(on * (loose * sat(sp / 16) * 0.75 + crunch * sat(sp / 14) * 0.5)); L.loose!.rate.to(0.55 + sat(sp / 50) * 0.7 - 0.2 * snow); L.loose!.tone.to(snow > 0.5 ? 1500 : 7500);
    this.kerbT = damp(this.kerbT, sat(kerb), 30, dt);
    L.kerb!.vol.to(on * this.kerbT * sat(sp / 9) * 0.5 * (inside ? 1.1 : 0.8)); L.kerb!.rate.to(clamp(sp / 13, 0.4, 5)); L.kerb!.tone.to(inside ? 900 : 2400);
    L.scrape!.vol.to(on * v.scrape * sat(sp / 6) * 0.6); L.scrape!.rate.to(0.8 + 0.35 * sat(sp / 50));

    // ---- places and weather
    const fall = wx.z * (1 - 0.92 * roof), calm = 1 / (1 + (sp / 14) ** 2) * (inside ? 0.45 : 1), still = (1 - sat(fall * 2)) * (1 - snow);
    L.rainOut!.vol.to(fall * (inside ? 0.1 : 0.34)); L.rainIn!.vol.to(fall * (inside ? 0.3 : 0));
    L.waves!.vol.to(theme === 'coast' ? 0.5 * calm : theme === 'loch' ? 0.22 * calm * (1 - roof) : 0);
    L.birds!.vol.to(theme === 'city' ? 0 : (theme === 'redwood' ? 0.34 : 0.2) * (1 - roof) * calm * still * (1 - smooth(0.2, 0.5, night)));
    L.crickets!.vol.to(theme === 'city' ? 0 : 0.1 * calm * still * smooth(0.6, 0.9, night));
    L.city!.vol.to(theme === 'city' ? 0.55 * (0.35 + 0.65 * calm) : theme === 'sindh' ? 0.3 * (0.35 + 0.65 * calm) : 0);
    const len = g.course.t.length, ds = Math.abs(((v.q.s + len / 2) % len) - len / 2);
    L.crowd!.vol.to(running && g.setup.mode !== 'free' ? (0.34 * (g.phase === 'intro' || g.phase === 'lights' ? 1 : 0.75) * (inside ? 0.4 : 1)) / (1 + (ds / 110) ** 2) : 0);

    // ---- things that happen
    if (running) {
      if (v.gear !== this.gear) {
        if (onboard) { this.play('clunk', inside ? 0.5 : 0.2, this.fx, 0.92 + Math.random() * 0.16); if (v.gear > this.gear && v.throttleOut > 0.55 && v.rpm > 6200) this.play('crack', inside ? 0.16 : 0.34, this.engines, 0.9 + Math.random() * 0.25); }
        this.gear = v.gear;
      }
      for (const r of g.racers) this.knock(r, inside, dt);
      if (g.phase === 'lights' && g.lights > this.lit) this.play('light', 0.34, this.ui);
      if (this.phase === 'lights' && g.phase === 'run') this.play('go', 0.36, this.ui);
    }
    this.lit = g.phase === 'lights' ? g.lights : 0;
    this.phase = g.phase;
  }

  private knock(r: Racer, inside: boolean, dt: number) {
    const h = this.hits.get(r.id) ?? { last: 0, at: 0 }, now = r.sim.hit;
    h.at -= dt;
    if (now > 1.1 && now > h.last * 1.25 && h.at <= 0) {
      const d = r === this.game.me ? 0 : r.pose.pos.distanceTo(this.game.stage.camera.position);
      this.a.copy(r.pose.pos).sub(this.game.stage.camera.position);
      const pan = d ? this.a.dot(this.b.setFromMatrixColumn(this.game.stage.camera.matrixWorld, 0)) / Math.max(d, 3) : 0;
      this.play(`impact${Math.floor(Math.random() * 3)}` as SoundId, (sat(now / 13) ** 0.7 * 0.95) / (1 + d / 12), this.fx, 0.85 + Math.random() * 0.3, pan * 0.8, 0, inside ? 3800 : 9000);
      h.at = 0.11;
    }
    h.last = now;
    this.hits.set(r.id, h);
  }
}
