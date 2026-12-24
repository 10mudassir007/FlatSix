import { describe, expect, it } from 'vitest';
import { CAVE_H, Course } from '../src/world/course';
import { Land } from '../src/world/land';
import { buildLandMesh } from '../src/world/landmesh';
import { TRACKS, TRACK_ORDER } from '../src/world/tracks';

describe.each(TRACK_ORDER)('land %s', (id) => {
  const c = new Course(TRACKS[id]);
  const land = new Land(c);
  const t0 = performance.now();
  const tiles = buildLandMesh(land);
  const ms = performance.now() - t0;
  it('builds a mesh of sensible size', () => {
    const tris = tiles.reduce((s, t) => s + t.idx.length / 3, 0);
    console.log(`${id}: ${tiles.length} tiles, ${tris} triangles, ${ms.toFixed(0)} ms`);
    expect(tris).toBeGreaterThan(20000);
    expect(tris).toBeLessThan(190000);
  });
  it('never pokes through the road', () => {
    // Every terrain triangle vertex that lies on the ribbon must be below it.
    for (const tile of tiles)
      for (let i = 0; i < tile.pos.length; i += 3) {
        const x = tile.pos[i]!, y = tile.pos[i + 1]!, z = tile.pos[i + 2]!;
        if (land.distance(x, z) > 40) continue;
        const q = c.t.query(x, z);
        if (Math.abs(q.d) > c.wallAt(q.s, q.d < 0 ? 0 : 1) || q.dist > Math.abs(q.d) + 1) continue;
        // In the tunnel the hill has to clear the roof instead.
        if (land.under(x, z) >= 1) expect(y).toBeGreaterThan(c.height(q.s, q.d) + CAVE_H + 0.5);
        else if (land.under(x, z) === 0) expect(y).toBeLessThan(c.height(q.s, q.d) - 0.3);
      }
  });
  it('faces upwards everywhere', () => {
    for (const tile of tiles)
      for (let i = 0; i < tile.idx.length; i += 3) {
        const [a, b, d] = [tile.idx[i]! * 3, tile.idx[i + 1]! * 3, tile.idx[i + 2]! * 3], p = tile.pos;
        const ny = (p[b + 2]! - p[a + 2]!) * (p[d]! - p[a]!) - (p[b]! - p[a]!) * (p[d + 2]! - p[a + 2]!);
        expect(ny).toBeGreaterThan(0);
      }
  });
});
