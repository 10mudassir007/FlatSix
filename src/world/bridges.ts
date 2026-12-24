import * as THREE from 'three';
import { Layer } from '../gfx/layers';
import { CAVE_H } from './course';
import type { Dress, Profile } from './dress';
import { paint, type Kit, type Paint } from './kit';

const CONC = paint('#b9b5aa', { layer: Layer.Concrete, rough: 0.9, k: 0.16 });
const DECK = paint('#8d8b85', { layer: Layer.Concrete, rough: 0.92, k: 0.3 });
const RIB = paint('#c4bfb1', { layer: Layer.Concrete, rough: 0.85, k: 0.2 });
const PIER = paint('#8f8b80', { layer: Layer.Concrete, rough: 0.92, k: 0.18 });
const SILVER = paint('#c3c9cc', { rough: 0.34, metal: 0.85 });
const RED = paint('#a5251a', { rough: 0.45, metal: 0.2 });
const DARK = paint('#23252a', { rough: 0.7, metal: 0.3 });

type V = THREE.Vector3;
const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
/** Square beam between two points; `up` decides which way its height points. */
function beam(k: Kit, a: V, b: V, w: number, h: number, p: Paint, ao: [number, number] = [0.85, 1], up = new THREE.Vector3(0, 1, 0)) {
  Z.copy(b).sub(a); const len = Z.length(); Z.divideScalar(len || 1);
  X.crossVectors(up, Z).normalize(); Y.crossVectors(Z, X);
  k.m.makeBasis(X, Y, Z).setPosition(a.x, a.y, a.z);
  k.box(0, -h / 2, len / 2, w, h, len, p, 'lrfbtu', ao);
}

/** The roads over the loch. The first bridge follows a curve on splayed legs, the second hangs from concrete arches. */
export function bridges(D: Dress) {
  const { course: c, land } = D.w, t = c.t;
  const pt = (s: number, d: number, up: number) => { const p = t.point(s, d); return new THREE.Vector3(p.x, c.height(s, Math.sign(d) * Math.min(Math.abs(d), t.at(t.w, s) + 1), false) + up, p.z); };
  for (let id = 1; ; id++) {
    const a = c.span.indexOf(id); if (a < 0) break;
    const b = c.span.lastIndexOf(id), s0 = a * t.ds, s1 = b * t.ds, len = s1 - s0, W = t.at(t.w, (s0 + s1) / 2) + 1.05, arches = id > 1;
    for (const side of [0, 1] as const) {
      // Footway, upstand and edge of the deck, then its underside as far as the middle.
      const out = arches ? 3.4 : 0.62, box: Profile = arches
        ? [[out, -0.05], [out, -1.7], [out - 1.1, -1.7], [out - 1.6, -1.1], [-2.2, -1.1], [-2.7, -1.9], [-W - 0.2, -1.9]]
        : [[out, 0.16], [out, -0.95], [-1.2, -1.25], [-2.1, -3.3], [-W - 0.2, -3.3]];
      D.sweep(side, s0 - 0.5, s1 + 0.5, [[-1.09, 0], [0, 0]], DECK, { flat: true, ao: [0.95, 1] });
      D.sweep(side, s0 - 0.5, s1 + 0.5, arches ? [[0, 0], [0.03, 0.42], [0.36, 0.42], [0.36, -0.05], [out, -0.05]] : [[0, 0], [0, 0.16], [out, 0.16]], CONC, { flat: true, ao: [0.8, 1] });
      D.sweep(side, s0 - 0.5, s1 + 0.5, box, CONC, { flat: true, ao: [0.85, 1] });
      if (arches) {
        // Steel rail on brackets along the kerb, and a plain one at the outer edge.
        D.sweep(side, s0, s1, [[0.06, 0.6], [0, 0.67], [0.06, 0.74], [0, 0.81], [0.06, 0.88]], SILVER, {});
        for (const h of [0.5, 1.02]) D.sweep(side, s0, s1, [[out - 0.12, h], [out - 0.12, h + 0.07], [out - 0.05, h + 0.07], [out - 0.05, h]], DARK, { flat: true });
        for (let s = s0 + 1; s < s1; s += 3) {
          const k = D.kit(s); k.m.copy(D.facing(s, side, 0));
          k.box(0, 0.42, -0.15, 0.1, 0.5, 0.14, DARK, 'lrft');
          k.box(0, -0.05, -out + 0.08, 0.07, 1.12, 0.07, DARK, 'lrfb');
        }
      } else {
        // Bright metal railing: four bars and a wide top rail.
        for (const h of [0.34, 0.56, 0.78]) D.sweep(side, s0 - 6, s1 + 6, [[0.2, h], [0.2, h + 0.07], [0.27, h + 0.07], [0.27, h]], SILVER, { flat: true, ao: [1, 1] });
        D.sweep(side, s0 - 6, s1 + 6, [[0.13, 1.02], [0.15, 1.12], [0.32, 1.12], [0.34, 1.02]], SILVER, { flat: true, ao: [1, 1] });
        for (let s = s0 - 6; s < s1 + 6; s += 2) { const k = D.kit(s); k.m.copy(D.facing(s, side, 0)); k.box(0, 0.1, -0.24, 0.07, 0.94, 0.12, SILVER, 'lrfb'); }
      }
    }
    // Where the deck meets the land.
    for (const [s, e] of [[s0, -1], [s1, 1]] as const) {
      const k = D.kit(s), o = arches ? 4 : 1.4;
      beam(k, pt(s + e * 5, 0, -4.4), pt(s - e * 1.6, 0, -4.4), (W + o) * 2, 8.6, PIER, [0.5, 0.9]);
      for (const q of [-1, 1]) beam(k, pt(s + e * 11, q * (W + o - 0.4), -3.6), pt(s, q * (W + o - 0.4), -3.6), 0.7, 7.4, PIER, [0.5, 0.9]);
    }
    const bed = (s: number, d: number) => { const p = t.point(s, d); return land.natural(p.x, p.z); };
    if (!arches) {
      // Pairs of legs that lean apart from a footing on the shore or in the shallows.
      const n = Math.max(2, Math.round(len / 105)), gap = len / n;
      for (let i = 0; i < n; i++) {
        const s = s0 + gap * (i + 0.5), foot = Math.min(bed(s, 0), 0.5), k = D.kit(s), y = pt(s, 0, 0).y, base = Math.max(foot, -1.2) - y;
        beam(k, pt(s - 5, 0, Math.min(foot, -3) - y + 1.6), pt(s + 5, 0, Math.min(foot, -3) - y + 1.6), 11, 5.2, PIER, [0.5, 0.95]);
        for (const e of [-1, 1]) {
          for (const d of [-2.6, 2.6]) beam(k, pt(s + e * 2.6, d * 1.25, base), pt(s + e * 23, d, -3.1), 1.7, 1.9, CONC, [0.75, 0.9]);
          beam(k, pt(s + e * 13, -2.6, (base - 3.1) / 2), pt(s + e * 13, 2.6, (base - 3.1) / 2), 1.1, 1.1, CONC);
          beam(k, pt(s + e * 23, -4, -3.5), pt(s + e * 23, 4, -3.5), 2.4, 1.3, CONC);
        }
      }
    } else {
      const n = Math.max(1, Math.round(len / 92)), gap = len / n, rise = 19, off = W + 1.7;
      const top = (u: number) => 4 * rise * u * (1 - u) - 0.4;
      for (let i = 0; i < n; i++) {
        const a0 = s0 + gap * i, seg = 22;
        for (const q of [-1, 1]) {
          let prev = pt(a0, q * off, top(0));
          for (let j = 1; j <= seg; j++) {
            const u = j / seg, next = pt(a0 + gap * u, q * off, top(u)), thick = 1.5 + 1.3 * Math.pow(Math.abs(2 * (u - 0.5 / seg) - 1), 3);
            // Slightly long, so the bends in the arch show no gaps.
            const dir = next.clone().sub(prev).normalize().multiplyScalar(0.12);
            beam(D.kit(a0 + gap * u), prev.clone().sub(dir), next.clone().add(dir), 1.35, thick, RIB, [0.8, 1]);
            prev = next;
          }
          for (let s = a0 + 7; s < a0 + gap - 6; s += 5.4) {
            const u = (s - a0) / gap, k = D.kit(s), p = pt(s, q * off, -0.1), h = top(u) - 0.6;
            if (h < 2.5) continue;
            k.m.identity();
            k.tube([p.x, p.y, p.z], [p.x, p.y + h, p.z], 0.085, 0.085, 6, RED);
            k.tube([p.x, p.y, p.z], [p.x, p.y + 0.8, p.z], 0.15, 0.15, 6, RED);
          }
        }
        // Braces between the ribs, each a flat slab with two long openings.
        for (const u of [0.24, 0.41, 0.59, 0.76]) {
          const s = a0 + gap * u, h = top(u), k = D.kit(s), sl = (top(u + 0.01) - top(u - 0.01)) / (0.02 * gap);
          for (const e of [-1, 1]) beam(k, pt(s + e * 1.15, -off, h + sl * e * 1.15), pt(s + e * 1.15, off, h + sl * e * 1.15), 0.62, 0.75, RIB, [0.75, 1]);
          for (const d of [-off + 1.6, 0, off - 1.6]) beam(k, pt(s - 1.2, d, h - sl * 1.15), pt(s + 1.2, d, h + sl * 1.15), d ? 2 : 1.7, 0.74, RIB, [0.75, 1]);
        }
        if (i) {
          // Wall piers standing in the water under each pair of feet.
          const k = D.kit(a0), y = pt(a0, 0, 0).y, foot = Math.min(bed(a0, 0), -1) - 2 - y;
          beam(k, pt(a0, -off - 1, -2.5), pt(a0, off + 1, -2.5), 3.4, 1.9, PIER, [0.6, 0.9]);
          for (const d of [-off + 1.4, off - 1.4]) { const p = pt(a0, d, foot), q = pt(a0, d, -3.2); beam(k, p, q, 2.6, 4, PIER, [0.5, 0.9], X.copy(pt(a0 + 1, d, foot)).sub(p).clone()); }
          beam(k, pt(a0, -off - 2, -0.6 - y), pt(a0, off + 2, -0.6 - y), 5.6, 2.8, PIER, [0.5, 0.9]);
        }
      }
    }
  }
}

const VAULT = paint('#a79a86', { layer: Layer.Concrete, rough: 0.95, k: 0.2 });
const TILE = paint('#d9d3c4', { layer: Layer.Pavers, rough: 0.3, k: 0.9 });
const SHELL = paint('#a19c90', { layer: Layer.Concrete, rough: 0.92, k: 0.22 });
const TUBE = paint('#fff0d2', { rough: 0.3, glow: 255 });
const FIXT = paint('#2b2622', { rough: 0.7 });

/** Lined road tunnel with an arched roof, lamps along both sides and a concrete frame at each mouth. */
export function tunnel(D: Dress) {
  const { course: c } = D.w, t = c.t, cave = c.cave;
  if (!cave) return;
  const W = t.at(t.w, (cave.s0 + cave.s1) / 2) + 1.05, wall = 3.3, side0 = 0.3, H = CAVE_H, a = cave.s0 - 1.2, b = cave.s1 + 1.2;
  // Elliptic roof from the top of the tiles to the crown.
  const arch: [number, number][] = [];
  for (let i = 0; i <= 9; i++) { const q = (i / 9) * (Math.PI / 2); arch.push([side0 - (W + side0) * (1 - Math.cos(q)) + (i === 9 ? -0.02 : 0), wall + (H - wall) * Math.sin(q)]); }
  for (const side of [0, 1] as const) {
    D.sweep(side, a, b, [[-1.09, 0], [0, 0]], DECK, { flat: true, ao: [0.9, 0.9] });
    D.sweep(side, a, b, [[0, 0], [0, 0.16], [0.07, 0.4], [0.12, 0.86], [side0, 0.86]], SHELL, { flat: true, ao: [0.8, 1] });
    D.sweep(side, a, b, [[side0, 0.86], [side0, wall]], TILE, { ao: [0.8, 1] });
    D.sweep(side, a, b, arch, VAULT, { ao: [1, 1] });
    // Ledge that carries the lamps and cables.
    D.sweep(side, a, b, [[-0.42, 4.78], [-0.42, 4.9], [0.1, 4.9]], FIXT, { flat: true }); D.sweep(side, a, b, [[0.15, 4.78], [-0.42, 4.78]], FIXT, { flat: true });
    for (let s = Math.ceil(cave.s0 / 4.5) * 4.5; s < cave.s1; s += 4.5) {
      const k = D.kit(s); k.m.copy(D.facing(s, side, 0));
      k.box(0, 4.92, 0.62, 2.1, 0.3, 0.16, TUBE, 'lrfbu', [1, 1]);
      k.box(0, 5.18, 0.55, 2.3, 0.12, 0.34, FIXT, 'lrfbtu', [1, 1]);
      // Studs that catch the headlights.
      if (Math.round(s / 4.5) % 2 === 0) k.box(0, 0.66, -0.03, 0.12, 0.09, 0.07, paint(side ? '#ffd23c' : '#ffffff', { glow: 208, rough: 0.2 }), 'fb', [1, 1]);
    }
    // Ribs of the lining, one every twelve metres.
    for (let s = cave.s0 + 6; s < cave.s1; s += 12) D.sweep(side, s, s + 0.5, arch.map(([o, h]) => [o - (o + W > 0.5 ? 0.05 : 0), h - 0.05] as [number, number]), SHELL, { step: 0.5, ao: [0.9, 0.9] });
  }
  // Escape doors and telephones.
  for (let s = cave.s0 + 40; s < cave.s1 - 20; s += 62) {
    const k = D.kit(s); k.m.copy(D.facing(s, 1, 0.26));
    k.box(0, 0.05, 0, 1.3, 2.2, 0.08, paint('#1d6b3c', { rough: 0.5, glow: 203 }), 'f', [1, 1]); k.box(0, 2.4, 0.05, 0.9, 0.36, 0.12, paint('#39d06d', { glow: 216 }), 'lrfbtu', [1, 1]);
  }
  const mir = ([x, y, z]: [number, number, number]): [number, number, number] => [-x, y, z];
  for (const [s, e] of [[cave.s0, -1], [cave.s1, 1]] as const) {
    // z of this frame points out of the tunnel.
    const m = D.frame(s, 0, 0, e < 0 ? 0 : Math.PI), y = c.height(s, 0, false), k = D.kit(s);
    m.elements[13] = y; k.m.copy(m);
    const TOP = H + 3.6, WIDE = W + 15, F = 1.1, line: [number, number][] = [[W + side0, -1.5], [W + side0, wall]];
    for (const [o, h] of arch.slice(1)) line.push([Math.max(0, W + o), h]);
    line[line.length - 1]![0] = 0;
    for (const q of [-1, 1]) {
      const flip = (A: [number, number, number], B: [number, number, number], C: [number, number, number], E: [number, number, number], p: Paint, ao: [number, number] = [0.9, 1]) => (q > 0 ? k.quad(A, B, C, E, p, ao) : k.quad(mir(B), mir(A), mir(E), mir(C), p, ao));
      const cap = (x: number) => TOP - 0.5 * Math.max(0, x - W - 3) * 0.55;
      // Front, in strips from the opening's edge up to the top and out to the wings.
      flip([W + side0, -3, F], [WIDE, -3, F], [WIDE, cap(WIDE), F], [W + side0, wall, F], SHELL, [0.75, 1]);
      flip([W + side0, wall, F], [WIDE, cap(WIDE), F], [W + 3, TOP, F], [W + side0, TOP, F], SHELL);
      for (let i = 1; i < line.length - 1; i++) { const [x0, y0] = line[i]!, [x1, y1] = line[i + 1]!; flip([x1, y1, F], [x0, y0, F], [x0, TOP, F], [x1, TOP, F], SHELL); }
      // Thickness of the opening, a raised rim round it, and the coping that holds the hill back.
      for (let i = 0; i < line.length - 1; i++) {
        const [x0, y0] = line[i]!, [x1, y1] = line[i + 1]!, l = Math.hypot(x1 - x0, y1 - y0) || 1, nx = (y1 - y0) / l, ny = -(x1 - x0) / l, r = 0.55;
        flip([x0, y0, F + 0.35], [x0, y0, -1.4], [x1, y1, -1.4], [x1, y1, F + 0.35], SHELL, [0.8, 0.8]);
        flip([x0, y0, F + 0.35], [x1, y1, F + 0.35], [x1 + nx * r, y1 + ny * r, F + 0.35], [x0 + nx * r, y0 + ny * r, F + 0.35], CONC);
        flip([x0 + nx * r, y0 + ny * r, F + 0.35], [x1 + nx * r, y1 + ny * r, F + 0.35], [x1 + nx * r, y1 + ny * r, F], [x0 + nx * r, y0 + ny * r, F], CONC);
      }
      flip([0, TOP, F + 0.25], [W + 3, TOP, F + 0.25], [W + 3, TOP, -9], [0, TOP, -9], CONC); flip([0, TOP - 0.6, F + 0.25], [W + 3, TOP - 0.6, F + 0.25], [W + 3, TOP, F + 0.25], [0, TOP, F + 0.25], CONC);
      flip([W + 3, TOP, F + 0.25], [WIDE, cap(WIDE), F + 0.25], [WIDE, cap(WIDE), -9], [W + 3, TOP, -9], CONC); flip([W + 3, TOP - 0.6, F + 0.25], [WIDE, cap(WIDE) - 0.6, F + 0.25], [WIDE, cap(WIDE), F + 0.25], [W + 3, TOP, F + 0.25], CONC);
      flip([WIDE, -3, F], [WIDE, -3, -9], [WIDE, cap(WIDE), -9], [WIDE, cap(WIDE), F], SHELL);
    }
    D.w.take(m.elements[12], m.elements[14], W + 7);
  }
}
