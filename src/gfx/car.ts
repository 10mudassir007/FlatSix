import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CAR_SURFACES, GLASS_SURFACES, dentedDepth, digitTexture, ghostMaterials, glassMaterial, paintMaterial, solidMaterial, wheelBlurMaterial } from './carmat';
import { GeoBuilder } from './geo';
import { HeroRig, LAYER_MIRROR, type DashInfo } from './rig';
import { LAYER_SHADOW_ONLY, type Stage } from './stage';
import { sat, smooth } from '../core/math';

export interface CarLook {
  paint: string;
  /** 0 solid, 1 metallic, 2 satin, 3 colour-shift */
  finish: number;
  paint2: string;
  /** 0 none, 1 twin stripes, 2 two-tone, 3 slash, 4 centre stripe, 5 half-tone */
  livery: number;
  number: number;
  rim: string;
  /** 0 yellow, 1 red, 2 blue, 3 green, 4 black */
  caliper: number;
  accent: string;
}

/** Everything the renderer needs to know about one car this frame. */
export class CarPose {
  readonly pos = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  readonly matrix = new THREE.Matrix4();
  readonly prevMatrix = new THREE.Matrix4();
  /** per wheel, FL FR RL RR */
  readonly steer = [0, 0, 0, 0];
  readonly spin = [0, 0, 0, 0];
  readonly travel = [0, 0, 0, 0];
  readonly spinRate = [0, 0, 0, 0];
  head = 0;
  tail = 0;
  brake = 0;
  reverse = 0;
  dirt = 0.1;
  heat = 0;
  visible = true;
  /** dents per zone, see sim/damage.ts */
  readonly dmg = new Float32Array(8);
  /** how far each wheel leans in, radians */
  readonly bent = [0, 0, 0, 0];
  /** 0..1, for ghosts */
  ghost = 0;
  look!: CarLook;

  commit() {
    this.prevMatrix.copy(this.matrix);
    this.matrix.compose(this.pos, this.quat, ONE);
  }
}

const ONE = new THREE.Vector3(1, 1, 1);
export const WHEELS = [
  new THREE.Vector3(0.78, 0.335, 1.33), new THREE.Vector3(-0.78, 0.335, 1.33),
  new THREE.Vector3(0.805, 0.35, -1.12), new THREE.Vector3(-0.805, 0.35, -1.12),
];
export const WHEEL_R = [0.335, 0.335, 0.35, 0.35];
const FRONT_SCALE = new THREE.Vector3(0.13 / 0.155, 0.335 / 0.35, 0.335 / 0.35);

/** Parts of the detailed model that move or carry live content. */
export const RIG_PARTS = [
  'SteeringWheel', 'Hand_L', 'Hand_R', 'Forearm', 'Needle_Speed', 'Needle_RPM', 'Needle_Aux', 'GaugeFaces', 'Screen',
  'MirrorGlass', 'MirrorInGlass', 'Plate', 'Wiper_L', 'Wiper_R', 'Glass_Wind',
] as const;
export type RigPart = (typeof RIG_PARTS)[number];

interface Lod {
  paint: THREE.BufferGeometry;
  solid: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  driver?: THREE.BufferGeometry;
  cabin?: THREE.BufferGeometry;
}
export interface CarAssets {
  lods: Lod[];
  wheels: { spokes: THREE.BufferGeometry; rest: THREE.BufferGeometry; caliperF: THREE.BufferGeometry; caliperR: THREE.BufferGeometry }[];
  blur: THREE.BufferGeometry;
  rig: Record<RigPart, { geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }>;
}

const CABIN = new Set([
  'InnerShell', 'Dash', 'Seat_Driver', 'Seat_Pass', 'DoorCards', 'Console', 'RollCage', 'Floor_In', 'Pedals', 'Shifter', 'Column',
  'BinnacleHood', 'BinnacleSide_L', 'BinnacleSide_R', 'GaugePanel', 'GaugeRings', 'ScreenBezel', 'Visors', 'MirrorIn',
]);

const srgb = new THREE.Color();
function surfaceChannels(mat: string, col: THREE.BufferAttribute | undefined) {
  const s = CAR_SURFACES[mat], gl = GLASS_SURFACES[mat];
  const hex = s ? s[0] : gl ? gl[0] : 0xff00ff;
  srgb.setHex(hex); // linear working colour
  // The shader squares the stored value, so keep more precision in the darks.
  const r = Math.sqrt(srgb.r), g = Math.sqrt(srgb.g), b = Math.sqrt(srgb.b);
  const m = s ? [s[1], s[2], s[3] / 255, s[4] / 255] : [gl ? gl[1] : 0.5, 0, 0, mat === 'RC_TailLens' ? 1 : 0];
  return (i: number, B: GeoBuilder) => {
    B.channel('aCol', 4, true).data.push(r, g, b, col ? col.getX(i) : 1);
    B.channel('aMat', 4, true).data.push(...m);
  };
}

export async function loadCarAssets(): Promise<CarAssets> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const files = await Promise.all([0, 1, 2].map((l) => loader.loadAsync(`car/car_lod${l}.glb`)));
  const lods: Lod[] = [], wheels: CarAssets['wheels'] = [];
  const rigB = new Map<string, { b: GeoBuilder; matrix: THREE.Matrix4 }>();

  files.forEach((f, lod) => {
    f.scene.updateMatrixWorld(true);
    const B: Record<string, GeoBuilder> = {};
    const into = (k: string) => (B[k] ??= new GeoBuilder());
    f.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const holder = m.parent && m.parent !== f.scene && /^RC\d?_/.test(m.parent.name) ? m.parent : m;
      const node = holder.name.replace(/^RC\d?_/, '');
      const mat = (m.material as THREE.Material).name;
      const col = m.geometry.attributes.color as THREE.BufferAttribute | undefined;
      const each = surfaceChannels(mat, col);
      if (lod === 0 && (RIG_PARTS as readonly string[]).includes(node)) {
        let r = rigB.get(node);
        if (!r) rigB.set(node, (r = { b: new GeoBuilder(), matrix: holder.matrixWorld.clone() }));
        r.b.add(m.geometry, null, each);
        // Rivals have no live parts, so they get plain copies a few millimetres further in,
        // where the player's own live ones cover them.
        const plain = node === 'MirrorGlass' ? 'solid' : node === 'Plate' ? 'paint' : node === 'Glass_Wind' ? 'glass' : null;
        if (plain) into(plain).add(m.geometry, new THREE.Matrix4().makeTranslation(0, 0, plain === 'glass' ? 0 : 0.004).multiply(m.matrixWorld), each);
        return;
      }
      let key: string;
      if (node.startsWith('Wheel_')) key = node === 'Wheel_Rim' && mat === 'RC_Alloy' ? 'spokes' : 'wheel';
      else if (node.startsWith('Caliper_')) key = node;
      else if (mat === 'RC_Paint' || node === 'Plate') key = 'paint';
      else if (GLASS_SURFACES[mat]) key = 'glass';
      else if (lod === 0 && node.startsWith('Driver')) key = 'driver';
      else if (lod === 0 && CABIN.has(node)) key = 'cabin';
      else key = 'solid';
      into(key).add(m.geometry, m.matrixWorld, each);
    });
    lods.push({
      paint: B.paint!.build({ uv: false }), solid: B.solid!.build({ uv: false }), glass: B.glass!.build({ uv: false }),
      driver: B.driver?.build({ uv: false }), cabin: B.cabin?.build({ uv: false }),
    });
    if (lod < 2)
      wheels.push({ spokes: B.spokes!.build(), rest: B.wheel!.build(), caliperF: B.Caliper_F!.build(), caliperR: B.Caliper_R!.build() });
  });
  wheels.push(simpleWheel());
  const rig = {} as CarAssets['rig'];
  for (const n of RIG_PARTS) {
    const r = rigB.get(n);
    if (!r) throw new Error(`car model is missing ${n}`);
    rig[n] = { geo: r.b.build(), matrix: r.matrix };
  }
  return { lods, wheels, blur: blurDisc(wheels[0]!.spokes), rig };
}

/** A few dozen triangles for wheels more than a stone's throw away. */
function simpleWheel(): CarAssets['wheels'][number] {
  const tyre = new GeoBuilder(), rim = new GeoBuilder();
  const S = 16, W = 0.155;
  const prof: [number, number, number, number][] = [[-W, 0.27, -1, 0], [-W, 0.335, -0.8, 0.6], [-W * 0.75, 0.35, 0, 1], [W * 0.75, 0.35, 0, 1], [W, 0.335, 0.8, 0.6], [W * 0.95, 0.27, 1, 0]];
  const eachT = surfaceChannels('RC_Rubber', undefined), eachR = surfaceChannels('RC_Alloy', undefined);
  prof.forEach(([x, r, nx, nr]) => {
    for (let i = 0; i <= S; i++) {
      const a = (i / S) * Math.PI * 2;
      tyre.vert(x, Math.cos(a) * r, Math.sin(a) * r, nx, Math.cos(a) * nr, Math.sin(a) * nr, i / S, 0.1);
      eachT(0, tyre);
    }
  });
  for (let p = 0; p < prof.length - 1; p++)
    for (let i = 0; i < S; i++) {
      const a = p * (S + 1) + i, b = a + S + 1;
      tyre.idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  // Five paddle spokes set slightly inboard.
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const c = (da: number, r: number, x: number) => { const v = rim.vert(x, Math.cos(a + da) * r, Math.sin(a + da) * r, 1, 0, 0); eachR(0, rim); return v; };
    const v0 = c(-0.5, 0.05, W * 0.6), v1 = c(0.5, 0.05, W * 0.6), v2 = c(0.2, 0.275, W * 0.8), v3 = c(-0.2, 0.275, W * 0.8);
    rim.idx.push(v0, v1, v2, v0, v2, v3);
  }
  const none = new THREE.BufferGeometry();
  return { spokes: rim.build(), rest: tyre.build(), caliperF: none, caliperR: none };
}

/** Averages the spokes around the axle into a translucent dish, for fast wheels. */
function blurDisc(g: THREE.BufferGeometry) {
  const NR = 18, NA = 360, R0 = 0.03, R1 = 0.3;
  const hit = new Float32Array(NR * NA).fill(-1);
  const p = g.attributes.position as THREE.BufferAttribute, ix = g.index!;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < ix.count; t += 3) {
    a.fromBufferAttribute(p, ix.getX(t)); b.fromBufferAttribute(p, ix.getX(t + 1)); c.fromBufferAttribute(p, ix.getX(t + 2));
    const n = Math.max(2, Math.ceil(Math.max(a.distanceTo(b), a.distanceTo(c)) / 0.004));
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n - i; j++) {
        const u = i / n, v = j / n, w = 1 - u - v;
        const x = a.x * w + b.x * u + c.x * v, y = a.y * w + b.y * u + c.y * v, z = a.z * w + b.z * u + c.z * v;
        const r = Math.floor(((Math.hypot(y, z) - R0) / (R1 - R0)) * NR);
        if (r < 0 || r >= NR) continue;
        const k = r * NA + (Math.floor(((Math.atan2(z, y) + Math.PI) / (Math.PI * 2)) * NA) % NA);
        if (x > hit[k]!) hit[k] = x;
      }
  }
  const B = new GeoBuilder(), S = 40;
  const cov: number[] = [], dep: number[] = [];
  for (let r = 0; r < NR; r++) {
    let n = 0, s = 0;
    for (let i = 0; i < NA; i++) if (hit[r * NA + i]! > 0) { n++; s += hit[r * NA + i]!; }
    cov.push(n / NA);
    dep.push(n ? s / n : (dep[r - 1] ?? 0.08));
  }
  for (let r = 0; r < NR; r++) {
    const rr = R0 + ((r + 0.5) / NR) * (R1 - R0), slope = ((dep[Math.min(r + 1, NR - 1)]! - dep[Math.max(r - 1, 0)]!) * NR) / (2 * (R1 - R0));
    const l = Math.hypot(1, slope);
    for (let i = 0; i <= S; i++) {
      const t = (i / S) * Math.PI * 2;
      B.vert(dep[r]!, Math.cos(t) * rr, Math.sin(t) * rr, 1 / l, (-slope / l) * Math.cos(t), (-slope / l) * Math.sin(t));
      B.channel('aCov', 1).data.push(cov[r]!);
    }
  }
  for (let r = 0; r < NR - 1; r++)
    for (let i = 0; i < S; i++) {
      const v = r * (S + 1) + i, w = v + S + 1;
      B.idx.push(v, v + 1, w, w, v + 1, w + 1);
    }
  return B.build({ uv: false });
}

interface Slot {
  mesh: THREE.InstancedMesh;
  attr: Record<string, THREE.InstancedBufferAttribute>;
  /** shadow slots: how many of the cars go into the sharp near map and the wide far one */
  near: number;
  far: number;
}

/** Draws every car in the scene from a list of poses, choosing a detail level for each. */
export class CarFleet {
  readonly group = new THREE.Group();
  private body: { paint: Slot; solid: Slot; glass: Slot; driver?: Slot; cabin?: Slot }[] = [];
  private wheel: { spokes: Slot; rest: Slot; calF?: Slot; calR?: Slot }[] = [];
  private blur: Slot;
  private shadow: Slot;
  private shadowFar: Slot;
  private shadowHero: Slot;
  private shadowWheels: Slot;
  private ghosts: Slot[] = [];
  readonly mats: { paint: THREE.Material[]; solid: THREE.MeshStandardMaterial; cabin: THREE.MeshStandardMaterial; glass: THREE.Material };
  readonly digits = digitTexture();
  readonly rig: HeroRig;
  private rigSlots: Partial<Record<RigPart, Slot>> = {};
  /** filled in by the game each frame; drives the dials */
  dash: DashInfo = { rpm: 900, speed: 0, gear: 1, oil: 92, mph: false, time: '0:00.0', last: '–', best: '–', delta: null, note: '' };
  /** 0..1 how hard the wipers should work */
  wipe = 0;
  dt = 1 / 60;
  /** the player's car in cockpit view: no driver, no windscreen glass from outside */
  firstPerson = false;
  hero: CarPose | null = null;
  private tmp = new THREE.Matrix4();
  private tmp2 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private sphere = new THREE.Sphere(new THREE.Vector3(), 2.7);
  private frustum = new THREE.Frustum();
  private col = new THREE.Color();
  private colors = new Map<string, [number, number, number]>();

  constructor(private stage: Stage, private assets: CarAssets, private max: number) {
    const dyn = stage.q.cube.size > 0;
    const paint = [paintMaterial(this.digits, { full: true, dyn }), paintMaterial(this.digits, { full: stage.q.id !== 'low', dyn: false }), paintMaterial(this.digits, { full: false, dyn: false })];
    const solid = solidMaterial({ dyn: false }), body = solidMaterial({ dyn: false, body: true }), D = { iDmgA: 4, iDmgB: 4 }, cabin = solidMaterial({ dyn: false, cabin: true }), wheelM = solidMaterial({ dyn: false, wheel: true }), glass = glassMaterial({ dyn });
    const glassFar = glassMaterial({ dyn: false });
    this.mats = { paint, solid, cabin, glass };
    const caps = [2, max, max];
    assets.lods.forEach((l, i) => {
      const n = caps[i]!;
      this.body.push({
        paint: this.slot(l.paint, paint[i]!, n, { iPaint: 4, iPaint2: 4, iCar: 4, ...D }),
        solid: this.slot(l.solid, body, n, { iLit: 4, iRim: 4, iAcc: 4, ...D }),
        glass: this.slot(l.glass, i === 0 ? glass : glassFar, n, { iLit: 4, ...D }, 20),
        driver: l.driver && this.slot(l.driver, solid, n, { iLit: 4, iRim: 4, iAcc: 4 }),
        cabin: l.cabin && this.slot(l.cabin, cabin, n, { iLit: 4, iRim: 4, iAcc: 4 }),
      });
    });
    assets.wheels.forEach((w, i) => {
      const n = caps[i]! * 4;
      const a = { iLit: 4, iRim: 4, iAcc: 4 };
      this.wheel.push({
        spokes: this.slot(w.spokes, wheelM, n, a), rest: this.slot(w.rest, wheelM, n, a),
        calF: i < 2 ? this.slot(w.caliperF, solid, n, a) : undefined, calR: i < 2 ? this.slot(w.caliperR, solid, n, a) : undefined,
      });
    });
    this.blur = this.slot(assets.blur, wheelBlurMaterial(), max * 4, { iRim: 4, iSpin: 4 }, 10);

    // The hero casts from its own full-detail shell; mismatched shapes leave ragged self-shadows.
    const proxy = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    proxy.shadowSide = THREE.DoubleSide;
    const lean = stage.q.id === 'low' || stage.q.id === 'medium', near = assets.lods[lean ? 1 : 0]!;
    this.shadow = this.slot(mergePlain(lean ? [assets.lods[1]!.paint] : [assets.lods[1]!.paint, assets.lods[1]!.solid]), proxy, max, D);
    this.shadowFar = this.slot(mergePlain([assets.lods[2]!.paint, assets.lods[2]!.solid]), proxy, max, {});
    this.shadowHero = this.slot(mergePlain([near.paint, near.solid]), proxy, 1, D);
    this.shadow.mesh.customDepthMaterial = this.shadowHero.mesh.customDepthMaterial = dentedDepth();
    this.shadowWheels = this.slot(assets.wheels[2]!.rest, proxy, max * 4, {});
    for (const s of [this.shadow, this.shadowFar, this.shadowHero, this.shadowWheels]) {
      s.mesh.castShadow = true;
      s.mesh.layers.set(LAYER_SHADOW_ONLY);
      // Each shadow map only gets the cars it can show.
      let all = 0;
      const first = stage.q.shadow.splits[0]! * 2;
      s.mesh.onBeforeShadow = (_r, _o, _c, sc) => { all = s.mesh.count; s.mesh.count = (sc as THREE.OrthographicCamera).right < first ? s.near : s.far; };
      s.mesh.onAfterShadow = () => { s.mesh.count = all; };
    }
    const a = { iLit: 4, iRim: 4, iAcc: 4 };
    for (const n of RIG_PARTS) {
      if (n === 'GaugeFaces' || n === 'Screen' || n === 'Plate' || n === 'Glass_Wind') continue;
      this.rigSlots[n] = this.slot(assets.rig[n].geo, /Mirror|Wiper/.test(n) ? solid : cabin, n === 'Forearm' ? 2 : 1, a);
    }
    // Ghosts: depth first, so only the outer skin shows, then a pale see-through shell.
    const ghostGeo = mergePlain([assets.lods[1]!.paint, assets.lods[1]!.solid]), gm = ghostMaterials();
    this.ghosts = [this.slot(ghostGeo, gm.depth, 2, {}, 940), this.slot(ghostGeo, gm.shell, 2, { iG: 4 }, 941), this.slot(assets.wheels[2]!.rest, gm.shell, 8, { iG: 4 }, 942)];
    this.rig = new HeroRig(stage, assets);
    // Rivals have to show up in the mirrors; the player's own car must not.
    for (const l of [1, 2]) for (const s of [...Object.values(this.body[l]!), ...Object.values(this.wheel[l]!)]) (s as Slot | undefined)?.mesh.layers.enable(LAYER_MIRROR);
    stage.scene.add(this.group);
  }

  /** Cars are drawn first: whatever they cover then costs nothing. */
  private slot(geo: THREE.BufferGeometry, mat: THREE.Material, n: number, attrs: Record<string, number>, order = -20): Slot {
    const g = new THREE.BufferGeometry();
    g.index = geo.index;
    for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.attributes[k]!);
    g.boundingSphere = geo.boundingSphere;
    const attr: Slot['attr'] = {};
    for (const [k, size] of Object.entries(attrs)) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(k, a);
      attr[k] = a;
    }
    const mesh = new THREE.InstancedMesh(g, mat, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.renderOrder = order;
    this.group.add(mesh);
    return { mesh, attr, near: 0, far: 0 };
  }

  private lin(hex: string) {
    let c = this.colors.get(hex);
    if (!c) {
      this.col.set(hex);
      this.colors.set(hex, (c = [this.col.r, this.col.g, this.col.b]));
    }
    return c;
  }

  private put(s: Slot | undefined, m: THREE.Matrix4, vals: Record<string, ArrayLike<number>>) {
    if (!s) return;
    const i = s.mesh.count++;
    m.toArray(s.mesh.instanceMatrix.array, i * 16);
    for (const k in s.attr) (s.attr[k]!.array as Float32Array).set(vals[k]!, i * 4);
  }

  /** World matrix of wheel `w`, with or without spin. */
  wheelMatrix(p: CarPose, w: number, spin: boolean, out: THREE.Matrix4) {
    const right = w % 2 === 1;
    this.v.copy(WHEELS[w]!);
    this.v.y += p.travel[w]!;
    this.e.set(0, p.steer[w]! + (right ? Math.PI : 0) + (w < 2 ? p.bent[w]! * (right ? 0.4 : -0.4) : 0), p.bent[w]!);
    this.q.setFromEuler(this.e);
    out.compose(this.v, this.q, w < 2 ? FRONT_SCALE : ONE);
    if (spin) out.multiply(this.tmp2.makeRotationX(right ? -p.spin[w]! : p.spin[w]!));
    return out.premultiply(p.matrix);
  }

  update(poses: CarPose[], camera: THREE.PerspectiveCamera) {
    const all = [...this.body.flatMap((b) => [b.paint, b.solid, b.glass, b.driver, b.cabin]), ...this.wheel.flatMap((w) => [w.spokes, w.rest, w.calF, w.calR]), this.blur, this.shadow, this.shadowFar, this.shadowHero, this.shadowWheels, ...this.ghosts, ...Object.values(this.rigSlots)].filter((s): s is Slot => !!s);
    for (const s of all) s.mesh.count = s.near = s.far = 0;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.tmp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const cam = this.v.setFromMatrixPosition(camera.matrixWorld).clone();
    const [near, far] = this.stage.q.lod, shadowFar = this.stage.q.shadow.far + 8, sharp = this.stage.q.shadow.splits[0]! + 14;
    // Nearest first, so the detailed slots go to the cars that need them.
    const order = poses.filter((p) => p.visible).map((p) => ({ p, d: p.pos.distanceTo(cam) })).sort((a, b) => (a.p === this.hero ? -1 : b.p === this.hero ? 1 : a.d - b.d));
    let hi = 0;
    for (const { p, d } of order) {
      const L = p.look;
      if (p.ghost > 0) {
        const g = { iG: [...this.lin(L.paint), p.ghost] };
        for (const s of this.ghosts.slice(0, 2)) this.put(s, p.matrix, g);
        for (let w = 0; w < 4; w++) this.put(this.ghosts[2], this.wheelMatrix(p, w, true, this.tmp), g);
        continue;
      }
      const hurt = { iDmgA: p.dmg.subarray(0, 4), iDmgB: p.dmg.subarray(4, 8) };
      const lit = [p.head, p.tail, p.brake, p.reverse];
      const rim = [...this.lin(L.rim), p.heat], acc = [...this.lin(L.accent), L.caliper];
      if (d < shadowFar && this.shadowWheels.mesh.count < this.max * 4) {
        const s = p === this.hero ? this.shadowHero : d < near * 1.6 ? this.shadow : this.shadowFar;
        this.put(s, p.matrix, hurt);
        if (d < sharp) {
          s.near++;
          for (let w = 0; w < 4; w++) this.put(this.shadowWheels, this.wheelMatrix(p, w, false, this.tmp), {});
          this.shadowWheels.near += 4;
        }
        if (p !== this.hero) s.far++;
      }
      this.sphere.center.copy(p.pos);
      this.sphere.center.y += 0.6;
      const seen = this.frustum.intersectsSphere(this.sphere), mirrored = this.firstPerson && d < 160;
      if (!seen && !mirrored) continue;
      const lod = p === this.hero || (seen && d < near && hi < 1 && this.stage.q.id !== 'low') ? 0 : d < far ? 1 : 2;
      if (lod === 0 && p !== this.hero) hi++;
      const b = this.body[lod]!;
      const fp = p === this.hero && this.firstPerson;
      const vals = {
        iPaint: [...this.lin(L.paint), L.finish], iPaint2: [...this.lin(L.paint2), L.livery], iCar: [L.number, p.dirt, 0, 0],
        iLit: lit, iRim: rim, iAcc: acc, ...hurt,
      };
      this.put(b.paint, p.matrix, vals);
      this.put(b.solid, p.matrix, vals);
      this.put(b.cabin, p.matrix, vals);
      if (p === this.hero) {
        const rv = { iLit: lit, iRim: rim, iAcc: acc };
        this.rig.update(p, fp, this.dash, this.wipe, this.dt, (part, m) => this.put(this.rigSlots[part], m, rv));
      }
      if (!fp) {
        this.put(b.driver, p.matrix, vals);
        this.put(b.glass, p.matrix, vals);
      }
      for (let w = 0; w < 4; w++) {
        const m = this.wheelMatrix(p, w, true, this.tmp);
        const blur = lod === 2 ? 0 : smooth(22, 75, Math.abs(p.spinRate[w]!));
        const wl = this.wheel[lod]!;
        const wv = { iLit: lit, iRim: rim, iAcc: acc };
        this.put(wl.rest, m, wv);
        if (blur < 0.97) this.put(wl.spokes, m, wv);
        if (blur > 0.02) this.put(this.blur, m, { iRim: rim, iSpin: [sat(blur * 1.2), 0, 0, 0] });
        if (wl.calF) this.put(w % 2 ? wl.calF : wl.calR, this.wheelMatrix(p, w, false, this.tmp), wv);
      }
    }
    // A long evening shadow of the player's car reaches the far map; a simple shape will do there.
    if (this.hero && this.shadowHero.mesh.count) { this.put(this.shadowFar, this.hero.matrix, {}); this.shadowFar.far++; }
    for (const s of all) {
      if (!s.mesh.count) { s.mesh.visible = false; continue; }
      s.mesh.visible = true;
      s.mesh.instanceMatrix.needsUpdate = true;
      for (const k in s.attr) s.attr[k]!.needsUpdate = true;
    }
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      const m = o as THREE.InstancedMesh;
      if (m.isInstancedMesh) { m.geometry.dispose(); m.dispose(); (m.material as THREE.Material).dispose(); }
    });
    this.digits.dispose();
    this.rig.dispose();
  }
}

function mergePlain(gs: THREE.BufferGeometry[]) {
  const b = new GeoBuilder();
  for (const g of gs) b.add(g, null);
  return b.build({ uv: false });
}

export const DEFAULT_LOOK: CarLook = { paint: '#c8200c', finish: 1, paint2: '#f2f2ee', livery: 0, number: 0, rim: '#5b5f66', caliper: 0, accent: '#c8380e' };
