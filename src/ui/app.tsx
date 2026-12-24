import { useEffect } from 'preact/hooks';
import { settings } from '../game/options';
import { envPanel, fatal, filmCard, loading, paused, screen } from '../game/state';
import { game, goBack, moveFocus } from './bits';
import { Hud } from './hud';
import { Menu } from './menu';
import { Pause, ResultsPage, WeatherPanel } from './overlay';
import { askTilt, Touch } from './touch';
import { coarse, goWide } from './view';

export function App() {
  const s = screen.value, g = game.value;
  useEffect(() => {
    if (!g) return;
    g.input.onMenu = (k) => (k === 'ok' ? (document.activeElement as HTMLElement)?.click() : k === 'back' ? goBack() : moveFocus(k));
    const key = (e: KeyboardEvent) => {
      if (g.input.driving || (e.target as HTMLElement)?.tagName === 'INPUT' && !/^Arrow(Up|Down)|Escape/.test(e.code)) return;
      const d = /^Arrow(Up|Down|Left|Right)$/.exec(e.code);
      if (d) { e.preventDefault(); moveFocus(d[1]!.toLowerCase() as 'up'); }
      // The game itself turns Escape into resume while paused.
      else if (e.code === 'Escape' && !paused.value) goBack();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [g]);
  useEffect(() => {
    if (!coarse) return;
    // The first tap, and every start, fills the screen. Phones only allow it from a tap.
    let first = true;
    const tap = (e: Event) => {
      const b = (e.target as Element | null)?.closest?.('button');
      if (!b || !(first || b.classList.contains('go'))) return;
      if (first && settings.value.touchSteer === 'tilt') void askTilt();
      first = false;
      goWide();
    };
    addEventListener('click', tap, true);
    return () => removeEventListener('click', tap, true);
  }, []);
  if (fatal.value) return <Fatal why={fatal.value} />;
  const l = loading.value;
  return (
    <>
      {g && s === 'menu' && <Menu />}
      {g && s === 'drive' && <Hud key={`${g.setup.mode}${g.racers.length}${g.course.def.id}`} coarse={coarse} />}
      {g && s === 'drive' && filmCard.value && !paused.value && <FilmFrame />}
      {g && s === 'drive' && coarse && !paused.value && !filmCard.value?.skip && <Touch />}
      {g && s === 'drive' && envPanel.value && <WeatherPanel />}
      {g && s === 'drive' && paused.value && <Pause />}
      {g && s === 'results' && <ResultsPage />}
      {l && (
        <div class={`load${g ? ' over' : ''}`} role="status">
          {!g && <h1 class="mark">FLATSIX</h1>}
          <p>{l.text}</p>
          <div class="bar"><i style={{ width: `${Math.round(l.p * 100)}%` }} /></div>
        </div>
      )}
    </>
  );
}

/** Black bars, a title and a way out while a film plays. */
function FilmFrame() {
  const f = filmCard.value!, g = game.value!;
  useEffect(() => {
    if (!f.skip) return;
    const key = (e: KeyboardEvent) => { if (/^(Space|Enter|Escape)$/.test(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); g.film.skip(); } };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [g, f.skip]);
  return (
    <div class={`film${f.skip ? '' : ' brief'}`}>
      {f.title && <div key={`${f.id}${f.title}`} class={`card ${f.tone ?? ''}`} role="status"><h2>{f.title}</h2>{f.sub && <p class="num">{f.sub}</p>}</div>}
      {f.skip && <button class="skip" onClick={() => g.film.skip()}>Skip<kbd>Space</kbd></button>}
    </div>
  );
}

function Fatal({ why }: { why: string }) {
  const gl = /webgl/i.test(why);
  return (
    <div class="load">
      <h1 class="mark">FLATSIX</h1>
      <h2>{gl ? 'This browser can’t start 3D graphics' : 'The game failed to load'}</h2>
      <p>{gl ? 'Turn on hardware acceleration in the browser settings, or try a current version of Chrome, Edge, Firefox or Safari.' : `${why}. Check the connection and try again.`}</p>
      <div><button class="btn" onClick={() => location.reload()}>Try again</button></div>
    </div>
  );
}
