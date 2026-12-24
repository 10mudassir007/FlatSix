import * as THREE from 'three';
import { fbm, noise2, Rng, smooth } from '../core/math';
import { FS_PARS, withGlobals } from '../gfx/chunks';
import { Layer } from '../gfx/layers';
import { LAYER_REFLECT } from '../gfx/stage';
import { Solid } from './course';
import { Kit, paint } from './kit';
import { CHUNK } from './trackmesh';
import type { World } from './world';

/** A tree big enough to have a modelled trunk. */
export interface Giant { x: number; y: number; z: number; r: number; h: number; near: boolean }

/** Fluted trunk one metre in radius and one metre tall, flaring into buttress roots. */
function trunk(v: number, tint: string) {
  const k = new Kit(), p = paint(tint, { layer: Layer.OldAsphalt, rough: 0.96 }), N = 11, R = new Rng(40 + v), ph = R.next() * 6.28;
  // Heights and girths: a wide foot, then a long, slow taper.
  const rings: [number, number][] = [[-0.05, 1.62], [0.006, 1.5], [0.03, 1.16], [0.09, 1], [0.35, 0.8], [0.78, 0.42]];
  const flute = (a: number, y: number) => 1 + (0.09 * Math.sin(a * 5 + ph) + 0.06 * Math.sin(a * 3 + ph * 2 + y * 3)) * (1 - 0.6 * smooth(0, 0.4, y)) * (1 + 1.2 * (1 - smooth(0, 0.03, y)));
  rings.forEach(([y, r], j) => {
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2, q = r * flute(a, y), e = 0.05, dr = (r * (flute(a + e, y) - flute(a - e, y))) / (2 * e);
      // Normal of a wavy cylinder.
      const nx = Math.cos(a) * q + Math.sin(a) * dr, nz = Math.sin(a) * q - Math.cos(a) * dr, l = Math.hypot(nx, nz);
      k.raw(Math.cos(a) * q, y, Math.sin(a) * q, nx / l, j < 2 ? 0.25 : 0, nz / l, (i / N) * 3, y * 4.4, p, j < 2 ? 0.55 : j === 2 ? 0.8 : 1);
    }
    if (j) for (let i = 0; i < N; i++) { const b = j * (N + 1) + i, a = b - N - 1; k.g.idx.push(a, b, a + 1, a + 1, b, b + 1); }
  });
  return k.build();
}

/** Plants the big trees, thickest near the road, where their trunks are seen up close. */
export function redwoods(w: World, prop: THREE.Material): Giant[] {
  const { course: c, land, def, stage } = w, t = c.t, rng = new Rng(def.seed + 77), out: Giant[] = [];
  const cell = new Map<number, Giant[]>(), C = 12, key = (x: number, z: number) => (Math.floor(x / C) + 2048) * 4096 + Math.floor(z / C) + 2048;
  const put = (g: Giant) => { out.push(g); const k = key(g.x, g.z), l = cell.get(k); if (l) l.push(g); else cell.set(k, [g]); };
  const free = (x: number, z: number, r: number) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const g of cell.get(key(x + a * C, z + b * C)) ?? []) if ((g.x - x) ** 2 + (g.z - z) ** 2 < (r + g.r * 2.2) ** 2) return false; return true; };
  // Those a car can reach stand exactly where the physics has them.
  for (const p of c.posts) if (p.kind === Solid.Redwood) put({ x: p.x, y: p.y - 0.3, z: p.z, r: 0.98 + rng.next() * 0.12, h: rng.range(48, 66), near: true });
  const reach = stage.q.id === 'low' ? 42 : 62;
  for (let s = 0; s < t.length; s += 2.6) for (const side of [0, 1] as const) {
    if (rng.next() > 0.92) continue;
    const e = 1.7 + Math.pow(rng.next(), 1.25) * reach, d = (side ? 1 : -1) * (c.edgeAt(s, side) + e), p = t.point(s, d), r = rng.range(0.55, 1) * (rng.chance(0.22) ? 1.65 : 1);
    if (noise2(p.x / 38, p.z / 38, 91) < 0.24 || land.outside(p.x, p.z) < r + 0.8 || w.blocked(p.x, p.z, r + 1.5) || !free(p.x, p.z, 2.6 + r)) continue;
    const y = land.height(p.x, p.z), dy = Math.abs(land.height(p.x + r, p.z) - y) + Math.abs(land.height(p.x, p.z + r) - y);
    put({ x: p.x, y: y - 0.3 - dy, z: p.z, r, h: rng.range(38, 60) * (0.75 + 0.25 * r), near: e < 9 });
  }
  for (const g of out) w.take(g.x, g.z, g.r * 1.5);
  // One draw call per kind of trunk and stretch of road.
  const kinds = ['#6d4433', '#7d4e3a', '#5d4034'].map((h, i) => trunk(i, h)), bins = new Map<string, Giant[]>(), S = CHUNK * 1.5;
  out.forEach((g, i) => { const k = `${i % 3}|${Math.floor(g.x / S)}|${Math.floor(g.z / S)}`, b = bins.get(k); if (b) b.push(g); else bins.set(k, [g]); });
  const m = new THREE.Matrix4();
  for (const [k, list] of bins) {
    const mesh = new THREE.InstancedMesh(kinds[+k[0]!]!, prop, list.length);
    list.forEach((g, i) => mesh.setMatrixAt(i, m.makeScale(g.r, g.h, g.r).setPosition(g.x, g.y, g.z)));
    mesh.castShadow = mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.renderOrder = -7;
    mesh.computeBoundingSphere();
    mesh.layers.enable(LAYER_REFLECT);
    w.group.add(mesh);
    w.onDispose(() => mesh.dispose());
  }
  return out;
}

/** Light falling through gaps in the canopy, drawn as soft slabs along the sun's rays. */
export function shafts(w: World) {
  const { course: c, def } = w, t = c.t, rng = new Rng(def.seed + 5), P: number[] = [], Q: number[] = [];
  for (let s = 0; s < t.length; s += rng.range(3, 9)) {
    if (fbm(s / 90, 4.2, 2, 8) < -0.08) continue;
    const p = t.point(s, rng.range(-17, 17));
    P.push(p.x, t.at(t.y, s) - 0.5, p.z, rng.range(0.7, 2.6));
    Q.push(rng.next(), rng.range(0.4, 1));
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  g.setAttribute('iP', new THREE.InstancedBufferAttribute(new Float32Array(P), 4));
  g.setAttribute('iQ', new THREE.InstancedBufferAttribute(new Float32Array(Q), 2));
  const m = new THREE.ShaderMaterial({
    uniforms: withGlobals(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
attribute vec4 iP; attribute vec2 iQ;
uniform vec3 uSunDir; uniform float uTime;
varying vec2 vQ; varying float vK; varying vec3 vWPos;
void main() {
	// The slab turns about the ray to face the eye.
	vec3 foot = iP.xyz, p = foot + uSunDir * position.y * 46.0 / max( uSunDir.y, 0.35 ), to = p - cameraPosition;
	vec3 side = normalize( cross( uSunDir, to ) );
	p += side * position.x * iP.w * ( 1.0 + 0.7 * position.y );
	float d = length( foot + uSunDir * 6.0 - cameraPosition ), a = dot( normalize( to ), uSunDir );
	vQ = position.xy; vWPos = p;
	vK = iQ.y * smoothstep( 4.0, 22.0, d ) * smoothstep( 260.0, 120.0, d ) * ( 0.3 + 1.6 * pow( max( a, 0.0 ), 2.0 ) ) * ( 0.75 + 0.25 * sin( uTime * 0.35 + iQ.x * 40.0 ) );
	gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
}`,
    fragmentShader: /* glsl */ `
#include <common>
${FS_PARS.replace('varying vec3 vWPos;', '')}
varying vec2 vQ; varying float vK; varying vec3 vWPos;
void main() {
	float x = 1.0 - vQ.x * vQ.x, y = smoothstep( 0.0, 0.05, vQ.y ) * smoothstep( 1.0, 0.45, vQ.y );
	float dust = 0.7 + 0.6 * texture2D( uNoise, vWPos.xy * 0.021 + uTime * 0.004 ).g;
	float k = vK * x * x * y * dust * 0.0125 * ( 1.0 - max( uWx.x, uWx.w ) ) * ( 1.0 - step( 0.6, uNight ) );
	if ( k < 0.0004 ) discard;
	gl_FragColor = vec4( uSunCol * vec3( 1.0, 0.96, 0.82 ) * k, 1.0 );
}`,
  });
  const mesh = new THREE.Mesh(g, w.own(m));
  mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = 940;
  w.group.add(mesh);
}
