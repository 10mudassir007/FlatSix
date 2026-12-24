import { clamp, damp } from '../core/math';
import { at } from '../ui/view';
import { settings } from './options';

export type Action = 'camera' | 'pause' | 'reset' | 'lights' | 'env' | 'hud' | 'shiftUp' | 'shiftDown' | 'wipers';

export interface Controls {
  /** -1..1, left positive */
  steer: number;
  analog: boolean;
  throttle: number;
  brake: number;
  handbrake: number;
  lookBack: boolean;
  /** free look from a stick or mouse drag, -1..1 */
  lookX: number;
  lookY: number;
}
export type Device = 'keys' | 'pad' | 'touch';

const KEYS: Record<string, Action> = {
  KeyC: 'camera', Escape: 'pause', KeyP: 'pause', KeyR: 'reset', KeyL: 'lights', KeyN: 'env', KeyH: 'hud', KeyE: 'shiftUp', KeyQ: 'shiftDown', KeyI: 'wipers',
};
/** Standard gamepad buttons that fire once per press. */
const PAD: [number, Action][] = [[3, 'camera'], [9, 'pause'], [8, 'reset'], [13, 'env'], [12, 'lights'], [0, 'shiftUp'], [2, 'shiftDown']];

/** Reads keyboard, gamepad and touch into one set of controls. */
export class Input {
  readonly c: Controls = { steer: 0, analog: false, throttle: 0, brake: 0, handbrake: 0, lookBack: false, lookX: 0, lookY: 0 };
  readonly touch = { on: false, steer: 0, throttle: 0, brake: 0, hand: 0, back: false, analog: true, auto: false };
  device: Device = 'keys';
  onAction: (a: Action) => void = () => {};
  /** menu navigation from the gamepad */
  onMenu: (k: 'up' | 'down' | 'left' | 'right' | 'ok' | 'back') => void = () => {};
  /** true while a race is on, so keys drive instead of moving through menus */
  driving = false;
  private down = new Set<string>();
  private prev: boolean[] = [];
  private repeat = 0;
  private pad: Gamepad | null = null;
  private looking = false;

  constructor() {
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (this.driving && /^(Arrow|Space|Tab)/.test(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      this.device = 'keys';
      const a = KEYS[e.code];
      if (a && (this.driving || a === 'pause')) this.onAction(a);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
    // Drag the picture to look around, with a mouse or a free finger.
    let last: [number, number] | null = null, id = -1;
    const drop = (e: PointerEvent) => { if (e.pointerId === id) { id = -1; this.looking = false; } };
    addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement)?.id === 'gl' && id < 0) { id = e.pointerId; last = at(e); this.looking = true; } });
    addEventListener('pointerup', drop);
    addEventListener('pointercancel', drop);
    addEventListener('pointermove', (e) => {
      if (e.pointerId !== id || !last || !this.driving) return;
      const p = at(e);
      this.c.lookX = clamp(this.c.lookX - (p[0] - last[0]) * 0.004, -1, 1);
      this.c.lookY = clamp(this.c.lookY - (p[1] - last[1]) * 0.004, -1, 1);
      last = p;
    });
  }

  private key(...k: string[]) {
    return k.some((x) => this.down.has(x));
  }

  update(dt: number) {
    const c = this.c;
    const pads = navigator.getGamepads?.() ?? [];
    this.pad = null;
    for (const p of pads) if (p?.connected && p.mapping === 'standard') { this.pad = p; break; }
    const p = this.pad;
    if (p) {
      const active = Math.abs(p.axes[0]!) > 0.2 || p.buttons.some((b) => b.value > 0.3);
      if (active) this.device = 'pad';
      const hit = (i: number) => !!p.buttons[i]?.pressed && !this.prev[i];
      // Read once: an action can pause the game, and the same press must not also count in the menu.
      const driving = this.driving;
      if (driving) for (const [i, a] of PAD) if (hit(i)) this.onAction(a);
      if (!driving) {
        const ax = p.axes[0]!, ay = p.axes[1]!;
        const dir = p.buttons[12]?.pressed || ay < -0.6 ? 'up' : p.buttons[13]?.pressed || ay > 0.6 ? 'down' : p.buttons[14]?.pressed || ax < -0.6 ? 'left' : p.buttons[15]?.pressed || ax > 0.6 ? 'right' : null;
        this.repeat -= dt;
        if (dir && this.repeat <= 0) { this.onMenu(dir); this.repeat = this.repeat < -1 ? 0.34 : 0.15; }
        if (!dir) this.repeat = -2;
        if (hit(0)) this.onMenu('ok');
        if (hit(1)) this.onMenu('back');
        if (hit(9)) this.onAction('pause');
      }
      this.prev = p.buttons.map((b) => b.pressed);
    }
    if (this.device === 'pad' && p) {
      const dz = 0.09, x = p.axes[0]!, m = Math.max(0, (Math.abs(x) - dz) / (1 - dz));
      c.steer = -Math.sign(x) * Math.pow(m, 1.55);
      c.analog = true;
      c.throttle = p.buttons[7]?.value ?? 0;
      c.brake = p.buttons[6]?.value ?? 0;
      c.handbrake = p.buttons[1]?.pressed ? 1 : 0;
      c.lookBack = !!p.buttons[4]?.pressed;
      const lx = p.axes[2] ?? 0, ly = p.axes[3] ?? 0;
      c.lookX = damp(c.lookX, Math.abs(lx) > 0.15 ? -lx : 0, 9, dt);
      c.lookY = damp(c.lookY, Math.abs(ly) > 0.15 ? -ly : 0, 9, dt);
      return;
    }
    if (this.touch.on) {
      const t = this.touch;
      this.device = 'touch';
      c.steer = t.steer; c.analog = t.analog; c.brake = t.brake; c.handbrake = t.hand; c.lookBack = t.back;
      const gas = t.auto ? (t.brake || t.hand ? 0 : 1) : t.throttle;
      c.throttle = clamp(c.throttle + clamp(gas - c.throttle, -dt * 12, dt * 9), 0, 1);
      if (!this.looking) { c.lookX = damp(c.lookX, 0, 2.4, dt); c.lookY = damp(c.lookY, 0, 2.4, dt); }
      return;
    }
    c.analog = false;
    c.steer = (this.key('ArrowLeft', 'KeyA') ? 1 : 0) - (this.key('ArrowRight', 'KeyD') ? 1 : 0);
    // Pedals take a moment to travel, so taps feather them.
    const t = this.key('ArrowUp', 'KeyW') ? 1 : 0, b = this.key('ArrowDown', 'KeyS') ? 1 : 0;
    c.throttle = clamp(c.throttle + clamp(t - c.throttle, -dt * 12, dt * 6), 0, 1);
    c.brake = clamp(c.brake + clamp(b - c.brake, -dt * 12, dt * 5), 0, 1);
    c.handbrake = this.key('Space') ? 1 : 0;
    c.lookBack = this.key('KeyV', 'KeyB');
    c.lookX = damp(c.lookX, 0, 1.6, dt);
    c.lookY = damp(c.lookY, 0, 1.6, dt);
  }

  rumble(strong: number, weak: number, ms = 60) {
    if (this.device === 'touch' && settings.value.haptics) navigator.vibrate?.(Math.round(ms * clamp(0.3 + strong, 0.3, 1)));
    if (this.device !== 'pad') return;
    this.pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) }).catch(() => {});
  }

  release() {
    this.down.clear();
    Object.assign(this.c, { steer: 0, throttle: 0, brake: 0, handbrake: 0, lookBack: false });
  }
}
