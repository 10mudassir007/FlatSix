import * as THREE from 'three';
import { Rng } from '../core/math';

/**
 * Tiling 512px noise used all over the shaders.
 * R: broad fractal, G: medium fractal, B: fine fractal, A: white noise.
 */
let data: Uint8Array | null = null;
/** The same noise the shaders see, for physics. Channel 0..2, coordinates in turns of the tile. */
export function noiseAt(ch: number, u: number, v: number) {
  if (!data) return 0.5;
  const x = u * 512 - 0.5, y = v * 512 - 0.5, i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j;
  const p = (c: number, r: number) => data![((r & 511) * 512 + (c & 511)) * 4 + ch]!;
  return ((p(i, j) * (1 - a) + p(i + 1, j) * a) * (1 - b) + (p(i, j + 1) * (1 - a) + p(i + 1, j + 1) * a) * b) / 255;
}

export function makeNoiseTexture(aniso: number) {
  const N = 512;
  const out = new Uint8Array(N * N * 4);
  const layer = (cells: number, oct: number, seed: number, gain: number, ch: number) => {
    const acc = new Float32Array(N * N);
    let amp = 1, sum = 0, c = cells;
    for (let o = 0; o < oct; o++) {
      const r = new Rng(seed + o * 101);
      const g = new Float32Array(c * c);
      for (let i = 0; i < g.length; i++) g[i] = r.next();
      const step = c / N;
      for (let y = 0; y < N; y++) {
        const fy = y * step, y0 = Math.floor(fy), ty = fy - y0;
        const wy = ty * ty * (3 - 2 * ty), r0 = (y0 % c) * c, r1 = ((y0 + 1) % c) * c;
        for (let x = 0; x < N; x++) {
          const fx = x * step, x0 = Math.floor(fx), tx = fx - x0;
          const wx = tx * tx * (3 - 2 * tx), x1 = (x0 + 1) % c, xa = x0 % c;
          const a = g[r0 + xa]!, b = g[r0 + x1]!, d = g[r1 + xa]!, e = g[r1 + x1]!;
          acc[y * N + x]! += amp * (a + (b - a) * wx + (d - a) * wy + (a - b - d + e) * wx * wy);
        }
      }
      sum += amp;
      amp *= gain;
      c *= 2;
      if (c > N) break;
    }
    // Stretch to the full range so thresholds in shaders behave.
    let lo = Infinity, hi = -Infinity;
    for (const v of acc) { if (v < lo) lo = v; if (v > hi) hi = v; }
    for (let i = 0; i < acc.length; i++) out[i * 4 + ch] = ((acc[i]! - lo) / (hi - lo)) * 255;
  };
  layer(4, 7, 11, 0.5, 0);
  layer(12, 6, 77, 0.52, 1);
  layer(48, 4, 311, 0.62, 2);
  const r = new Rng(5);
  for (let i = 0; i < N * N; i++) out[i * 4 + 3] = r.next() * 255;
  data = out;
  const t = new THREE.DataTexture(out, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}
