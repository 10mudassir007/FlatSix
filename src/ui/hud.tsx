import { useEffect, useRef } from 'preact/hooks';
import { clamp, sat } from '../core/math';
import { fmt, type Game } from '../game/game';
import { settings } from '../game/options';
import { banner, filmCard, hudOn, paused } from '../game/state';
import { RPM_SHIFT } from '../sim/car';
import { game, shape } from './bits';

/** Writes text only when it changes; the HUD runs every frame. */
const text = (e: Element | null | undefined, s: string) => { if (e && e.textContent !== s) e.textContent = s; };
const flip = (e: Element | null | undefined, c: string, on: boolean) => { if (e && e.classList.contains(c) !== on) e.classList.toggle(c, on); };

/** The car from above, in the order of sim/damage.ts. */
const ZONES = [
  'M4 24V14Q5 5 15 3V24Z', 'M17 2.6Q24 1.6 31 2.6V24H17Z', 'M33 3Q43 5 44 14V24H33Z', 'M4 26H12V64H4Z', 'M36 26H44V64H36Z',
  'M4 66H15V89Q5 88 4 80Z', 'M17 66H31V89.6H17Z', 'M33 66H44V80Q43 88 33 89Z',
];

export function Hud({ coarse }: { coarse: boolean }) {
  const root = useRef<HTMLDivElement>(null), g = game.value!, mode = g.setup.mode, n = g.racers.length, sh = shape(g.course.def.id, g.course.t);
  const race = mode === 'race', units = settings.value.units;
  useEffect(() => {
    const el = root.current!, q = (s: string) => el.querySelector(s), qa = (s: string) => [...el.querySelectorAll(s)];
    const r = {
      pos: q('.pos b'), of: q('.pos span'), lap: q('.lapno b'), clock: q('.clock'), last: q('[data-last]'), best: q('[data-best]'), delta: q('.delta') as HTMLElement | null,
      leds: q('.leds') as HTMLElement, led: q('.leds i') as HTMLElement, gear: q('.gear'), speed: q('.speed b'), thr: q('.pedals i:last-child') as HTMLElement, brk: q('.pedals i:first-child') as HTMLElement,
      abs: q('[data-abs]'), tc: q('[data-tc]'), rows: qa('.tower li'), dots: qa('.map circle'), lamps: qa('.lamps i'), lampBox: q('.lamps') as HTMLElement | null, fps: q('.fps'), rec: q('[data-rec]'), hurt: q('.hurt') as HTMLElement | null, zones: qa('.hurt path'),
    };
    let tick = 0;
    const draw = (dt: number) => {
      const me = g.me, s = me.sim, v = Math.abs(s.speed) * (units === 'mph' ? 2.2369 : 3.6);
      text(r.speed, String(Math.round(v)));
      text(r.gear, s.gear === 0 ? 'R' : s.frozen ? 'N' : String(s.gear));
      const rev = sat((s.rpm - 1500) / (RPM_SHIFT - 1500));
      r.led.style.setProperty('--r', rev.toFixed(3));
      flip(r.leds, 'shift', s.rpm > RPM_SHIFT - 180 && s.gear > 0 && s.gear < 6);
      r.thr.style.setProperty('--p', s.input.throttle.toFixed(2));
      r.brk.style.setProperty('--p', s.input.brake.toFixed(2));
      const slip = Math.max(s.wheels[2]!.slipLong, s.wheels[3]!.slipLong);
      flip(r.abs, 'on', s.assists.abs && s.input.brake > 0.3 && s.speed > 4 && s.wheels.some((w) => Math.abs(w.slipLong) > 0.75));
      flip(r.tc, 'on', s.assists.traction && s.input.throttle > 0.3 && slip > 0.7);
      const now = me.lap >= 0 ? g.clock - me.lapStart : 0;
      text(r.clock, race ? fmt(Math.min(g.clock, me.finish || Infinity)) : fmt(now));
      if (r.lampBox) {
        r.lampBox.style.display = g.phase === 'lights' ? 'flex' : 'none';
        r.lamps.forEach((l, i) => flip(l, 'on', i < g.lights));
      }
      for (let i = 0; i < r.dots.length; i++) {
        const c = g.racers[i], d = r.dots[i]!;
        if (!c) continue;
        const [x, y] = sh.map(c.pose.pos.x, c.pose.pos.z);
        d.setAttribute('cx', x.toFixed(1)); d.setAttribute('cy', y.toFixed(1));
      }
      if ((tick -= dt) > 0) return;
      tick = 0.12;
      if (race) {
        text(r.pos, String(me.place)); text(r.of, `/ ${g.racers.length}`);
        text(r.lap, `${clamp(me.lap + 1, 1, g.setup.laps)} / ${g.setup.laps}`);
        tower(g, r.rows);
      } else text(r.lap, g.setup.mode === 'free' ? 'Free drive' : me.lap < 0 ? 'Out lap' : `Lap ${me.lap + 1}`);
      text(r.last, me.lastLap ? fmt(me.lastLap) : '–'); text(r.best, me.bestLap ? fmt(me.bestLap) : '–');
      if (r.rec) text(r.rec, g.ghost?.time ? fmt(g.ghost.time) : '–');
      const d = mode === 'trial' ? g.delta() : null;
      if (r.delta) {
        r.delta.style.display = d === null ? 'none' : 'inline-block';
        if (d !== null) { text(r.delta, `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`); flip(r.delta, 't-good', d < 0); flip(r.delta, 't-bad', d >= 0); }
      }
      if (r.hurt) {
        // Only there when something is bent.
        const z = me.damage.z;
        flip(r.hurt, 'on', me.damage.worst > 0.04);
        r.zones.forEach((e, i) => { const k = z[i]!; (e as unknown as HTMLElement).style.fill = k < 0.04 ? 'rgba(255,255,255,.22)' : `color-mix(in srgb, #ff3b2f ${Math.round(sat((k - 0.1) / 0.6) * 100)}%, #ffd23e)`; });
      }
      if (r.fps) text(r.fps, `${Math.round(g.fps)} fps, ${Math.round(g.stage.scale * 100)}%`);
    };
    g.onFrame = draw;
    return () => { g.onFrame = () => {}; };
  }, [g, mode, units, n]);
  const b = banner.value;
  return (
    <div ref={root} class={`hud${hudOn.value && !paused.value && !filmCard.value ? '' : ' off'}${coarse ? ' coarse' : ''}${settings.value.camera === 'cockpit' ? ' inside' : ''}`}>
      <div class="tl num">
        {race && <div class="pos"><b>1</b><span /></div>}
        <div class="lapno">{race && 'Lap '}<b /></div>
        {race && <ol class="tower">{g.racers.map((r) => <li key={r.id}><span /><i /><span class="n" /><span class="g" /></li>)}</ol>}
      </div>
      {mode !== 'free' && (
        <div class="tr num">
          <div class="clock">0:00.000</div>
          <dl><dt>Last</dt><dd data-last>–</dd><dt>Best</dt><dd data-best>–</dd>{mode === 'trial' && [<dt key="a">Record</dt>, <dd key="b" data-rec>–</dd>]}</dl>
          {mode === 'trial' && <div class="delta" />}
        </div>
      )}
      {settings.value.showMap && (
        <svg class="map" viewBox={sh.box} aria-hidden="true">
          <path class="edge" d={sh.path} /><path class="way" d={sh.path} /><path class="line" d={sh.tick} />
          {g.racers.map((r) => <circle key={r.id} r={r === g.me ? 8.5 : 6.5} fill={r === g.me ? '#ff4d17' : r.pose.look.paint} stroke={r === g.me ? '#fff' : '#0c0d0f'} stroke-width={r === g.me ? 3 : 2} />).reverse()}
        </svg>
      )}
      {settings.value.damage > 0 && (
        <svg class="hurt" viewBox="0 0 48 92" role="img" aria-label="Car damage">
          {ZONES.map((d) => <path key={d} d={d} />)}
        </svg>
      )}
      <div class="dash num">
        <div class="aids"><span data-tc>TC</span><span data-abs>ABS</span></div>
        <div class="leds"><i /></div>
        <div class="dials"><div class="gear">1</div><div class="speed"><b>0</b><span>{units === 'mph' ? 'mph' : 'km/h'}</span></div></div>
        <div class="pedals"><i style={{ '--c': '#ff6a5c', '--o': 'right', '--p': 0 }} /><i style={{ '--c': '#45d98b', '--o': 'left', '--p': 0 }} /></div>
      </div>
      {race && <div class="lamps" style={{ display: 'none' }}>{[0, 1, 2, 3, 4].map((i) => <i key={i} />)}</div>}
      <div class="mid" role="status">{b && <div key={b.id} class="in"><h2 class={b.tone ? `t-${b.tone}` : ''}>{b.big}</h2>{b.small && <p class="num">{b.small}</p>}</div>}</div>
      {settings.value.showFps && <div class="fps num" />}
    </div>
  );
}

/** The running order, with gaps to the car ahead of each. */
function tower(g: Game, rows: Element[]) {
  g.order.forEach((r, i) => {
    const li = rows[i];
    if (!li) return;
    flip(li, 'me', r === g.me);
    text(li.children[0], String(i + 1));
    (li.children[1] as HTMLElement).style.background = r.pose.look.paint;
    text(li.children[2], r.name);
    const up = g.order[i - 1];
    text(li.children[3], r.finish ? 'Finished' : !up || g.phase !== 'run' ? '' : r.lap < up.lap && up.dist - r.dist > g.course.t.length ? '+1 lap' : `+${g.gap(up, r).toFixed(1)}`);
  });
}
