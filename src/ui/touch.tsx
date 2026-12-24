import { useEffect, useRef } from 'preact/hooks';
import { clamp } from '../core/math';
import { set, settings } from '../game/options';
import { envPanel, say } from '../game/state';
import { game } from './bits';
import { at, turn } from './view';

type Motion = { requestPermission?: () => Promise<string> };
/** iPhones ask before they share their tilt, and only after a tap. */
export const askTilt = () => (window.DeviceMotionEvent as unknown as Motion | undefined)?.requestPermission?.().catch(() => 'denied');

const buzz = (ms: number) => { if (settings.value.haptics) navigator.vibrate?.(ms); };
const el = (e: Event) => e.currentTarget as HTMLElement;
const hold = (e: PointerEvent) => { e.preventDefault(); try { el(e).setPointerCapture(e.pointerId); } catch { /* already gone */ } };

/** On-screen steering, pedals and buttons for phones and tablets. */
export function Touch() {
  const g = game.value!, t = g.input.touch, s = settings.value;
  useEffect(() => {
    t.on = true;
    return () => Object.assign(t, { on: false, steer: 0, throttle: 0, brake: 0, hand: 0, back: false, auto: false });
  }, []);
  t.auto = s.autoGas;
  t.analog = s.touchSteer !== 'buttons';
  const act = (a: Parameters<typeof g.input.onAction>[0]) => () => { buzz(8); g.input.onAction(a); };
  return (
    <div class={`touch${s.touchSwap ? ' swap' : ''}`} onContextMenu={(e) => e.preventDefault()}>
      {s.touchSteer === 'stick' ? <Stick /> : s.touchSteer === 'buttons' ? <Arrows /> : <Tilt />}
      <Pedals auto={s.autoGas} />
      {!s.autoShift && (
        <div class="shifts">
          <button aria-label="Shift down" onPointerDown={act('shiftDown')}><svg viewBox="0 0 24 24"><path d="M5 12h14" /></svg></button>
          <button aria-label="Shift up" onPointerDown={act('shiftUp')}><svg viewBox="0 0 24 24"><path d="M5 12h14M12 5v14" /></svg></button>
        </div>
      )}
      <div class="tools">
        {g.setup.mode === 'free' && <button aria-label="Change weather" onClick={() => (envPanel.value = !envPanel.value)}><svg viewBox="0 0 24 24"><path d="M7 15.5a4 4 0 0 1 .4-8 5 5 0 0 1 9.4 1.2 3.5 3.5 0 0 1 .2 6.8M8.5 18.5l-1 2M12.5 18.5l-1 2M16.5 18.5l-1 2" /></svg></button>}
        <button aria-label="Back on track" onClick={act('reset')}><svg viewBox="0 0 24 24"><path d="M4.5 12a7.5 7.5 0 1 0 2.6-5.7M4.5 4v4.5H9" /></svg></button>
        <button aria-label="Camera" onClick={act('camera')}><svg viewBox="0 0 24 24"><path d="M3.5 7.5h4l1.8-2.5h5.4l1.8 2.5h4v11.5h-17z" /><circle cx="12" cy="13" r="3.3" /></svg></button>
        <button aria-label="Pause" onClick={act('pause')}><svg viewBox="0 0 24 24"><path d="M8.5 5.5v13M15.5 5.5v13" /></svg></button>
      </div>
    </div>
  );
}

/** Half of the ring's opening, in degrees from its top. */
const SWEEP = 78;
const arc = (a: number) => {
  const p = (d: number) => { const r = (d * Math.PI) / 180; return `${(50 + 45 * Math.sin(r)).toFixed(2)} ${(50 - 45 * Math.cos(r)).toFixed(2)}`; };
  return Math.abs(a) < 0.5 ? '' : `M${p(0)}A45 45 0 0 ${a > 0 ? 1 : 0} ${p(a)}`;
};

/** A wheel that appears under the thumb. How far the thumb moves sideways is how far the car steers. */
function Stick() {
  const t = game.value!.input.touch, ring = useRef<HTMLDivElement>(null), base = useRef({ id: -1, x: 0 });
  const show = (v: number) => {
    const r = ring.current!;
    r.style.setProperty('--v', v.toFixed(3));
    r.querySelector('.now')!.setAttribute('d', arc(v * SWEEP));
    t.steer = -Math.sign(v) * Math.pow(Math.abs(v), 1.3);
  };
  const move = (e: PointerEvent, first = false) => {
    const r = ring.current!, zone = el(e), size = r.offsetWidth, [px, py] = at(e), x = px - zone.offsetLeft, y = py - zone.offsetTop, b = base.current, reach = size * 0.36;
    if (first) {
      b.id = e.pointerId;
      b.x = clamp(x, size * 0.5, zone.offsetWidth - size * 0.3);
      r.style.left = `${b.x}px`;
      r.style.top = `${clamp(y, size * 0.5, zone.offsetHeight - size * 0.52)}px`;
      r.classList.add('held');
    }
    if (e.pointerId !== b.id) return;
    // Past full lock the wheel follows, so turning back answers at once.
    const over = x - b.x - clamp(x - b.x, -reach * 1.25, reach * 1.25);
    if (over) { b.x += over; r.style.left = `${b.x}px`; }
    show(clamp((x - b.x) / reach, -1, 1));
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== base.current.id) return;
    base.current.id = -1;
    const r = ring.current!;
    r.classList.remove('held');
    r.style.left = r.style.top = '';
    show(0);
  };
  return (
    <div class="steer" onPointerDown={(e) => { if (base.current.id >= 0) return; hold(e); move(e, true); buzz(6); }} onPointerMove={(e) => move(e)} onPointerUp={end} onPointerCancel={end}>
      <div class="ring" ref={ring} style={{ '--v': 0 }} role="img" aria-label="Steering">
        <svg viewBox="0 0 100 100"><path class="way" d={arc(-SWEEP)} /><path class="way" d={arc(SWEEP)} /><path class="now" /><path class="arrow" d="M17 43l-6 7 6 7M83 43l6 7-6 7" /></svg>
        <i />
      </div>
    </div>
  );
}

/** Two arrows; the thumb can slide from one to the other. */
function Arrows() {
  const t = game.value!.input.touch, box = useRef<HTMLDivElement>(null), id = useRef(-1);
  const press = (v: number) => {
    if (v === t.steer) return;
    t.steer = v;
    [...box.current!.children].forEach((c, i) => c.classList.toggle('held', v === (i ? -1 : 1)));
    if (v) buzz(8);
  };
  const move = (e: PointerEvent) => { if (e.pointerId === id.current) { const b = box.current!; press(at(e)[0] - b.offsetLeft < b.offsetWidth / 2 ? 1 : -1); } };
  const end = (e: PointerEvent) => { if (e.pointerId === id.current) { id.current = -1; press(0); } };
  return (
    <div class="arrows" ref={box} onPointerDown={(e) => { hold(e); id.current = e.pointerId; move(e); }} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <span role="img" aria-label="Steer left"><svg viewBox="0 0 24 24"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg></span>
      <span role="img" aria-label="Steer right"><svg viewBox="0 0 24 24"><path d="M9.5 5.5 16 12l-6.5 6.5" /></svg></span>
    </div>
  );
}

/** Steers by turning the whole phone like a wheel. */
function Tilt() {
  const t = game.value!.input.touch, bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let v = 0, seen = false;
    const feel = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (a?.x == null || a.y == null) return;
      seen = true;
      // Which way is up, seen in the picture. Phones disagree about the sign, so the half that makes sense counts.
      const r = (turn() * Math.PI) / 180, up = a.x * Math.sin(r) + a.y * Math.cos(r), right = a.x * Math.cos(r) - a.y * Math.sin(r), k = up < 0 ? -1 : 1;
      if (Math.hypot(up, right) < 1.5) return;
      const roll = Math.atan2(-right * k, up * k) * (180 / Math.PI), m = Math.max(0, Math.abs(roll) - 1.5) / 26;
      v += (clamp(Math.sign(roll) * m, -1, 1) - v) * 0.35;
      t.steer = -v;
      bar.current?.style.setProperty('--v', v.toFixed(3));
    };
    addEventListener('devicemotion', feel);
    const late = window.setTimeout(() => {
      if (seen) return;
      set('touchSteer', 'stick');
      say('No tilt here', 'This device does not share its tilt, so the wheel is back', undefined, 3);
    }, 2500);
    return () => { removeEventListener('devicemotion', feel); clearTimeout(late); t.steer = 0; };
  }, []);
  return <div class="tilt" ref={bar} style={{ '--v': 0 }} role="img" aria-label="Tilt steering"><i /></div>;
}

type Pedal = 'throttle' | 'brake';
/** The thumb can roll from one pedal to the other; low on a pedal is a light press. */
function Pedals({ auto }: { auto: boolean }) {
  const t = game.value!.input.touch, box = useRef<HTMLDivElement>(null), down = useRef(new Map<number, Pedal>());
  const find = (k: Pedal) => box.current!.querySelector<HTMLElement>(`[data-k=${k}]`);
  const put = (k: Pedal, v: number) => { t[k] = v; const p = find(k); if (p) { p.style.setProperty('--p', v.toFixed(2)); p.classList.toggle('held', v > 0); } };
  const move = (e: PointerEvent, first = false) => {
    const was = down.current.get(e.pointerId);
    if (!first && !was) return;
    const b = box.current!, [px, py] = at(e), x = px - b.offsetLeft, y = py - b.offsetTop, brake = find('brake')!, gas = find('throttle');
    const mid = gas ? (brake.offsetLeft + brake.offsetWidth / 2 + gas.offsetLeft + gas.offsetWidth / 2) / 2 : 0;
    const k: Pedal = gas && (gas.offsetLeft > brake.offsetLeft ? x > mid : x < mid) ? 'throttle' : 'brake', p = find(k)!;
    if (was && was !== k) put(was, 0);
    if (was !== k) buzz(8);
    down.current.set(e.pointerId, k);
    put(k, clamp(0.3 + ((p.offsetTop + p.offsetHeight - y) / p.offsetHeight) * 1.6, 0.3, 1));
  };
  const end = (e: PointerEvent) => { const k = down.current.get(e.pointerId); down.current.delete(e.pointerId); if (k && ![...down.current.values()].includes(k)) put(k, 0); };
  const hand = (v: number) => (e: PointerEvent) => { if (v) { hold(e); buzz(12); } t.hand = v; el(e).classList.toggle('held', !!v); };
  return (
    <>
      <div class="feet" ref={box} onPointerDown={(e) => { hold(e); move(e, true); }} onPointerMove={(e) => move(e)} onPointerUp={end} onPointerCancel={end}>
        <span class="ped brake" data-k="brake" role="img" aria-label="Brake" style={{ '--p': 0 }}><i /><b>Brake</b></span>
        {!auto && <span class="ped gas" data-k="throttle" role="img" aria-label="Throttle" style={{ '--p': 0 }}><i /><b>Gas</b></span>}
      </div>
      <span class="hand" role="img" aria-label="Handbrake" onPointerDown={hand(1)} onPointerUp={hand(0)} onPointerCancel={hand(0)}><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6.2" /><path d="M12 8.8v3.8M12 15.2v.1M4.8 5.2a9.8 9.8 0 0 0 0 13.6M19.2 5.2a9.8 9.8 0 0 1 0 13.6" /></svg></span>
    </>
  );
}
