import * as THREE from 'three';
import { clamp, mod, noise2, Rng, smooth } from '../core/math';
import { banner, billboard, board, BOARD, TITLE } from '../gfx/signs';
import { Layer } from '../gfx/layers';
import { runs, STEEL } from './barriers';
import type { Dress } from './dress';
import { paint, type Kit, type Paint } from './kit';
import { heatMap } from './trackmesh';

const DARK = paint('#1b1c1f', { rough: 0.6 });
const FRAME = paint('#30343a', { rough: 0.45, metal: 0.6 });
const WHITE = paint('#dcdad3', { rough: 0.55 });
const CONC = paint('#a8a59d', { layer: Layer.Concrete, rough: 0.9, k: 0.3 });
const GLASS = paint('#10151b', { rough: 0.06, metal: 0.3 });
const WARM = paint('#ffd9a0', { glow: 14, rough: 0.4 });
const LAMP = paint('#ffe9cc', { glow: 90, rough: 0.3 });
const WOOD = paint('#6b4a30', { layer: Layer.OldAsphalt, rough: 0.85, k: 0.4 });

/** Lamps over the start line; the shader lights as many as the game asks for. */
export interface StartLights { pos: THREE.Vector3[]; size: number; facing: THREE.Vector3 }

export function props(D: Dress): StartLights {
  const start = gantry(D), { def, course: c } = D.w, L = c.t.length;
  boards(D);
  lamps(D);
  if (def.theme === 'alpine') {
    stand(D, 1, L - 118, 76, 11);
    stand(D, 1, L - 34, 50, 9);
    pits(D, 0, L - 150, 104);
    // A second stand looks down on the slowest corner.
    const slow = tightest(D); stand(D, slow.side, mod(slow.s - 6, L), 34, 7, false);
    bridge(D, longStraight(D, 420, L - 500), 1);
    huts(D); rocks(D, 230); chalets(D);
  } else if (def.theme === 'coast') {
    stand(D, 1, L - 80, 42, 6, false);
    bridge(D, longStraight(D, 300, L - 300), 2);
    rocks(D, 260); villas(D); lighthouse(D);
  } else if (def.theme === 'pass') {
    stand(D, 1, L - 70, 42, 6, false);
    huts(D); rocks(D, 330); chalets(D, 15);
  } else if (def.theme === 'loch') {
    stand(D, 0, L - 70, 42, 6, false);
    rocks(D, 260); crofts(D);
  } else if (def.theme === 'redwood') {
    stand(D, 1, L - 74, 36, 5, false);
    rocks(D, 90); cabins(D);
  } else if (def.theme === 'sindh') {
    stand(D, 0, L - 74, 48, 5, false);
  } else {
    stand(D, 1, L - 100, 74, 8);
    stand(D, 0, L - 100, 74, 8);
    bridge(D, longStraight(D, 500, L - 400), 0);
  }
  return start;
}

const tightest = (D: Dress) => {
  const { course: c } = D.w, t = c.t; let b = 0, i0 = 0;
  for (let i = 0; i < t.n; i++) if (Math.abs(t.k[i]!) > b && i * t.ds > 200 && i * t.ds < t.length - 200) { b = Math.abs(t.k[i]!); i0 = i; }
  return { s: i0 * t.ds, side: (t.k[i0]! > 0 ? 0 : 1) as 0 | 1 };
};
/** Middle of the longest straight between two distances. */
const longStraight = (D: Dress, a: number, b: number) => {
  const { course: c } = D.w, t = c.t; let best = 0, at = (a + b) / 2;
  for (const [x, y] of runs(t.n, t.ds, (i) => Math.abs(t.k[i]!) < 1 / 700, 30)) { const m = (x + y) / 2; if (m > a && m < b && y - x > best) { best = y - x; at = m; } }
  return at;
};

/** Keeps trees out from under a structure. */
function reserve(D: Dress, m: THREE.Matrix4, w: number, d: number) {
  const r = d * 0.75;
  for (let x = -w / 2; x <= w / 2 + 0.1; x += Math.max(4, r)) { const p = D.spot(m, x, 0, -d / 2); D.w.take(p.x, p.z, r); }
}

function gantry(D: Dress): StartLights {
  const c = D.w.course, s = 1, k = D.kit(s), a = c.wallAt(s, 0) + 1, b = c.wallAt(s, 1) + 1, y = Math.max(D.ground(s, -a), D.ground(s, b)), H = 6.4, T = 1.7;
  const m = D.frame(s, 0); m.elements[13] = y;
  k.m.copy(m);
  for (const x of [-a, b]) {
    for (const [dx, dz] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]] as const) k.tube([x + dx, -1.5, dz], [x + dx, H + T, dz], 0.06, 0.06, 6, STEEL);
    for (let h = 0; h < H + T - 0.5; h += 0.9) for (const z of [-0.35, 0.35]) k.tube([x - 0.35, h, z], [x + 0.35, h + 0.9, z], 0.028, 0.028, 4, STEEL);
    k.box(x, -1.2, 0, 1.5, 1.5, 1.5, CONC);
  }
  for (const h of [H, H + T]) for (const z of [-0.35, 0.35]) k.tube([-a, h, z], [b, h, z], 0.06, 0.06, 6, STEEL);
  for (let x = -a, i = 0; x < b - 0.4; x += 1.2, i++) for (const z of [-0.35, 0.35]) k.tube([x, i % 2 ? H : H + T, z], [Math.min(b, x + 1.2), i % 2 ? H + T : H, z], 0.026, 0.026, 4, STEEL);
  const w = Math.min(a, b) * 0.86, h = (w * 2 * TITLE[3]) / TITLE[2];
  const back = m.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI));
  for (const q of [m, back]) D.sign(s, q, -w, H + T / 2 - h / 2, w, H + T / 2 + h / 2, 0.45, TITLE, 0.9);
  // Five pairs of start lights on a black board.
  const pos: THREE.Vector3[] = [];
  k.box(0, H - 1.25, 0.32, 5.6, 1.1, 0.16, DARK, 'lrfbtu', [1, 1]);
  for (let i = 0; i < 5; i++) {
    for (const hh of [0.3, 0.8]) {
      const x = (i - 2) * 1.05;
      k.tube([x, H - 1.25 + hh, 0.4], [x, H - 1.25 + hh, 0.5], 0.2, 0.22, 12, DARK);
      pos.push(D.spot(m, x, H - 1.25 + hh, 0.43));
    }
  }
  for (const x of [-w * 0.75, -w * 0.4, w * 0.4, w * 0.75]) {
    k.box(x, H - 0.24, 0.1, 0.7, 0.14, 0.4, LAMP, 'lrfu', [1, 1]);
    const p = D.spot(m, x, H - 0.4, 0.1);
    D.lamp({ x: p.x, y: p.y, z: p.z, r: 26, c: [70, 66, 58], dir: [0, -1, 0], cos: 0.35, on: 'both', halo: 1.4 });
  }
  return { pos, size: 0.17, facing: new THREE.Vector3(0, 0, 1).transformDirection(m) };
}

const JEANS = paint('#3a4c66', { rough: 0.9 });
const SHIRTS = ['#c83223', '#e4e2da', '#2456a4', '#e9b21c', '#2a2c30', '#7d8b95', '#39794f', '#e2723a', '#5c3f7a', '#d6c7a6', '#8fb8d0', '#b8475d'].map((h) => paint(h, { rough: 0.9 }));
const SKIN = ['#e2b08d', '#c98f68', '#8a5a3c', '#5b3a28', '#f0c9a8'].map((h) => paint(h, { rough: 0.7 }));
const HAIR = ['#2a1d14', '#5a3d22', '#c9a45c', '#111', '#8b8b88'].map((h) => paint(h, { rough: 0.8 }));

/** Somebody sitting, seen from the front: that is the only side a passing car ever sees. */
function person(k: Kit, x: number, y: number, z: number, rng: Rng) {
  const p = rng.pick(SHIRTS), s = rng.pick(SKIN), w = 0.21 + rng.next() * 0.03, lean = rng.range(-0.05, 0.05), y1 = y + 0.52, legs = rng.chance(0.5) ? DARK : JEANS;
  k.box(x, y, z + 0.2, 0.32, 0.15, 0.42, legs, 'ft', [0.5, 0.8]);
  k.quad([x - w * 0.8, y, z + 0.12], [x + w * 0.8, y, z + 0.12], [x + w + lean, y1, z + 0.1], [x - w + lean, y1, z + 0.1], p, [0.6, 1]);
  k.quad([x - w + lean, y1, z + 0.1], [x + w + lean, y1, z + 0.1], [x + w + lean, y1 + 0.02, z - 0.08], [x - w + lean, y1 + 0.02, z - 0.08], p);
  k.quad([x + lean - 0.08, y1 + 0.03, z + 0.1], [x + lean + 0.08, y1 + 0.03, z + 0.1], [x + lean + 0.09, y1 + 0.19, z + 0.12], [x + lean - 0.09, y1 + 0.19, z + 0.12], s, [0.8, 1]);
  k.box(x + lean, y1 + 0.17, z + 0.02, 0.19, 0.09, 0.2, rng.chance(0.4) ? rng.pick(SHIRTS) : rng.pick(HAIR), 'ft', [0.9, 1]);
  if (rng.chance(0.12)) for (const q of [-1, 1]) k.quad([x + q * w - 0.05, y1 - 0.05, z + 0.05], [x + q * w + 0.05, y1 - 0.05, z + 0.05], [x + q * (w + 0.1) + 0.04, y1 + 0.45, z + 0.1], [x + q * (w + 0.1) - 0.04, y1 + 0.45, z + 0.1], p);
}

/** Raked seating full of people, facing the road. `s` is the middle. */
function stand(D: Dress, side: 0 | 1, s: number, len: number, rows: number, roof = true) {
  const off = 4.6, m = D.facing(s, side, off), depth = 0.82, rise = 0.44, rng = new Rng(D.w.def.seed + Math.round(s)), F = 1.5;
  // Level it on the highest ground along the front.
  for (const q of [-0.5, 0, 0.5]) { const sg = side ? 1 : -1, y = D.ground(s + q * len, sg * (D.w.course.wallAt(s + q * len, side) + off)); m.elements[13] = Math.max(m.elements[13]!, y); }
  reserve(D, m, len + 6, rows * depth + 9);
  const at = (x: number) => s + (side ? -x : x), kit = (x: number) => { const k = D.kit(at(x)); k.m.copy(m); return k; };
  const half = len / 2, B = 12;
  const seats = [paint('#c0391f', { rough: 0.5 }), paint('#2c4a78', { rough: 0.5 })];
  for (let x0 = -half; x0 < half - 0.1; x0 += B) {
    const w = Math.min(B, half - x0), x = x0 + w / 2, k = kit(x), crowd = D.kit(at(x), 'crowd');
    crowd.m.copy(m);
    k.quad([x0, -4, 0], [x0 + w, -4, 0], [x0 + w, F, 0], [x0, F, 0], CONC, [0.7, 1]);
    for (let r = 0; r < rows; r++) {
      const y = F - 0.55 + r * rise, z = -r * depth - 0.3;
      k.quad([x0, y, z], [x0 + w, y, z], [x0 + w, y, z - depth], [x0, y, z - depth], CONC, [0.75, 0.55]);
      k.quad([x0, y, z - depth], [x0 + w, y, z - depth], [x0 + w, y + rise, z - depth], [x0, y + rise, z - depth], CONC, [0.5, 0.85]);
      const aisle = 0.7;
      k.box(x, y + 0.36, z - depth + 0.26, w - aisle * 2, 0.05, 0.4, seats[(r >> 1) % 2 ^ (Math.floor(x0 / B) & 1)]!, 'ft', [1, 1]);
      k.quad([x0 + aisle, y + 0.4, z - depth + 0.06], [x0 + w - aisle, y + 0.4, z - depth + 0.06], [x0 + w - aisle, y + 0.78, z - depth + 0.02], [x0 + aisle, y + 0.78, z - depth + 0.02], seats[(r >> 1) % 2 ^ (Math.floor(x0 / B) & 1)]!);
      for (let q = x0 + aisle + 0.3; q < x0 + w - aisle; q += 0.6) if (rng.chance(0.84)) person(crowd, q, y + 0.41, z - depth + 0.22, rng);
    }
    const y = F - 0.55 + rows * rise, z = -rows * depth - 0.3;
    k.quad([x0 + w, -4, z], [x0, -4, z], [x0, y + 1.1, z], [x0 + w, y + 1.1, z], CONC, [0.7, 1]);
    k.quad([x0, y, z + 0.02], [x0 + w, y, z + 0.02], [x0 + w, y + 1.1, z + 0.02], [x0, y + 1.1, z + 0.02], FRAME);
    for (const [ya, yb] of [[F + 0.42, F + 0.46], [F + 0.9, F + 0.95]] as const) k.box(x, ya, -0.05, w, yb - ya, 0.05, STEEL, 'fbtu', [1, 1]);
    D.sign(at(x), m, x0 + 0.4, 0.45, x0 + w - 0.4, 0.45 + (w - 0.8) / 8, 0.02, banner(D.w.def.theme === 'sindh' ? 10 : rng.int(0, 8)));
    if (roof) {
      const top = y + 3.6, zb = z - 0.6;
      k.tube([x0 + 0.4, -2, zb], [x0 + 0.4, top + 0.6, zb], 0.16, 0.13, 8, FRAME);
      k.tube([x0 + 0.4, top + 0.5, zb], [x0 + 0.4, top + 1.15, 0.6], 0.11, 0.07, 6, FRAME);
      k.tube([x0 + 0.4, top - 1.8, zb], [x0 + 0.4, top + 0.85, zb + rows * depth * 0.55], 0.07, 0.07, 6, FRAME);
      k.quad([x0, top + 1.2, 1], [x0 + w, top + 1.2, 1], [x0 + w, top + 0.62, zb - 1], [x0, top + 0.62, zb - 1], WHITE);
      k.quad([x0, top + 0.5, zb - 1], [x0 + w, top + 0.5, zb - 1], [x0 + w, top + 1.05, 1], [x0, top + 1.05, 1], paint('#c4c2bb', { rough: 0.8 }), [0.4, 0.8]);
      k.quad([x0, top + 1.05, 1], [x0 + w, top + 1.05, 1], [x0 + w, top + 1.6, 1], [x0, top + 1.6, 1], paint('#e8481c', { rough: 0.4 }));
      for (const q of [0.25, 0.75]) k.box(x0 + w * q, top + 0.84, -1, 1.3, 0.06, 0.22, LAMP, 'fu', [1, 1]);
      const p = D.spot(m, x, top + 0.7, -1.4);
      D.lamp({ x: p.x, y: p.y, z: p.z, r: 24, c: [48, 45, 38], dir: [0, -1, 0], cos: 0.1, on: 'both' });
    }
  }
  for (const e of [-half, half]) for (let r = 0; r < rows; r++) {
    const y = F - 0.55 + r * rise, z = -r * depth - 0.3, k = kit(e * 0.98);
    if (e < 0) k.quad([e, -4, z - depth], [e, -4, z], [e, y, z], [e, y, z - depth], CONC, [0.6, 1]); else k.quad([e, -4, z], [e, -4, z - depth], [e, y, z - depth], [e, y, z], CONC, [0.6, 1]);
  }
}

/** Two-storey pit building with garages below and glass above. */
function pits(D: Dress, side: 0 | 1, s: number, len: number) {
  const m = D.facing(s, side, 5.5), dp = 11, sg = side ? 1 : -1, half = len / 2, rng = new Rng(17);
  for (const q of [-0.5, 0.5]) m.elements[13] = Math.max(m.elements[13]!, D.ground(s + q * len, sg * (D.w.course.wallAt(s + q * len, side) + 5.5)));
  reserve(D, m, len + 8, dp + 8);
  const at = (x: number) => s + (side ? -x : x), BAY = 6.5, n = Math.round(len / BAY), w = len / n;
  for (let i = 0; i < n; i++) {
    const x0 = -half + i * w, x = x0 + w / 2, k = D.kit(at(x)); k.m.copy(m);
    const open = rng.chance(0.55), door = open ? paint('#23262a', { rough: 0.7 }) : paint('#c9c8c2', { rough: 0.5 });
    k.box(x0 + 0.3, -3, -0.3, 0.6, 7.1, 0.6, WHITE, 'lrf');
    k.quad([x0 + 0.6, 0, -0.5], [x0 + w, 0, -0.5], [x0 + w, 3.3, -0.5], [x0 + 0.6, 3.3, -0.5], door, [0.7, 1]);
    if (open) {
      // Lit interior with tool benches.
      k.quad([x0 + 0.9, 0.05, -0.49], [x0 + w - 0.3, 0.05, -0.49], [x0 + w - 0.3, 3, -0.49], [x0 + 0.9, 3, -0.49], paint('#5e5850', { glow: 3, rough: 0.9 }), [0.45, 1]);
      k.box(x0 + 2, 0.05, -0.38, 1.6, 0.95, 0.1, paint(rng.pick(['#b3201a', '#2456a4', '#d6d4cd']), { rough: 0.4 }), 'lrft');
      k.box(x, 2.86, -0.4, w * 0.6, 0.08, 0.1, WARM, 'fu', [1, 1]);
      const p = D.spot(m, x, 2.4, 1.4); if (i % 2) D.lamp({ x: p.x, y: p.y, z: p.z, r: 11, c: [16, 13.5, 10], on: 'both' });
    } else for (let q = 0.5; q < 3.2; q += 0.45) k.box(x0 + 0.3 + w / 2, q, -0.49, w - 0.7, 0.03, 0.02, paint('#8c8b86'), 'f', [1, 1]);
    D.sign(at(x), m, x0 + 0.7, 3.42, x0 + w - 0.1, 3.42 + (w - 0.8) / 8, -0.28, banner(rng.int(0, 8)), 0.35);
    k.box(x, 3.3, -0.4, w, 1, 0.2, WHITE, 'f');
    // Balcony and glazed upper floor, half its rooms lit after dark.
    k.box(x, 4.2, 0.2, w, 0.25, 2.2, CONC, 'lrftu');
    k.box(x, 5.4, 1.24, w, 0.06, 0.06, STEEL, 'fbtu', [1, 1]);
    for (const q of [0, 0.5]) k.box(x0 + w * q, 4.45, 1.24, 0.05, 1, 0.05, STEEL, 'lrfb', [1, 1]);
    k.quad([x0, 4.45, -1.8], [x0 + w, 4.45, -1.8], [x0 + w, 7.3, -1.8], [x0, 7.3, -1.8], rng.chance(0.5) ? paint('#3a3630', { rough: 0.08, glow: 4 }) : GLASS);
    for (const q of [0, 0.33, 0.66]) k.box(x0 + w * q + 0.05, 4.45, -1.74, 0.08, 2.85, 0.1, FRAME, 'lrf', [1, 1]);
    if (rng.chance(0.5)) for (let q = 0; q < 3; q++) person(k, x0 + rng.range(0.6, w - 0.6), 4.45, rng.range(0.4, 0.9), rng);
    k.box(x, 7.3, -dp / 2 + 0.6, w, 0.5, dp + 1.6, WHITE, 'lrfbtu');
    k.quad([x0 + w, -3, -dp], [x0, -3, -dp], [x0, 7.3, -dp], [x0 + w, 7.3, -dp], CONC);
  }
  for (const e of [-1, 1]) { const k = D.kit(at(e * half * 0.97)); k.m.copy(m); k.box(e * half, -3, -dp / 2, 0.3, 10.3, dp, WHITE, 'lrfb'); }
  // Timing tower.
  const k = D.kit(at(half - 8)); k.m.copy(m);
  k.box(half - 8, 7.8, -dp / 2, 7, 6.2, 7, WHITE, 'lrfbt'); k.box(half - 8, 10.6, -dp / 2, 7.3, 2.3, 7.3, GLASS, 'lrfb', [1, 1]); k.box(half - 8, 14, -dp / 2, 8, 0.4, 8, FRAME, 'lrfbtu');
  k.tube([half - 8, 14.4, -dp / 2], [half - 8, 21, -dp / 2], 0.09, 0.04, 6, STEEL);
  D.sign(at(half - 8), m, half - 11.4, 8.6, half - 4.6, 8.6 + 6.8 / 3, -dp / 2 + 3.52, billboard(0), 0.6);
}

/** Covered footbridge that doubles as a billboard. */
function bridge(D: Dress, s: number, ad: number) {
  const c = D.w.course, a = c.wallAt(s, 0) + 1.7, b = c.wallAt(s, 1) + 1.7, m = D.frame(s, 0), k = D.kit(s), H = 6.2;
  m.elements[13] = Math.max(D.ground(s, -a), D.ground(s, b), D.ground(s, 0));
  k.m.copy(m);
  for (const x of [-a, b]) { k.box(x, -3, 0, 1.5, H + 3, 2.6, CONC, 'lrfb'); D.w.take(...xz(D.spot(m, x, 0, 0)), 5); }
  k.box((b - a) / 2, H, 0, a + b + 3, 0.5, 3.4, FRAME, 'lrfbtu', [0.8, 1]);
  k.box((b - a) / 2, H + 3.1, 0, a + b + 3, 0.25, 3.8, WHITE, 'lrfbtu', [0.8, 1]);
  for (let x = -a - 1.4; x <= b + 1.5; x += 2.2) for (const z of [-1.6, 1.6]) k.box(x, H + 0.5, z, 0.1, 2.6, 0.1, FRAME, 'lrfb', [1, 1]);
  for (const z of [-1.62, 1.62]) k.box((b - a) / 2, H + 0.5, z, a + b + 3, 1.1, 0.05, paint('#e8481c', { rough: 0.45 }), 'fb', [1, 1]);
  const back = m.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI)), w = Math.min(a, b) * 0.62;
  for (const q of [m, back]) D.sign(s, q, -w, H + 0.42, w, H + 0.42 + (w * 2) / 3 * 0.62, 1.95, billboard(ad), 0.9);
  for (const x of [-w * 0.7, w * 0.7]) { const p = D.spot(m, x, H - 0.3, 0); k.box(x, H - 0.12, 0, 1.2, 0.12, 0.3, LAMP, 'lrfbu', [1, 1]); D.lamp({ x: p.x, y: p.y, z: p.z, r: 22, c: [42, 40, 36], dir: [0, -1, 0], cos: 0.3, on: 'both', halo: 1 }); }
}
const xz = (v: THREE.Vector3): [number, number] => [v.x, v.z];

/** Braking distances before slow corners, chevrons around them. */
function boards(D: Dress) {
  const { course: c } = D.w, t = c.t, L = t.length, heat = heatMap(c), n = t.n, city = D.w.def.theme === 'city';
  const on = (i: number) => heat.brake[mod(i, n)]! > 0.45;
  for (let i = 0; i < n; i++) {
    if (!on(i) || on(i - 1)) continue;
    let j = i; while (on(j) && j < i + 200) j++;
    if ((j - i) * t.ds < 26) continue;
    // Count back from where the brakes come off, near turn-in.
    const end = j * t.ds, bend = t.k[mod(j + 8, n)]!, side = bend > 0 ? 0 : 1;
    for (const [dist, b] of [[150, BOARD.d150], [100, BOARD.d100], [50, BOARD.d50]] as const) {
      const s = mod(end - dist, L), sg = side ? 1 : -1;
      if (c.built(Math.floor(s / t.ds) % n)) continue;
      if (Math.abs(t.at(t.k, s)) > 1 / 120) continue;
      const m = D.frame(s, sg * (c.wallAt(s, side as 0 | 1) + (city ? 0.55 : 0.9)), 0, side ? -0.25 : 0.25), k = D.kit(s), y = city ? 2.0 : 1.15;
      k.m.copy(m);
      k.box(0, y, -0.03, 1.2, 1.2, 0.02, STEEL, 'b', [1, 1]);
      for (const x of [-0.42, 0.42]) k.tube([x, -0.3, -0.05], [x, y + 1, -0.05], 0.035, 0.035, 5, STEEL);
      D.sign(s, m, -0.6, y, 0.6, y + 1.2, 0, board(b), 0.25);
    }
  }
  for (const side of [0, 1] as const) {
    const sg = side ? 1 : -1;
    for (const [a, b] of runs(n, t.ds, (i) => -t.k[i]! * sg > 1 / 62, 10)) for (let s = a + 2; s < b; s += 9) {
      if (c.built(Math.floor(s / t.ds) % n)) continue;
      const m = D.frame(s, sg * (c.wallAt(s, side) + (city ? 0.5 : 1.55)), 0, side ? -1.05 : 1.05), k = D.kit(s), y = city ? 1.05 : 1.3;
      k.m.copy(m);
      k.box(0, y, -0.03, 1.1, 1.1, 0.02, STEEL, 'b', [1, 1]);
      k.tube([0, -0.3, -0.06], [0, y + 0.9, -0.06], 0.04, 0.04, 5, STEEL);
      D.sign(s, m, -0.55, y, 0.55, y + 1.1, 0, board(side ? BOARD.left : BOARD.right), 0.3);
    }
  }
}

function lamps(D: Dress) {
  const { course: c, def } = D.w, t = c.t, L = t.length;
  const mast = (s: number, side: 0 | 1, off: number, H: number, reach: number, heads: number, col: [number, number, number], r: number, cos: number, halo: number) => {
    const m = D.facing(s, side, off), k = D.kit(s), floods = heads > 1;
    k.m.copy(m);
    k.tube([0, -0.5, 0], [0, H, 0], floods ? 0.2 : 0.1, floods ? 0.11 : 0.06, 7, FRAME);
    if (floods) {
      k.box(0, H, 0.1, heads * 0.75, 0.9, 0.12, FRAME, 'lrfbtu', [1, 1]);
      for (let i = 0; i < heads; i++) for (const h of [0.12, 0.52]) k.box((i - (heads - 1) / 2) * 0.72, H + h, 0.2, 0.52, 0.3, 0.1, LAMP, 'lrfbtu', [1, 1]);
    } else {
      k.tube([0, H, 0], [0, H + 0.35, reach], 0.05, 0.04, 6, FRAME);
      k.box(0, H + 0.27, reach + 0.25, 0.26, 0.1, 0.75, FRAME, 'lrfbt', [1, 1]);
      k.box(0, H + 0.24, reach + 0.25, 0.2, 0.04, 0.6, LAMP, 'u', [1, 1]);
    }
    const p = D.spot(m, 0, H + 0.2, floods ? 0.4 : reach + 0.25), q = D.spot(m, 0, 0, floods ? off + D.w.course.wallAt(s, side) * 1.05 : reach + 0.8), dir = q.sub(p).normalize();
    D.lamp({ x: p.x, y: p.y, z: p.z, r, c: col, dir: [dir.x, dir.y, dir.z], cos, on: 'both', halo });
    D.w.take(...xz(D.spot(m, 0, 0, 0)), 1.6);
  };
  if (def.theme === 'city') {
    for (let s = 14, i = 0; s < L - 8; s += 27, i++) mast(s, (i % 2) as 0 | 1, 0.75, 8.6, 2.6, 1, i % 5 === 3 ? [150, 170, 190] : [215, 165, 108], 31, 0.28, 1.1);
  } else if (def.theme === 'alpine') {
    // Floodlights at the corners and along the pits; the woods between stay dark.
    let last = -99;
    for (let s = 0; s < L; s += 4) {
      const k = t.at(t.k, s), straight = s < 170 || s > L - 260;
      if (!straight && Math.abs(k) < 1 / 95) continue;
      if (s - last < (straight ? 52 : 46)) continue;
      last = s;
      const side: 0 | 1 = straight ? 0 : k > 0 ? 0 : 1;
      mast(s, side, straight ? 3.4 : 3.2, 15, 0, 3, [1500, 1480, 1400], 78, 0.55, 2.6);
    }
  } else if (def.theme === 'sindh') return;
  else if (def.theme === 'pass' || def.theme === 'redwood') {
    // Lamps at the bends and the start; open country stays dark.
    let last = -99;
    for (let s = 0; s < L; s += 4) {
      const k = t.at(t.k, s), straight = s < 150 || s > L - 170;
      if ((!straight && Math.abs(k) < 1 / 140) || s - last < 34) continue;
      last = s;
      mast(s, straight ? 0 : k > 0 ? 0 : 1, 1.5, 7.8, 2.4, 1, [260, 190, 120], 33, 0.2, 1.1);
    }
  } else if (def.theme === 'loch') {
    for (let s = 20, i = 0; s < L; s += 36, i++) {
      const at = Math.floor(s / t.ds) % t.n;
      if (!c.inCave[at]) mast(s, (i % 2) as 0 | 1, c.span[at] ? 0.36 : 1.5, 7.4, 2.1, 1, [205, 175, 135], 31, 0.2, 1);
    }
  } else for (let s = 20, i = 0; s < L; s += 36, i++) {
    const hill: 0 | 1 = s > L - 205 || s < 905 ? 1 : (i % 2) as 0 | 1;
    mast(s, hill, 1.5, 6.6, 2.1, 1, [190, 130, 72], 29, 0.2, 1);
  }
}

/** Marshals' posts beside the bends. */
function huts(D: Dress) {
  const { course: c } = D.w, t = c.t;
  let last = -200;
  for (let s = 60; s < t.length; s += 10) {
    if (s - last < 240 || Math.abs(t.at(t.k, s)) < 1 / 120) continue;
    last = s;
    const side: 0 | 1 = t.at(t.k, s) > 0 ? 1 : 0, m = D.facing(s, side, 2.6), k = D.kit(s);
    k.m.copy(m); D.w.take(...xz(D.spot(m, 0, 0, 0)), 3);
    k.box(0, -0.6, 0, 2.6, 0.9, 2.2, CONC);
    for (const x of [-1.2, 1.2]) for (const z of [-1, 1]) k.box(x, 0.3, z, 0.1, 2.3, 0.1, FRAME, 'lrfb');
    k.box(0, 0.3, 1.02, 2.4, 0.95, 0.05, paint('#e8751c', { rough: 0.6 }), 'fb'); k.box(0, 0.3, -1.02, 2.4, 2.2, 0.05, paint('#e8e5dc', { rough: 0.7 }), 'fb');
    k.box(0, 2.6, 0.1, 3, 0.12, 2.9, paint('#e8751c', { rough: 0.6 }), 'lrfbtu');
    person(k, -0.4, 0.3, 0.4, new Rng(s)); person(k, 0.6, 0.3, 0.2, new Rng(s + 1));
    D.sign(s, m, -0.5, 1.35, 0.5, 2.35, -0.96, board(BOARD.flag), 0.3);
  }
}

/** Weathered boulders where the ground is steep or stony. */
function rocks(D: Dress, count: number) {
  const { land, course: c, def } = D.w, t = c.t, rng = new Rng(def.seed + 71), shapes: THREE.BufferGeometry[] = [];
  for (let v = 0; v < 5; v++) {
    const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position as THREE.BufferAttribute, uv = g.attributes.uv as THREE.BufferAttribute, sq = [rng.range(0.8, 1.3), rng.range(0.55, 0.85), rng.range(0.8, 1.2)];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = noise2(x * 1.3 + 9 * v, y * 1.3 + z * 1.7, v) * 0.6 + noise2(x * 3 + z * 2, y * 3 + 7 * v, v + 9) * 0.25;
      const r = 0.68 + n * 0.62; p.setXYZ(i, x * r * sq[0]!, y * r * sq[1]!, z * r * sq[2]!); uv.setXY(i, (x + z) * 0.6, y * 0.6);
    }
    g.computeVertexNormals(); shapes.push(g);
  }
  const P: Paint[] = (def.theme === 'alpine' || def.theme === 'loch' ? ['#8f8a80', '#a19c92', '#7c776e'] : def.theme === 'pass' ? ['#97826c', '#8a7766', '#a3917d'] : def.theme === 'redwood' ? ['#6f6a5c', '#5f5e52', '#7a7263'] : ['#b59a78', '#c5ab88', '#9d8464']).map((h) => paint(h, { layer: Layer.Cliff, rough: 0.95 }));
  const m = new THREE.Matrix4(), e = new THREE.Euler(), q = new THREE.Quaternion();
  for (let i = 0, k = 0; i < count && k < count * 12; k++) {
    const s = rng.next() * t.length, sg = rng.chance(0.5) ? 1 : -1, d = c.edgeAt(s, sg > 0 ? 1 : 0) + 1.5 + Math.pow(rng.next(), 2) * 46, w = t.point(s, sg * d);
    const out = land.outside(w.x, w.z); if (out < 1.6 || D.w.blocked(w.x, w.z, 2)) continue;
    const y = land.height(w.x, w.z), sl = Math.abs(land.height(w.x + 1.5, w.z) - y) + Math.abs(land.height(w.x, w.z + 1.5) - y);
    if (rng.next() > 0.2 + sl * 0.7) continue;
    const size = Math.min(out * 0.55, (0.35 + Math.pow(rng.next(), 3) * 2.6) * (def.theme === 'coast' ? 1.15 : 1));
    m.compose(new THREE.Vector3(w.x, y + size * 0.12, w.z), q.setFromEuler(e.set(rng.range(-0.3, 0.3), rng.range(0, 6.28), rng.range(-0.3, 0.3))), new THREE.Vector3(size, size, size));
    D.kit(s).mesh(rng.pick(shapes), m, rng.pick(P), 0.92);
    if (size > 0.9) D.w.take(w.x, w.z, size * 0.7);
    i++;
  }
  // Rocks standing in the surf below the cliffs.
  if (def.theme === 'coast') for (let i = 0; i < 90; i++) {
    const s = mod(-205 + rng.next() * 1110, t.length), w = t.point(s, -(c.wallAt(s, 0) + 24 + rng.next() * 60)), o = land.offshore(w.x, w.z);
    if (o < 3) continue;
    const size = rng.range(1, 5.5) * (1 - 0.5 * smooth(10, 60, o));
    m.compose(new THREE.Vector3(w.x, land.height(w.x, w.z) * 0.25 - size * 0.1, w.z), q.setFromEuler(e.set(rng.range(-0.4, 0.4), rng.range(0, 6.28), rng.range(-0.4, 0.4))), new THREE.Vector3(size, size * rng.range(0.8, 1.7), size));
    D.kit(s).mesh(rng.pick(shapes), m, P[2]!, 0.9);
  }
}

/** Finds flat, empty ground at least `min` metres from the road. */
function plots(D: Dress, want: number, min: number, max: number, r: number, slope: number, rng: Rng, ok: (x: number, y: number, z: number) => boolean = () => true) {
  const { land, course: c } = D.w, t = c.t, out: { x: number; y: number; z: number; s: number; yaw: number }[] = [];
  for (let k = 0; k < want * 60 && out.length < want; k++) {
    const s = rng.next() * t.length, sg = rng.chance(0.5) ? 1 : -1, w = t.point(s, sg * (min + rng.next() * (max - min)));
    if (land.outside(w.x, w.z) < min * 0.8 || D.w.blocked(w.x, w.z, r)) continue;
    const y = land.height(w.x, w.z), dy = Math.max(...[[r, 0], [-r, 0], [0, r], [0, -r]].map(([a, b]) => Math.abs(land.height(w.x + a!, w.z + b!) - y)));
    if (dy > r * slope || !ok(w.x, y, w.z)) continue;
    D.w.take(w.x, w.z, r);
    out.push({ x: w.x, y: y - dy * 0.4, z: w.z, s, yaw: t.heading(s) + (sg > 0 ? -Math.PI / 2 : Math.PI / 2) + Math.PI + rng.range(-0.5, 0.5) });
  }
  return out;
}

function gable(k: Kit, w: number, h: number, d: number, rise: number, over: number, wall: Paint, roof: Paint, under: Paint) {
  k.box(0, -2, 0, w, h + 2, d, wall, 'lrfb');
  for (const z of [d / 2, -d / 2]) { const f = z > 0; const a: [number, number, number] = [-w / 2, h, z], b: [number, number, number] = [w / 2, h, z], t: [number, number, number] = [0, h + rise, z]; if (f) k.quad(a, b, t, t, wall); else k.quad(b, a, t, t, wall); }
  const W = w / 2 + over, y = h - (over * rise) / (w / 2), D2 = d / 2 + over;
  k.quad([-W, y, -D2], [-W, y, D2], [0, h + rise, D2], [0, h + rise, -D2], roof); k.quad([W, y, D2], [W, y, -D2], [0, h + rise, -D2], [0, h + rise, D2], roof);
  k.quad([0, h + rise - 0.2, -D2], [0, h + rise - 0.2, D2], [-W, y - 0.2, D2], [-W, y - 0.2, -D2], under, [0.6, 0.6]); k.quad([W, y - 0.2, -D2], [W, y - 0.2, D2], [0, h + rise - 0.2, D2], [0, h + rise - 0.2, -D2], under, [0.6, 0.6]);
  for (const s of [-1, 1]) for (const z of [-D2, D2]) k.tube([0, h + rise - 0.1, z], [s * W, y - 0.1, z], 0.12, 0.12, 4, under);
}

function chalets(D: Dress, count = 13) {
  const rng = new Rng(5), lit = paint('#ffcf8a', { glow: 26, rough: 0.2 }), plaster = paint('#e6ddcb', { layer: Layer.Concrete, rough: 0.9 });
  for (const p of plots(D, count, 26, 120, 9, 0.3, rng)) {
    const k = D.kit(p.s); k.m.makeRotationY(p.yaw).setPosition(p.x, p.y, p.z);
    const w = rng.range(8, 11), d = rng.range(9, 13), roof = paint(rng.pick(['#4a3d35', '#5a4a3f', '#3d3936']), { layer: Layer.Slab, rough: 0.85, k: 0.5 });
    gable(k, w, 5.6, d, w * 0.3, 1.4, WOOD, roof, paint('#4b3423'));
    k.box(0, -2, 0, w + 0.1, 4.7, d + 0.1, plaster, 'lrfb');
    for (const z of [1, -1]) for (const [y, n] of [[0.9, 3], [3.6, 3], [5.9, 1]] as const) for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * (w / 3.4), on = rng.chance(0.6);
      k.box(x, y, z * (d / 2 + 0.08), 1.1, 1.25, 0.08, on ? lit : GLASS, z > 0 ? 'f' : 'b', [1, 1]);
      for (const q of [-0.78, 0.78]) k.box(x + q, y - 0.05, z * (d / 2 + 0.1), 0.42, 1.35, 0.06, paint(rng.chance(0.5) ? '#7a2a1c' : '#2e4a3a'), z > 0 ? 'lrf' : 'lrb', [1, 1]);
    }
    k.box(0, 2.9, d / 2 + 0.7, w * 0.9, 0.12, 1.4, WOOD, 'lrftu'); k.box(0, 3, d / 2 + 1.36, w * 0.9, 0.85, 0.06, WOOD, 'fb');
    k.box(w * 0.22, 5, -d * 0.2, 0.8, w * 0.3 + 2, 0.8, plaster);
    const l = D.spot(k.m, 0, 3.4, d / 2 + 2); D.lamp({ x: l.x, y: l.y, z: l.z, r: 15, c: [20, 12.5, 6.5], on: 'night', halo: 0 });
  }
}

/** Low white cottages with slate roofs. */
function crofts(D: Dress) {
  const rng = new Rng(31), lit = paint('#ffcf8a', { glow: 26, rough: 0.2 }), lime = paint('#e9e6dc', { layer: Layer.Concrete, rough: 0.92, k: 0.4 }), slate = paint('#3f454b', { layer: Layer.Slab, rough: 0.8, k: 0.6 });
  const { land } = D.w;
  for (const p of plots(D, 17, 24, 190, 9, 0.3, rng, (x, y, z) => y > 3 && land.offshore(x, z) < -16)) {
    const k = D.kit(p.s), M = new THREE.Matrix4().makeRotationY(p.yaw + Math.PI / 2).setPosition(p.x, p.y, p.z), w = rng.range(5.5, 6.8), d = rng.range(10, 15), h = rng.chance(0.3) ? 4.6 : 3;
    k.m.copy(M);
    gable(k, w, h, d, w * 0.42, 0.25, lime, slate, paint('#8d9094'));
    for (const z of [-1, 1]) k.box(0, h, z * (d / 2 - 0.5), 1.1, w * 0.42 + 1.2, 0.7, lime);
    const door = paint(rng.pick(['#8e2a22', '#23507a', '#2f5a3b', '#d8b23c']), { rough: 0.5 });
    for (const sd of [-1, 1]) for (let q = -d / 2 + 1.6, i = 0; q < d / 2 - 1; q += 2.4, i++) {
      const mid = i === Math.round(d / 4.8) - 1 && sd > 0;
      k.box(sd * (w / 2 + 0.03), mid ? 0 : 1, q, 0.07, mid ? 2.05 : 1.1, mid ? 0.95 : 0.9, mid ? door : rng.chance(0.6) ? lit : GLASS, sd > 0 ? 'rfbt' : 'lfbt', [1, 1]);
      if (h > 4) k.box(sd * (w / 2 + 0.03), 3.1, q, 0.07, 0.9, 0.8, rng.chance(0.4) ? lit : GLASS, sd > 0 ? 'rfbt' : 'lfbt', [1, 1]);
    }
    if (rng.chance(0.6)) { k.m.copy(M).multiply(new THREE.Matrix4().makeTranslation(w * 0.9 + 1, 0, -d * 0.2)); gable(k, 3.6, 2.3, 5, 1.3, 0.15, paint('#8c857a', { layer: Layer.Slab, rough: 0.95, k: 0.6 }), slate, paint('#777')); }
    const l = D.spot(M, w / 2 + 2, 2.6, 0); D.lamp({ x: l.x, y: l.y, z: l.z, r: 14, c: [18, 11.5, 6], on: 'night', halo: 0 });
  }
}

/** Log cabins between the trunks. */
function cabins(D: Dress) {
  const rng = new Rng(57), lit = paint('#ffc57a', { glow: 30, rough: 0.2 }), log = paint('#6a4a33', { layer: Layer.OldAsphalt, rough: 0.9, k: 0.3 }), roof = paint('#36402f', { layer: Layer.Slab, rough: 0.9, k: 0.6 });
  for (const p of plots(D, 9, 20, 60, 8, 0.35, rng)) {
    const k = D.kit(p.s); k.m.makeRotationY(p.yaw).setPosition(p.x, p.y, p.z);
    const w = rng.range(7, 9), d = rng.range(8, 10);
    gable(k, w, 3.4, d, w * 0.38, 0.9, log, roof, paint('#3f2c1f'));
    for (let y = 0.35; y < 3.3; y += 0.34) for (const x of [-1, 1]) k.box(x * (w / 2 + 0.03), y, 0, 0.1, 0.05, d, paint('#3f2c1f'), x > 0 ? 'r' : 'l', [1, 1]);
    k.box(0, 0, d / 2 + 1.1, w, 0.35, 2.2, log); for (const x of [-w / 2 + 0.2, w / 2 - 0.2]) k.box(x, 0.3, d / 2 + 2, 0.2, 2.7, 0.2, log, 'lrfb');
    k.quad([-w / 2 - 0.3, 2.95, d / 2 + 2.5], [w / 2 + 0.3, 2.95, d / 2 + 2.5], [w / 2 + 0.3, 3.5, d / 2], [-w / 2 - 0.3, 3.5, d / 2], roof);
    k.box(-w * 0.27, 1.2, d / 2 + 0.05, 1.5, 1.2, 0.08, lit, 'f', [1, 1]); k.box(w * 0.27, 1.2, d / 2 + 0.05, 1.5, 1.2, 0.08, rng.chance(0.5) ? lit : GLASS, 'f', [1, 1]); k.box(0, 0.35, d / 2 + 0.05, 1, 2.1, 0.08, paint('#4a2f1f'), 'f', [1, 1]);
    k.box(w * 0.3, 3.4, -d * 0.2, 0.9, w * 0.38 + 1, 0.9, paint('#8a7f71', { layer: Layer.Slab, k: 0.6 }));
    const l = D.spot(k.m, 0, 2.7, d / 2 + 1.6); D.lamp({ x: l.x, y: l.y, z: l.z, r: 16, c: [24, 14, 6.5], on: 'night', halo: 0.7 });
  }
}

function villas(D: Dress) {
  const rng = new Rng(23), lit = paint('#ffc987', { glow: 30, rough: 0.2 }), tile = (h: string) => paint(h, { layer: Layer.Pavers, rough: 0.9, k: 0.7 });
  const { land } = D.w;
  for (const p of plots(D, 44, 20, 330, 9, 0.55, rng, (x, y, z) => y > 9 && land.offshore(x, z) < -26)) {
    const k = D.kit(p.s), M = new THREE.Matrix4().makeRotationY(p.yaw).setPosition(p.x, p.y, p.z);
    const wall = paint(rng.pick(['#efe9dd', '#f4efe4', '#e8d3b0', '#e3bf96', '#ecdfd0']), { layer: Layer.Concrete, rough: 0.92, k: 0.3 }), roof = tile(rng.pick(['#b5573a', '#a84c30', '#c0694a']));
    let x = 0;
    for (let b = 0, n = rng.int(1, 3); b < n; b++) {
      const w = rng.range(6, 9), d = rng.range(7, 10), h = rng.pick([3.4, 6.4, 6.4, 9.2]), z = rng.range(-2, 2);
      k.m.copy(M).multiply(new THREE.Matrix4().makeTranslation(x, 0, z));
      // Low hipped roof.
      k.box(0, -4, 0, w, h + 4, d, wall, 'lrfb');
      const o = 0.5, r = 1.3, W = w / 2 + o, E = d / 2 + o, ri = Math.max(0, d / 2 - w / 2);
      k.quad([-W, h, E], [W, h, E], [0, h + r, ri], [0, h + r, ri], roof); k.quad([W, h, -E], [-W, h, -E], [0, h + r, -ri], [0, h + r, -ri], roof);
      k.quad([W, h, E], [W, h, -E], [0, h + r, -ri], [0, h + r, ri], roof); k.quad([-W, h, -E], [-W, h, E], [0, h + r, ri], [0, h + r, -ri], roof);
      k.quad([-W, h - 0.01, -E], [W, h - 0.01, -E], [W, h - 0.01, E], [-W, h - 0.01, E], wall, [0.5, 0.5]);
      for (let f = 0.9; f < h - 1; f += 2.9) for (const [sd, len] of [['f', w], ['b', w], ['l', d], ['r', d]] as const) for (let q = -len / 2 + 1.5; q < len / 2 - 1; q += 2.4) {
        if (rng.chance(0.2)) continue;
        const g = rng.chance(0.45) ? lit : GLASS, sh = paint(rng.pick(['#4f7f8c', '#5c7a4d', '#7a4a32']));
        const at = (dx: number, ww: number, hh: number, c: Paint, t: number) => sd === 'f' || sd === 'b' ? k.box(q + dx, f, (sd === 'f' ? 1 : -1) * (d / 2 + t / 2), ww, hh, t, c, sd === 'f' ? 'lrf' : 'lrb', [1, 1]) : k.box((sd === 'r' ? 1 : -1) * (w / 2 + t / 2), f, q + dx, t, hh, ww, c, sd === 'r' ? 'rfb' : 'lfb', [1, 1]);
        at(0, 0.95, 1.35, g, 0.05); at(-0.7, 0.42, 1.42, sh, 0.09); at(0.7, 0.42, 1.42, sh, 0.09);
      }
      x += (w + rng.range(5, 8)) / 2 + 1;
    }
    if (rng.chance(0.55)) { const l = D.spot(M, 0, 3, 7); D.lamp({ x: l.x, y: l.y, z: l.z, r: 16, c: [22, 13, 6.5], on: 'night' }); }
  }
}

function lighthouse(D: Dress) {
  const { course: c, land } = D.w, t = c.t;
  // Out on the seaward side where the road turns inland.
  let best = { s: 780, d: 26, y: -99 };
  for (let s = 700; s < 900; s += 6) for (let d = 14; d < 44; d += 4) { const p = t.point(s, -(c.wallAt(s, 0) + d)), o = land.offshore(p.x, p.z), y = land.natural(p.x, p.z); if (o < -9 && land.outside(p.x, p.z) > 7 && y > best.y) best = { s, d, y }; }
  const m = D.facing(best.s, 0, best.d), k = D.kit(best.s), white = paint('#eeebe3', { layer: Layer.Concrete, rough: 0.8 }), red = paint('#b8301f', { rough: 0.6 });
  D.w.take(...xz(D.spot(m, 0, 0, 0)), 8);
  k.m.copy(m);
  k.box(0, -5, 0, 9, 6, 9, paint('#b7a98f', { layer: Layer.Slab, rough: 0.9 }));
  for (let i = 0; i < 5; i++) k.tube([0, 1 + i * 3.6, 0], [0, 4.6 + i * 3.6, 0], 2.5 - i * 0.22, 2.28 - i * 0.22, 20, i % 2 ? red : white);
  k.tube([0, 19, 0], [0, 19.35, 0], 2.3, 2.3, 20, FRAME, [1, 1], true); k.tube([0, 19.35, 0], [0, 21.4, 0], 1.05, 1.05, 12, paint('#ffe6b0', { glow: 80, rough: 0.1 })); k.tube([0, 21.4, 0], [0, 22.9, 0], 1.5, 0.1, 12, red);
  for (let i = 0; i < 14; i++) { const a = (i / 14) * 6.283; k.tube([Math.cos(a) * 2.2, 19.35, Math.sin(a) * 2.2], [Math.cos(a) * 2.2, 20.3, Math.sin(a) * 2.2], 0.03, 0.03, 4, FRAME); }
  const p = D.spot(m, 0, 20.4, 0);
  D.lamp({ x: p.x, y: p.y, z: p.z, r: 46, c: [260, 215, 150], on: 'both', halo: 5 });
}
export { clamp };
