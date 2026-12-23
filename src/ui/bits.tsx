import type { ComponentChildren } from 'preact';
import { signal } from '@preact/signals';
import type { Game } from '../game/game';
import type { Track } from '../world/track';
import { TRACKS, type TrackId } from '../world/tracks';

export const game = signal<Game | null>(null);

/** Outlines are drawn from the circuits themselves, so they always match. */
const shapes = new Map<TrackId, { path: string; box: string; tick: string; km: string; climb: number; turns: number; map(x: number, z: number): [number, number] }>();
export function shape(id: TrackId, given?: Track) {
  let s = shapes.get(id);
  if (s) return s;
  const t = given ?? TRACKS[id].build();
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < t.n; i++) {
    x0 = Math.min(x0, t.x[i]!); x1 = Math.max(x1, t.x[i]!); z0 = Math.min(z0, t.z[i]!); z1 = Math.max(z1, t.z[i]!);
    y0 = Math.min(y0, t.y[i]!); y1 = Math.max(y1, t.y[i]!);
  }
  const k = 200 / Math.max(x1 - x0, z1 - z0), ox = (200 - (x1 - x0) * k) / 2, oz = (200 - (z1 - z0) * k) / 2;
  // North up: +x is left when looking along +z, so x is mirrored on paper.
  const map = (x: number, z: number): [number, number] => [ox + (x1 - x) * k, oz + (z1 - z) * k];
  let path = '';
  for (let i = 0; i < t.n; i += 4) { const [a, b] = map(t.x[i]!, t.z[i]!); path += `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`; }
  const [a, b] = map(t.x[0]! - t.tz[0]! * 26, t.z[0]! + t.tx[0]! * 26), [c, d] = map(t.x[0]! + t.tz[0]! * 26, t.z[0]! - t.tx[0]! * 26);
  let turns = 0, inside = false;
  for (let i = 0; i < t.n; i++) { const on = Math.abs(t.k[i]!) > 1 / 140; if (on && !inside) turns++; inside = on; }
  s = { path: path + 'Z', box: '-12 -12 224 224', tick: `M${a.toFixed(1)} ${b.toFixed(1)}L${c.toFixed(1)} ${d.toFixed(1)}`, km: (t.length / 1000).toFixed(2), climb: Math.round(y1 - y0), turns, map };
  shapes.set(id, s);
  return s;
}

export const Back = ({ to }: { to: () => void }) => (
  <button class="back" onClick={to} aria-label="Back" data-back>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square"><path d="M15 4 7 12l8 8" /></svg>
  </button>
);

export function Seg<T extends string | number>({ value, options, onPick, label }: { value: T; options: readonly [T, string][]; onPick: (v: T) => void; label: string }) {
  return (
    <div class="seg" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} aria-pressed={v === value} onClick={() => onPick(v)}>{text}</button>)}
    </div>
  );
}

export const Stepper = ({ value, min, max, onPick, label }: { value: number; min: number; max: number; onPick: (v: number) => void; label: string }) => (
  <div class="step" role="group" aria-label={label}>
    <button onClick={() => onPick(Math.max(min, value - 1))} disabled={value <= min} aria-label={`Fewer ${label}`}>−</button>
    <b class="num">{value}</b>
    <button onClick={() => onPick(Math.min(max, value + 1))} disabled={value >= max} aria-label={`More ${label}`}>+</button>
  </div>
);

export const Toggle = ({ on, onPick, label }: { on: boolean; onPick: (v: boolean) => void; label: string }) => (
  <button class="toggle" role="switch" aria-checked={on} aria-label={label} onClick={() => onPick(!on)} />
);

export const Slide = ({ value, min = 0, max = 1, step = 0.05, onPick, label }: { value: number; min?: number; max?: number; step?: number; onPick: (v: number) => void; label: string }) => (
  <input type="range" aria-label={label} min={min} max={max} step={step} value={value} style={{ '--v': `${((value - min) / (max - min)) * 100}%` }} onInput={(e) => onPick(Number(e.currentTarget.value))} />
);

export const Opt = ({ name, note, children }: { name: string; note?: string; children: ComponentChildren }) => (
  <div class="opt"><div>{name}{note && <small>{note}</small>}</div>{children}</div>
);

/** Black or white text, whichever reads better on a paint colour. */
export const inkOn = (hex: string) => {
  const n = parseInt(hex.slice(1), 16), l = 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255);
  return l > 135 ? '#111' : '#fff';
};
export const Chip = ({ paint, number }: { paint: string; number: number }) => <span class="chip num" style={{ background: paint, color: inkOn(paint) }}>{number || '–'}</span>;

/** Moves keyboard or gamepad focus to the nearest control in a direction. */
export function moveFocus(dir: 'up' | 'down' | 'left' | 'right') {
  const cur = document.activeElement as HTMLElement | null;
  if (cur instanceof HTMLInputElement && cur.type === 'range' && (dir === 'left' || dir === 'right')) {
    cur.valueAsNumber += (dir === 'right' ? 1 : -1) * Number(cur.step) * 2;
    cur.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  const top = document.querySelector('[data-top]') ?? document.getElementById('ui')!;
  const all = [...top.querySelectorAll<HTMLElement>('button:not(:disabled), input')].filter((e) => e.offsetParent);
  if (!cur || !all.includes(cur)) return void (top.querySelector<HTMLElement>('[data-first]') ?? all[0])?.focus();
  const a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best: HTMLElement | null = null, bd = Infinity;
  for (const e of all) {
    if (e === cur) continue;
    const r = e.getBoundingClientRect(), dx = Math.max(r.left - ax, 0, ax - r.right), dy = Math.max(r.top - ay, 0, ay - r.bottom), cx = r.left + r.width / 2 - ax, cy = r.top + r.height / 2 - ay;
    const ok = dir === 'up' ? r.bottom <= a.top + 4 : dir === 'down' ? r.top >= a.bottom - 4 : dir === 'left' ? r.right <= a.left + 4 : r.left >= a.right - 4;
    if (!ok) continue;
    const d = dir === 'up' || dir === 'down' ? Math.abs(cy) + dx * 3 + Math.abs(cx) * 0.2 : Math.abs(cx) + dy * 3 + Math.abs(cy) * 0.4;
    if (d < bd) { bd = d; best = e; }
  }
  best?.focus();
  best?.scrollIntoView({ block: 'nearest' });
}
export function goBack() {
  const top = document.querySelector('[data-top]') ?? document;
  top.querySelector<HTMLElement>('[data-back]')?.click();
}
