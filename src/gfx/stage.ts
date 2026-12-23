import * as THREE from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { installChunks } from './chunks';
import { G } from './globals';
import { makeNoiseTexture } from './noise';
import { Post, type Grade, type MotionBox } from './post';
import type { Quality } from './quality';
import { Sky } from './sky';
import { GameSunShadow } from './sunshadow';
import type { EnvDef } from '../world/environments';
import { DEG } from '../core/math';

/** Objects on this layer cast shadows but never appear on screen. */
export const LAYER_SHADOW_ONLY = 1;
/** Objects the live car reflection may show. */
export const LAYER_REFLECT = 2;

/** Drawing sizes the automatic scaler moves between. */
const STEPS = [0.5, 0.56, 0.63, 0.71, 0.8, 0.9, 1];

/** Owns the WebGL renderer, scene, light, sky and post pipeline. */
export class Stage {
  readonly gl: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(55, 1, 0.25, 5000);
  readonly sun: SunLight;
  readonly sky: Sky;
  readonly post: Post;
  grade: Grade;
  env: EnvDef | null = null;
  boxes: MotionBox[] = [];
  /** 0.5..1 resolution multiplier, moved by the automatic scaler */
  scale = 1;
  autoScale = true;
  private cssW = 1;
  private cssH = 1;
  private cubeRT: THREE.WebGLCubeRenderTarget | null = null;
  private cubeCam: THREE.PerspectiveCamera[] = [];
  private cubeFace = 0;
  private cubeTick = 0;
  cubeCenter = new THREE.Vector3();
  cubeOn = true;
  private timer: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  private queries: WebGLQuery[] = [];
  gpuMs = 0;
  private auto = { sum: 0, n: 0, calm: 0, patience: 3, raised: 99, first: 0, from: 1, limit: 0 };
  frame = 0;

  constructor(canvas: HTMLCanvasElement, readonly q: Quality) {
    installChunks({ cascades: q.shadow.cascades, gridTexels: q.gridTexels });
    const gl = (this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' }));
    gl.toneMapping = THREE.NoToneMapping;
    gl.outputColorSpace = THREE.LinearSRGBColorSpace;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.info.autoReset = false;
    gl.debug.checkShaderErrors = import.meta.env.DEV;
    G.uNoise.value = makeNoiseTexture(q.aniso);
    // A fog object switches the fog code on; the game's own fog replaces its maths.
    this.scene.fog = new THREE.FogExp2(0xffffff, 0.0001);

    this.sun = new SunLight(0xffffff, 1);
    this.sun.castShadow = true;
    const sh = new GameSunShadow(q.shadow.splits, q.shadow.size);
    (this.sun as { shadow: unknown }).shadow = sh;
    sh.camera.layers.enable(LAYER_SHADOW_ONLY);
    sh.bias = -0.00012;
    sh.normalBias = 0.022;
    this.scene.add(this.sun);

    this.sky = new Sky(gl);
    this.scene.add(this.sky.mesh);
    this.sky.mesh.layers.enable(LAYER_REFLECT);
    this.post = new Post(gl, q);
    sh.inverse = this.post.plainInverse;
    this.grade = {
      exposure: 1, lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], saturation: 1, contrast: 1, vignette: 0.3, bloom: 0.04, grain: 0.02, aberration: 0, agx: 0,
    };
    G.uSSR.value.y = q.ssrSteps;

    if (q.cube.size) {
      this.cubeRT = new THREE.WebGLCubeRenderTarget(q.cube.size, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      // Same orientation three's own CubeCamera uses, so reflections need no flips.
      const dirs: [THREE.Vector3, THREE.Vector3][] = [
        [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)], [new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0)],
        [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1)], [new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1)],
        [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)], [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)],
      ];
      for (const [d, up] of dirs) {
        const c = new THREE.PerspectiveCamera(-90, 1, 0.6, 2500);
        c.up.copy(up);
        c.lookAt(d);
        c.layers.set(LAYER_REFLECT);
        this.cubeCam.push(c);
      }
      G.uDynCube.value = this.cubeRT.texture;
    }
    this.timer = gl.getContext().getExtension('EXT_disjoint_timer_query_webgl2');
  }

  resize(w: number, h: number) {
    this.cssW = Math.max(1, w);
    this.cssH = Math.max(1, h);
    const dpr = Math.min(window.devicePixelRatio || 1, this.q.dpr);
    this.gl.setPixelRatio(dpr);
    this.gl.setSize(w, h, false);
    this.camera.aspect = this.cssW / this.cssH;
    this.camera.updateProjectionMatrix();
    this.applyScale();
  }

  private applyScale() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.q.dpr);
    const w = this.cssW * dpr, h = this.cssH * dpr;
    this.post.setSize(w * this.scale, h * this.scale, w, h);
    // Textures are read a little sharper than the drawn size calls for; the rebuilt picture has room for it.
    G.uMip.value = this.q.taa ? Math.log2(this.scale) - 0.4 : 0;
  }

  setScale(s: number) {
    s = Math.min(1, Math.max(0.5, s));
    if (Math.abs(s - this.scale) < 0.01) return;
    this.scale = s;
    this.applyScale();
  }

  /** @param rotation turns to spin the sky, so each track gets good light */
  async setEnvironment(e: EnvDef, rotation: number, groundTint: THREE.Color) {
    const el = e.sunEl * DEG, az = (e.sunU - 0.5 - rotation) * Math.PI * 2;
    const dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
    const g = new THREE.Color(...e.ground).multiply(groundTint);
    await this.sky.apply({ ...e.sky, rotation }, g, this.scene, dir);
    this.env = e;
    G.uSunCol.value.setRGB(...e.sunColor).multiplyScalar(e.sunPower);
    this.sun.position.copy(dir).multiplyScalar(100);
    this.sun.color.setRGB(...e.sunColor);
    this.sun.intensity = e.sunPower;
    this.sun.shadow.intensity = e.shadow;
    this.sun.shadow.radius = e.shadowSoft;
    this.sun.updateMatrixWorld();
    this.scene.environmentIntensity = e.envPower;
    const f = e.fog;
    G.uFogP.value.set(f.density, f.falloff, 0, f.scatter);
    G.uFogQ.value.set(f.max, f.start, f.power, f.bright);
    G.uFogTint.value.setRGB(...f.tint);
    this.sky.uniforms.uHaze!.value = e.haze;
    G.uWx.value.set(e.wet, e.puddles, e.rainfall, e.snow);
    G.uCloud.value.x = e.clouds;
    G.uCloud.value.w = e.wind;
    G.uNight.value = e.night;
    G.uCyber.value = e.id === 'cyber' ? 1 : 0;
    G.uGridOn.value = e.lampGain > 0 ? 1 : 0;
    G.uGridGain.value = e.lampGain;
    G.uSSR.value.x = this.q.ssrSteps ? Math.max(e.wet, e.id === 'night' ? 0.35 : 0) : 0;
    this.grade = structuredClone(e.grade);
    this.post.cut();
    this.cubeTick = 0;
    this.cubeDirty = 6;
  }
  private cubeDirty = 6;

  /** Draws faces of the live reflection cube around `cubeCenter`. */
  private updateCube() {
    if (!this.cubeRT || !this.cubeOn) {
      G.uDynK.value = 0;
      return;
    }
    const n = this.cubeDirty > 0 ? 6 : ++this.cubeTick % this.q.cube.every === 0 ? 1 : 0;
    if (!n) return;
    const sh = this.gl.shadowMap;
    const auto = sh.autoUpdate;
    sh.autoUpdate = false;
    // The cube must not sample itself while it is being drawn.
    G.uDynK.value = 0;
    const ssr = G.uSSR.value.x;
    G.uSSR.value.x = 0;
    for (let i = 0; i < n; i++) {
      const c = this.cubeCam[this.cubeFace]!;
      c.position.copy(this.cubeCenter);
      c.updateMatrixWorld();
      // Mipmaps are rebuilt when the last face of a cycle lands.
      this.cubeRT.texture.generateMipmaps = this.cubeFace === 5 || this.q.cube.every === 1;
      this.gl.setRenderTarget(this.cubeRT, this.cubeFace);
      this.gl.render(this.scene, c);
      this.cubeFace = (this.cubeFace + 1) % 6;
    }
    if (this.cubeDirty > 0) this.cubeDirty = 0;
    sh.autoUpdate = auto;
    G.uSSR.value.x = ssr;
    G.uDynK.value = 1;
  }

  render(dt: number) {
    const gl = this.gl;
    this.frame++;
    gl.info.reset();
    G.uTime.value += dt;
    G.uCloud.value.y += dt * 9 * G.uCloud.value.w;
    G.uCloud.value.z += dt * 5 * G.uCloud.value.w;
    this.camera.updateMatrixWorld();
    const q = this.beginTimer();
    this.updateCube();
    const back = this.post.shift(this.camera);
    gl.setRenderTarget(this.post.main);
    gl.render(this.scene, this.camera);
    back();
    this.post.run(this.camera, this.grade, this.boxes, dt);
    if (q) this.endTimer(q);
  }

  private beginTimer() {
    const t = this.timer;
    if (!t || this.queries.length > 3) return null;
    const g = this.gl.getContext() as WebGL2RenderingContext;
    const q = g.createQuery()!;
    g.beginQuery(t.TIME_ELAPSED_EXT, q);
    return q;
  }
  private endTimer(q: WebGLQuery) {
    const g = this.gl.getContext() as WebGL2RenderingContext, t = this.timer!;
    g.endQuery(t.TIME_ELAPSED_EXT);
    this.queries.push(q);
    const first = this.queries[0]!;
    if (g.getQueryParameter(first, g.QUERY_RESULT_AVAILABLE)) {
      if (!g.getParameter(t.GPU_DISJOINT_EXT)) {
        const ms = g.getQueryParameter(first, g.QUERY_RESULT) / 1e6;
        this.gpuMs = this.gpuMs ? this.gpuMs * 0.9 + ms * 0.1 : ms;
      }
      g.deleteQuery(first);
      this.queries.shift();
    }
  }

  /** Forgets how earlier tries went, for when the view has changed completely. */
  settle() {
    Object.assign(this.auto, { sum: 0, n: 0, calm: 0, patience: 3, raised: 99, first: 0 });
  }

  /** Lowers resolution when frames run long, and tries a sharper picture again once things are calm. */
  adapt(frameMs: number, budget: number) {
    if (!this.autoScale) return;
    const a = this.auto;
    // One long hiccup should not count as a slow machine.
    a.sum += Math.min(frameMs, budget * 3); a.n++;
    a.raised += frameMs / 1000;
    if (a.sum < 700) return;
    const mean = a.sum / a.n, i = STEPS.findIndex((s) => s > this.scale - 0.005);
    a.sum = a.n = 0;
    if (mean < a.limit * 0.9) a.limit = 0;
    budget = Math.max(budget, a.limit);
    // Part of a frame's cost is the same at any size.
    const guess = (ms: number, s: number) => ms * (0.35 + 0.65 * (s / this.scale) ** 2);
    if (mean > budget * 1.1) {
      a.calm = 0;
      if (i <= 0) {
        // The smallest picture was no faster: something else holds frames back, such as a browser saving power.
        if (a.first && mean > a.first * 0.93) { a.limit = mean; a.patience = 15; this.setScale(a.from); }
        a.first = 0;
        return;
      }
      if (!a.first) { a.first = mean; a.from = this.scale; }
      // A raise that has to be taken back makes the next one wait longer.
      if (a.raised < 9) a.patience = Math.min(a.patience * 3, 150);
      let j = i - 1;
      while (j > 0 && guess(mean, STEPS[j]!) > budget) j--;
      this.setScale(STEPS[j]!);
    } else {
      a.first = 0;
      a.calm = mean < budget * 1.04 ? a.calm + 0.7 : 0;
      const up = STEPS[i + 1];
      if (up && a.calm > a.patience && (!this.gpuMs || guess(this.gpuMs, up) < budget * 0.9)) {
        this.setScale(up);
        a.calm = a.raised = 0;
      }
    }
  }

  dispose() {
    this.sky.dispose();
    this.post.dispose();
    this.cubeRT?.dispose();
    this.sun.dispose();
    G.uNoise.value.dispose();
    this.gl.dispose();
  }
}
