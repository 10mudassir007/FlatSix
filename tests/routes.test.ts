import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';


const routes = [
  '/circuits/kestrel-ridge', '/circuits/meridian', '/circuits/costa-brava',
  '/circuits/serpentine-pass', '/circuits/kyle-bridges', '/circuits/redwood-highway',
  '/circuits/gor-road', '/how-to-play', '/about', '/credits',
];

describe('crawlable routes', () => {
  it('keeps a sitemap entry for every public route', () => {
    const sitemap = readFileSync(resolve('public/sitemap.xml'), 'utf8');
    for (const route of routes) {
      expect(sitemap).toContain(`https://flatsix-chi.vercel.app${route}`);
    }
  });
});
