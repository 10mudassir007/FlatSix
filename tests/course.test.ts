import { describe, expect, it } from 'vitest';
import { Course, type SurfaceHit } from '../src/world/course';
import { TRACKS, TRACK_ORDER } from '../src/world/tracks';

describe.each(TRACK_ORDER)('course %s', (id) => {
  const c = new Course(TRACKS[id]);
  c.fitVerges((x, z) => 10 + Math.sin(x * 0.01) * 8 + Math.cos(z * 0.013) * 6);
  const t = c.t;
  it('keeps barriers outside the road and short of the turn centre', () => {
    for (const side of [0, 1] as const)
      for (let i = 0; i < t.n; i++) {
        expect(c.wall[side][i]!).toBeGreaterThan(t.w[i]! + 0.6);
        const k = t.k[i]! * (side ? 1 : -1);
        if (k > 0) expect(c.wall[side][i]! * k).toBeLessThan(0.8);
      }
  });
  it('has kerbs on some corners but not everywhere', () => {
    const share = [...c.kerb[0], ...c.kerb[1]].filter((v) => v > 0).length / (2 * t.n);
    // Bridges and the tunnel have none.
    expect(share).toBeGreaterThan(id === 'strait' ? 0.02 : 0.05);
    expect(share).toBeLessThan(0.5);
  });
  it('is free of steps a wheel could trip over', () => {
    for (let i = 0; i < t.n; i += 5)
      for (let d = -c.wall[0][i]!; d < c.wall[1][i]!; d += 0.05)
        expect(Math.abs(c.height(i * t.ds, d + 0.05) - c.height(i * t.ds, d))).toBeLessThan(0.03);
  });
  it('gives unit normals that point up', () => {
    const out = {} as SurfaceHit;
    for (let i = 0; i < t.n; i += 11) {
      const p = t.point(i * t.ds, 3);
      const h = c.surface(t.query(p.x, p.z), out);
      expect(Math.hypot(h.nx, h.ny, h.nz)).toBeCloseTo(1, 5);
      expect(h.ny).toBeGreaterThan(0.97);
      expect(h.y).toBeCloseTo(p.y, 1);
    }
  });
});
