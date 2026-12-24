/**
 * The game is always wider than it is tall on a phone or tablet. Where the device is held upright, or
 * its rotation is locked, everything is drawn a quarter turn round, so holding it sideways looks right.
 */
export const coarse = matchMedia('(pointer: coarse)').matches;
export const view = { w: innerWidth, h: innerHeight, turned: false };

const seen = new Set<() => void>();
/** Runs now and whenever the size or direction of the screen changes. */
export function onView(f: () => void) {
  seen.add(f);
  f();
}

function measure() {
  const W = innerWidth, H = innerHeight, turned = coarse && H > W, w = turned ? H : W, h = turned ? W : H;
  Object.assign(view, { w, h, turned });
  const e = document.documentElement, c = e.classList;
  e.style.setProperty('--w', `${w}px`);
  e.style.setProperty('--h', `${h}px`);
  c.toggle('turn', turned);
  c.toggle('low', h <= 520 && w >= h);
  c.toggle('narrow', w <= 760 && !(h <= 520 && w >= h));
  c.toggle('tall', w <= h);
  c.toggle('phone', coarse);
  for (const f of seen) f();
}
measure();
addEventListener('resize', measure);
// Some phones report the old size until the turn is over.
addEventListener('orientationchange', () => { for (const t of [60, 300, 700]) window.setTimeout(measure, t); });

/** Where a pointer is, in the picture's own directions. */
export const at = (e: { clientX: number; clientY: number }): [x: number, y: number] => (view.turned ? [e.clientY, view.h - e.clientX] : [e.clientX, e.clientY]);

/** How far the picture is turned against the device, in degrees. */
export const turn = () => (screen.orientation?.angle ?? Number((window as { orientation?: number }).orientation ?? 0)) + (view.turned ? 90 : 0);

/** Fills the screen and holds it sideways, on devices that allow it. Must be called from a tap. */
export function goWide() {
  if (!coarse || document.fullscreenElement || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches) return;
  const hold = () => (screen.orientation as { lock?: (o: string) => Promise<void> } | undefined)?.lock?.('landscape');
  void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).then(hold).catch(() => {});
}
