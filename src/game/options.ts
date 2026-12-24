import { signal } from '@preact/signals';
import type { CarLook } from '../gfx/car';
import type { QualityId } from '../gfx/quality';
import type { CamId } from './cameras';
import { ENVS } from '../world/environments';
import { TRACKS, type TrackId } from '../world/tracks';

export interface Settings {
  quality: QualityId | 'auto';
  dynamicRes: boolean;
  fpsLimit: 0 | 30 | 60;
  motionBlur: number;
  shake: number;
  fov: number;
  camera: CamId;
  units: 'kmh' | 'mph';
  master: number;
  engine: number;
  effects: number;
  music: number;
  abs: boolean;
  traction: boolean;
  stability: number;
  steerHelp: number;
  autoShift: boolean;
  sensitivity: number;
  /** driving help: 0 off, 1 some, 2 full */
  help: 0 | 1 | 2;
  /** driving line on the road: 0 off, 1 before and through corners, 2 everywhere */
  guide: 0 | 1 | 2;
  /** 0 none, 1 looks only, 2 also affects how the car drives */
  damage: 0 | 1 | 2;
  /** slow-motion shots of heavy crashes */
  crashCam: boolean;
  /** opening and finishing film shots */
  films: boolean;
  showFps: boolean;
  showMap: boolean;
  /** how a phone steers */
  touchSteer: 'stick' | 'buttons' | 'tilt';
  /** the car accelerates by itself on a phone */
  autoGas: boolean;
  /** pedals on the left */
  touchSwap: boolean;
  haptics: boolean;
}
export interface Profile {
  name: string;
  look: CarLook;
}

export const DEFAULTS: Settings = {
  quality: 'auto', dynamicRes: true, fpsLimit: 0, motionBlur: 0.7, shake: 0.7, fov: 0, camera: 'chase', units: 'kmh',
  master: 0.8, engine: 0.85, effects: 0.8, music: 0.5, abs: true, traction: true, stability: 0.5, steerHelp: 0.6, autoShift: true,
  sensitivity: 1, help: 1, guide: 1, damage: 2, crashCam: true, films: true, showFps: false, showMap: true,
  touchSteer: 'stick', autoGas: false, touchSwap: false, haptics: true,
};

/** Colours you can pick in the garage. */
export const PAINTS: { name: string; hex: string; finish: number }[] = [
  { name: 'Lava', hex: '#c8200c', finish: 1 }, { name: 'Papaya', hex: '#e05a06', finish: 0 }, { name: 'Signal Yellow', hex: '#f2b705', finish: 0 },
  { name: 'Verde', hex: '#3f8f1e', finish: 1 }, { name: 'Pine', hex: '#0f3d2c', finish: 1 }, { name: 'Lagoon', hex: '#0f8ea6', finish: 1 },
  { name: 'Cobalt', hex: '#123f9c', finish: 1 }, { name: 'Midnight', hex: '#0d1836', finish: 1 }, { name: 'Ultraviolet', hex: '#4a1f9e', finish: 3 },
  { name: 'Rosso Rose', hex: '#c2255c', finish: 0 }, { name: 'Bone', hex: '#e9e4d8', finish: 0 }, { name: 'Glacier', hex: '#a9bccb', finish: 1 },
  { name: 'Titanium', hex: '#6e6a63', finish: 1 }, { name: 'Gunmetal', hex: '#33373d', finish: 2 }, { name: 'Jet', hex: '#0b0b0d', finish: 0 },
  { name: 'Oil Slick', hex: '#1c3a3a', finish: 3 },
];
export const RIMS = [
  { name: 'Satin Grey', hex: '#5b5f66' }, { name: 'Black', hex: '#111214' }, { name: 'Silver', hex: '#c3c7cd' },
  { name: 'Bronze', hex: '#8a5a24' }, { name: 'Gold', hex: '#c69a3a' }, { name: 'White', hex: '#eeeeea' },
];
export const LIVERIES = ['Clean', 'Twin stripe', 'Two-tone', 'Slash', 'Centre line', 'Half-tone'];
export const FINISHES = ['Gloss', 'Metallic', 'Satin', 'Colour-shift'];
export const CALIPERS = [{ name: 'Yellow', hex: '#c89a10' }, { name: 'Red', hex: '#b81410' }, { name: 'Blue', hex: '#1a4fb8' }, { name: 'Green', hex: '#3f9a22' }, { name: 'Black', hex: '#1a1a1c' }];

export const DEFAULT_PROFILE: Profile = {
  name: 'Driver',
  look: { paint: '#c8200c', finish: 1, paint2: '#f2f2ee', livery: 0, number: 0, rim: '#5b5f66', caliper: 0, accent: '#c8380e' },
};

const KEY = 'flatsix';
type Store = { settings: Settings; profile: Profile; records: Record<string, LapRecord>; last: EventSetup };
export interface LapRecord {
  time: number;
  splits: number[];
  date: number;
  env: string;
  track: string;
  ghost?: string;
}
export type ModeId = 'race' | 'trial' | 'free';
export interface EventSetup {
  mode: ModeId;
  track: TrackId;
  env: 'day' | 'sunset' | 'night' | 'cyber' | 'rain' | 'snow';
  laps: number;
  rivals: number;
  /** 0 easy .. 3 expert */
  skill: number;
}

const read = (): Partial<Store> => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Store>; } catch { return {}; }
};
const saved = read();
export const settings = signal<Settings>({ ...DEFAULTS, ...saved.settings });
export const profile = signal<Profile>({ ...DEFAULT_PROFILE, ...saved.profile, look: { ...DEFAULT_PROFILE.look, ...saved.profile?.look } });
export const records = signal<Record<string, LapRecord>>(saved.records ?? {});
const FIRST: EventSetup = { mode: 'race', track: 'kestrel', env: 'day', laps: 3, rivals: 7, skill: 1 };
const last = { ...FIRST, ...saved.last };
// A circuit or weather this version does not know must not keep the game from starting.
if (!(last.track in TRACKS)) last.track = FIRST.track;
if (!(last.env in ENVS)) last.env = FIRST.env;
export const lastEvent = signal<EventSetup>(last);

let timer = 0;
const save = () => {
  clearTimeout(timer);
  timer = window.setTimeout(saveNow, 250);
};
export function saveNow() {
  clearTimeout(timer);
  const s: Store = { settings: settings.value, profile: profile.value, records: records.value, last: lastEvent.value };
  // Storage can be full or blocked; the game still works without it.
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* keep playing */ }
}
for (const s of [settings, profile, records, lastEvent]) {
  let first = true;
  s.subscribe(() => { if (first) first = false; else save(); });
}

export const set = <K extends keyof Settings>(k: K, v: Settings[K]) => (settings.value = { ...settings.value, [k]: v });
export const setLook = (l: Partial<CarLook>) => (profile.value = { ...profile.value, look: { ...profile.value.look, ...l } });
export const recordKey = (track: TrackId, env: string) => `${track}.${TRACKS[track].rev}/${env}`;
