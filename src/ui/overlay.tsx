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

export const showing = () => screen.value === 'drive' && !paused.value;
