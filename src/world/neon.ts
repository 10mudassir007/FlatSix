import * as THREE from 'three';
import { mod, Rng } from '../core/math';
import { FS_PARS, withGlobals } from '../gfx/chunks';
import type { Blocks } from './city';
import type { Dress } from './dress';
import { paint } from './kit';
import { runs } from './barriers';

const FONT = '"Archivo Variable", "Yu Gothic", "Hiragino Sans", "Noto Sans JP", sans-serif';
const HUES = ['#ff2d95', '#19e3ff', '#a45bff', '#ffb02e', '#3dffb0', '#ff4b2e', '#ff6ad5', '#6aa8ff'];
/** 128x512 standing signs, then 512x128 lying ones. */
const TALL = ['ラーメン', 'HOTEL', '夜市', 'ARCADE', '電気', 'NOVA 9', '酒場', 'KAIROS'];
const WIDE = ['PLASMA', 'FLATSIX', '未来都市', 'OSTRA 24H', 'REDLINE', 'NIGHT MARKET', 'HELION', 'ZERO HOUR'];

function neonAtlas() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1024;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#000'; c.fillRect(0, 0, 1024, 1024); c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
  const glow = (f: () => void, col: string) => {
    c.strokeStyle = col; c.shadowColor = col; c.lineWidth = 7; c.shadowBlur = 16; f(); f();
    c.shadowBlur = 0; c.lineWidth = 2.4; c.strokeStyle = '#ffffff'; c.globalAlpha = 0.85; f(); c.globalAlpha = 1;
  };
  TALL.forEach((s, i) => {
    const col = HUES[i]!, ch = [...s], x = i * 128 + 64, n = ch.length, h = Math.min(100, 440 / n), latin = /^[\x00-\x7f]*$/.test(s);
    c.save(); c.beginPath(); c.rect(i * 128, 0, 128, 512); c.clip();
    const g = c.createLinearGradient(0, 0, 0, 512); g.addColorStop(0, col); g.addColorStop(1, HUES[(i + 3) % 8]!); c.globalAlpha = 0.16; c.fillStyle = g; c.fillRect(i * 128, 0, 128, 512); c.globalAlpha = 1;
    glow(() => c.strokeRect(i * 128 + 10, 10, 108, 492), HUES[(i + 3) % 8]!);
    c.font = `${latin ? 700 : 600} ${Math.min(h * 0.92, 88)}px ${FONT}`;
    ch.forEach((q, k) => glow(() => c.strokeText(q, x, 256 + (k - (n - 1) / 2) * h), col));
    c.restore();
  });
  WIDE.forEach((s, i) => {
    const col = HUES[(i + 1) % 8]!, x0 = (i % 2) * 512, y0 = 512 + (i >> 1) * 128;
    c.save(); c.beginPath(); c.rect(x0, y0, 512, 128); c.clip();
    c.globalAlpha = 0.14; c.fillStyle = col; c.fillRect(x0, y0, 512, 128); c.globalAlpha = 1;
    if (i % 3) glow(() => c.strokeRect(x0 + 9, y0 + 9, 494, 110), HUES[(i + 5) % 8]!);
    c.font = `800 74px ${FONT}`; glow(() => c.strokeText(s, x0 + 256, y0 + 68, 440), col);
    c.restore();
  });
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 4;
  return t;
}
const rgb = (h: string, k: number): [number, number, number] => { const c = new THREE.Color(h); return [c.r * k, c.g * k, c.b * k]; };

/** Everything that only exists in the neon city: signs, light strips, holograms, air traffic. */
export function neon(D: Dress, blocks: Blocks | null, holoCar: THREE.BufferGeometry | null) {
  const { w } = D, { course: c, def, groups } = w, t = c.t, L = t.length, rng = new Rng(def.seed + 88), city = def.theme === 'city';
  // Light strips along the barriers change colour from sector to sector.
  const pair = (s: number) => [['#ff2d95', '#19e3ff'], ['#a45bff', '#19e3ff'], ['#ffb02e', '#ff2d95'], ['#19e3ff', '#3dffb0']][Math.floor((mod(s, L) / L) * 4) % 4]!;
  const SEG = L / Math.round(L / 16);
  for (const side of [0, 1] as const) for (let s = 0, i = 0; s < L - 1; s += SEG, i++) {
    const col = pair(s)[side]!, h = city ? 0.98 : def.theme !== 'alpine' && def.theme !== 'sindh' ? 0.9 : def.theme === 'sindh' ? (side ? 0.5 : 0.86) : 1.0, e = s + SEG;
    // A dark gap now and then makes the speed easier to read.
    D.sweep(side, s + 0.25, e - 0.25, [[-0.03, h], [-0.03, h + 0.07], [0.05, h + 0.09]], paint(col, { glow: 142 }), { flat: true, ao: [1, 1], g: 'cyber' });
    D.sweep(side, s + 0.25, e - 0.25, [[-0.02, 0.05], [-0.02, 0.09]], paint(col, { glow: 118 }), { flat: true, ao: [1, 1], g: 'cyber' });
    const m = s + SEG / 2, sg = side ? 1 : -1, p = t.point(m, sg * (c.wallAt(m, side) - 0.25)), a = t.heading(m);
    D.lamp({ x: p.x, y: D.ground(m, sg * c.wallAt(m, side)) + h + 0.1, z: p.z, r: 15, c: rgb(col, 9), dir: [Math.sin(a), 0, Math.cos(a)], tube: SEG / 2, on: 'cyber' });
  }
  // Arches of light over the road.
  for (let k = 1, n = Math.round(L / 330); k < n; k++) {
    const s = (k * L) / n, i = Math.round(s / t.ds) % t.n;
    if (Math.abs(t.k[i]!) > 1 / 90) continue;
    const a = c.wallAt(s, 0) + 0.8, b = c.wallAt(s, 1) + 0.8, kit = D.kit(s, 'cyber'), m = D.frame(s, 0), H = 7.2, cols = pair(s);
    m.elements[13] = Math.max(D.ground(s, -a), D.ground(s, b));
    kit.m.copy(m);
    const P0 = paint(cols[0]!, { glow: 150 }), P1 = paint(cols[1]!, { glow: 150 }), dark = paint('#0b0c10', { rough: 0.4, metal: 0.5 });
    for (const [o, z, p] of [[0, 0, P0], [0.55, -0.5, P1]] as const) {
      const pts: [number, number, number][] = [[-a - o, 0, z], [-a - o, H * 0.62 + o, z], [-a * 0.62, H + o, z], [b * 0.62, H + o, z], [b + o, H * 0.62 + o, z], [b + o, 0, z]];
      for (let q = 0; q < 5; q++) { kit.tube(pts[q]!, pts[q + 1]!, 0.07, 0.07, 6, p); kit.tube([pts[q]![0], pts[q]![1], z - 0.16], [pts[q + 1]![0], pts[q + 1]![1], z - 0.16], 0.14, 0.14, 6, dark); }
    }
    const q = D.spot(m, (b - a) / 2, H, 0), h = t.heading(s);
    D.lamp({ x: q.x, y: q.y, z: q.z, r: 20, c: rgb(cols[0]!, 26), dir: [Math.cos(h), 0, -Math.sin(h)], tube: (a + b) * 0.3, on: 'cyber' });
  }

  // Signs: hung edge-on and flat against the fronts nearest the road.
  const tex = neonAtlas(), P: number[] = [], U: number[] = [], F: number[] = [], I: number[] = [], v = new THREE.Vector3();
  w.onDispose(() => tex.dispose());
  const card = (m: THREE.Matrix4, x: number, y: number, z: number, wd: number, h: number, tall: boolean, i: number, turn: boolean) => {
    const base = P.length / 3, f = rng.next(), [u0, v0, uw, vh] = tall ? [i * 128, 0, 128, 512] : [(i % 2) * 512, 512 + (i >> 1) * 128, 512, 128];
    for (const [a, b] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] as const) {
      v.set(turn ? x : x + a * wd, y + b * h, turn ? z - a * wd : z).applyMatrix4(m);
      P.push(v.x, v.y, v.z); U.push((u0 + (a + 0.5) * uw) / 1024, (v0 + (1 - b) * vh) / 1024); F.push(f);
    }
    I.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  if (blocks) {
    for (const f of blocks.fronts) {
      const px = f.m.elements[12]!, pz = f.m.elements[14]!;
      if (w.land.distance(px, pz) > 60) continue;
      const z = f.d / 2;
      if (rng.chance(0.62)) {
        const i = rng.int(0, 7), h = Math.min(f.h - 7, rng.range(8, 17)), wd = h / 4, x = (rng.chance(0.5) ? -1 : 1) * (f.w / 2 - 1), y = rng.range(5.4, Math.max(5.5, Math.min(12, f.h - h - 1)));
        card(f.m, x, y, z + wd / 2 + 0.5, wd, h, true, i, true);
        const l = D.spot(f.m, x, y + h * 0.35, z + wd + 1.2); D.lamp({ x: l.x, y: l.y, z: l.z, r: 24, c: rgb(HUES[i]!, 62), on: 'cyber' });
      }
      if (rng.chance(0.5)) {
        const i = rng.int(0, 7), wd = Math.min(f.w * 0.72, rng.range(7, 14)), y = rng.range(7, Math.max(7.5, f.h * 0.7));
        card(f.m, rng.range(-0.1, 0.1) * f.w, y, z + 0.35, wd, wd / 4, false, i, false);
        if (y < 14) { const l = D.spot(f.m, 0, y, z + 3); D.lamp({ x: l.x, y: l.y, z: l.z, r: 22, c: rgb(HUES[(i + 1) % 8]!, 44), on: 'cyber' }); }
      }
      // Rooftop lettering on the tall ones.
      if (f.h > 40 && rng.chance(0.6)) { const wd = f.w * 0.9; card(f.m, 0, f.h * rng.range(0.55, 0.9), z + 0.5, wd, wd / 4, false, rng.int(0, 7), false); }
    }
  } else {
    // Out in the country the signs stand on their own posts beside the straights.
    for (const [a, b] of runs(t.n, t.ds, (i) => Math.abs(t.k[i]!) < 1 / 260, 60)) for (let s = a + 25; s < b - 15; s += 74) {
      const side = (rng.chance(0.5) ? 1 : 0) as 0 | 1, sg = side ? 1 : -1, off = 3.6, p = t.point(s, sg * (c.wallAt(s, side) + off));
      if (w.land.outside(p.x, p.z) < 0.5 || w.blocked(p.x, p.z, 2)) continue;
      const m = D.frame(s, sg * (c.wallAt(s, side) + off), 0, side ? -0.35 : 0.35), i = rng.int(0, 7), k = D.kit(s, 'cyber');
      k.m.copy(m); k.tube([0, -1, -0.1], [0, 11.2, -0.1], 0.16, 0.12, 6, paint('#15161b', { rough: 0.4, metal: 0.6 }));
      card(m, 0, 2.6, 0.12, 2.1, 8.4, true, i, false); w.take(p.x, p.z, 2);
      const l = D.spot(m, 0, 5, 1.6); D.lamp({ x: l.x, y: l.y, z: l.z, r: 26, c: rgb(HUES[i]!, 60), on: 'cyber' });
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('aF', new THREE.Float32BufferAttribute(F, 1)); g.setIndex(I);
  const sm = w.own(new THREE.ShaderMaterial({
    uniforms: withGlobals({ uTex: { value: tex } }), side: THREE.DoubleSide, fog: false,
    vertexShader: 'attribute float aF; varying vec2 vU; varying float vF; varying vec3 vWPos; void main(){ vU = uv; vF = aF; vWPos = position; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: /* glsl */ `
#include <common>
${FS_PARS.replace('varying vec3 vWPos;', '')}
uniform sampler2D uTex; varying vec2 vU; varying float vF; varying vec3 vWPos;
void main() {
	vec3 c = texture2D( uTex, vU ).rgb;
	// A few tubes are on their way out.
	float n = texture2D( uNoise, vec2( floor( uTime * 14.0 ) / 97.0, vF * 7.3 ) ).a, bad = step( 0.86, vF );
	float k = mix( 0.94 + 0.06 * sin( uTime * 50.0 + vF * 40.0 ), step( 0.32, n ), bad );
	gl_FragColor = vec4( applyFog( vec3( 0.006 ) + c * c * 7.5 * k + c * 0.5 * k, vWPos ), 1.0 );
}`,
  }));
  w.add(g, sm, { reflect: true }, groups.cyber).receiveShadow = false;

  traffic(D, rng);
  if (holoCar) holograms(D, holoCar);
}

/** Lines of flying cars threading between the towers. */
function traffic(D: Dress, rng: Rng) {
  const { w } = D, N = 520, A: number[] = [], B: number[] = [], cx = w.land.cx, cz = w.land.cz, y0 = w.land.height(cx, cz);
  for (let lane = 0; lane < 13; lane++) {
    const ang = lane % 2 ? 0 : Math.PI / 2, off = (lane - 6) * 92 + rng.range(-20, 20), y = y0 + rng.range(42, 135), dir = rng.chance(0.5) ? 1 : -1;
    for (let i = 0; i < N / 13; i++) { A.push(ang, off + rng.range(-4, 4), y + rng.range(-3, 3), rng.next()); B.push(dir * rng.range(38, 60), rng.next() < 0.5 ? 0 : 1); }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3)); g.setIndex([0, 1, 2, 2, 1, 3]);
  g.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(A), 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(new Float32Array(B), 2));
  g.instanceCount = A.length / 4;
  const m = w.own(new THREE.ShaderMaterial({
    uniforms: withGlobals({ uC: { value: new THREE.Vector2(cx, cz) } }), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    vertexShader: /* glsl */ `
attribute vec4 iA; attribute vec2 iB; uniform vec2 uC; uniform float uTime; varying vec2 vQ; varying vec3 vC; varying vec3 vWPos;
void main() {
	vec2 d = vec2( sin( iA.x ), cos( iA.x ) ), n = vec2( d.y, - d.x );
	float s = ( fract( iA.w + uTime * iB.x / 2600.0 ) - 0.5 ) * 2600.0;
	vec3 p = vec3( uC.x + d.x * s + n.x * iA.y, iA.z, uC.y + d.y * s + n.y * iA.y );
	vec4 v = viewMatrix * vec4( p, 1.0 );
	float far = length( v.xyz ), size = 0.55 + far * 0.0022;
	vec3 e = mat3( viewMatrix ) * vec3( d.x, 0.0, d.y );
	v.xyz += e * position.x * ( size + 1.8 ) + vec3( 0.0, position.y * size, 0.0 );
	gl_Position = projectionMatrix * v;
	// White when coming towards you, red when going away.
	float to = dot( normalize( cameraPosition - p ).xz, d ) * sign( iB.x );
	vQ = position.xy; vC = mix( vec3( 1.0, 0.05, 0.03 ), vec3( 0.75, 0.88, 1.0 ), smoothstep( - 0.1, 0.1, to ) ) * smoothstep( 0.0, 0.05, 0.5 - abs( s / 2600.0 ) ); vWPos = p;
}`,
    fragmentShader: `#include <common>\n${FS_PARS.replace('varying vec3 vWPos;', '')}\nvarying vec2 vQ; varying vec3 vC; varying vec3 vWPos;\nvoid main(){ float r = length( vQ ); vec3 fd = vWPos - cameraPosition; gl_FragColor = vec4( vC * exp( - r * r * 5.0 ) * 5.0 * smoothstep( 1.0, 0.6, r ) * ( 1.0 - fogAmount( fd, length( fd ) ) ), 1.0 ); }`,
  }));
  const mesh = w.add(g, m, { order: 940 }, w.groups.cyber);
  mesh.frustumCulled = false; mesh.receiveShadow = false;
}

/** The car itself, five storeys tall and made of light. */
function holograms(D: Dress, geo: THREE.BufferGeometry) {
  const { w } = D, t = w.course.t, L = t.length;
  const mat = w.own(new THREE.ShaderMaterial({
    uniforms: withGlobals(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    vertexShader: /* glsl */ `
attribute vec4 iH; uniform float uTime; varying vec3 vN, vWPos, vL;
void main() {
	float a = uTime * 0.35 + iH.w, c = cos( a ), s = sin( a );
	mat3 R = mat3( c, 0.0, - s, 0.0, 1.0, 0.0, s, 0.0, c );
	vec3 p = R * position * 6.4;
	// Rows slip sideways now and then, like a bad signal.
	p.x += step( 0.988, fract( sin( floor( position.y * 26.0 ) * 12.9 + floor( uTime * 9.0 ) * 4.1 ) * 437.5 ) ) * 0.9;
	vL = position; vN = R * normal; vWPos = p + iH.xyz;
	gl_Position = projectionMatrix * viewMatrix * vec4( vWPos, 1.0 );
}`,
    fragmentShader: /* glsl */ `
#include <common>
${FS_PARS.replace('varying vec3 vWPos;', '')}
varying vec3 vN, vWPos, vL;
void main() {
	vec3 V = normalize( cameraPosition - vWPos );
	float f = pow( 1.0 - abs( dot( normalize( vN ), V ) ), 1.6 );
	float scan = 0.55 + 0.45 * sin( vWPos.y * 9.0 - uTime * 5.0 ), sweep = smoothstep( 0.12, 0.0, abs( fract( uTime * 0.21 ) * 6.0 - 3.0 - vL.z ) );
	vec3 c = mix( vec3( 0.05, 0.75, 1.0 ), vec3( 1.0, 0.12, 0.7 ), smoothstep( - 2.0, 2.0, vL.z ) );
	c = c * ( 0.06 + 1.5 * f ) * scan + vec3( 0.7, 0.95, 1.0 ) * sweep * 1.4;
	vec3 fd = vWPos - cameraPosition;
	gl_FragColor = vec4( c * ( 1.0 - fogAmount( fd, length( fd ) ) ), 1.0 );
}`,
  }));
  const g = new THREE.InstancedBufferGeometry(), H: number[] = [];
  g.index = geo.index; g.setAttribute('position', geo.attributes.position!); g.setAttribute('normal', geo.attributes.normal!);
  const long = runs(t.n, t.ds, (i) => Math.abs(t.k[i]!) < 1 / 300, 50).sort((a, b) => b[1] - b[0] - (a[1] - a[0])).slice(0, 4);
  for (const [a, b] of long) {
    // Floating over the end of the straight, where everyone is looking.
    const s = b + Math.min(40, (b - a) * 0.1), p = t.point(mod(s, L), 0); H.push(p.x, p.y + 17, p.z, a);
  }
  g.setAttribute('iH', new THREE.InstancedBufferAttribute(new Float32Array(H), 4)); g.instanceCount = H.length / 4;
  const m = w.add(g, mat, { order: 935, reflect: true }, w.groups.cyber);
  m.frustumCulled = false; m.receiveShadow = false;
  // Shared with the car model, so it must survive this world.
  m.userData.shared = true;
}
