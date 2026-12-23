import * as THREE from 'three';
import { clamp, mod, noise2, Rng, smooth } from '../core/math';
import { patch } from '../gfx/chunks';
import { GeoBuilder } from '../gfx/geo';
import { Layer } from '../gfx/layers';
import { Plant } from '../gfx/plantmat';
import { billboard, DIRECTION, SHOP_COUNT, shopBoard } from '../gfx/signs';
import { LAYER_REFLECT } from '../gfx/stage';
import { runs, STEEL } from './barriers';
import { Blocks } from './city';
import { Solid } from './course';
import type { Dress } from './dress';
import { Kit, paint, type Paint } from './kit';
import { POND } from './land';
import type { Plants } from './plants';
import { HYD } from './tracks';

type P2 = [number, number];
/** Survey metres to world metres. */
const at = (l: P2[]): P2[] => l.map(([x, z]) => [x - HYD[0], z - HYD[1]]);

// Traced from OpenStreetMap (© OpenStreetMap contributors, ODbL).
const SHAHBAZ = at([[620, 306], [540, 336], [433, 365], [301, 403], [177, 431], [70, 460], [-11, 483]]);
const NAZIR = at([[1540, 960], [1491, 1021], [1418, 1113], [1377, 1165], [1343, 1238], [1287, 1273], [1201, 1315], [1008, 1425], [930, 1468]]);
const RAIL = at([[-271, 994], [700, 1126], [1026, 1170], [1122, 1182], [1145, 1185], [1435, 1226], [1772, 1165], [2330, 916]]);

const CONC = paint('#a9a59b', { layer: Layer.Concrete, rough: 0.9, k: 0.3 }), KERB = paint('#bdb8ac', { layer: Layer.Concrete, rough: 0.9, k: 0.5 });
const DARKCONC = paint('#837f77', { layer: Layer.Concrete, rough: 0.92, k: 0.25 });
const ROADTOP = paint('#4a4a4c', { layer: Layer.Asphalt, rough: 0.9, k: 0.36 }), GREEN = paint('#1f7a4d', { rough: 0.5, metal: 0.2 });
const SAND = paint('#c9a878', { layer: Layer.Sand, rough: 0.96, k: 0.4 }), HEAP = paint('#d8b06c', { layer: Layer.Sand, rough: 0.97, k: 0.7 }), GRAVEL = paint('#b9b2a4', { layer: Layer.Gravel, rough: 0.95, k: 0.5 });
const BRICK = ['#96705c', '#886353', '#a07c68', '#7f6354', '#8f7a6a'].map((h) => paint(h, { layer: Layer.Pavers, rough: 0.94, k: 1.1 }));
const PLASTER = ['#e9e4d6', '#efe9dc', '#ddd0b4', '#d9c7a4', '#cfd6d2', '#e3c9b0'].map((h) => paint(h, { layer: Layer.Concrete, rough: 0.92, k: 0.25 }));
const DARK = paint('#1c1b1a', { rough: 0.9 }), GLASS = paint('#12181d', { rough: 0.08, metal: 0.3 }), LIT = paint('#ffcf8a', { glow: 28, rough: 0.3 });
const WHITE = paint('#e6e3da', { rough: 0.6 }), WHITEWASH = paint('#dcd6c8', { layer: Layer.Concrete, rough: 0.95, k: 0.7 });
const BARK = paint('#7d6a55', { layer: Layer.Cliff, rough: 0.96, k: 0.7 }), PALMBARK = paint('#7a6248', { layer: Layer.Cliff, rough: 0.97, k: 1.3 });
const POLE = paint('#9a958a', { layer: Layer.Concrete, rough: 0.85, k: 0.5 }), WIRE = paint('#17181a', { rough: 0.6 }), LAMP = paint('#ffe9cc', { glow: 90, rough: 0.3 });
const YELLOW = paint('#d9a512', { rough: 0.6 }), BLACK = paint('#1a1b1d', { rough: 0.6 });
const RUST = paint('#7c3f2a', { rough: 0.8, metal: 0.3 }), RAILTOP = paint('#8e8b86', { rough: 0.3, metal: 0.85 });

/** Everything beside GOR Road that is particular to it: median palms, shops, walls, flyovers and the railway. */
export function sindh(D: Dress, P: Plants, prop: THREE.Material): Blocks {
  const { w } = D, c = w.course, t = c.t, L = t.length, rng = new Rng(w.def.seed + 40);
  const big = new Bulk(D);
  edges(D, rng);
  underpass(D);
  median(D, rng);
  flyover(D, big, SHAHBAZ, { w: 17, h: 7.2, green: false, ramp: [90, 90] });
  flyover(D, big, NAZIR, { w: 15, h: 7.4, green: true, ramp: [70, 80] });
  railway(D, big);
  signage(D, big);
  const B = new Blocks(D, 170);
  shops(D, rng);
  posts(D, P, rng);
  houses(D, B, rng);
  works(D, P, rng);
  pond(D, P, rng);
  big.finish(prop);
  void L;
  return B;
}

/** Where the flyover crosses the view of drivers coming down the road, and where they are. */
function vista(D: Dress) {
  const t = D.w.course.t, a = t.point(640, 0), ax = a.x, az = a.z, b = t.point(800, 0), l = Math.hypot(b.x - ax, b.z - az), dx = (b.x - ax) / l, dz = (b.z - az) / l;
  const p = walk(NAZIR, 8).reduce((m, q) => { const f = (o: { x: number; z: number }) => ((o.x - b.x) * dx + (o.z - b.z) * dz) / Math.hypot(o.x - b.x, o.z - b.z); return f(q) > f(m) ? q : m; });
  return { p, x: b.x, z: b.z };
}

/** Kits for structures that run across the map, gathered into tiles for culling. */
class Bulk {
  private kits = new Map<string, Kit>();
  constructor(private D: Dress) {}
  at(x: number, z: number) {
    const k = `${Math.floor(x / 170)}|${Math.floor(z / 170)}`;
    let b = this.kits.get(k);
    if (!b) this.kits.set(k, (b = new Kit()));
    b.m.identity();
    return b;
  }
  finish(prop: THREE.Material) {
    for (const k of this.kits.values()) if (!k.empty) this.D.w.add(k.build(), prop, { cast: true, reflect: true, order: -8 });
  }
}

/** Kerbs along the median, a sand bank on the open side, walls round the colony and a plinth in front of the shops. */
function edges(D: Dress, rng: Rng) {
  const c = D.w.course, t = c.t, L = t.length;
  D.sweep(1, 0, L, [[0, -0.15], [0, 0.4], [0.05, 0.46], [0.24, 0.46], [0.27, 0.02]], KERB, { flat: true });
  for (let s = 0; s < L; s += 3) { const k = D.kit(s); k.m.copy(D.facing(s, 1, 0)); k.box(0, 0.02, 0.003, 0.03, 0.4, 0.01, DARK, 'f', [1, 1]); }
  for (const [a, b] of runs(t.n, t.ds, (i) => c.zone[i] === 'open' || c.zone[i] === 'loop', 3)) {
    const loop = c.zone[Math.floor(((a + b) / 2 / t.ds)) % t.n] === 'loop';
    D.sweep(0, a, b, loop ? [[0, -0.15], [0, 0.62], [0.06, 0.7], [0.28, 0.7], [0.34, -0.2]] : [[-0.55, -0.06], [0, 0.4], [0.5, 0.72], [1.1, 0.8], [1.9, 0.45], [2.9, -0.25]], loop ? KERB : SAND, { flat: loop, ao: [0.85, 1] });
    if (loop) for (let s = a; s < b - 2; s += 4) D.sweep(0, s, s + 2, [[-0.006, 0.04], [-0.006, 0.63], [0.055, 0.706], [0.28, 0.706]], Math.round((s - a) / 4) % 2 ? YELLOW : BLACK, { flat: true, step: 2 });
  }
  for (const [a, b] of runs(t.n, t.ds, (i) => c.zone[i] === 'wall', 3)) for (let s = a; s < b - 0.5; ) {
    const e = Math.min(b, s + rng.range(13, 30)), brick = rng.chance(0.36), p = rng.pick(brick ? BRICK : PLASTER), h = rng.range(1.95, 2.6), mid = (s + e) / 2;
    D.sweep(0, s, e, [[0, -0.2], [0, h]], p, { ao: [0.6, 1] });
    D.sweep(0, s, e, [[-0.05, h], [-0.05, h + 0.1], [0.29, h + 0.1], [0.29, h]], brick ? CONC : p, { flat: true });
    D.sweep(0, s, e, [[0.24, h], [0.24, -0.6]], p, {});
    // Dust and damp along the foot.
    D.sweep(0, s, e, [[-0.012, -0.1], [-0.012, 0.28]], paint('#8d7a5e', { layer: Layer.Sand, rough: 0.97, k: 0.6 }), {});
    for (let q = s; q <= e + 0.1; q += (e - s) / Math.max(1, Math.round((e - s) / 4.5))) { const k = D.kit(q); k.m.copy(D.facing(q, 0, 0.12)); k.box(0, -0.2, 0, 0.42, h + 0.42, 0.42, p, 'lrft'); }
    if (e - s > 16 && rng.chance(0.62)) {
      const k = D.kit(mid), g = paint(rng.pick(['#2c4f7c', '#2f6b4c', '#6b6f73', '#7b2c22', '#2a2c2f']), { rough: 0.5, metal: 0.4 }), gw = 3.7;
      k.m.copy(D.facing(mid, 0, 0));
      for (const x of [-gw / 2 - 0.3, gw / 2 + 0.3]) { k.box(x, -0.2, 0, 0.6, h + 1, 0.6, p, 'lrfbt'); k.box(x, h + 0.8, 0, 0.75, 0.12, 0.75, WHITE, 'lrfbtu'); }
      k.box(0, 0.05, 0.05, gw, 2.45, 0.06, g, 'fbt', [0.8, 1]);
      for (let x = -gw / 2 + 0.2; x < gw / 2; x += 0.42) k.box(x, 0.12, 0.1, 0.05, 2.3, 0.03, g, 'lrf', [1, 1]);
      for (const y of [0.15, 1.2, 2.3]) k.box(0, y, 0.11, gw, 0.07, 0.03, g, 'ftu', [1, 1]);
    } else if (e - s > 12 && rng.chance(0.4)) D.banner(0, mid - 3, 6, 0.35, Math.min(1.85, h - 0.15), -0.014, shopBoard(rng.int(0, SHOP_COUNT)));
    s = e;
  }
  for (const [a, b] of runs(t.n, t.ds, (i) => c.zone[i] === 'shops', 3)) {
    D.sweep(0, a, b, [[0, -0.15], [0, 0.36], [0.05, 0.42], [3.6, 0.42]], CONC, { flat: true });
    for (let s = a; s < b - 2; s += 3) D.sweep(0, s, s + 1.5, [[-0.005, 0.06], [-0.005, 0.36], [0.045, 0.425], [0.2, 0.425]], Math.round((s - a) / 3) % 2 ? YELLOW : BLACK, { flat: true, step: 1.5 });
  }
}

/** Retaining walls where the road dives, topped with a railing. */
function underpass(D: Dress) {
  const c = D.w.course, t = c.t, TOP = 2.75;
  for (const [a, b] of runs(t.n, t.ds, (i) => c.zone[i] === 'dip', 3)) {
    const p = { x: 0, y: 0, z: 0 }, q = { x: 0, y: 0, z: 0 }, n = Math.round((b - a) / 3);
    for (let i = 0; i < n; i++) {
      const s0 = a + ((b - a) * i) / n, s1 = a + ((b - a) * (i + 1)) / n, k = D.kit(s0);
      const y0 = c.height(s0, -c.wallAt(s0, 0), false) - 0.3, y1 = c.height(s1, -c.wallAt(s1, 0), false) - 0.3;
      const edge = (off: number) => { t.point(s0, -(c.wallAt(s0, 0) + off), p); t.point(s1, -(c.wallAt(s1, 0) + off), q); };
      edge(0);
      const A: [number, number] = [p.x, p.z], B: [number, number] = [q.x, q.z];
      // Seen from the road the lap runs from right to left along the left wall.
      k.quad([A[0], y0, A[1]], [B[0], y1, B[1]], [B[0], TOP, B[1]], [A[0], TOP, A[1]], CONC, [0.55, 1]);
      edge(-0.02);
      A[0] = p.x; A[1] = p.z; B[0] = q.x; B[1] = q.z;
      if (i % 2) k.quad([A[0], y0 + 0.3, A[1]], [B[0], y1 + 0.3, B[1]], [B[0], y1 + 1.05, B[1]], [A[0], y0 + 1.05, A[1]], i % 4 === 1 ? YELLOW : BLACK, [0.8, 1]);
      edge(0.45);
      k.quad([A[0], TOP, A[1]], [B[0], TOP, B[1]], [q.x, TOP, q.z], [p.x, TOP, p.z], CONC);
      k.quad([q.x, 0.5, q.z], [p.x, 0.5, p.z], [p.x, TOP, p.z], [q.x, TOP, q.z], CONC, [0.7, 1]);
      edge(0.2);
      for (const h of [0.45, 0.9]) k.tube([p.x, TOP + h, p.z], [q.x, TOP + h, q.z], 0.03, 0.03, 4, GREEN);
      k.tube([p.x, TOP, p.z], [p.x, TOP + 0.95, p.z], 0.035, 0.035, 4, GREEN);
    }
  }
}

/** Fronds: a feathered strip with a transparent background. */
function frondMaterial(D: Dress) {
  const cv = document.createElement('canvas'), W = 256, H = 64;
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!, r = new Rng(6);
  g.fillStyle = 'rgba(92,104,58,0)'; g.fillRect(0, 0, W, H);
  g.lineCap = 'round';
  for (let i = 0; i < 74; i++) for (const s of [-1, 1]) {
    const u = i / 74, x = 6 + u * 236, len = 30 * Math.sin(Math.min(1, u * 2.6 + 0.25) * 1.57) * (1 - 0.6 * u * u), v = r.next();
    g.strokeStyle = `rgb(${84 + v * 44},${102 + v * 42},${52 + v * 24})`; g.lineWidth = 2.7;
    g.beginPath(); g.moveTo(x, H / 2); g.quadraticCurveTo(x + len * 0.35, H / 2 + s * len * 0.6, x + len * 0.75, H / 2 + s * len); g.stroke();
  }
  g.strokeStyle = '#a39a62'; g.lineWidth = 3.4; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W - 10, H / 2); g.stroke();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  D.w.onDispose(() => tex.dispose());
  return D.w.own(patch(new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.38, side: THREE.DoubleSide, roughness: 0.72 }), {
    key: 'frond',
    vPos: 'transformed.y += sin( uTime * 1.7 + position.x * 0.8 + position.z ) * 0.07 * uv.x * uv.x; transformed.x += sin( uTime * 1.1 + position.z ) * 0.05 * uv.x;',
    vPars: 'uniform float uTime;',
    fEmissive: 'totalEmissiveRadiance += diffuseColor.rgb * uSunCol * 0.035;',
    wet: 0.5, snow: 0.8,
  }));
}

/** Date palms and double-armed street lights down the middle, single lights round the turning loops. */
function median(D: Dress, rng: Rng) {
  const c = D.w.course, t = c.t, L = t.length, leaves = new Map<number, GeoBuilder>(), mid = 7.7;
  const both = (s: number) => { const i = Math.floor(mod(s, L) / t.ds) % t.n; return c.twin[i]! >= 0 && t.tz[i]! > 0; };
  let i = 0;
  for (let s = 6; s < L; s += 8.4, i++) {
    if (!both(s - 6) || !both(s + 6)) continue;
    const m = D.frame(s, mid), k = D.kit(s), low = t.at(t.y, s) < 0.6;
    k.m.copy(m);
    if (i % 4 === 0) {
      const H = 9.4;
      k.tube([0, -0.3, 0], [0, H, 0], 0.13, 0.075, 8, STEEL);
      k.box(0, -0.2, 0, 0.6, 0.75, 0.6, CONC);
      for (const x of [-1, 1]) {
        k.tube([0, H - 0.5, 0], [x * 2.3, H + 0.2, 0], 0.05, 0.04, 6, STEEL);
        k.box(x * 2.6, H + 0.14, 0, 0.95, 0.12, 0.3, BLACK, 'lrfbt', [1, 1]); k.box(x * 2.62, H + 0.11, 0, 0.75, 0.04, 0.22, LAMP, 'u', [1, 1]);
        const p = D.spot(m, x * 2.7, H + 0.05, 0), q = D.spot(m, x * 6, 0, 0).sub(p).normalize();
        D.lamp({ x: p.x, y: p.y, z: p.z, r: 32, c: [225, 205, 170], dir: [q.x, q.y, q.z], cos: 0.26, on: 'both', halo: 1.1 });
      }
      continue;
    }
    if (low) continue;
    const key = Math.floor(s / 160);
    let g = leaves.get(key);
    if (!g) leaves.set(key, (g = new GeoBuilder()));
    palm(k, g, m, rng);
  }
  for (const [a, b] of runs(t.n, t.ds, (q) => c.zone[q] === 'loop', 10)) for (let s = a + 6; s < b; s += 26) {
    const m = D.facing(s, 0, 0.9), k = D.kit(s), H = 8.6;
    k.m.copy(m);
    k.tube([0, -0.5, 0], [0, H, 0], 0.11, 0.07, 7, STEEL); k.tube([0, H - 0.3, 0], [0, H + 0.25, 2.2], 0.05, 0.04, 6, STEEL);
    k.box(0, H + 0.2, 2.5, 0.3, 0.12, 0.9, BLACK, 'lrfbt', [1, 1]); k.box(0, H + 0.17, 2.5, 0.22, 0.04, 0.7, LAMP, 'u', [1, 1]);
    const p = D.spot(m, 0, H + 0.1, 2.5), q = D.spot(m, 0, 0, 5).sub(p).normalize();
    D.lamp({ x: p.x, y: p.y, z: p.z, r: 32, c: [225, 205, 170], dir: [q.x, q.y, q.z], cos: 0.24, on: 'both', halo: 1.1 });
    D.w.take(p.x, p.z, 1.2);
  }
  const mat = frondMaterial(D);
  for (const g of leaves.values()) { const mesh = D.w.add(g.build(), mat, { cast: true, reflect: true, order: 1 }); mesh.layers.enable(LAYER_REFLECT); }
}

function palm(k: Kit, g: GeoBuilder, m: THREE.Matrix4, rng: Rng) {
  const H = rng.range(3, 5.4), lean = rng.range(-0.25, 0.25), lz = rng.range(-0.25, 0.25), n = 5;
  for (let i = 0; i < n; i++) {
    // Rings of old leaf bases make the trunk look scaly.
    const a = i / n, b = (i + 1) / n, X = (q: number) => lean * q * q, Z = (q: number) => lz * q * q;
    k.tube([X(a), H * a - 0.2, Z(a)], [X(b), H * b, Z(b)], 0.235, 0.2, 9, PALMBARK, [0.72, 1]);
  }
  k.tube([lean, H - 0.15, lz], [lean, H + 0.45, lz], 0.27, 0.12, 8, paint('#8a7a4a', { layer: Layer.Cliff, rough: 0.95, k: 1.2 }));
  k.box(0, -0.12, 0, 1.1, 0.2, 1.1, paint('#5e4a33', { layer: Layer.Sand, rough: 1, k: 0.8 }), 't');
  const v = new THREE.Vector3(), nn = new THREE.Vector3(), count = 26, yaw0 = rng.next() * 6.28;
  for (let f = 0; f < count; f++) {
    const tier = f / count, a = yaw0 + f * 2.399, up = 1.18 - tier * 1.65 + rng.range(-0.1, 0.1), len = rng.range(2.2, 2.8) * (1 - 0.12 * Math.abs(tier - 0.5)), droop = 1.15 + tier * 0.5, seg = 5, base = g.count;
    let x = 0, y = H + 0.3, e = up;
    for (let i = 0; i <= seg; i++) {
      const u = i / seg, wd = 0.34 * Math.sin(Math.min(1, u * 2.2 + 0.2) * 1.57) * (1 - 0.45 * u), cs = Math.cos(a), sn = Math.sin(a);
      // Leaflets fold upwards into a shallow V.
      for (const [sd, vv] of [[-1, 0.02], [0, 0.5], [1, 0.98]] as const) {
        v.set(lean + cs * x - sn * wd * sd, y + Math.abs(sd) * wd * 0.42, lz + sn * x + cs * wd * sd).applyMatrix4(m);
        nn.set(-Math.sin(e) * cs * 0.8 - sn * sd * -0.3, 0.75, -Math.sin(e) * sn * 0.8 + cs * sd * -0.3).normalize().transformDirection(m);
        g.vert(v.x, v.y, v.z, nn.x, nn.y, nn.z, u, vv);
      }
      if (i) for (const j of [0, 1]) { const p = base + (i - 1) * 3 + j; g.idx.push(p, p + 3, p + 1, p + 1, p + 3, p + 4); }
      x += (Math.cos(e) * len) / seg; y += (Math.sin(e) * len) / seg; e -= (droop * (0.5 + u)) / seg * 1.25;
    }
  }
}

/** Rounds off a traced line and returns points a fixed distance apart. */
function walk(line: P2[], step: number, passes = 3) {
  let l = line;
  for (let q = 0; q < passes; q++) { const o: P2[] = [l[0]!]; for (let i = 0; i < l.length - 1; i++) { const [a, b] = l[i]!, [c, d] = l[i + 1]!; o.push([a * 0.75 + c * 0.25, b * 0.75 + d * 0.25], [a * 0.25 + c * 0.75, b * 0.25 + d * 0.75]); } o.push(l[l.length - 1]!); l = o; }
  const out: { x: number; z: number; s: number }[] = [{ x: l[0]![0], z: l[0]![1], s: 0 }];
  let need = step, total = 0;
  for (let i = 0; i < l.length - 1; i++) {
    const [a, b] = l[i]!, [c, d] = l[i + 1]!, len = Math.hypot(c - a, d - b);
    let u = 0;
    while (len - u >= need) { u += need; out.push({ x: a + ((c - a) * u) / len, z: b + ((d - b) * u) / len, s: total + u }); need = step; }
    need -= len - u; total += len;
  }
  return out.map((p, i) => { const a = out[Math.max(0, i - 1)]!, b = out[Math.min(out.length - 1, i + 1)]!, l2 = Math.hypot(b.x - a.x, b.z - a.z) || 1; return { ...p, tx: (b.x - a.x) / l2, tz: (b.z - a.z) / l2 }; });
}

function flyover(D: Dress, big: Bulk, line: P2[], o: { w: number; h: number; green: boolean; ramp: P2 }) {
  const { land } = D.w, pts = walk(line, 8), end = pts[pts.length - 1]!.s, G = 2, half = o.w / 2;
  const top = (s: number) => G + o.h * smooth(0, o.ramp[0], s) * (1 - smooth(end - o.ramp[1], end, s));
  const c3 = (p: (typeof pts)[number], d: number, y: number): [number, number, number] => [p.x - p.tz * d, y, p.z + p.tx * d];
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i]!, q = pts[i + 1]!, a = top(p.s), b = top(q.s), k = big.at(p.x, p.z), low = Math.min(a, b) < G + 3.6;
    k.quad(c3(q, half, b), c3(q, -half, b), c3(p, -half, a), c3(p, half, a), ROADTOP);
    for (const s of [-1, 1]) {
      const e = half * s, f = (half + 0.12) * s, face = (y0: number, y1: number, d: number, pt: Paint, ao: [number, number] = [0.85, 1]) => s > 0 ? k.quad(c3(q, d, b + y0), c3(p, d, a + y0), c3(p, d, a + y1), c3(q, d, b + y1), pt, ao) : k.quad(c3(p, d, a + y0), c3(q, d, b + y0), c3(q, d, b + y1), c3(p, d, a + y1), pt, ao);
      face(-0.75, 0.72, f, CONC, [0.7, 1]);
      if (s > 0) { k.quad(c3(p, e - 0.2, a), c3(q, e - 0.2, b), c3(q, e - 0.2, b + 0.72), c3(p, e - 0.2, a + 0.72), CONC); k.quad(c3(q, f, b + 0.72), c3(p, f, a + 0.72), c3(p, e - 0.2, a + 0.72), c3(q, e - 0.2, b + 0.72), CONC); }
      else { k.quad(c3(q, e + 0.2, b), c3(p, e + 0.2, a), c3(p, e + 0.2, a + 0.72), c3(q, e + 0.2, b + 0.72), CONC); k.quad(c3(p, f, a + 0.72), c3(q, f, b + 0.72), c3(q, e + 0.2, b + 0.72), c3(p, e + 0.2, a + 0.72), CONC); }
      const rail = o.green ? GREEN : STEEL;
      for (const h of o.green ? [0.95, 1.2, 1.45] : [1]) k.tube(c3(p, e, a + h), c3(q, e, b + h), 0.045, 0.045, 5, rail);
      for (const u of [0, 0.25, 0.5, 0.75]) { const x = c3(p, e, a + 0.7), y = c3(q, e, b + 0.7), m: [number, number, number] = [x[0] + (y[0] - x[0]) * u, x[1] + (y[1] - x[1]) * u, x[2] + (y[2] - x[2]) * u]; k.tube(m, [m[0], m[1] + (o.green ? 0.78 : 0.35), m[2]], 0.04, 0.04, 4, rail); }
      // A broad painted band makes the deck stand out from far away.
      if (o.green) face(-0.42, 0.3, f + 0.012 * s, GREEN);
      if (low) face(-o.h - 1, -0.75, f - 0.1 * s, DARKCONC, [0.6, 0.9]);
      D.w.take(c3(p, e * 0.7, 0)[0], c3(p, e * 0.7, 0)[2], half * 0.7);
    }
    D.w.take(p.x, p.z, half + 2);
    if (low) continue;
    k.quad(c3(p, half, a - 0.75), c3(p, -half, a - 0.75), c3(q, -half, b - 0.75), c3(q, half, b - 0.75), DARKCONC, [0.5, 0.5]);
    for (const g of [-0.72, -0.26, 0.26, 0.72]) {
      const d = g * half, r = 0.32;
      k.quad(c3(p, d - r, a - 1.7), c3(q, d - r, b - 1.7), c3(q, d - r, b - 0.7), c3(p, d - r, a - 0.7), CONC, [0.55, 0.6]);
      k.quad(c3(q, d + r, b - 1.7), c3(p, d + r, a - 1.7), c3(p, d + r, a - 0.7), c3(q, d + r, b - 0.7), CONC, [0.55, 0.6]);
      k.quad(c3(p, d + r, a - 1.7), c3(p, d - r, a - 1.7), c3(q, d - r, b - 1.7), c3(q, d + r, b - 1.7), CONC, [0.5, 0.5]);
    }
    if (i % 3 !== 1) continue;
    // Columns stay clear of the circuit.
    if ([-0.55, 0, 0.55].some((g) => { const v = c3(p, g * half, 0); return land.outside(v[0], v[2]) < 1.5; })) continue;
    const y = a - 1.7;
    k.m.makeRotationY(Math.atan2(p.tx, p.tz)).setPosition(p.x, 0, p.z);
    k.box(0, y - 1.15, 0, o.w * 0.86, 1.15, 1.7, CONC, 'lrfbu', [0.65, 0.8]);
    for (const g of [-0.45, 0.45]) k.tube([g * half, -1, 0], [g * half, y - 1.1, 0], 0.72, 0.72, 14, CONC, [0.65, 0.9]);
    k.m.identity();
  }
  // Street lights along the deck.
  pts.forEach((p, i) => {
    if (i % 5 !== 2) return;
    const y = top(p.s), k = big.at(p.x, p.z), a = c3(p, half - 0.1, y), b = c3(p, half - 2.4, y + 8.3);
    k.tube(a, [a[0], y + 8, a[2]], 0.1, 0.06, 6, STEEL); k.tube([a[0], y + 8, a[2]], b, 0.05, 0.04, 5, STEEL);
    k.tube([b[0], b[1] - 0.1, b[2]], [b[0], b[1], b[2]], 0.2, 0.12, 6, LAMP);
    D.lamp({ x: b[0], y: b[1] - 0.2, z: b[2], r: 26, c: [150, 135, 110], dir: [0, -1, 0], cos: 0.3, on: 'night', halo: 1.1 });
  });
}

/** Two tracks on a low bank, the bridge over the road, and a train standing on it. */
function railway(D: Dress, big: Bulk) {
  const { land } = D.w, pts = walk(RAIL, 6, 2), R = 3.1, half = 4.6;
  const c3 = (p: (typeof pts)[number], d: number, y: number): [number, number, number] => [p.x - p.tz * d, y, p.z + p.tx * d];
  const over = pts.map((p) => [-half - 1, 0, half + 1].some((d) => land.outside(p.x - p.tz * d, p.z + p.tx * d) < 1.4));
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i]!, q = pts[i + 1]!, k = big.at(p.x, p.z), dist = land.distance(p.x, p.z), near = dist < 260, bridge = over[i]! || over[i + 1]!;
    if (dist > 1000) continue;
    const y0 = R - 0.35;
    k.quad(c3(q, half * 0.8, y0), c3(q, -half * 0.8, y0), c3(p, -half * 0.8, y0), c3(p, half * 0.8, y0), GRAVEL);
    if (bridge) {
      k.quad(c3(p, half, y0 - 0.55), c3(p, -half, y0 - 0.55), c3(q, -half, y0 - 0.55), c3(q, half, y0 - 0.55), DARKCONC, [0.55, 0.55]);
      for (const s of [-1, 1]) {
        const d = s * half, f = (dd: number, a: number, b: number, pt: Paint) => { k.quad(c3(q, dd, a), c3(p, dd, a), c3(p, dd, b), c3(q, dd, b), pt, [0.8, 1]); k.quad(c3(p, dd, a), c3(q, dd, a), c3(q, dd, b), c3(p, dd, b), pt, [0.8, 1]); };
        f(d, y0 - 0.6, y0 + 0.75, paint('#6b7a70', { rough: 0.6, metal: 0.35 }));
        for (const h of [y0 - 0.6, y0 + 0.75]) k.tube(c3(p, d, h), c3(q, d, h), 0.1, 0.1, 4, paint('#5d6b62', { rough: 0.6, metal: 0.35 }));
        for (let u = 0; u < 1; u += 0.25) { const x = p.x + (q.x - p.x) * u - p.tz * d * 1.012, z = p.z + (q.z - p.z) * u + p.tx * d * 1.012; k.tube([x, y0 - 0.6, z], [x, y0 + 0.75, z], 0.05, 0.05, 4, paint('#5d6b62', { rough: 0.6, metal: 0.35 })); }
        // Height warning along the girder that drivers face.
        for (let u = 0; u < 6; u++) { const a = { ...p, x: p.x + ((q.x - p.x) * u) / 6, z: p.z + ((q.z - p.z) * u) / 6 }, b = { ...p, x: p.x + ((q.x - p.x) * (u + 1)) / 6, z: p.z + ((q.z - p.z) * (u + 1)) / 6 }, dd = d * 1.02, pt = u % 2 ? YELLOW : BLACK; k.quad(c3(b, dd, y0 - 0.58), c3(a, dd, y0 - 0.58), c3(a, dd, y0 - 0.2), c3(b, dd, y0 - 0.2), pt); k.quad(c3(a, dd, y0 - 0.58), c3(b, dd, y0 - 0.58), c3(b, dd, y0 - 0.2), c3(a, dd, y0 - 0.2), pt); }
      }
    } else for (const s of [-1, 1]) { const a = c3(p, half * 0.8 * s, y0), b = c3(q, half * 0.8 * s, y0), e = c3(p, (half + 1.8) * s, 1), f = c3(q, (half + 1.8) * s, 1); if (s > 0) k.quad(f, e, a, b, GRAVEL, [0.8, 1]); else k.quad(e, f, b, a, GRAVEL, [0.8, 1]); }
    D.w.take(p.x, p.z, half + 2.5);
    for (const tr of [-1.95, 1.95]) for (const r of [-0.84, 0.84]) {
      const d = tr + r, w = 0.045;
      k.quad(c3(q, d + w, R), c3(q, d - w, R), c3(p, d - w, R), c3(p, d + w, R), RAILTOP);
      if (near) { k.quad(c3(p, d - w, y0), c3(q, d - w, y0), c3(q, d - w, R), c3(p, d - w, R), RUST); k.quad(c3(q, d + w, y0), c3(p, d + w, y0), c3(p, d + w, R), c3(q, d + w, R), RUST); }
    }
    if (near) for (let u = 0; u < 6; u += 0.75) { k.m.makeRotationY(Math.atan2(p.tx, p.tz)).setPosition(p.x + p.tx * u, y0, p.z + p.tz * u); for (const x of [-1.95, 1.95]) k.box(x, 0, 0, 2.5, 0.16, 0.24, DARKCONC, 'lrfbt', [0.8, 1]); k.m.identity(); }
  }
  // Columns under the bridge, on the median between the carriageways.
  for (const q of [-3.4, 0, 3.4]) {
    const x = 1134 - HYD[0] + 0.3, z = 1183.5 - HYD[1] + q, k = big.at(x, z);
    k.m.makeTranslation(x, 0, z); k.box(0, -3.4, 0, 0.9, R + 2.6, 1.1, CONC, 'lrfb', [0.6, 0.9]); k.m.identity();
  }
  // Green and cream coaches on the far track.
  const green = paint('#14532d', { rough: 0.35 }), cream = paint('#e8dcb0', { rough: 0.4 }), roof = paint('#8b8f90', { rough: 0.6, metal: 0.3 }), half2 = 1.45;
  const mid = pts.reduce((b, p, i) => (Math.hypot(p.x - 434, p.z - 404) < Math.hypot(pts[b]!.x - 434, pts[b]!.z - 404) ? i : b), 0);
  for (let car = 0; car < 8; car++) {
    const p = pts[clamp(mid - 21 + Math.round((car * 21) / 6), 0, pts.length - 1)]!, k = big.at(p.x, p.z), eng = car === 7, len = 20;
    k.m.makeRotationY(Math.atan2(p.tx, p.tz)).setPosition(p.x - p.tz * 1.95, R, p.z + p.tx * 1.95);
    for (const z of [-6.6, 6.6]) { k.box(0, 0.25, z, 2, 0.6, 3.4, DARK, 'lrfb', [0.6, 0.8]); for (const zz of [-1, 1]) for (const x of [-0.84, 0.84]) k.tube([x - 0.06, 0.46, z + zz], [x + 0.06, 0.46, z + zz], 0.46, 0.46, 12, RUST, [1, 1], true); }
    const body = eng ? paint('#1c6a3a', { rough: 0.3 }) : green;
    k.box(0, 0.85, 0, half2 * 2, 1.05, len, body, 'lrfbu', [0.7, 0.9]); k.box(0, 1.9, 0, half2 * 2, 0.95, len, eng ? body : cream, 'lrfb', [0.9, 1]); k.box(0, 2.85, 0, half2 * 2, 0.5, len, body, 'lrfb', [1, 1]);
    k.quad([-half2, 3.35, len / 2], [-half2 * 0.55, 3.85, len / 2], [-half2 * 0.55, 3.85, -len / 2], [-half2, 3.35, -len / 2], roof); k.quad([half2 * 0.55, 3.85, len / 2], [half2, 3.35, len / 2], [half2, 3.35, -len / 2], [half2 * 0.55, 3.85, -len / 2], roof); k.quad([-half2 * 0.55, 3.85, len / 2], [half2 * 0.55, 3.85, len / 2], [half2 * 0.55, 3.85, -len / 2], [-half2 * 0.55, 3.85, -len / 2], roof);
    if (eng) { k.box(0, 1.9, 0, half2 * 2 + 0.04, 0.35, len + 0.04, paint('#f2c21a', { rough: 0.4 }), 'lrfb', [1, 1]); for (const z of [-7, 7]) k.box(0, 2.4, z, half2 * 2 + 0.03, 0.75, 1.6, GLASS, 'lr', [1, 1]); }
    else for (let z = -8.4; z < 8.8; z += 1.55) k.box(0, 2, z, half2 * 2 + 0.03, 0.72, 0.95, (Math.round(z) + car) % 3 ? GLASS : LIT, 'lr', [1, 1]);
    k.m.identity();
  }
}

/** Direction signs over the road and the red hoarding on the flyover. */
function signage(D: Dress, big: Bulk) {
  const c = D.w.course, t = c.t, L = t.length;
  const spot = (x: number, z: number, out: boolean) => { let b = 0, d = Infinity; for (let i = 0; i < t.n; i++) { if (t.tz[i]! > 0 !== out) continue; const q = Math.hypot(t.x[i]! - x, t.z[i]! - z); if (q < d) { d = q; b = i; } } return b * t.ds; };
  for (const [x, z, out, slot] of [[260, 200, true, 0], [-180, -130, false, 1]] as const) {
    const s = mod(spot(x, z, out), L), off = c.wallAt(s, 0) + 0.7, m = D.frame(s, 0), k = D.kit(s), H = 6.1;
    k.m.copy(m);
    k.tube([-off, -0.6, 0], [-off, H + 1.6, 0], 0.2, 0.17, 10, STEEL);
    for (const h of [H + 0.15, H + 1.15]) k.tube([-off, h, 0], [3.6, h, 0], 0.09, 0.08, 7, STEEL);
    k.box(-0.8, H - 0.1, 0.1, 8.6, 1.5, 0.06, STEEL, 'lrbtu', [1, 1]);
    D.sign(s, m, -5.1, H - 0.1, 3.5, H + 1.4, 0.14, DIRECTION[slot]!, 0.35);
    D.w.take(D.spot(m, -off, 0, 0).x, D.spot(m, -off, 0, 0).z, 1);
  }
  // Facing drivers who come down the road from Shahbaz Flyover.
  const v = vista(D), p = v.p, k = big.at(p.x, p.z), yaw = Math.atan2(v.x - p.x, v.z - p.z), nx = Math.sin(yaw) * 8.6, nz = Math.cos(yaw) * 8.6;
  for (const [dx, i] of [[-8, 3], [9, 0]] as const) {
    const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(p.x + p.tx * dx + nx, 8.6, p.z + p.tz * dx + nz);
    k.m.copy(m);
    for (const x of [-5, 0, 5]) k.tube([x, 0, -0.3], [x, 6.6, -0.3], 0.14, 0.12, 6, STEEL);
    k.box(0, 1.6, -0.12, 14.4, 5, 0.16, BLACK, 'lrbtu', [1, 1]);
    D.sign(spot(p.x, p.z, true), m, -7, 1.7, 7, 6.5, 0, billboard(i), 0.8);
  }
  k.m.identity();
}

const SHUTTER = ['#1f7a4d', '#23618f', '#2d8f86', '#8d9296', '#7a3b2a', '#3e6fb0'].map((h) => paint(h, { rough: 0.55, metal: 0.35 }));
const GOODS = ['#c0392b', '#f1c40f', '#2980b9', '#27ae60', '#ecf0f1', '#e67e22', '#8e44ad'].map((h) => paint(h, { rough: 0.6 }));

/** One shop with a home or two above it. The frame stands at the foot of the front wall, z towards the road. */
function shop(D: Dress, k: Kit, s: number, m: THREE.Matrix4, w: number, floors: number, depth: number, rng: Rng, board: number) {
  const wall = rng.chance(0.62) ? rng.pick(BRICK) : rng.pick(PLASTER), H0 = 3.15, H1 = 4.35, F = 3.05, top = H1 + (floors - 1) * F, h = w / 2, open = rng.chance(0.5), pil = 0.32;
  k.m.copy(m);
  for (const x of [-h + pil / 2, h - pil / 2]) k.box(x, -0.6, -0.12, pil, H0 + 0.6, 0.45, wall, 'lrf');
  if (open) {
    // Looking in: side walls, floor, shelves of goods and a strip light.
    const inn = paint('#8f8676', { rough: 0.95 }), z = -3.2, a = -h + pil, b = h - pil;
    k.quad([a, 0, z], [b, 0, z], [b, H0, z], [a, H0, z], paint('#6f6758', { rough: 0.95, glow: 3 }), [0.35, 0.5]);
    k.quad([a, 0, -0.2], [a, 0, z], [a, H0, z], [a, H0, -0.2], inn, [0.5, 0.4]); k.quad([b, 0, z], [b, 0, -0.2], [b, H0, -0.2], [b, H0, z], inn, [0.5, 0.4]);
    k.quad([a, 0.02, -0.1], [b, 0.02, -0.1], [b, 0.02, z], [a, 0.02, z], inn, [0.6, 0.35]); k.quad([a, H0, z], [b, H0, z], [b, H0, -0.1], [a, H0, -0.1], inn, [0.3, 0.4]);
    for (let y = 0.35; y < 2.4; y += 0.55) for (let x = a + 0.25; x < b - 0.2; x += rng.range(0.28, 0.5)) k.box(x, y, z + 0.22, 0.24, rng.range(0.22, 0.42), 0.26, rng.pick(GOODS), 'lft', [0.5, 0.65]);
    k.box(0, H0 - 0.12, -1.6, 1.4, 0.06, 0.1, paint('#fff2d8', { glow: 70 }), 'lrfbu', [1, 1]);
    if (rng.chance(0.6)) k.box(rng.range(-0.8, 0.8), 0, 0.55, rng.range(1, 1.7), 0.8, 0.6, rng.pick(GOODS), 'lrft', [0.7, 1]);
    const p = D.spot(m, 0, 2.6, 0.7);
    if (rng.chance(0.6)) D.lamp({ x: p.x, y: p.y, z: p.z, r: 11, c: [20, 16, 10.5], on: 'night' });
  } else {
    const c = rng.pick(SHUTTER);
    k.quad([-h + pil, 0, -0.16], [h - pil, 0, -0.16], [h - pil, H0, -0.16], [-h + pil, H0, -0.16], c, [0.75, 1]);
    for (let y = 0.12; y < H0; y += 0.2) k.box(0, y, -0.14, w - pil * 2, 0.07, 0.03, c, 'ftu', [0.9, 1]);
  }
  k.quad([-h, H0, 0.02], [h, H0, 0.02], [h, H1, 0.02], [-h, H1, 0.02], wall);
  const bw = Math.min(w - 0.2, 4.3), bh = bw / 4;
  k.box(0, H0 + 0.02, 0.1, bw + 0.12, bh + 0.1, 0.14, BLACK, 'lrtu', [1, 1]);
  D.sign(s, m, -bw / 2, H0 + 0.06, bw / 2, H0 + 0.06 + bh, 0.19, shopBoard(board), rng.chance(0.55) ? 0.75 : 0);
  if (rng.chance(0.45)) {
    // Faded cloth awning on two poles.
    const c = paint(rng.pick(['#3b7a57', '#b5472f', '#c9b28a', '#3c5f8a', '#d8cdb4']), { rough: 0.95 });
    k.quad([-h + 0.1, H0 - 0.55, 2], [h - 0.1, H0 - 0.55, 2], [h - 0.1, H0 - 0.02, 0.1], [-h + 0.1, H0 - 0.02, 0.1], c); k.quad([h - 0.1, H0 - 0.57, 2], [-h + 0.1, H0 - 0.57, 2], [-h + 0.1, H0 - 0.04, 0.1], [h - 0.1, H0 - 0.04, 0.1], c, [0.5, 0.45]);
    k.quad([-h + 0.1, H0 - 0.78, 2.01], [h - 0.1, H0 - 0.78, 2.01], [h - 0.1, H0 - 0.54, 2.01], [-h + 0.1, H0 - 0.54, 2.01], c);
    for (const x of [-h + 0.2, h - 0.2]) k.tube([x, 0, 1.95], [x, H0 - 0.55, 1.95], 0.03, 0.03, 5, RUST);
  }
  for (let f = 1; f < floors; f++) {
    const y = H1 + (f - 1) * F, balcony = rng.chance(0.35);
    k.quad([-h, y, 0.02], [h, y, 0.02], [h, y + F, 0.02], [-h, y + F, 0.02], wall);
    k.box(0, y - 0.09, 0.05, w, 0.18, 0.22, CONC, 'fbtu', [1, 1]);
    for (const x of w > 4.7 ? [-w * 0.24, w * 0.24] : [0]) {
      const ww = rng.range(1, 1.35), on = rng.chance(0.4), fr = rng.pick(SHUTTER);
      k.box(x, y + 0.95, 0.03, ww, 1.25, 0.05, on ? LIT : GLASS, 'f', [1, 1]);
      for (const q of [-ww / 2, 0, ww / 2]) k.box(x + q, y + 0.92, 0.07, 0.07, 1.3, 0.06, fr, 'lrf', [1, 1]);
      k.box(x, y + 2.24, 0.3, ww + 0.5, 0.08, 0.6, CONC, 'lrftu', [0.8, 1]);
      if (rng.chance(0.3)) k.box(x + ww * 0.2, y + 0.25, 0.28, 0.8, 0.55, 0.32, WHITE, 'lrftu', [0.9, 1]);
    }
    if (balcony) { k.box(0, y - 0.06, 0.6, w * 0.9, 0.14, 1.2, CONC, 'lrftu', [0.7, 1]); for (let x = -w * 0.44; x <= w * 0.45; x += 0.22) k.box(x, y + 0.08, 1.16, 0.03, 0.85, 0.03, RUST, 'lrf', [1, 1]); k.box(0, y + 0.92, 1.16, w * 0.9, 0.05, 0.05, RUST, 'fbt', [1, 1]); }
  }
  // Sides, back, roof and what stands on it.
  for (const x of [-h, h]) { const d = -depth; if (x < 0) k.quad([x, -0.6, d], [x, -0.6, 0], [x, top, 0], [x, top, d], wall, [0.7, 1]); else k.quad([x, -0.6, 0], [x, -0.6, d], [x, top, d], [x, top, 0], wall, [0.7, 1]); }
  k.quad([h, -0.6, -depth], [-h, -0.6, -depth], [-h, top, -depth], [h, top, -depth], wall, [0.7, 1]); k.quad([-h, top, 0], [h, top, 0], [h, top, -depth], [-h, top, -depth], CONC);
  for (const [x, z, a, b] of [[0, 0, w, 0.2], [-h + 0.1, -depth / 2, 0.2, depth], [h - 0.1, -depth / 2, 0.2, depth]] as const) k.box(x, top, z, a, 0.85, b, wall, 'lrfbt', [0.9, 1]);
  if (rng.chance(0.6)) { const x = rng.range(-h + 1, h - 1), z = -depth * rng.range(0.3, 0.8), c = paint(rng.pick(['#2a5da8', '#1d1f22', '#d8d5cc']), { rough: 0.5 }); k.tube([x, top + 0.4, z], [x, top + 1.7, z], 0.62, 0.62, 12, c, [0.8, 1], true); k.box(x, top, z, 1.3, 0.45, 1.3, BRICK[0]!); }
  if (rng.chance(0.4)) for (const x of [-h + 0.2, h - 0.2]) for (const z of [-0.2, -0.45]) k.tube([x, top + 0.8, z], [x + rng.range(-0.06, 0.06), top + 1.9, z], 0.014, 0.014, 3, RUST);
}

function shops(D: Dress, rng: Rng) {
  const c = D.w.course, t = c.t;
  let n = 0;
  for (const [a, b] of runs(t.n, t.ds, (i) => c.zone[i] === 'shops', 6)) for (let s = a + 1; s < b - 5; ) {
    // On a bend the shop fronts are longer or shorter than the road they face.
    const w = rng.range(4.1, 5.5), p0 = D.facing(s, 0, 3.8).elements, p1 = D.facing(s + 2, 0, 3.8).elements, step = (w * 2) / Math.max(0.6, Math.hypot(p1[12]! - p0[12]!, p1[14]! - p0[14]!)), mid = s + step / 2, m = D.facing(mid, 0, 3.6), dp = rng.range(8, 11);
    m.elements[13] = c.height(mid, -c.wallAt(mid, 0), false) + 0.42;
    shop(D, D.kit(mid), mid, m, w, rng.pick([1, 2, 2, 3, 3]), dp, rng, (n++ * 7) % SHOP_COUNT);
    for (const z of [-2, -7]) { const p = D.spot(m, 0, 0, z); D.w.take(p.x, p.z, 4.2); }
    s += step + (rng.chance(0.1) ? rng.range(1.5, 3) : 0.04);
  }
  // Shopkeepers and customers on the plinth, where no car can reach them.
  for (const [a, b] of runs(t.n, t.ds, (i) => c.zone[i] === 'shops', 6)) for (let s = a + 3; s < b - 3; s += rng.range(1.6, 5)) {
    const k = D.kit(s, 'crowd'), m = D.facing(s, 0, rng.range(1, 3));
    m.elements[13] = c.height(s, -c.wallAt(s, 0), false) + 0.42;
    k.m.copy(m).multiply(new THREE.Matrix4().makeRotationY(rng.range(-1.4, 1.4)));
    stander(k, rng);
  }
}

const CLOTH = ['#e9e6dc', '#cfd8d6', '#5a8f9c', '#3b6b8f', '#6b5136', '#b39a6b', '#8a3b2a', '#4b4f58', '#c9a43c', '#7fb0b8', '#efe9d8', '#2e3a33'].map((h) => paint(h, { rough: 0.95 }));
const SKIN = ['#9b6a48', '#86583a', '#a97a56', '#754a30'].map((h) => paint(h, { rough: 0.75 })), HAIR = paint('#17130f', { rough: 0.8 });

/** Somebody on their feet in shalwar kameez. */
function stander(k: Kit, rng: Rng, vest = false) {
  const p = rng.pick(CLOTH), s = rng.pick(SKIN), h = rng.range(0.94, 1.05), w = 0.23, d = 0.13, q = (y: number) => y * h;
  for (const x of [-0.1, 0.1]) { k.box(x, 0, 0, 0.1, 0.1, 0.25, DARK, 'lrft'); k.tube([x, q(0.06), 0], [x * 0.95, q(0.72), 0], 0.085, 0.11, 6, p, [0.7, 0.9]); }
  const ring = (y: number, a: number, b: number): [number, number, number][] => [[-a, q(y), b], [a, q(y), b], [a, q(y), -b], [-a, q(y), -b]];
  const A = ring(0.52, w + 0.02, d + 0.03), B = ring(1.02, w - 0.03, d), C = ring(1.42, w, d), T = vest ? paint('#d8e02a', { rough: 0.7, glow: 6 }) : p;
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; k.quad(A[i]!, A[j]!, B[j]!, B[i]!, p, [0.75, 1]); k.quad(B[i]!, B[j]!, C[j]!, C[i]!, T); }
  k.quad(C[0]!, C[1]!, C[2]!, C[3]!, T);
  for (const x of [-1, 1]) { const out = rng.range(0.03, 0.12), f = rng.range(-0.05, 0.22); k.tube([x * (w + 0.02), q(1.38), 0], [x * (w + out), q(1.08), f * 0.4], 0.055, 0.05, 5, T); k.tube([x * (w + out), q(1.08), f * 0.4], [x * (w + out * 0.7), q(0.84), f], 0.048, 0.042, 5, p); k.tube([x * (w + out * 0.7), q(0.84), f], [x * (w + out * 0.7), q(0.76), f + 0.02], 0.036, 0.03, 5, s, [1, 1], true); }
  k.tube([0, q(1.42), 0], [0, q(1.52), 0.01], 0.055, 0.055, 6, s);
  k.tube([0, q(1.49), 0.015], [0, q(1.62), 0.015], 0.075, 0.1, 8, s); k.tube([0, q(1.62), 0.015], [0, q(1.72), 0], 0.1, 0.07, 8, rng.chance(0.25) ? WHITE : HAIR, [1, 1], true);
}

/** Bodywork from a side profile: [z, y, half width] points from the front bumper over the roof to the back. */
function shell(k: Kit, prof: [number, number, number][], floor: number, p: Paint, glass: [number, number][] = [], g: Paint = GLASS) {
  for (let i = 0; i < prof.length - 1; i++) {
    const [z0, y0, w0] = prof[i]!, [z1, y1, w1] = prof[i + 1]!, gl = glass.some(([a]) => a === i);
    k.quad([-w0, y0, z0], [w0, y0, z0], [w1, y1, z1], [-w1, y1, z1], p);
    if (gl) { const e = 0.012, a = 0.1, l = (u: number, s: number): [number, number, number] => [s * (w0 + (w1 - w0) * u) * 0.9, y0 + (y1 - y0) * u + e, z0 + (z1 - z0) * u + e * Math.sign(z0 + z1)]; k.quad(l(a, -1), l(a, 1), l(1 - a, 1), l(1 - a, -1), g); }
    for (const s of [-1, 1]) {
      const W0 = w0 * s, W1 = w1 * s, F = Math.max(w0, w1) * s, a: [number, number, number] = [F, floor, z0], b: [number, number, number] = [F, floor, z1], c: [number, number, number] = [W1, y1, z1], d: [number, number, number] = [W0, y0, z0];
      if (s > 0) k.quad(a, b, c, d, p, [0.6, 1]); else k.quad(b, a, d, c, p, [0.6, 1]);
    }
  }
}
function wheels(k: Kit, zs: number[], w: number, r: number, tw = 0.18) {
  for (const z of zs) for (const s of [-1, 1]) { k.tube([s * (w - tw), r, z], [s * (w + 0.015), r, z], r, r, 14, DARK, [1, 1], true); k.tube([s * (w - 0.02), r, z], [s * (w + 0.03), r, z], r * 0.58, r * 0.52, 10, STEEL, [1, 1], true); }
}
const CARPAINT = ['#e8e8e6', '#e8e8e6', '#b9bdc0', '#8f9497', '#2a2d31', '#3a4a5c', '#8a1f1c', '#c8b48a'].map((h) => paint(h, { rough: 0.22, metal: 0.25 }));

/** Parked traffic, nose towards +z: small hatchback, saloon or pickup. */
function parked(k: Kit, rng: Rng) {
  const p = rng.pick(CARPAINT), kind = rng.next(), red = paint('#8c1512', { rough: 0.2, glow: 3 }), lens = paint('#dfe6ea', { rough: 0.08 });
  if (kind < 0.5) {
    const w = 0.74;
    shell(k, [[1.68, 0.42, 0.66], [1.66, 0.72, 0.7], [0.95, 0.94, 0.72], [0.35, 1.42, 0.6], [-1.25, 1.44, 0.59], [-1.6, 1, 0.7], [-1.68, 0.4, 0.68]], 0.24, p, [[2, 0], [4, 0]]);
    sides(k, w * 0.915, 0.98, 1.34, 0.62, -1.3); wheels(k, [1.12, -1.16], w, 0.28);
    for (const s of [-1, 1]) { k.box(s * 0.54, 0.62, 1.665, 0.26, 0.16, 0.04, lens, 'ft', [1, 1]); k.box(s * 0.62, 0.66, -1.665, 0.13, 0.3, 0.04, red, 'bt', [1, 1]); }
  } else if (kind < 0.85) {
    const w = 0.87;
    shell(k, [[2.24, 0.4, 0.78], [2.2, 0.68, 0.82], [1.05, 0.92, 0.85], [0.35, 1.4, 0.64], [-0.95, 1.42, 0.63], [-1.6, 1.02, 0.83], [-2.22, 0.98, 0.8], [-2.28, 0.4, 0.78]], 0.24, p, [[2, 0], [4, 0]]);
    sides(k, w * 0.915, 0.98, 1.32, 0.6, -1.3); wheels(k, [1.38, -1.34], w, 0.31);
    for (const s of [-1, 1]) { k.box(s * 0.62, 0.6, 2.21, 0.34, 0.15, 0.05, lens, 'ft', [1, 1]); k.box(s * 0.64, 0.74, -2.25, 0.3, 0.16, 0.05, red, 'bt', [1, 1]); }
  } else {
    const w = 0.84, q = paint(rng.pick(['#e6e4dc', '#7a1f26', '#2c4d7a']), { rough: 0.35, metal: 0.1 });
    shell(k, [[2.35, 0.45, 0.78], [2.32, 0.92, 0.8], [1.35, 1.02, 0.82], [0.85, 1.6, 0.68], [-0.25, 1.62, 0.68], [-0.42, 1, 0.8]], 0.34, q, [[2, 0], [4, 0]]);
    k.box(0, 0.62, -1.4, w * 2 - 0.06, 0.08, 1.95, q, 'lrbtu'); for (const s of [-1, 1]) k.box(s * (w - 0.06), 0.62, -1.4, 0.06, 0.5, 1.95, q, 'lrt', [0.8, 1]); k.box(0, 0.62, -2.36, w * 2 - 0.06, 0.5, 0.06, q, 'fbt', [0.8, 1]);
    sides(k, w * 0.93, 1.06, 1.5, 1.02, -0.2); wheels(k, [1.55, -1.5], w, 0.34, 0.22);
    for (const s of [-1, 1]) k.box(s * 0.6, 0.66, 2.335, 0.3, 0.2, 0.04, lens, 'ft', [1, 1]);
  }
}
/** Dark side windows with a pillar in the middle. */
function sides(k: Kit, w: number, y0: number, y1: number, z0: number, z1: number) {
  for (const s of [-1, 1]) for (const [a, b] of [[z0, (z0 + z1) / 2 + 0.05], [(z0 + z1) / 2 - 0.05, z1]] as const) {
    const lean = 0.11, A: [number, number, number] = [s * (w + 0.012), y0, a], B: [number, number, number] = [s * (w + 0.012), y0, b], C: [number, number, number] = [s * (w - lean + 0.012), y1, b + (b === z1 ? 0.12 : 0)], E: [number, number, number] = [s * (w - lean + 0.012), y1, a - (a === z0 ? 0.32 : 0)];
    if (s > 0) k.quad(A, B, C, E, GLASS); else k.quad(B, A, E, C, GLASS);
  }
}

/** Three-wheeled taxi: yellow or green below, black hood above. */
function rickshaw(k: Kit, rng: Rng) {
  const body = paint(rng.pick(['#e3b21c', '#e3b21c', '#1f7a5a', '#2a8f8a']), { rough: 0.4 }), hood = paint(rng.pick(['#17181a', '#17181a', '#5b2a1c']), { rough: 0.8 });
  shell(k, [[1.32, 0.35, 0.22], [1.3, 0.75, 0.3], [1.08, 0.98, 0.46], [0.86, 1.02, 0.52]], 0.3, body);
  k.quad([-0.46, 1, 1.05], [0.46, 1, 1.05], [0.5, 1.58, 0.72], [-0.5, 1.58, 0.72], GLASS);
  for (const s of [-1, 1]) k.tube([s * 0.5, 0.98, 1.06], [s * 0.54, 1.62, 0.7], 0.03, 0.03, 5, body);
  k.box(0, 0.3, 0.2, 1.16, 0.12, 1.4, body, 'lrfbtu'); k.box(0, 0.34, -0.75, 1.3, 0.62, 1.05, body, 'lrfbt');
  k.box(0, 0.62, -0.1, 1.1, 0.14, 0.42, DARK); k.box(0, 0.76, -0.3, 1.1, 0.5, 0.12, DARK);
  shell(k, [[0.76, 1.56, 0.56], [0.7, 1.72, 0.58], [-0.9, 1.74, 0.6], [-1.26, 1.5, 0.62], [-1.3, 0.95, 0.63]], 1.5, hood);
  for (const s of [-1, 1]) { k.box(s * 0.62, 0.96, -0.85, 0.03, 0.62, 0.85, hood, 'lr'); k.box(s * 0.52, 0.55, -1.29, 0.16, 0.12, 0.03, paint('#a01814', { rough: 0.2, glow: 4 }), 'b', [1, 1]); }
  k.box(0, 1.05, -1.32, 0.8, 0.36, 0.02, paint('#2aa198', { rough: 0.3 }), 'b', [1, 1]);
  k.tube([-0.05, 0.22, 1.12], [0.05, 0.22, 1.12], 0.22, 0.22, 12, DARK, [1, 1], true); wheels(k, [-0.78], 0.62, 0.22, 0.12);
  k.tube([0, 0.72, 1.3], [0, 0.72, 1.37], 0.09, 0.1, 9, paint('#e4e8ea', { rough: 0.1 }), [1, 1], true);
}

/** Draws the trees, poles and parked traffic that the physics knows about. */
function posts(D: Dress, P: Plants, rng: Rng) {
  const c = D.w.course, t = c.t;
  let last: { x: number; y: number; z: number; s: number } | null = null;
  for (const p of c.posts) {
    if (!p.draw) continue;
    const k = D.kit(p.s), h = t.heading(p.s);
    k.m.makeRotationY(h + Math.PI).setPosition(p.x, p.y, p.z);
    if (p.kind === Solid.OldTree) {
      const r = p.r * rng.range(0.85, 1), H = rng.range(3.4, 5.2), a = rng.range(-0.5, 0.5), b = rng.range(-0.5, 0.5), wash = rng.chance(0.7);
      k.tube([0, -0.5, 0], [a * 0.1, 0.35, b * 0.1], r * 1.5, r * 1.02, 11, wash ? WHITEWASH : BARK, [0.6, 0.85]);
      k.tube([a * 0.1, 0.35, b * 0.1], [a * 0.3, 1.45, b * 0.3], r * 1.02, r * 0.92, 11, wash ? WHITEWASH : BARK, [0.85, 1]);
      k.tube([a * 0.3, 1.45, b * 0.3], [a, H, b], r * 0.92, r * 0.72, 11, BARK);
      for (let i = 0, n = 5; i < n; i++) { const q = (i / n) * 6.28 + a, l = rng.range(1.5, 2.6); k.tube([a, H - 0.3, b], [a + Math.cos(q) * l, H + rng.range(1.4, 2.6), b + Math.sin(q) * l], r * 0.42, r * 0.16, 7, BARK); }
      // Several crowns merged into one tall, dense canopy. The sprite's own trunk is left out.
      const S = rng.range(1.7, 2.35), turn = rng.next() * 6.28;
      for (let i = 0; i < 6; i++) {
        const q = turn + i * 2.1, o = i < 3 ? 1.9 : i < 5 ? 1 : 0, v = S * (i < 3 ? 0.82 : 0.92), lift = i < 3 ? -0.4 : i < 5 ? 1.7 : 3;
        P.add(Plant.Oak, p.x + a + Math.cos(q) * o, p.y + H - 4.57 * v * 0.42 + lift, p.z + b + Math.sin(q) * o, v, rng, { wide: rng.range(1, 1.2), shade: i < 3 ? 0.5 : 0.8, crown: true });
      }
      D.w.take(p.x, p.z, 2);
    } else if (p.kind === Solid.Pole) {
      const H = 9.2, yaw = k.m;
      k.tube([0, -0.4, 0], [0, H, 0], p.r, p.r * 0.6, 8, POLE, [0.7, 1]);
      for (const y of [H - 0.35, H - 1.3]) { k.box(0, y, 0, 1.9, 0.09, 0.09, RUST, 'lrfbtu', [1, 1]); for (const x of [-0.85, 0, 0.85]) k.tube([x, y + 0.09, 0], [x, y + 0.27, 0], 0.05, 0.035, 5, WHITE); }
      if (rng.chance(0.35)) k.box(0.05, H - 3.4, -0.45, 0.75, 0.95, 0.6, paint('#7f8b8e', { rough: 0.6, metal: 0.4 }), 'lrfbtu');
      void yaw;
      const top = { x: p.x, y: p.y + H - 0.1, z: p.z, s: p.s };
      if (last && Math.hypot(last.x - top.x, last.z - top.z) < 62) {
        k.m.identity();
        const rx = -Math.cos(h), rz = Math.sin(h), n = 6, span = Math.hypot(last.x - top.x, last.z - top.z);
        for (const [o, dy] of [[-0.85, 0], [0, 0], [0.85, 0], [-0.85, -0.95], [0.85, -0.95]] as const) for (let i = 0; i < n; i++) {
          const f = (u: number): [number, number, number] => [last!.x + (top.x - last!.x) * u + rx * o, last!.y + (top.y - last!.y) * u + dy - Math.sin(u * Math.PI) * span * 0.022, last!.z + (top.z - last!.z) * u + rz * o];
          k.tube(f(i / n), f((i + 1) / n), 0.013, 0.013, 3, WIRE);
        }
      }
      last = top;
    } else if (p.kind === Solid.Car) { if (rng.chance(0.5)) k.m.multiply(new THREE.Matrix4().makeRotationY(Math.PI)); parked(k, rng); }
    else if (p.kind === Solid.Rickshaw) { if (rng.chance(0.4)) k.m.multiply(new THREE.Matrix4().makeRotationY(Math.PI)); rickshaw(k, rng); }
  }
}

const HOUSE = [
  { style: 0, layer: Layer.Pavers, tint: '#947463', floor: 3.2 }, { style: 0, layer: Layer.Pavers, tint: '#836656', floor: 3.1 }, { style: 0, layer: Layer.Concrete, tint: '#ddd3bd', floor: 3.3 },
  { style: 0, layer: Layer.Concrete, tint: '#e9e6dc', floor: 3.3 }, { style: 0, layer: Layer.Concrete, tint: '#c9b796', floor: 3.2 }, { style: 0, layer: Layer.Slab, tint: '#b5aea0', floor: 3.2 },
];

/** Colony houses behind the walls, packed streets behind the shops, and the town out to the horizon. */
function houses(D: Dress, B: Blocks, rng: Rng) {
  const { land, course: c } = D.w, t = c.t, V = vista(D), vl = Math.hypot(V.p.x - V.x, V.p.z - V.z), vx = (V.p.x - V.x) / vl, vz = (V.p.z - V.z) / vl;
  // The facade shader keeps shop windows for the first 4.7 m, so houses start above that.
  const place = (x: number, z: number, yaw: number, w: number, d: number, n: number, skin: (typeof HOUSE)[number], shed = true) => {
    const y = land.height(x, z) - 4.5, m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z), top = 4.7 + n * skin.floor;
    B.mass(m, 0, 0, w, d, 3.5, top, skin, rng.next());
    if (shed && rng.chance(0.55)) B.mass(m, w * rng.range(-0.25, 0.25), -d * 0.2, w * 0.38, d * 0.4, top, top + 2.6, skin, rng.next());
  };
  const clear = (x: number, z: number, r: number, road: number) => !D.w.blocked(x, z, r) && land.outside(x, z) > road + r;
  for (let s = 4; s < t.length; s += 5) {
    const i = Math.floor(s / t.ds) % t.n;
    if (c.zone[i] !== 'wall') continue;
    for (const off of [rng.range(9, 13), rng.range(29, 36)]) {
      const w = rng.range(10, 15), d = rng.range(9, 13), m = D.facing(s, 0, off + d / 2 + 1), x = m.elements[12]!, z = m.elements[14]!, r = Math.hypot(w, d) / 2;
      if (!clear(x, z, r * 0.86, 0)) continue;
      place(x, z, Math.atan2(m.elements[8]!, m.elements[10]!), w, d, rng.pick([1, 2, 2, 3]), rng.pick(HOUSE.slice(2)));
      D.w.take(x, z, r + 1.2);
    }
  }
  // Dense quarter to the south-west, thinning into scattered blocks further off.
  for (let z = -640; z < 1150; z += 15) for (let x = -900; x < 1250; x += 15) {
    const px = x + rng.range(-2, 2), pz = z + rng.range(-2, 2), d = land.distance(px, pz);
    if (d > 760 || d < 26) continue;
    // Leave the flyover in sight of the road.
    const along = (px - V.x) * vx + (pz - V.z) * vz, aside = Math.abs((px - V.x) * vz - (pz - V.z) * vx);
    if (along > 0 && along < vl + 10 && aside < 14 + along * 0.13) continue;
    // Everything north-east of the road is open ground.
    const q = t.query(px, pz, land.hint(px, pz)), out = t.tz[q.i]! > 0 && q.d < 0, side = c.zone[q.i] === 'loop' ? pz - px * 0.82 < -90 : out || (q.d > 0 && t.tz[q.i]! < 0);
    const want = side ? 0.32 * smooth(420, 620, d) : px > 180 ? 0.86 - 0.5 * smooth(260, 700, d) : 0.42 - 0.15 * smooth(260, 700, d);
    if (rng.next() > want || noise2(px / 90, pz / 90, 19) < 0.3) continue;
    const w = rng.range(8, 13), dd = rng.range(8, 13), r = Math.hypot(w, dd) / 2;
    if (!clear(px, pz, r * 0.8, 3)) continue;
    place(px, pz, 0.68 + rng.int(0, 2) * 1.5708, w, dd, rng.pick([1, 1, 2, 2, 3, 4]), rng.pick(HOUSE), d < 200);
    D.w.take(px, pz, r * 0.78);
  }
  // The white apartment tower that closes the view down the road.
  const tower = { style: 0, layer: Layer.Concrete, tint: '#f1efe8', floor: 3.3 };
  for (const [x, z, w, d, n] of [[668, 668, 30, 20, 11], [696, 652, 16, 18, 13], [640, 690, 14, 16, 9]] as const) { const m = new THREE.Matrix4().makeRotationY(0.68).setPosition(x, land.height(x, z) - 4.5, z); B.mass(m, 0, 0, w, d, 3.5, 4.7 + n * 3.3, tower, 0.3 + n * 0.01); D.w.take(x, z, 20); }
  mosque(D, 250, 372, 0.68 + Math.PI, 1);
  mosque(D, -330, 60, 0.6, 0.8);
}

/** Small neighbourhood mosque with a green dome and two minarets. */
function mosque(D: Dress, x: number, z: number, yaw: number, k0: number) {
  const { land } = D.w, k = D.kit(D.w.course.t.query(x, z).s), white = paint('#eceae0', { layer: Layer.Concrete, rough: 0.85, k: 0.3 }), g = paint('#1d7a4a', { rough: 0.35 }), gold = paint('#d8a935', { rough: 0.25, metal: 0.8 });
  k.m.makeRotationY(yaw).scale(new THREE.Vector3(k0, k0, k0)).setPosition(x, land.height(x, z), z);
  k.box(0, -1, 0, 18, 7.6, 14, white); k.box(0, 6.6, 0, 18.6, 0.5, 14.6, white, 'lrfbtu'); k.tube([0, 7, 0], [0, 9, 0], 4, 4, 20, white);
  let r0 = 4.1, y0 = 9;
  for (let i = 1; i <= 7; i++) { const a = (i / 7) * 1.5, r = 4.1 * Math.cos(a) * (1 + 0.12 * Math.sin(a * 2)), y = 9 + 5 * Math.sin(a); k.tube([0, y0, 0], [0, y, 0], r0, Math.max(r, 0.12), 20, g); r0 = Math.max(r, 0.12); y0 = y; }
  k.tube([0, 14, 0], [0, 15.6, 0], 0.12, 0.03, 6, gold);
  for (const s of [-1, 1]) {
    const X = s * 8.6, Z = 6.6;
    k.tube([X, -1, Z], [X, 15, Z], 1, 0.8, 12, white); k.tube([X, 11.2, Z], [X, 11.8, Z], 1.5, 1.5, 12, white, [0.8, 1], true); k.tube([X, 15, Z], [X, 15.5, Z], 1.3, 1.3, 12, white, [0.8, 1], true); k.tube([X, 15.5, Z], [X, 17.4, Z], 0.55, 0.55, 10, white); k.tube([X, 17.4, Z], [X, 19.6, Z], 0.85, 0.04, 10, g);
    k.box(X, 10.4, Z + 1, 0.4, 0.14, 0.4, paint('#3dff8a', { glow: 60 }), 'lrfbtu', [1, 1]);
  }
  for (const u of [-6, -3, 0, 3, 6]) { k.box(u, 0, 7.02, 1.7, 3.6, 0.06, u ? GLASS : DARK, 'f', [1, 1]); k.tube([u, 3.6, 7], [u, 3.6, 7.06], 0.85, 0.85, 14, u ? GLASS : DARK, [1, 1], true); k.box(u, 5, 7.04, 1.9, 0.25, 0.1, g, 'lrftu', [1, 1]); }
  const p = D.spot(k.m, 0, 5, 10);
  D.lamp({ x: p.x, y: p.y, z: p.z, r: 24, c: [40, 44, 34], on: 'night' });
  D.w.take(x, z, 15 * k0);
}

/** Leftovers of the building work: paver stacks, sand and gravel heaps, and the crew. */
function works(D: Dress, P: Plants, rng: Rng) {
  const c = D.w.course, t = c.t, grey = paint('#8f8f8a', { layer: Layer.Pavers, rough: 0.92, k: 1.4 }), strap = paint('#1f7a4d', { rough: 0.5 });
  const at2 = (s: number, off: number) => { const m = D.facing(s, 0, off); return m; };
  for (const [a, b] of runs(t.n, t.ds, (i) => c.zone[i] === 'open', 40)) for (let s = a + 20; s < b - 20; s += rng.range(24, 58)) {
    if (s < 160 || s > t.length - 150) continue;
    const kind = rng.next(), k = D.kit(s);
    if (kind < 0.4) for (let i = 0, n = rng.int(2, 7); i < n; i++) {
      k.m.copy(at2(s + (i % 4) * 1.5, 3.8 + Math.floor(i / 4) * 1.4)).multiply(new THREE.Matrix4().makeRotationY(rng.range(-0.12, 0.12)));
      const h = rng.pick([0.9, 1.1, 1.1]); k.box(0, -0.2, 0, 1.15, h + 0.2, 1.05, grey); for (const x of [-0.3, 0.3]) k.box(x, -0.1, 0, 0.05, h + 0.12, 1.07, strap, 'fbt', [1, 1]);
    } else if (kind < 0.72) {
      const n = 14, R = rng.range(1.6, 3), H = R * 0.55, p = rng.chance(0.7) ? HEAP : GRAVEL; k.m.copy(at2(s, 4.4 + R));
      let q0 = R, y0 = -0.2;
      for (const [u, v] of [[0.72, 0.4], [0.42, 0.75], [0.12, 0.97], [0.01, 1]] as const) { k.tube([0, y0, 0], [rng.range(-0.1, 0.1), H * v, 0], q0, R * u, n, p); q0 = R * u; y0 = H * v; }
    } else P.add(Plant.BushA, ...(() => { const m = at2(s, 5), e = m.elements; return [e[12]!, e[13]! - 0.1, e[14]!] as [number, number, number]; })(), rng.range(0.6, 1.1), rng, { wide: 1.3, shade: 0.8 });
    if (rng.chance(0.55)) for (let i = 0, n = rng.int(1, 4); i < n; i++) { const q = D.kit(s, 'crowd'); q.m.copy(at2(s + rng.range(-5, 5), rng.range(3.4, 5.6))).multiply(new THREE.Matrix4().makeRotationY(rng.range(-3, 3))); stander(q, rng, rng.chance(0.35)); }
  }
}

/** Still water with green scum, sunk into the open ground. */
function pond(D: Dress, P: Plants, rng: Rng) {
  const [cx, cz, rx, rz] = POND, g = new GeoBuilder(), n = 60, { land } = D.w;
  g.vert(cx, 1.25, cz, 0, 1, 0, 0, 0);
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2; g.vert(cx + Math.cos(a) * rx * 1.12, 1.25, cz + Math.sin(a) * rz * 1.12, 0, 1, 0, 0, 0); if (i) g.idx.push(0, i + 1, i); }
  const m = D.w.own(patch(new THREE.MeshStandardMaterial({ color: 0x2c3528, roughness: 0.07 }), {
    key: 'pond',
    fPars: 'float gScum;',
    fColor: `{
	vec4 a = texture2D( uNoise, vWPos.xz * 0.004 ), b = texture2D( uNoise, vWPos.xz * 0.05 );
	gScum = smoothstep( 0.5, 0.62, a.g * 0.7 + b.r * 0.3 );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.12, 0.2, 0.035 ) * ( 0.7 + 0.6 * b.b ), gScum );
}`,
    fSurface: 'roughnessFactor = mix( 0.06, 0.85, gScum );',
    fNormal: '{ vec2 q = ( texture2D( uNoise, vWPos.xz * 0.06 + uTime * 0.006 ).rg - 0.5 ) * 0.05; normal = normalize( ( viewMatrix * vec4( q.x, 1.0, q.y, 0.0 ) ).xyz ); }',
    snow: 0.8,
  }));
  D.w.add(g.build(), m, { reflect: true, order: 1 });
  for (let i = 0; i < 230; i++) {
    const a = rng.next() * 6.283, r = rng.range(0.9, 1.2), x = cx + Math.cos(a) * rx * r, z = cz + Math.sin(a) * rz * r, y = land.height(x, z);
    if (y < 1 || y > 2.1 || land.outside(x, z) < 3) continue;
    P.add(rng.chance(0.5) ? Plant.BushA : Plant.BushB, x, y - 0.1, z, rng.range(0.5, 1.2), rng, { wide: rng.range(0.8, 1.4), shade: 0.8 });
  }
}
