import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { fmt, medalTimes } from '../game/game';
import { CALIPERS, FINISHES, lastEvent, LIVERIES, PAINTS, profile, recordKey, records, RIMS, set, setLook, settings, DEFAULTS, type EventSetup, type ModeId } from '../game/options';
import { SKILLS } from '../game/rivals';
import { ENV_ORDER, ENVS } from '../world/environments';
import { TRACK_ORDER, TRACKS } from '../world/tracks';
import { Back, game, Opt, Seg, shape, Slide, Stepper, Toggle } from './bits';
import { askTilt } from './touch';
import { at, coarse, view } from './view';

type Page = 'home' | ModeId | 'garage' | 'settings';
export const page = signal<Page>('home');
const home = () => (page.value = 'home');

export function Menu() {
  const p = page.value;
  useEffect(() => {
    const g = game.value;
    if (!g) return;
    // The car moves over to stay clear of the panel.
    g.frameShift = view.w > view.h ? (p === 'home' ? 0.15 : 0.21) : 0;
    g.reframe();
    const o = g.rig.orbit;
    if (p === 'garage') Object.assign(o, { dist: 6.1, pitch: 0.17, height: 0.55, drift: true });
    else Object.assign(o, { dist: p === 'home' ? 7 : 7.6, pitch: 0.1, height: 0.75, drift: true });
    const top = document.querySelector<HTMLElement>('[data-top] [data-first]');
    if (g.input.device === 'pad') top?.focus();
  }, [p]);
  return (
    <div class="menu" data-top>
      {p === 'home' ? <Home /> : p === 'garage' ? <Garage /> : p === 'settings' ? <SettingsPage back={home} /> : <Setup mode={p} />}
    </div>
  );
}

const ITEMS: [Page, string, string][] = [
  ['race', 'Race', 'Grid start against the regulars'],
  ['trial', 'Time trial', 'You, the clock and your own ghost'],
  ['free', 'Free drive', 'No rules, weather on demand'],
];

function Home() {
  return (
    <div class="col">
      <h1 class="mark">FLATSIX</h1>
      <nav class="nav">
        {ITEMS.map(([id, name, note], i) => (
          <button key={id} data-first={i === 0 || undefined} onClick={() => (page.value = id)}>{name}<small>{note}</small></button>
        ))}
        <button onClick={() => (page.value = 'garage')}>Garage</button>
        <button onClick={() => (page.value = 'settings')}>Settings</button>
      </nav>
      <div class="foot"><span>{TRACKS[lastEvent.value.track].name}, {ENVS[lastEvent.value.env].name.toLowerCase()}</span></div>
    </div>
  );
}

const TITLES: Record<ModeId, [string, string]> = { race: ['Race', 'Start race'], trial: ['Time trial', 'Start lap'], free: ['Free drive', 'Drive'] };

/** Track and weather choices. */
function Venue({ e, change }: { e: EventSetup; change: (p: Partial<EventSetup>) => void }) {
  return (
    <>
      <section class="group">
        <h3>Circuit</h3>
        <div class="tracks">
          {TRACK_ORDER.map((id) => {
            const s = shape(id), t = TRACKS[id];
            return (
              <button key={id} class="pick" aria-pressed={e.track === id} onClick={() => change({ track: id })}>
                <svg viewBox={s.box} aria-hidden="true"><path d={s.path} /><path class="tick" d={s.tick} /></svg>
                <b>{t.name}</b>
                <small>{s.km} km, {s.climb} m climb</small>
              </button>
            );
          })}
        </div>
        <p class="dim" style={{ marginTop: '0.7rem' }}>{TRACKS[e.track].blurb}</p>
      </section>
      <section class="group">
        <h3>Conditions</h3>
        <div class="envs">
          {ENV_ORDER.map((id) => (
            <button key={id} class="pick" aria-pressed={e.env === id} onClick={() => change({ env: id })}>
              <i style={{ background: `linear-gradient(${ENVS[id].swatch[0]} 50%, ${ENVS[id].swatch[1]} 50%)` }} />
              <b>{ENVS[id].name}</b>
              <small>Grip {Math.round(ENVS[id].grip * 100)}%</small>
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

function Setup({ mode }: { mode: ModeId }) {
  const e: EventSetup = { ...lastEvent.value, mode }, g = game.value!;
  const change = (p: Partial<EventSetup>) => {
    lastEvent.value = { ...lastEvent.value, ...p };
    if (p.track || p.env) void g.preview(lastEvent.value.track, lastEvent.value.env);
  };
  const rec = records.value[recordKey(e.track, e.env)];
  return (
    <div class="sheet setup">
      <header><Back to={home} /><h2>{TITLES[mode][0]}</h2></header>
      <div class="scroll">
        <Venue e={e} change={change} />
        {mode === 'race' && (
          <section class="group">
            <h3>Grid</h3>
            <div class="row">
              <div><small class="dim">Rivals</small><Stepper label="rivals" value={e.rivals} min={1} max={9} onPick={(rivals) => change({ rivals })} /></div>
              <div><small class="dim">Laps</small><Stepper label="laps" value={e.laps} min={1} max={20} onPick={(laps) => change({ laps })} /></div>
              <div style={{ flex: 1 }}><small class="dim">Pace</small><Seg label="Rival pace" value={e.skill} options={SKILLS.map((s, i) => [i, s.name] as [number, string])} onPick={(skill) => change({ skill })} /></div>
            </div>
          </section>
        )}
        {mode === 'trial' && g.world.def.id === e.track && (
          <section class="group"><h3>Times to beat</h3><Targets best={rec?.time} grip={ENVS[e.env].grip} /></section>
        )}
      </div>
      <footer><button class="go" data-first onClick={() => void g.start({ ...lastEvent.value, mode })}>{TITLES[mode][1]}</button></footer>
    </div>
  );
}

function Targets({ best, grip }: { best?: number; grip: number }) {
  const m = medalTimes(game.value!.course, grip);
  return (
    <dl class="facts num">
      <dt>Your best</dt><dd>{best ? fmt(best) : 'None yet'}</dd>
      {(['Gold', 'Silver', 'Bronze'] as const).map((n, i) => [<dt key={n}>{n}</dt>, <dd key={n + 1} class="medal" style={{ '--c': `var(--${n.toLowerCase()})` }}>{fmt(m[i]!)}</dd>])}
    </dl>
  );
}

function Garage() {
  const l = profile.value.look, drag = useRef<{ x: number; y: number } | null>(null), g = game.value!;
  useEffect(() => {
    // Drag anywhere on the picture to walk around the car.
    const gl = document.getElementById('gl')!;
    const down = (e: PointerEvent) => { const [x, y] = at(e); drag.current = { x, y }; g.rig.orbit.drift = false; };
    const move = (e: PointerEvent) => {
      if (!drag.current) return;
      const [x, y] = at(e);
      g.rig.orbit.yaw -= (x - drag.current.x) * 0.007;
      g.rig.orbit.pitch = Math.min(0.75, Math.max(0.02, g.rig.orbit.pitch + (y - drag.current.y) * 0.005));
      drag.current = { x, y };
    };
    const up = () => (drag.current = null);
    const zoom = (e: WheelEvent) => (g.rig.orbit.dist = Math.min(9, Math.max(3.6, g.rig.orbit.dist * (1 + e.deltaY * 0.0008))));
    gl.addEventListener('pointerdown', down); addEventListener('pointermove', move); addEventListener('pointerup', up); gl.addEventListener('wheel', zoom, { passive: true });
    return () => { gl.removeEventListener('pointerdown', down); removeEventListener('pointermove', move); removeEventListener('pointerup', up); gl.removeEventListener('wheel', zoom); };
  }, []);
  const Sw = ({ list, value, pick, label }: { list: { name: string; hex: string }[]; value: string; pick: (hex: string, i: number) => void; label: string }) => (
    <div class="sw" role="group" aria-label={label}>
      {list.map((c, i) => <button key={c.name} style={{ background: c.hex }} title={c.name} aria-label={c.name} aria-pressed={c.hex === value} onClick={() => pick(c.hex, i)} />)}
    </div>
  );
  return (
    <div class="sheet">
      <header><Back to={home} /><h2>Garage</h2></header>
      <div class="scroll">
        <section class="group"><h3>Paint</h3><Sw label="Paint" list={PAINTS} value={l.paint} pick={(paint, i) => setLook({ paint, finish: PAINTS[i]!.finish })} /></section>
        <section class="group"><h3>Finish</h3><Seg label="Finish" value={l.finish} options={FINISHES.map((n, i) => [i, n] as [number, string])} onPick={(finish) => setLook({ finish })} /></section>
        <section class="group"><h3>Livery</h3><div class="envs">{LIVERIES.map((n, i) => <button key={n} class="pick" style={{ padding: '0.7rem 0.9rem' }} aria-pressed={l.livery === i} onClick={() => setLook({ livery: i })}>{n}</button>)}</div></section>
        {l.livery > 0 && <section class="group"><h3>Livery colour</h3><Sw label="Livery colour" list={PAINTS} value={l.paint2} pick={(paint2) => setLook({ paint2 })} /></section>}
        <div class="duo">
          <section class="group"><h3>Wheels</h3><Sw label="Wheels" list={RIMS} value={l.rim} pick={(rim) => setLook({ rim })} /></section>
          <section class="group"><h3>Brake calipers</h3><Sw label="Brake calipers" list={CALIPERS} value={CALIPERS[l.caliper]!.hex} pick={(_, caliper) => setLook({ caliper })} /></section>
        </div>
        <div class="duo">
          <section class="group"><h3>Race number</h3><Slide label="Race number" min={0} max={99} step={1} value={l.number} onPick={(number) => setLook({ number })} /> <b class="num">{l.number || 'None'}</b></section>
          <section class="group"><h3>Interior trim</h3><Sw label="Interior trim" list={[{ name: 'Lava', hex: '#c8380e' }, { name: 'Tan', hex: '#8a5a24' }, { name: 'Blue', hex: '#1a4fb8' }, { name: 'Grey', hex: '#5b5f66' }]} value={l.accent} pick={(accent) => setLook({ accent })} /></section>
        </div>
        <section class="group"><h3>Driver name</h3><input maxLength={16} value={profile.value.name} aria-label="Driver name" onInput={(e) => (profile.value = { ...profile.value, name: e.currentTarget.value.trim() || 'Driver' })} /></section>
      </div>
    </div>
  );
}

const KEYS: [string, string][] = [
  ['W / ↑', 'Accelerate'], ['S / ↓', 'Brake, reverse'], ['A D / ← →', 'Steer'], ['Space', 'Handbrake'], ['E / Q', 'Shift up, down'], ['C', 'Camera'],
  ['V', 'Look back'], ['R', 'Back on track, repaired'], ['L', 'Headlights'], ['N', 'Next weather, free drive'], ['H', 'Hide HUD'], ['Esc', 'Pause'],
];

export function SettingsPage({ back }: { back: () => void }) {
  const s = settings.value, used = game.value?.stage.q.name;
  const quality = (q: typeof s.quality) => {
    set('quality', q);
    // The renderer is built around its preset, so a new one needs a fresh start.
    window.setTimeout(() => location.reload(), 350);
  };
  return (
    <div class="sheet">
      <header><Back to={back} /><h2>Settings</h2></header>
      <div class="scroll">
        {coarse && (
          <section class="group">
            <h3>Touch controls</h3>
            <Opt name="Steering" note={{ stick: 'Slide your thumb left or right anywhere on that side', buttons: 'Two arrows to hold', tilt: 'Turn the phone like a wheel' }[s.touchSteer]}>
              <Seg label="Steering" value={s.touchSteer} options={[['stick', 'Wheel'], ['buttons', 'Arrows'], ['tilt', 'Tilt']]} onPick={(v) => { if (v === 'tilt') void askTilt(); set('touchSteer', v); }} />
            </Opt>
            <Opt name="Automatic throttle" note="The car accelerates by itself. You steer and brake."><Toggle label="Automatic throttle" on={s.autoGas} onPick={(v) => set('autoGas', v)} /></Opt>
            <Opt name="Pedals on the left"><Toggle label="Pedals on the left" on={s.touchSwap} onPick={(v) => set('touchSwap', v)} /></Opt>
            <Opt name="Vibration"><Toggle label="Vibration" on={s.haptics} onPick={(v) => set('haptics', v)} /></Opt>
          </section>
        )}
        <section class="group">
          <h3>Picture</h3>
          <Opt name="Quality" note={s.quality === 'auto' ? `Auto picked ${used?.toLowerCase()}. Changing this reloads the game.` : 'Changing this reloads the game.'}>
            <Seg label="Quality" value={s.quality} options={[['auto', 'Auto'], ['low', 'Low'], ['medium', 'Med'], ['high', 'High'], ['ultra', 'Ultra']]} onPick={quality} />
          </Opt>
          <Opt name="Automatic resolution" note="Trades sharpness for a steady frame rate"><Toggle label="Automatic resolution" on={s.dynamicRes} onPick={(v) => set('dynamicRes', v)} /></Opt>
          <Opt name="Frame limit"><Seg label="Frame limit" value={s.fpsLimit} options={[[0, 'None'], [60, '60'], [30, '30']]} onPick={(v) => set('fpsLimit', v)} /></Opt>
          <Opt name="Motion blur"><Slide label="Motion blur" value={s.motionBlur} max={1.4} onPick={(v) => set('motionBlur', v)} /></Opt>
          <Opt name="Camera shake"><Slide label="Camera shake" value={s.shake} max={1.5} onPick={(v) => set('shake', v)} /></Opt>
          <Opt name="Field of view"><Slide label="Field of view" value={s.fov} min={-10} max={20} step={1} onPick={(v) => set('fov', v)} /></Opt>
        </section>
        <section class="group">
          <h3>Driving</h3>
          <Opt name="Driving help" note={['You do everything', 'More grip, and it brakes if you are far too fast', 'Brakes for every corner and helps you steer round'][s.help]}>
            <Seg label="Driving help" value={s.help} options={[[0, 'Off'], [1, 'Some'], [2, 'Full']]} onPick={(v) => set('help', v)} />
          </Opt>
          <Opt name="Driving line" note="Green: keep going. Yellow: ease off. Red: brake."><Seg label="Driving line" value={s.guide} options={[[0, 'Off'], [1, 'Corners'], [2, 'Always']]} onPick={(v) => set('guide', v)} /></Opt>
          <Opt name="Damage" note={['Cars stay clean', 'Dents and broken glass only', 'A bent car also drives worse. R repairs it.'][s.damage]}>
            <Seg label="Damage" value={s.damage} options={[[0, 'Off'], [1, 'Looks'], [2, 'Full']]} onPick={(v) => set('damage', v)} />
          </Opt>
          <Opt name="Anti-lock brakes"><Toggle label="Anti-lock brakes" on={s.abs} onPick={(v) => set('abs', v)} /></Opt>
          <Opt name="Traction control"><Toggle label="Traction control" on={s.traction} onPick={(v) => set('traction', v)} /></Opt>
          <Opt name="Automatic gears" note={coarse ? 'Off: shift with + and −' : 'Off: E and Q, or A and X on a pad'}><Toggle label="Automatic gears" on={s.autoShift} onPick={(v) => set('autoShift', v)} /></Opt>
          <Opt name="Stability help"><Slide label="Stability help" value={s.stability} onPick={(v) => set('stability', v)} /></Opt>
          <Opt name="Countersteer help" note="How much the wheel catches slides for you"><Slide label="Countersteer help" value={s.steerHelp} onPick={(v) => set('steerHelp', v)} /></Opt>
          <Opt name="Steering sensitivity"><Slide label="Steering sensitivity" value={s.sensitivity} min={0.5} max={1.5} onPick={(v) => set('sensitivity', v)} /></Opt>
        </section>
        <section class="group">
          <h3>Sound</h3>
          {([['master', 'Everything'], ['engine', 'Engines'], ['effects', 'Tyres and weather'], ['music', 'Music']] as const).map(([k, n]) => <Opt key={k} name={n} note={k === 'music' ? 'Plays in the menus' : undefined}><Slide label={n} value={s[k]} onPick={(v) => set(k, v)} /></Opt>)}
        </section>
        <section class="group">
          <h3>On screen</h3>
          <Opt name="Speed in"><Seg label="Speed unit" value={s.units} options={[['kmh', 'km/h'], ['mph', 'mph']]} onPick={(v) => set('units', v)} /></Opt>
          <Opt name="Race films" note="Before the start and at the finish"><Toggle label="Race films" on={s.films} onPick={(v) => set('films', v)} /></Opt>
          <Opt name="Crash camera" note="Slow motion for heavy crashes"><Toggle label="Crash camera" on={s.crashCam} onPick={(v) => set('crashCam', v)} /></Opt>
          <Opt name="Track map"><Toggle label="Track map" on={s.showMap} onPick={(v) => set('showMap', v)} /></Opt>
          <Opt name="Frame rate"><Toggle label="Frame rate" on={s.showFps} onPick={(v) => set('showFps', v)} /></Opt>
        </section>
        {!coarse && <section class="group"><h3>Keys</h3><div class="keys">{KEYS.map(([k, n]) => [<kbd key={k}>{k}</kbd>, <span key={n}>{n}</span>])}</div></section>}
        <button class="btn" onClick={() => { const q = settings.value.quality; settings.value = { ...DEFAULTS, quality: q }; }}>Reset to defaults</button>
      </div>
    </div>
  );
}
