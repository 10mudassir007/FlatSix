import type { SkyLook } from '../gfx/sky';
import type { Grade } from '../gfx/post';

export type EnvId = 'day' | 'sunset' | 'night' | 'cyber' | 'rain' | 'snow';

export interface EnvDef {
  id: EnvId;
  name: string;
  blurb: string;
  sky: SkyLook;
  /** where the light comes from in the unrotated panorama */
  sunU: number;
  sunEl: number;
  sunColor: [number, number, number];
  sunPower: number;
  shadow: number;
  shadowSoft: number;
  envPower: number;
  /** average ground colour, bounced into the lower half of the lighting */
  ground: [number, number, number];
  fog: { density: number; falloff: number; scatter: number; power: number; max: number; start: number; bright: number; tint: [number, number, number] };
  haze: number;
  wet: number;
  puddles: number;
  rainfall: number;
  snow: number;
  snowfall: number;
  clouds: number;
  wind: number;
  night: number;
  headlights: boolean;
  lampGain: number;
  grip: number;
  /** extra slip on puddles or ice patches */
  patchy: number;
  grade: Grade;
  /** two accent colours for the menu card */
  swatch: [string, string];
}

const grade = (g: Partial<Grade>): Grade => ({
  exposure: 1, lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], saturation: 1.04, contrast: 1.04,
  vignette: 0.3, bloom: 0.045, grain: 0.02, aberration: 0.012, agx: 0.15, ...g,
});

export const ENVS: Record<EnvId, EnvDef> = {
  day: {
    id: 'day', name: 'Clear Day', blurb: 'Dry line, full grip.',
    sky: { file: 'day', scale: 1.6, gain: 1.1, tint: [1, 1, 1], saturation: 1.02, contrast: 1, pivot: 0.4, rotation: 0, sunDisc: 260, sunSize: 0.012 },
    sunU: 0.5948, sunEl: 46, sunColor: [1, 0.94, 0.83], sunPower: 6.2, shadow: 1, shadowSoft: 1.5, envPower: 1,
    ground: [0.24, 0.235, 0.17],
    fog: { density: 0.00034, falloff: 0.006, scatter: 0.05, power: 9, max: 0.96, start: 60, bright: 1.05, tint: [0.92, 1.0, 1.12] },
    haze: 0.09, wet: 0, puddles: 0, rainfall: 0, snow: 0, snowfall: 0, clouds: 0.42, wind: 0.5, night: 0, headlights: false, lampGain: 0,
    grip: 1, patchy: 0,
    grade: grade({ exposure: 0.74, contrast: 1.05, saturation: 1.08 }),
    swatch: ['#6fa8dc', '#e8f1f7'],
  },
  sunset: {
    id: 'sunset', name: 'Golden Hour', blurb: 'Low sun, long shadows.',
    sky: { file: 'sunset', scale: 0.7, gain: 0.9, tint: [1.12, 1.04, 0.84], saturation: 1.18, contrast: 0.9, pivot: 1.2, rotation: 0, sunDisc: 150, sunSize: 0.02, glow: [1.5, 0.62, 0.2, 5.2] },
    sunU: 0.6046, sunEl: 9, sunColor: [1, 0.60, 0.30], sunPower: 7.5, shadow: 1, shadowSoft: 2.2, envPower: 0.85,
    ground: [0.22, 0.17, 0.13],
    fog: { density: 0.00065, falloff: 0.009, scatter: 0.16, power: 6, max: 0.96, start: 40, bright: 0.86, tint: [1, 0.97, 0.94] },
    haze: 0.07, wet: 0, puddles: 0, rainfall: 0, snow: 0, snowfall: 0, clouds: 0.15, wind: 0.4, night: 0.35, headlights: true, lampGain: 0.5,
    grip: 0.99, patchy: 0,
    grade: grade({ exposure: 0.55, contrast: 1.05, saturation: 1.04, gain: [1.03, 0.995, 0.96], bloom: 0.07 }),
    swatch: ['#ff9d5c', '#8a6fb0'],
  },
  night: {
    id: 'night', name: 'Night', blurb: 'Headlights and floodlit corners.',
    sky: { file: 'night', scale: 1.2, gain: 0.03, tint: [0.62, 0.8, 1.25], saturation: 0.75, contrast: 1.18, pivot: 0.5, rotation: 0, sunDisc: 0, sunSize: 0.01 },
    sunU: 0.42, sunEl: 38, sunColor: [0.55, 0.7, 1], sunPower: 0.3, shadow: 0.8, shadowSoft: 2.5, envPower: 1,
    ground: [0.006, 0.007, 0.008],
    fog: { density: 0.0006, falloff: 0.012, scatter: 0, power: 8, max: 0.95, start: 30, bright: 0.8, tint: [0.9, 1, 1.15] },
    haze: 0.05, wet: 0.12, puddles: 0, rainfall: 0, snow: 0, snowfall: 0, clouds: 0, wind: 0.3, night: 1, headlights: true, lampGain: 1,
    grip: 0.98, patchy: 0,
    grade: grade({ exposure: 2.0, saturation: 1.06, bloom: 0.085, grain: 0.032, gain: [0.98, 1, 1.05], agx: 0.4 }),
    swatch: ['#16233f', '#f3c981'],
  },
  cyber: {
    id: 'cyber', name: 'Neon City', blurb: 'Wet streets under holograms.',
    sky: { file: 'cyber', scale: 2.6, gain: 0.2, tint: [1.15, 0.5, 1.3], saturation: 1.7, contrast: 1.5, pivot: 0.35, rotation: 0, sunDisc: 0, sunSize: 0.01 },
    sunU: 0.2525, sunEl: 52, sunColor: [0.5, 0.55, 1], sunPower: 0.16, shadow: 0.7, shadowSoft: 2.5, envPower: 1.15,
    ground: [0.022, 0.012, 0.03],
    fog: { density: 0.0013, falloff: 0.011, scatter: 0, power: 8, max: 0.93, start: 20, bright: 1.25, tint: [1.25, 0.72, 1.35] },
    haze: 0.16, wet: 0.9, puddles: 0.75, rainfall: 0.16, snow: 0, snowfall: 0, clouds: 0, wind: 0.4, night: 1, headlights: true, lampGain: 1.1,
    grip: 0.86, patchy: 0.12,
    grade: grade({ exposure: 1.4, contrast: 1.08, saturation: 1.12, agx: 0.55, bloom: 0.12, grain: 0.035, aberration: 0.03, lift: [0.006, 0, 0.018], gain: [1.02, 0.97, 1.07] }),
    swatch: ['#ff2fa8', '#19e3ff'],
  },
  rain: {
    id: 'rain', name: 'Downpour', blurb: 'Standing water. Brake early.',
    sky: { file: 'rain', scale: 0.8, gain: 0.3, tint: [0.9, 1, 1.1], saturation: 0.8, contrast: 1.3, pivot: 1.2, rotation: 0, sunDisc: 0, sunSize: 0.01 },
    sunU: 0.4669, sunEl: 58, sunColor: [0.86, 0.94, 1], sunPower: 0.35, shadow: 0.55, shadowSoft: 4.5, envPower: 1,
    ground: [0.05, 0.052, 0.045],
    fog: { density: 0.0021, falloff: 0.006, scatter: 0, power: 8, max: 0.97, start: 15, bright: 0.95, tint: [0.96, 1.02, 1.08] },
    haze: 0.2, wet: 1, puddles: 1, rainfall: 1, snow: 0, snowfall: 0, clouds: 0, wind: 1.4, night: 0.55, headlights: true, lampGain: 0.8,
    grip: 0.72, patchy: 0.24,
    grade: grade({ exposure: 1.1, contrast: 1.05, saturation: 1.05, bloom: 0.075, gain: [0.98, 1, 1.03] }),
    swatch: ['#3f5566', '#a9bccb'],
  },
  snow: {
    id: 'snow', name: 'Snowfall', blurb: 'Packed snow and ice. Gentle hands.',
    sky: { file: 'snow', scale: 1.3, gain: 0.95, tint: [0.97, 1, 1.06], saturation: 0.75, contrast: 1.05, pivot: 0.8, rotation: 0, sunDisc: 0, sunSize: 0.01 },
    sunU: 0.6205, sunEl: 26, sunColor: [1, 0.93, 0.84], sunPower: 1.15, shadow: 0.7, shadowSoft: 3.5, envPower: 1,
    ground: [0.62, 0.65, 0.7],
    fog: { density: 0.0017, falloff: 0.004, scatter: 0.03, power: 5, max: 0.97, start: 20, bright: 1.02, tint: [0.98, 1, 1.04] },
    haze: 0.16, wet: 0.15, puddles: 0, rainfall: 0, snow: 1, snowfall: 1, clouds: 0, wind: 0.9, night: 0.25, headlights: true, lampGain: 0.4,
    grip: 0.47, patchy: 0.12,
    grade: grade({ exposure: 0.55, contrast: 1.04, saturation: 1.05, bloom: 0.06, gain: [0.985, 1, 1.03] }),
    swatch: ['#dfe9f2', '#8fb3cf'],
  },
};

/** The same weather as it looks in another part of the world: the Indus plain has a pale, dusty sky. */
export function localEnv(e: EnvDef, theme: string): EnvDef {
  // Under the big trees it is dim and hazy, and what light there is comes down in shafts.
  if (theme === 'redwood') {
    const dim = { ...e, envPower: e.envPower * (e.night > 0.9 ? 0.8 : 0.62) };
    if (e.id === 'day') return { ...dim, ground: [0.1, 0.085, 0.045], clouds: 0.1, haze: 0.2, grade: { ...e.grade, exposure: 1.0, saturation: 1.02 }, fog: { ...e.fog, density: 0.0021, falloff: 0.02, start: 25, scatter: 0.13, power: 5, bright: 0.62, tint: [0.96, 1.03, 0.95] } };
    if (e.id === 'sunset') return { ...dim, sunEl: 17, grade: { ...e.grade, exposure: 0.76 }, fog: { ...e.fog, density: 0.0022, falloff: 0.02, start: 25, scatter: 0.2, bright: 0.7 } };
    return dim;
  }
  if (theme === 'loch' && e.id === 'day') return { ...e, haze: 0.2, clouds: 0.34, fog: { ...e.fog, density: 0.00062, falloff: 0.0045, tint: [0.98, 1.0, 1.05] } };
  if (theme === 'pass' && e.id === 'day') return { ...e, haze: 0.13, clouds: 0.5, fog: { ...e.fog, density: 0.00042 } };
  if (theme !== 'sindh') return e;
  if (e.id === 'day') return {
    ...e, grade: { ...e.grade, exposure: 0.88, saturation: 1.02 }, sky: { ...e.sky, saturation: 0.55, gain: 1.2, contrast: 0.66, tint: [1.05, 1.02, 0.98] }, haze: 0.55, clouds: 0.22,
    sunColor: [1, 0.92, 0.78], sunPower: 5.9, ground: [0.36, 0.28, 0.18], fog: { ...e.fog, density: 0.0011, falloff: 0.009, start: 40, bright: 1.04, tint: [1.03, 1.02, 1.0] },
  };
  if (e.id === 'sunset') return { ...e, haze: 0.14, fog: { ...e.fog, density: 0.0012, tint: [1.05, 0.97, 0.88] } };
  return e;
}

export const ENV_ORDER: EnvId[] = ['day', 'sunset', 'night', 'cyber', 'rain', 'snow'];
