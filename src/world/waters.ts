import { fbm, noise2, smooth } from '../core/math';

/** Metres out from the shore of the loch: positive over water, negative on land. */
export function lochOff(x: number, z: number, seed: number) {
  const mid = 40 * Math.sin(x / 330), ax = Math.abs(x);
  const half = 106 + 30 * (noise2(x / 120, 2.5, seed + 2) - 0.5) + 330 * smooth(620, 2300, ax) * (1 + 0.5 * Math.sin(x / 700));
  const o = half - Math.abs(z - mid);
  // Bays and points along the shore, larger where it is far away.
  return o + fbm(x / 60, z / 60, 3, seed + 6) * 15 + fbm(x / 210, z / 210, 2, seed + 8) * 62 + fbm(x / 420, z / 420, 2, seed + 7) * 150 * smooth(620, 1500, ax);
}

/** Highest the ground can be this far from the water's edge, and the bed of the loch beyond it. */
export function lochShore(x: number, z: number, seed: number, o = lochOff(x, z, seed)) {
  const rough = fbm(x / 17, z / 17, 3, seed + 31) * 2.6;
  if (o > 0) return -Math.min(o * 0.32, 16) + rough * smooth(0, 14, o) * (1 - smooth(24, 60, o));
  const i = -o;
  return i * 0.5 + i * i * 0.002 + rough * smooth(3, 20, i);
}
