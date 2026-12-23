import { expect, test } from 'vitest';
import { Damage, Zone } from '../src/sim/damage';

test('a nose-on blow crumples the front and costs power', () => {
  const d = new Damage();
  d.take(24, 0, 2.2, 0, -1);
  expect(d.z[Zone.Front]).toBeGreaterThan(0.4);
  expect(d.z[Zone.Rear]).toBe(0);
  expect(d.power).toBeLessThan(1);
  d.mend();
  expect(d.worst).toBe(0);
  expect(d.power).toBe(1);
});

test('light touches leave no mark and damage never passes its limit', () => {
  const d = new Damage();
  d.take(1.5, 0.9, 1.8, -1, 0);
  expect(d.worst).toBe(0);
  for (let i = 0; i < 20; i++) d.take(30, 0.9, 2, -0.5, -0.85);
  expect(Math.max(...d.z)).toBeLessThanOrEqual(1);
  expect(Math.abs(d.pull)).toBeLessThan(0.5);
});

test('a blow on the left stays on the left', () => {
  const d = new Damage();
  d.take(16, 0.95, 0, -1, 0);
  expect(d.z[Zone.SideL]!).toBeGreaterThan(0.2);
  expect(d.z[Zone.SideR]).toBe(0);
});
