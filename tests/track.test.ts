import { describe, expect, it } from 'vitest';
import { racingLine, lineCurvature } from '../src/world/track';
import { TRACKS, TRACK_ORDER } from '../src/world/tracks';

describe.each(TRACK_ORDER)('track %s', (id) => {
  const t = TRACKS[id].build();
  it('has a sensible length and no kinks', () => {
    expect(t.length).toBeGreaterThan(2200);
    expect(t.length).toBeLessThan(5000);
    const kmax = Math.max(...Array.from(t.k, Math.abs));
    // Nothing tighter than a 12 m radius, or the inner kerb would fold over itself.
    expect(1 / kmax).toBeGreaterThan(12);
  });
  it('never comes close to itself', () => {
    for (let i = 0; i < t.n; i += 4)
      for (let j = i + 60; j < t.n; j += 4) {
        if (t.n - j + i < 60) continue;
        const gap = Math.hypot(t.x[i]! - t.x[j]!, t.z[i]! - t.z[j]!);
        // The two sides of a dual carriageway run next to each other, with a median between them.
        if (TRACKS[id].theme === 'sindh' && gap > t.w[i]! + t.w[j]! + 1.5) continue;
        if (gap < 40) throw new Error(`samples ${i} and ${j} are ${gap.toFixed(1)} m apart`);
      }
  });
  it('keeps gradients drivable', () => {
    expect(Math.max(...Array.from(t.slope, Math.abs))).toBeLessThan(0.125);
  });
  it('finds the nearest point with and without a hint', () => {
    for (let i = 0; i < t.n; i += 97) {
      const p = t.point(i * t.ds + 0.7, -3.2);
      const a = t.query(p.x, p.z), b = t.query(p.x, p.z, (i + 20) % t.n);
      expect(a.d).toBeCloseTo(-3.2, 1);
      expect(Math.abs(a.s - b.s)).toBeLessThan(0.3);
      expect(Math.abs(a.s - (i * t.ds + 0.7))).toBeLessThan(0.4);
    }
  });
  it('has a racing line that is straighter than the centre line and stays on the road', () => {
    const d = racingLine(t);
    const kl = lineCurvature(t, d);
    const sum = (a: ArrayLike<number>) => Array.from(a).reduce((s, v) => s + v * v, 0);
    // A few metres of road buy little on a long sweeper or a round turnaround, a lot on a street corner.
    expect(sum(kl)).toBeLessThan(sum(t.k) * 0.93);
    expect(Math.max(...Array.from(kl, Math.abs))).toBeLessThan(Math.max(...Array.from(t.k, Math.abs)) * 1.15);
    for (let i = 0; i < t.n; i++) expect(Math.abs(d[i]!)).toBeLessThan(t.w[i]! - 1);
  });
});
