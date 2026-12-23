import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { fmt } from '../game/game';
import { envPanel, paused, results, screen } from '../game/state';
import { ENV_ORDER, ENVS } from '../world/environments';
import { TRACKS } from '../world/tracks';
import { Chip, game } from './bits';
import { page, SettingsPage } from './menu';

const inSettings = signal(false);

export function Pause() {
  const g = game.value!, mode = g.setup.mode, first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus(); return () => { inSettings.value = false; }; }, []);
  if (inSettings.value) return <div class="shade" data-top><SettingsPage back={() => (inSettings.value = false)} /></div>;
  return (
    <div class="shade" data-top>
      <div class="pausebox">
        <h2>Paused</h2>
        <p class="dim">{TRACKS[g.course.def.id].name}, {ENVS[g.env.id].name.toLowerCase()}</p>
        <nav class="nav">
          <button ref={first} data-first data-back onClick={() => g.pause(false)}>Resume</button>
          <button onClick={() => void g.restart()}>Restart</button>
          {mode === 'free' && <button onClick={() => { g.pause(false); envPanel.value = true; }}>Change weather</button>}
          {mode === 'trial' && g.me.laps.length > 0 && <button onClick={() => g.endSession()}>Finish session</button>}
          <button onClick={() => (inSettings.value = true)}>Settings</button>
          <button onClick={() => { page.value = mode; void g.quit(); }}>Leave</button>
        </nav>
      </div>
    </div>
  );
}

export function WeatherPanel() {
  const g = game.value!;
  return (
    <div class="weather panel" data-top>
      {ENV_ORDER.map((id) => (
        <button key={id} class="pick" aria-pressed={g.env.id === id} onClick={() => { void g.switchEnv(id); envPanel.value = false; }}>
          <i style={{ background: `linear-gradient(${ENVS[id].swatch[0]} 50%, ${ENVS[id].swatch[1]} 50%)` }} />
          <b>{ENVS[id].name}</b><small>{ENVS[id].blurb}</small>
        </button>
      ))}
      <button class="btn" data-back onClick={() => (envPanel.value = false)}>Close</button>
    </div>
  );
}

export function ResultsPage() {
  const r = results.value, g = game.value!;
  if (!r) return null;
  const race = r.setup.mode === 'race', me = r.rows.find((x) => x.you)!;
  const medal = r.best ? r.medals.findIndex((m) => r.best <= m) : -1;
  return (
    <div class="res" data-top>
      <div class="scroll">
        <div>
          <h2>{race ? (me.place === 1 ? 'You won' : `Finished ${ordinal(me.place)}`) : r.best ? fmt(r.best) : 'No timed lap'}</h2>
          <p class="dim">{TRACKS[r.setup.track].name}, {ENVS[g.env.id].name.toLowerCase()}{race ? `, ${r.setup.laps} ${r.setup.laps === 1 ? 'lap' : 'laps'}` : r.record ? '. New record' : ''}</p>
        </div>
        {race ? (
          <table class="num">
            <thead><tr><th>Pos</th><th>Driver</th><th class="r">Time</th><th class="r">Gap</th><th class="r">Best lap</th></tr></thead>
            <tbody>
              {r.rows.map((x) => (
                <tr key={x.place} class={x.you ? 'you' : ''}>
                  <td>{x.place}</td><td><Chip paint={x.paint} number={x.number} />{x.name}</td><td class="r">{fmt(x.time)}</td><td class="r">{x.gap || '–'}</td>
                  <td class={`r${x.best === r.fastest ? ' t-best' : ''}`}>{x.best ? fmt(x.best) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <>
            {medal >= 0 && <p class="medal" style={{ '--c': `var(--${['gold', 'silver', 'bronze'][medal]})`, fontSize: '1.3rem' }}>{['Gold', 'Silver', 'Bronze'][medal]} time</p>}
            <table class="num">
              <thead><tr><th>Lap</th><th>Time</th><th class="r">To best</th></tr></thead>
              <tbody>{r.laps.map((t, i) => <tr key={i} class={t === r.best ? 'you' : ''}><td>{i + 1}</td><td>{fmt(t)}</td><td class="r">{t === r.best ? '–' : `+${(t - r.best).toFixed(3)}`}</td></tr>)}</tbody>
            </table>
          </>
        )}
        <div class="row">
          <button class="go" data-first style={{ flex: '0 1 16rem' }} onClick={() => void g.restart()}>{race ? 'Race again' : 'Go again'}</button>
          <button class="btn" data-back style={{ height: '3.7rem' }} onClick={() => { page.value = r.setup.mode; void g.quit(); }}>Back to menu</button>
        </div>
      </div>
    </div>
  );
}
const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

/** On-screen steering and pedals for phones and tablets. */
export function Touch() {
  const g = game.value!, t = g.input.touch, pad = useRef<HTMLDivElement>(null);
  useEffect(() => { t.on = true; return () => { t.on = false; t.steer = t.throttle = t.brake = 0; }; }, []);
  let from = 0;
  const steer = (e: PointerEvent, on: boolean) => {
    t.steer = on ? Math.max(-1, Math.min(1, (from - e.clientX) / (innerWidth * 0.085))) : 0;
    (pad.current!.firstElementChild as HTMLElement).style.setProperty('--s', String(t.steer));
  };
  const pedal = (k: 'throttle' | 'brake' | 'hand') => ({
    onPointerDown: (e: PointerEvent) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); (e.currentTarget as HTMLElement).classList.add('held'); t[k] = 1; },
    onPointerUp: (e: PointerEvent) => { (e.currentTarget as HTMLElement).classList.remove('held'); t[k] = 0; },
    onPointerCancel: (e: PointerEvent) => { (e.currentTarget as HTMLElement).classList.remove('held'); t[k] = 0; },
  });
  return (
    <div class="touch">
      <div class="wheelpad" ref={pad} onPointerDown={(e) => { from = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); steer(e, true); }} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) steer(e, true); }} onPointerUp={(e) => steer(e, false)} onPointerCancel={(e) => steer(e, false)}><i style={{ '--s': 0 }} /></div>
      <button class="pedal" style={{ right: '1.6rem' }} {...pedal('throttle')}>Go</button>
      <button class="pedal" style={{ right: '9rem' }} {...pedal('brake')}>Brake</button>
      <button class="pedal" style={{ right: '16.4rem', height: '5rem', width: '5.4rem' }} {...pedal('hand')}>Slide</button>
      <button class="tbtn" style={{ right: '1.2rem' }} aria-label="Pause" onClick={() => g.input.onAction('pause')}><svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z" /></svg></button>
      <button class="tbtn" style={{ right: '5.4rem' }} aria-label="Camera" onClick={() => g.input.onAction('camera')}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M3 7h4l2-3h6l2 3h4v13H3z" /><circle cx="12" cy="13" r="4" /></svg></button>
    </div>
  );
}

export const showing = () => screen.value === 'drive' && !paused.value;
