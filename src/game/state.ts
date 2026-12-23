import { signal } from '@preact/signals';
import type { EventSetup } from './options';

export type Screen = 'boot' | 'menu' | 'drive' | 'results';
export const screen = signal<Screen>('boot');
export const loading = signal<{ text: string; p: number } | null>({ text: 'Starting engine', p: 0 });
export const fatal = signal('');
export const paused = signal(false);
/** panel open over a running drive, such as the weather picker */
export const envPanel = signal(false);
export const hudOn = signal(true);

export interface Banner {
  id: number;
  big: string;
  small?: string;
  tone?: 'good' | 'bad' | 'best';
  secs: number;
}
export const banner = signal<Banner | null>(null);
let bannerId = 0;
let bannerTimer = 0;
export function say(big: string, small = '', tone?: Banner['tone'], secs = 2.4) {
  const id = ++bannerId;
  banner.value = { id, big, small, tone, secs };
  clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(() => { if (banner.value?.id === id) banner.value = null; }, secs * 1000);
}

/** What is on screen during a film; null when none is playing. */
export interface FilmCard { id: number; title: string; sub: string; tone?: 'best' | 'dim'; skip: boolean }
export const filmCard = signal<FilmCard | null>(null);

export interface ResultRow {
  place: number;
  name: string;
  number: number;
  paint: string;
  you: boolean;
  /** race time, or 0 when it did not finish */
  time: number;
  gap: string;
  best: number;
  laps: number;
}
export interface Results {
  setup: EventSetup;
  rows: ResultRow[];
  fastest: number;
  laps: number[];
  best: number;
  record: boolean;
  medals: [number, number, number];
}
export const results = signal<Results | null>(null);
