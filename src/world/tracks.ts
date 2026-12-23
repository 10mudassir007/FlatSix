import { Track, type PolyPoint } from './track';

export type TrackId = 'kestrel' | 'meridian' | 'costa' | 'hyderabad';
export type Theme = 'alpine' | 'city' | 'coast' | 'sindh';

export interface TrackDef {
  id: TrackId;
  name: string;
  place: string;
  blurb: string;
  theme: Theme;
  seed: number;
  /** turns to rotate the sky by, chosen so the light rakes across the road */
  sky: number;
  laps: number;
  /** raised whenever the shape changes, so old lap records are not compared with a different road */
  rev: number;
  build(): Track;
}

/** Metres from the corner of the survey map to the middle of the Hyderabad circuit. */
export const HYD: readonly [number, number] = [700, 780];
/**
 * Middle of GOR Road between its two carriageways: metres east and south, bend radius, height.
 * Traced from OpenStreetMap (© OpenStreetMap contributors, ODbL); the last points dip under the railway.
 */
const GOR_ROAD: PolyPoint[] = [
  [284, 451, 0, 2], [351, 532, 160, 2.1], [440, 621, 200, 2], [495, 672, 260, 2], [592, 753, 300, 2.1], [730, 855, 300, 2], [798, 900, 300, 2], [900, 972, 300, 2.1], [1040, 1074, 260, 2],
  [1123, 1108, 74, 1.9], [1134, 1171, 200, -2.6], [1133, 1194, 200, -2.6], [1131, 1252, 0, 1.9],
];

export const TRACKS: Record<TrackId, TrackDef> = {
  kestrel: {
    id: 'kestrel', name: 'Kestrel Ridge', place: 'Alpine circuit', theme: 'alpine', seed: 1207, sky: 0.02, laps: 3, rev: 2,
    blurb: 'Two switchbacks up through the firs, a blind crest, then a long fall to the valley.',
    build: () =>
      Track.fromPoly(
        [
          [0, -330, 74, 0, 7.8], [0, 310, 62, 5, 7.8], [172, 368, 66, 16], [196, 540, 52, 27], [446, 600, 36, 39], [282, 424, 36, 50], [492, 408, 88, 64],
          [640, 506, 74, 76], [790, 466, 62, 80], [806, 296, 70, 71], [656, 206, 62, 60], [646, 46, 62, 49], [786, -26, 70, 37], [790, -210, 64, 24],
          [606, -312, 80, 12], [440, -226, 48, 6], [322, -350, 56, 2], [132, -424, 90, 0],
        ],
        7.2,
        { bankGain: 4.2, maxBank: 0.085, smoothY: 34, start: 250 },
      ),
  },
  meridian: {
    id: 'meridian', name: 'Meridian', place: 'Downtown street circuit', theme: 'city', seed: 88, sky: 0.31, laps: 3, rev: 2,
    blurb: 'Ninety-degree corners between concrete walls, and one very long boulevard.',
    build: () =>
      Track.fromPoly(
        [
          [0, 330, 48, 2.5, 8], [195, 330, 44, 4], [195, 490, 48, 8], [455, 490, 70, 11], [575, 330, 80, 9], [575, 95, 46, 5], [390, 95, 44, 3],
          [390, -110, 46, 3], [610, -110, 58, 6], [640, -335, 88, 7], [430, -470, 130, 4], [262, -418, 60, 2], [150, -470, 60, 1], [0, -470, 62, 1, 8],
        ],
        7.4,
        { start: 2640, smoothY: 44 },
      ),
  },
  costa: {
    id: 'costa', name: 'Costa Brava', place: 'Coastal cliff road', theme: 'coast', seed: 431, sky: 0.4, laps: 3, rev: 2,
    blurb: 'Flat out above the sea, then two hairpins down the back of the headland.',
    build: () =>
      Track.fromPoly(
        [
          [0, -430, 66, 15], [0, 70, 150, 17], [-66, 224, 120, 21], [-20, 410, 96, 28], [74, 536, 62, 36], [30, 704, 58, 44], [-136, 786, 74, 52],
          [-380, 736, 38, 62], [-222, 570, 38, 70], [-446, 496, 70, 62], [-532, 326, 110, 53], [-486, 128, 84, 45], [-330, 40, 60, 39], [-300, -130, 80, 33],
          [-410, -270, 70, 27], [-334, -446, 58, 20], [-168, -508, 100, 16],
        ],
        7.4,
        { bankGain: 4.6, maxBank: 0.095, smoothY: 34, start: 240 },
      ),
  },
  hyderabad: {
    id: 'hyderabad', name: 'GOR Road', place: 'Hyderabad, Pakistan', theme: 'sindh', seed: 717, sky: 0.12, laps: 3, rev: 1,
    blurb: 'The new dual carriageway from Shahbaz Flyover, under the railway to Latifabad No. 7.',
    build: () => Track.fromDual(GOR_ROAD.map(([x, z, r, y]) => [x - HYD[0], z - HYD[1], r, y]), 7.7, 5.8, { r: 36, lead: 60 }, { start: 150 }),
  },
};
export const TRACK_ORDER: TrackId[] = ['kestrel', 'meridian', 'costa', 'hyderabad'];
