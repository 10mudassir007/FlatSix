import * as THREE from 'three';
import { FS_PARS, withGlobals } from '../gfx/chunks';
import { G } from '../gfx/globals';
import type { Lamp } from './dress';
import type { World } from './world';

const CELL = 10;

interface Grid { idx: THREE.DataTexture; data: THREE.DataTexture; p: THREE.Vector4 }

/** Sorts lamps into ground cells so each pixel only looks at the few that reach it. */
export class LightGrid {
  private grids: { night: Grid; cyber: Grid };
  readonly halos: { night: THREE.Mesh; cyber: THREE.Mesh };
  private mat: THREE.ShaderMaterial;

  constructor(private w: World, lamps: Lamp[]) {
    this.mat = haloMaterial();
    const night = lamps.filter((l) => l.on !== 'cyber'), cyber = lamps.filter((l) => l.on !== 'night');
    this.grids = { night: this.grid(night), cyber: this.grid(cyber) };
    this.halos = { night: this.halo(night), cyber: this.halo(cyber) };
  }

  private grid(lamps: Lamp[]): Grid {
    const per = 4 * this.w.stage.q.gridTexels, { land } = this.w;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const l of lamps) { x0 = Math.min(x0, l.x - l.r); x1 = Math.max(x1, l.x + l.r); z0 = Math.min(z0, l.z - l.r); z1 = Math.max(z1, l.z + l.r); }
    if (!lamps.length) { x0 = z0 = 0; x1 = z1 = 1; }
    const N = Math.max(1, Math.min(220, Math.ceil(Math.max(x1 - x0, z1 - z0) / CELL))), size = Math.max(x1 - x0, z1 - z0) / N;
    const found: { id: number; k: number }[][] = Array.from({ length: N * N }, () => []);
    lamps.forEach((l, id) => {
      const a0 = Math.max(0, Math.floor((l.x - l.r - x0) / size)), a1 = Math.min(N - 1, Math.floor((l.x + l.r - x0) / size));
      const b0 = Math.max(0, Math.floor((l.z - l.r - z0) / size)), b1 = Math.min(N - 1, Math.floor((l.z + l.r - z0) / size));
      const lum = l.c[0] * 0.3 + l.c[1] * 0.6 + l.c[2] * 0.1;
      for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) {
        const x = x0 + (a + 0.5) * size, z = z0 + (b + 0.5) * size, y = land.distance(x, z) < 60 ? land.height(x, z) : l.y - 6;
        let dx = x - l.x, dy = y - l.y, dz = z - l.z;
        if (l.tube && l.dir) { const h = Math.max(-l.tube, Math.min(l.tube, dx * l.dir[0] + dy * l.dir[1] + dz * l.dir[2])); dx -= l.dir[0] * h; dy -= l.dir[1] * h; dz -= l.dir[2] * h; }
        // Measure to the nearest part of the cell, so a lamp is never cut off at a cell edge.
        const flat = Math.max(0, Math.hypot(dx, dz) - size * 0.72), d2 = flat * flat + dy * dy;
        if (d2 > l.r * l.r) continue;
        let k = (lum * (1 - (d2 / (l.r * l.r)) ** 2) ** 2) / (d2 + 2);
        if (l.cos !== undefined && l.dir && !l.tube) { const len = Math.hypot(dx, dy, dz) || 1, c = (dx * l.dir[0] + dy * l.dir[1] + dz * l.dir[2]) / len; k *= Math.max(0.04, Math.min(1, (c - l.cos + 0.35) / 0.5)); }
        found[b * N + a]!.push({ id, k });
      }
    });
    const idx = new Float32Array(N * 2 * N * 4).fill(-1);
    found.forEach((f, c) => {
      f.sort((a, b) => b.k - a.k);
      for (let i = 0; i < Math.min(per, 8, f.length); i++) idx[(Math.floor(c / N) * N * 2 + (c % N) * 2 + (i >> 2)) * 4 + (i & 3)] = f[i]!.id;
    });
    const rows = Math.max(1, Math.ceil(lamps.length / 256)), data = new Float32Array(768 * rows * 4);
    lamps.forEach((l, i) => {
      const type = l.tube ? 2 : l.cos !== undefined ? 1 : 0, o = ((i >> 8) * 768 + (i & 255) * 3) * 4;
      data.set([l.x, l.y, l.z, l.r, ...l.c, type, ...(l.dir ?? [0, -1, 0]), l.tube ?? l.cos ?? 0], o);
    });
    const tex = (d: Float32Array, w: number, h: number) => { const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
    return { idx: tex(idx, N * 2, N), data: tex(data, 768, rows), p: new THREE.Vector4(x0, z0, 1 / size, N) };
  }

  private halo(lamps: Lamp[]) {
    const l = lamps.filter((q) => q.halo), g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    g.setAttribute('iP', new THREE.InstancedBufferAttribute(new Float32Array(l.flatMap((q) => [q.x, q.y, q.z, q.halo!])), 4));
    g.setAttribute('iC', new THREE.InstancedBufferAttribute(new Float32Array(l.flatMap((q) => { const m = Math.max(...q.c, 1e-3); return q.c.map((v) => v / m); })), 3));
    g.instanceCount = l.length;
    const m = new THREE.Mesh(g, this.mat);
    m.frustumCulled = false; m.renderOrder = 930; m.visible = false; m.matrixAutoUpdate = false;
    this.w.group.add(m);
    return m;
  }

  /** Points every lit material at the lamps for these conditions. */
  use(cyber: boolean, on: boolean) {
    const g = cyber ? this.grids.cyber : this.grids.night;
    G.uGridIdx.value = g.idx; G.uGridLights.value = g.data; G.uGridP.value.copy(g.p);
    this.halos.night.visible = on && !cyber; this.halos.cyber.visible = on && cyber;
  }

  dispose() {
    G.uGridOn.value = 0;
    for (const g of [this.grids.night, this.grids.cyber]) { g.idx.dispose(); g.data.dispose(); }
    this.mat.dispose();
  }
}

/** Soft glow around a lamp, wider when the air is wet. */
function haloMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: withGlobals(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    vertexShader: /* glsl */ `
attribute vec4 iP; attribute vec3 iC;
uniform vec4 uWx; uniform float uGridGain;
varying vec2 vQ; varying vec3 vC; varying vec3 vWPos;
void main() {
	float d = length( iP.xyz - cameraPosition );
	float grow = 1.0 + 0.55 * max( uWx.z, uWx.w ) + d * 0.006;
	// Pulled towards the eye so its own housing does not hide it.
	vec3 c = iP.xyz + normalize( cameraPosition - iP.xyz ) * min( 0.7, d * 0.3 );
	vec4 v = viewMatrix * vec4( c, 1.0 );
	v.xy += position.xy * iP.w * grow;
	gl_Position = projectionMatrix * v;
	vQ = position.xy; vC = iC * uGridGain * smoothstep( 900.0, 300.0, d ) * smoothstep( 1.0, 5.0, d ); vWPos = c;
}`,
    fragmentShader: /* glsl */ `
#include <common>
${FS_PARS.replace('varying vec3 vWPos;', '')}
varying vec2 vQ; varying vec3 vC; varying vec3 vWPos;
void main() {
	float r = length( vQ );
	float g = exp( - r * r * 26.0 ) * 5.0 + exp( - r * 4.6 ) * 0.42;
	g *= smoothstep( 1.0, 0.55, r );
	vec3 fd = vWPos - cameraPosition;
	gl_FragColor = vec4( vC * g * ( 1.0 - 0.8 * fogAmount( fd, length( fd ) ) ), 1.0 );
}`,
  });
}

/** Red start lamps: `uOn` of the five columns are lit. */
export function startLamps(pos: THREE.Vector3[], size: number, facing: THREE.Vector3) {
  const on = { value: 0 }, P: number[] = [], I: number[] = [], U: number[] = [], ix: number[] = [], right = new THREE.Vector3(0, 1, 0).cross(facing).normalize();
  pos.forEach((p, i) => {
    const b = P.length / 3;
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) { const q = p.clone().addScaledVector(right, x * size).addScaledVector(facing, 0.08); P.push(q.x, q.y + y * size, q.z); U.push(x, y); I.push(i >> 1); }
    ix.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('aI', new THREE.Float32BufferAttribute(I, 1)); g.setIndex(ix);
  const m = new THREE.ShaderMaterial({
    uniforms: withGlobals({ uOn: on }), side: THREE.DoubleSide, transparent: true, fog: false,
    vertexShader: 'attribute float aI; varying vec2 vQ; varying float vI; varying vec3 vWPos; void main(){ vQ = uv; vI = aI; vWPos = position; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: /* glsl */ `
#include <common>
${FS_PARS.replace('varying vec3 vWPos;', '')}
varying vec2 vQ; varying float vI; varying vec3 vWPos; uniform float uOn;
void main() {
	float r = length( vQ ), a = 1.0 - smoothstep( 0.92, 1.0, r );
	if ( a < 0.01 ) discard;
	float lit = step( vI + 0.5, uOn );
	vec3 c = mix( vec3( 0.045, 0.006, 0.005 ), vec3( 9.0, 0.32, 0.12 ) * ( 1.0 - 0.45 * r * r ), lit );
	gl_FragColor = vec4( applyFog( c, vWPos ), a );
}`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.matrixAutoUpdate = false;
  return { mesh, on };
}
