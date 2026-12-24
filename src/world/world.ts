import * as THREE from 'three';
import { kerbMaterial, propMaterial, roadMaterial, terrainMaterial } from '../gfx/groundmat';
import { fenceMaterial, makeSigns, signMaterial, type SignAtlas } from '../gfx/signs';
import { facadeMaterial } from '../gfx/facade';
import { barriers } from './barriers';
import { bridges, tunnel } from './bridges';
import { city, megacity } from './city';
import type { EnvDef } from './environments';
import { LightGrid, startLamps } from './lights';
import { neon } from './neon';
import { props } from './props';
import { redwoods, shafts, type Giant } from './redwood';
import { sea } from './sea';
import { sindh } from './sindh';
import { Dress, type Group } from './dress';
import type { LayerSet } from '../gfx/layers';
import { LAYER_REFLECT, type Stage } from '../gfx/stage';
import { Course } from './course';
import { Land } from './land';
import { buildLandMesh } from './landmesh';
import { loadPlants, plantLand, Plants } from './plants';
import type { PlantSheet, SheetId } from '../gfx/plantmat';
import { buildTrackMesh } from './trackmesh';
import { G } from '../gfx/globals';
import { smooth } from '../core/math';
import { CAVE_H } from './course';
import type { TrackDef } from './tracks';

/** Everything you can see of one circuit. */
export class World {
  readonly group = new THREE.Group();
  readonly course: Course;
  readonly land: Land;
  readonly plants: Plants;
  readonly groups: Record<Group, THREE.Group> = { base: new THREE.Group(), cyber: new THREE.Group() };
  private signs: SignAtlas;
  readonly grid: LightGrid;
  /** trees with modelled trunks, which still need their crowns */
  giants: Giant[] = [];
  /** how many of the five red start lights are lit */
  readonly startOn: { value: number };
  /** 0..1 while the camera is in the tunnel */
  shelter = 0;
  private bin: (() => void)[] = [];
  private mats: THREE.Material[] = [];
  /** footprints of buildings and stands, where nothing grows: x, z, radius */
  private taken: [number, number, number][] = [];

  /** Fetches what this circuit needs, then builds it. */
  static async create(stage: Stage, def: TrackDef, layers: LayerSet, holo: THREE.BufferGeometry | null = null) {
    return new World(stage, def, layers, await loadPlants(def.theme, stage.q), holo);
  }

  private constructor(readonly stage: Stage, readonly def: TrackDef, readonly layers: LayerSet, sheets: Map<SheetId, PlantSheet>, holo: THREE.BufferGeometry | null) {
    const course = (this.course = new Course(def)), land = (this.land = new Land(course)), q = stage.q;
    const ground = this.own(terrainMaterial(def.theme, layers, q.id !== 'low'));
    for (const t of buildLandMesh(land, q.id === 'low' ? 0.6 : q.id === 'medium' ? 0.8 : 1)) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(t.pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(t.nor, 3, true));
      g.setAttribute('aMix', new THREE.BufferAttribute(t.mix, 4, true));
      g.setIndex(new THREE.BufferAttribute(t.pos.length / 3 > 65535 ? t.idx : new Uint16Array(t.idx), 1));
      g.computeBoundingSphere();
      this.add(g, ground, { cast: t.near, reflect: true });
    }
    const road = this.own(roadMaterial(layers, def.theme === 'pass' ? { age: 0.3, centre: 3, gridSlots: 8, yellow: [2960, 3830] } : def.theme === 'loch' ? { age: 0.5, centre: 3, gridSlots: 8, yellow: course.cave ? [course.cave.s0 - 8, course.cave.s1 + 8] : undefined } : def.theme === 'redwood' ? { age: 0.55, centre: 2, gridSlots: 8 } : def.theme === 'sindh' ? { age: 0.12, centre: 3, gridSlots: 8 } : def.theme === 'coast' ? { age: 0.8, centre: 2, gridSlots: 8 } : { age: def.theme === 'city' ? 0.45 : 0.15, centre: def.theme === 'city' ? 1 : 0, gridSlots: 8 }, course.t.length, q.ssrSteps > 0));
    const kerb = this.own(def.theme === 'city' || def.theme === 'sindh' ? kerbMaterial(layers, '#c9a013', '#17181a') : def.theme === 'coast' || def.theme === 'loch' ? kerbMaterial(layers, '#e9e9e4', '#1d4f8f') : kerbMaterial(layers, '#b3160f', '#e4e3dd'));
    for (const c of buildTrackMesh(course, land)) {
      this.add(c.road, road, { reflect: true, order: -5 });
      this.add(c.verge, ground, { reflect: true });
      if (c.kerb) this.add(c.kerb, kerb, { order: -6 });
    }
    for (const g of Object.values(this.groups)) this.group.add(g);
    this.signs = makeSigns(def.name, q.aniso, def.theme === 'sindh');
    const D = new Dress(this);
    this.plants = new Plants(this, sheets);
    const prop = this.own(propMaterial(layers)), wall = this.own(facadeMaterial(layers));
    barriers(D);
    bridges(D); tunnel(D);
    const lights = props(D);
    if (def.theme === 'redwood') { this.giants = redwoods(this, prop); shafts(this); }
    if (def.theme === 'city') {
      const c = city(D, this.plants);
      c.B.finish(wall, prop, this.groups.base, this.groups.cyber, true);
      c.far.finish(wall, prop, this.groups.base, this.groups.cyber, false);
      neon(D, c.B, holo);
    } else {
      if (def.theme === 'sindh') {
        const h = sindh(D, this.plants, prop);
        h.finish(wall, prop, this.groups.base, this.groups.cyber, true);
      }
      neon(D, null, holo);
      megacity(D).finish(wall, prop, this.groups.cyber, this.groups.cyber, false);
    }
    if (def.theme === 'coast' || def.theme === 'loch') sea(this);
    const cv = course.cave, i0 = cv ? Math.round((cv.s0 + cv.s1) / 2 / course.t.ds) : 0;
    if (cv) { G.uCaveA.value.set(cv.cx, cv.cz, cv.r, course.t.w[i0]! + 2.2); G.uCaveB.value.set(cv.dx, cv.dz, cv.half, course.t.y[i0]! + CAVE_H + 0.8); }
    else G.uCaveA.value.w = 0;
    D.build(prop, this.own(signMaterial(this.signs)), this.own(fenceMaterial()), this.groups);
    plantLand(this, this.plants);
    this.plants.build();
    this.grid = new LightGrid(this, D.lamps);
    const st = startLamps(lights.pos, lights.size, lights.facing);
    this.own(st.mesh.material as THREE.Material);
    this.group.add(st.mesh);
    this.startOn = st.on;
    stage.scene.add(this.group);
  }

  /** Reserves ground for a structure. */
  take(x: number, z: number, r: number) {
    this.taken.push([x, z, r]);
  }
  blocked(x: number, z: number, r: number) {
    for (const [a, b, c] of this.taken) if ((a - x) ** 2 + (b - z) ** 2 < (c + r) ** 2) return true;
    return false;
  }

  onDispose(f: () => void) {
    this.bin.push(f);
  }

  /** Shows what belongs to these conditions. */
  setEnv(e: EnvDef) {
    this.groups.cyber.visible = e.id === 'cyber';
    this.grid.use(e.id === 'cyber', e.lampGain > 0);
    // Sodium lamps, as bright as the camera's exposure asks for.
    const k = 5.2 / e.grade.exposure, c = e.id === 'cyber' ? [0.9, 0.16, 0.8] : [1, 0.5, 0.15];
    G.uCaveC.value.set(c[0]! * k, c[1]! * k, c[2]! * k, 0);
  }

  /** Call once a frame, before drawing. */
  update(cam: THREE.Vector3) {
    this.plants.update(cam);
    this.shelter = this.land.under(cam.x, cam.z);
    G.uCaveC.value.w = this.shelter;
  }

  own<T extends THREE.Material>(m: T) {
    this.mats.push(m);
    return m;
  }

  /** @param o.order what stands in front is drawn first: cars, buildings, road, then open land and plants */
  add(g: THREE.BufferGeometry, m: THREE.Material, o: { cast?: boolean; reflect?: boolean; order?: number }, into: THREE.Object3D = this.group) {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = !!o.cast;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = o.order ?? 0;
    if (o.reflect) mesh.layers.enable(LAYER_REFLECT);
    into.add(mesh);
    return mesh;
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => { if (!o.userData.shared) (o as THREE.Mesh).geometry?.dispose(); });
    for (const m of this.mats) m.dispose();
    this.signs.tex.dispose();
    this.grid.dispose();
    for (const f of this.bin) f();
  }
}
