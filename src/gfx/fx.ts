import * as THREE from 'three';
import { clamp, Rng, sat, smooth } from '../core/math';
import { Surf } from '../world/course';
import type { CarSim } from '../sim/car';
import type { CarPose } from './car';
import { FS_PARS, withGlobals } from './chunks';
import { Bit, Debris } from './debris';
import { G } from './globals';
import type { Stage } from './stage';

/** Weather inside a tunnel. */
const DRY = new THREE.Vector4();
const PARS = FS_PARS.replace('varying vec3 vWPos;', '');
/** Marks what is drawn as moving on its own, by lowering the picture's alpha, so frame blending does not wipe it out. */
const LIVE = { blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor };

/** Light arriving at a puff of smoke or spray: sky, sun, lamps nearby and headlights. */
const PUFF_LIGHT = /* glsl */ `
uniform vec3 uAmb;
uniform vec4 uCL[ 18 ];
uniform int uCLn;
uniform sampler2D uGridIdx, uGridLights;
uniform vec4 uGridP;
uniform float uGridOn, uGridGain;
vec3 puffLight( vec3 p ) {
	vec3 c = uAmb;
	for ( int i = 0; i < uCLn; i ++ ) {
		vec4 A = uCL[ i * 3 ], B = uCL[ i * 3 + 1 ];
		vec3 r = p - A.xyz; float d = length( r ) + 0.01, a = dot( r / d, B.xyz );
		c += vec3( 1.0, 0.95, 0.88 ) * A.w * smoothstep( 0.86, 0.99, a ) * step( 1.8, d ) * 26.0 / ( 14.0 + d * d * 0.35 );
		c += vec3( 1.0, 0.03, 0.01 ) * B.w * smoothstep( 0.1, 0.9, - a ) * 0.55 / ( 0.6 + ( d - 1.9 ) * ( d - 1.9 ) );
	}
	if ( uGridOn > 0.5 ) {
		ivec2 g = ivec2( ( p.xz - uGridP.xy ) * uGridP.z );
		if ( g.x >= 0 && g.y >= 0 && float( g.x ) < uGridP.w && float( g.y ) < uGridP.w ) {
			vec4 ids = texelFetch( uGridIdx, ivec2( g.x * 2, g.y ), 0 );
			for ( int k = 0; k < 2; k ++ ) {
				int id = int( ids[ k ] ); if ( id < 0 ) break;
				ivec2 lp = ivec2( ( id & 255 ) * 3, id >> 8 );
				vec4 A = texelFetch( uGridLights, lp, 0 ), B = texelFetch( uGridLights, lp + ivec2( 1, 0 ), 0 ), D = texelFetch( uGridLights, lp + ivec2( 2, 0 ), 0 );
				vec3 L = A.xyz - p; if ( B.w > 1.5 ) L += D.xyz * clamp( - dot( L, D.xyz ), - D.w, D.w );
				float d2 = dot( L, L ), w = max( 1.0 - d2 / ( A.w * A.w ), 0.0 );
				c += B.rgb * uGridGain * w * w / ( d2 + 2.0 ) * 0.22;
			}
		}
	}
	return c;
}`;

/** Rain streaks and snowflakes that wrap around the camera, animated entirely on the GPU. */
class Fall {
  readonly mesh: THREE.Mesh;
  private g = new THREE.InstancedBufferGeometry();
  private u: Record<string, THREE.IUniform>;
  constructor(private n: number, readonly snow: boolean, amb: { value: THREE.Color }) {
    const r = new Rng(snow ? 5 : 9), A = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i++) A[i] = r.next();
    this.g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
    this.g.setIndex([0, 1, 2, 2, 1, 3]);
    this.g.setAttribute('iR', new THREE.InstancedBufferAttribute(A, 4));
    this.u = withGlobals({
      uAmb: amb, uCam: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() }, uDrift: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(...(snow ? [34, 20, 34] : [30, 18, 30])) },
      uHide: { value: 0 }, uPx: { value: 0.001 }, uCarI: { value: new THREE.Matrix4() },
    });
    const m = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, ...LIVE,
      vertexShader: /* glsl */ `
attribute vec4 iR;
uniform vec3 uCam, uVel, uDrift, uBox; uniform float uHide, uPx; uniform mat4 uCarI;
varying vec3 vWPos; varying vec2 vQ; varying float vA;
${PARS}
${PUFF_LIGHT}
varying vec3 vL;
void main() {
	vec3 b = uBox;
	vec3 p = iR.xyz * b + uDrift * ( 0.8 + 0.4 * iR.w );
	${snow ? 'p.x += sin( uTime * ( 0.7 + iR.w ) + iR.y * 40.0 ) * 0.45; p.z += cos( uTime * ( 0.6 + iR.x ) + iR.w * 40.0 ) * 0.45;' : ''}
	p = mod( p - uCam, b ) - b * 0.5;
	vec3 w = p + uCam;
	float d = length( p );
	vA = smoothstep( 0.5, 0.36, max( abs( p.x ) / b.x, abs( p.z ) / b.z ) ) * smoothstep( 0.5, 0.42, abs( p.y ) / b.y ) * smoothstep( 0.25, 1.1, d );
	// Nothing falls inside the cabin.
	vec3 q = ( uCarI * vec4( w, 1.0 ) ).xyz;
	if ( abs( q.x ) < 0.95 && abs( q.z ) < 2.3 && q.y > - 0.5 && q.y < 1.42 ) vA = 0.0;
	vec3 dir = normalize( p + vec3( 0.0, 0.0001, 0.0 ) );
	${snow
          ? `float s = ( 0.012 + 0.017 * iR.w * iR.w ) * ( 1.0 + 0.5 * step( 0.93, iR.x ) );
	float mn = d * uPx * 0.9; vA *= min( 1.0, s * s / ( mn * mn ) ); s = max( s, mn );
	// Fast flakes smear into short dashes.
	vec3 vel = uVel * 0.0055; vec3 side = normalize( cross( dir, abs( dir.y ) > 0.95 ? vec3( 1.0, 0.0, 0.0 ) : vec3( 0.0, 1.0, 0.0 ) ) ), up = cross( side, dir );
	vec2 sv = vec2( dot( vel, side ), dot( vel, up ) ); float sl = length( sv ); vec2 sd = sl > 1e-4 ? sv / sl : vec2( 0.0, 1.0 );
	vec3 ax = side * sd.x + up * sd.y, bx = side * - sd.y + up * sd.x;
	vA *= mix( 1.0, s / ( s + sl * 0.5 ), 0.62 );
	w += bx * position.x * s + ax * ( position.y * 2.0 - 1.0 ) * ( s + sl * 0.5 );`
          : `vec3 vel = uVel * ( 0.85 + 0.3 * iR.w ); float len = 0.017 * ( 0.8 + 0.5 * iR.w );
	vec3 ax = vel * len, bx = normalize( cross( dir, vel ) );
	float wd = 0.0022 + 0.0016 * iR.w, mn = d * uPx * 0.62; vA *= min( 1.0, wd / mn ); wd = max( wd, mn );
	w += ax * ( position.y - 0.5 ) + bx * position.x * wd;`}
	vA *= 1.0 - uHide;
	if ( caveAt( w ) > 0.0 ) vA = 0.0;
	vWPos = w; vQ = vec2( position.x, position.y * 2.0 - 1.0 );
	vL = puffLight( w );
	gl_Position = vA > 0.002 ? projectionMatrix * viewMatrix * vec4( w, 1.0 ) : vec4( 2.0, 2.0, 2.0, 1.0 );
}`,
      fragmentShader: snow
        ? /* glsl */ `
varying vec2 vQ; varying float vA; varying vec3 vL; varying vec3 vWPos;
void main() { float r = dot( vQ, vQ ); float a = smoothstep( 1.0, 0.25, r ) * vA * 0.92; if ( a < 0.004 ) discard; gl_FragColor = vec4( vL * 1.7 * a, a ); }`
        : /* glsl */ `
varying vec2 vQ; varying float vA; varying vec3 vL; varying vec3 vWPos;
void main() { float a = ( 1.0 - vQ.x * vQ.x ) * ( 1.0 - vQ.y * vQ.y ) * vA; if ( a < 0.003 ) discard; gl_FragColor = vec4( vL * 0.62 * a, a * 0.30 ); }`,
    });
    this.mesh = new THREE.Mesh(this.g, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 960; this.mesh.visible = false;
  }

  /** @param wind metres per second along x and z */
  update(dt: number, amount: number, cam: THREE.PerspectiveCamera, vel: THREE.Vector3, wind: THREE.Vector2, h: number, car: THREE.Matrix4) {
    this.mesh.visible = amount > 0.01;
    if (!this.mesh.visible) return;
    this.g.instanceCount = Math.floor(this.n * amount);
    const u = this.u, fall = this.snow ? 1.5 : 9.5, d = u.uDrift!.value as THREE.Vector3;
    d.x += wind.x * dt; d.y -= fall * dt; d.z += wind.y * dt;
    // Starting over reshuffles every drop, so only do it when precision would suffer (about an hour).
    for (const k of ['x', 'y', 'z'] as const) if (Math.abs(d[k]) > 30000) d[k] = 0;
    (u.uCam!.value as THREE.Vector3).setFromMatrixPosition(cam.matrixWorld);
    (u.uVel!.value as THREE.Vector3).set(wind.x - vel.x, -fall - vel.y, wind.y - vel.z);
    u.uPx!.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / Math.max(h, 1);
    (u.uCarI!.value as THREE.Matrix4).copy(car).invert();
  }
  dispose() { this.g.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

/** Little crowns where drops hit the road around the camera. */
class Splashes {
  readonly mesh: THREE.Mesh;
  private g = new THREE.InstancedBufferGeometry();
  private a: THREE.InstancedBufferAttribute;
  private at = 0;
  private due = 0;
  private r = new Rng(71);
  constructor(private n: number, amb: { value: THREE.Color }) {
    this.g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
    this.g.setIndex([0, 1, 2, 2, 1, 3]);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4).fill(-99), 4); this.a.setUsage(THREE.DynamicDrawUsage);
    this.g.setAttribute('iP', this.a);
    this.mesh = new THREE.Mesh(this.g, new THREE.ShaderMaterial({
      uniforms: withGlobals({ uAmb: amb }), transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, ...LIVE,
      vertexShader: /* glsl */ `
attribute vec4 iP; varying vec2 vQ; varying float vT, vSeed; varying vec3 vL; varying vec3 vWPos;
${PARS}
${PUFF_LIGHT}
void main() {
	float t = ( uTime - iP.w ) / 0.20; vT = t; vQ = position.xy;
	vec3 r = normalize( vec3( viewMatrix[ 0 ][ 0 ], 0.0, viewMatrix[ 2 ][ 0 ] ) );
	vSeed = fract( iP.x * 3.7 + iP.z * 5.3 );
	float s = 0.026 + 0.016 * vSeed;
	vWPos = iP.xyz + r * position.x * s + vec3( 0.0, position.y * s * 1.15, 0.0 );
	vL = puffLight( iP.xyz );
	gl_Position = t < 1.0 ? projectionMatrix * viewMatrix * vec4( vWPos, 1.0 ) : vec4( 2.0, 2.0, 2.0, 1.0 );
}`,
      fragmentShader: /* glsl */ `
varying vec2 vQ; varying float vT, vSeed; varying vec3 vL; varying vec3 vWPos;
void main() {
	// Droplets on short arcs, and a ring spreading round their feet.
	float a = smoothstep( 0.17, 0.0, abs( length( vec2( vQ.x, vQ.y * 3.4 ) ) - 0.12 - 0.78 * vT ) ) * 0.45;
	for ( int i = 0; i < 4; i ++ ) {
		float k = float( i ) * 0.6667 - 1.0, h = 0.5 + 0.4 * fract( k * 7.7 + vSeed );
		vec2 c = vec2( k * ( 0.2 + 0.7 * vT ), 4.0 * vT * ( 1.0 - vT ) * h );
		a += smoothstep( 0.12, 0.03, length( vQ - c ) );
	}
	a *= 1.0 - vT;
	if ( a < 0.01 ) discard;
	gl_FragColor = vec4( vL * a * 0.5, a * 0.22 );
}`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 925;
  }
  update(dt: number, rate: number, cam: THREE.Vector3, fwd: THREE.Vector3, ground: (x: number, z: number) => number | null) {
    this.mesh.visible = rate > 0.01;
    if (!this.mesh.visible) return;
    this.due += Math.min(dt, 0.05) * rate * this.n * 4.6;
    let k = Math.min(Math.floor(this.due), this.n);
    this.due -= Math.floor(this.due);
    const d = this.a.array as Float32Array;
    while (k-- > 0) {
      const u = 2.2 + this.r.next() ** 1.6 * 20, v = (this.r.next() - 0.5) * (4 + u * 1.5), x = cam.x + fwd.x * u - fwd.z * v, z = cam.z + fwd.z * u + fwd.x * v, y = ground(x, z);
      if (y === null) continue;
      d.set([x, y, z, G.uTime.value - this.r.next() * dt], this.at * 4);
      this.at = (this.at + 1) % this.n;
    }
    this.a.needsUpdate = true;
  }
  dispose() { this.g.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

export const enum Puff { Smoke, Spray, Dust, Snow, Grit, Spark }
const LIFE = [1.9, 0.85, 1.7, 1.25, 0.7, 0.55], SIZE = [0.3, 0.24, 0.34, 0.26, 0.03, 0.012], GROW = [1.7, 2.5, 1.9, 2.2, 0, 0], ALPHA = [0.3, 0.2, 0.3, 0.36, 0.9, 1], DRAG = [1.5, 2.3, 1.4, 1.9, 0.4, 0.3], FALL = [-0.55, 0.7, -0.1, 0.5, 9.8, 9.8];

/** Smoke, spray, dust, snow, stones and sparks in one pool of soft billboards. */
export class Puffs {
  readonly mesh: THREE.Mesh;
  private g = new THREE.InstancedBufferGeometry();
  private A: THREE.InstancedBufferAttribute; private B: THREE.InstancedBufferAttribute; private C: THREE.InstancedBufferAttribute;
  private s: Float32Array;
  private kind: Uint8Array;
  private ids: number[] = [];
  private free: number[] = [];
  private r = new Rng(3);
  private keys: Float32Array;
  constructor(private n: number, amb: { value: THREE.Color }) {
    this.s = new Float32Array(n * 12); this.kind = new Uint8Array(n); this.keys = new Float32Array(n);
    for (let i = n - 1; i >= 0; i--) this.free.push(i);
    this.g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
    this.g.setIndex([0, 1, 2, 2, 1, 3]);
    const at = (name: string) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); a.setUsage(THREE.DynamicDrawUsage); this.g.setAttribute(name, a); return a; };
    this.A = at('iA'); this.B = at('iB'); this.C = at('iC');
    this.g.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.g, new THREE.ShaderMaterial({
      uniforms: withGlobals({ uAmb: amb }), transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, ...LIVE,
      vertexShader: /* glsl */ `
attribute vec4 iA, iB, iC; // position + size, velocity + alpha, colour + kind/seed
varying vec2 vQ; varying vec4 vC; varying vec3 vL; varying float vSeed, vKind, vSun; varying vec3 vWPos;
${PARS}
${PUFF_LIGHT}
void main() {
	vKind = floor( iC.w ); vSeed = fract( iC.w ); vQ = position.xy; vC = vec4( iC.rgb, iB.w );
	vec4 v = viewMatrix * vec4( iA.xyz, 1.0 );
	if ( vKind > 3.5 ) {
		// Stones and sparks stretch along their path.
		vec2 d = ( mat3( viewMatrix ) * iB.xyz ).xy * ( vKind > 4.5 ? 0.014 : 0.006 ); float l = length( d ); d = l > 1e-4 ? d / l : vec2( 0.0, 1.0 );
		float s = max( iA.w, - v.z * 0.0011 );
		v.xy += d * position.y * ( s + l ) + vec2( - d.y, d.x ) * position.x * s;
	} else {
		float a = vSeed * 6.283 + uTime * ( vSeed - 0.5 ) * 1.2, c = cos( a ), s = sin( a );
		v.xy += mat2( c, s, - s, c ) * position.xy * iA.w;
	}
	vec4 w = vec4( iA.xyz, 1.0 ); vWPos = w.xyz;
	vec3 V = normalize( iA.xyz - cameraPosition );
	vL = puffLight( iA.xyz );
	// Water and smoke light up when the sun is behind them.
	vL += uSunCol * ( 0.055 + ( vKind > 0.5 && vKind < 1.5 ? 0.30 : 0.10 ) * pow( max( dot( V, uSunDir ), 0.0 ), 6.0 ) );
	gl_Position = projectionMatrix * v;
}`,
      fragmentShader: /* glsl */ `
varying vec2 vQ; varying vec4 vC; varying vec3 vL; varying float vSeed, vKind, vSun; varying vec3 vWPos;
#include <common>
${PARS}
void main() {
	float r = length( vQ ); if ( r > 1.0 ) discard;
	vec3 fd = vWPos - cameraPosition; float fl = length( fd ), fg = fogAmount( fd, fl );
	if ( vKind > 4.5 ) { float a = ( 1.0 - r ) * vC.a; gl_FragColor = vec4( vC.rgb * a * 14.0, a * 0.3 ); return; }
	if ( vKind > 3.5 ) { float a = smoothstep( 1.0, 0.6, r ) * vC.a; gl_FragColor = vec4( mix( vC.rgb * vL, fogColorAt( fd / fl ), fg ) * a, a ); return; }
	vec2 u = vQ * 0.19 + vec2( vSeed * 7.0, vSeed * 3.0 );
	float n = texture2D( uNoise, u ).g * 0.62 + texture2D( uNoise, u * 2.7 ).b * 0.38;
	float a = smoothstep( 1.0, 0.0, r + ( n - 0.5 ) * 0.75 ); a = a * a * ( 0.55 + 0.9 * n );
	a = clamp( a * vC.a, 0.0, 1.0 ) * smoothstep( 0.35, 1.6, fl );
	if ( a < 0.003 ) discard;
	vec3 c = vC.rgb * vL * ( 0.82 + 0.36 * n );
	gl_FragColor = vec4( mix( c, fogColorAt( fd / fl ), fg ) * a, a );
}`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 950;
  }

  /** Adds one particle. `k` scales opacity, `size` the starting radius. */
  emit(kind: Puff, x: number, y: number, z: number, vx: number, vy: number, vz: number, k: number, size: number, c: readonly [number, number, number]) {
    const i = this.free.pop();
    if (i === undefined) return;
    const s = this.s, o = i * 12, r = this.r;
    this.kind[i] = kind; this.ids.push(i);
    const life = LIFE[kind]! * (0.7 + 0.6 * r.next());
    s[o] = x; s[o + 1] = y; s[o + 2] = z; s[o + 3] = vx; s[o + 4] = vy; s[o + 5] = vz; s[o + 6] = life; s[o + 7] = life; s[o + 8] = SIZE[kind]! * size; s[o + 9] = ALPHA[kind]! * k; s[o + 10] = r.next() * 0.98 + 0.01; s[o + 11] = GROW[kind]! * (0.75 + 0.5 * r.next());
    this.C.setXYZ(i, c[0], c[1], c[2]);
    this.col[i * 3] = c[0]; this.col[i * 3 + 1] = c[1]; this.col[i * 3 + 2] = c[2];
  }
  private col = new Float32Array(4096 * 3);

  update(dt: number, cam: THREE.Vector3, wind: THREE.Vector2, floor: (x: number, z: number) => number | null) {
    const s = this.s, live: number[] = [];
    for (const i of this.ids) {
      const o = i * 12, k = this.kind[i]!;
      if ((s[o + 6]! -= dt) <= 0) { this.free.push(i); continue; }
      const e = Math.exp(-DRAG[k]! * dt), wx = k < 4 ? wind.x * 0.5 : 0, wz = k < 4 ? wind.y * 0.5 : 0;
      s[o + 3] = wx + (s[o + 3]! - wx) * e; s[o + 4] = s[o + 4]! * e - FALL[k]! * dt; s[o + 5] = wz + (s[o + 5]! - wz) * e;
      s[o] += s[o + 3]! * dt; s[o + 1] += s[o + 4]! * dt; s[o + 2] += s[o + 5]! * dt;
      if (k > 3 && s[o + 4]! < 0) { const y = floor(s[o]!, s[o + 2]!); if (y !== null && s[o + 1]! < y + 0.01) { s[o + 1] = y + 0.01; s[o + 4] = -s[o + 4]! * 0.35; s[o + 3]! *= 0.7; s[o + 5]! *= 0.7; } }
      s[o + 8]! += s[o + 11]! * dt * (0.4 + 0.6 * (s[o + 6]! / s[o + 7]!));
      this.keys[i] = (s[o]! - cam.x) ** 2 + (s[o + 1]! - cam.y) ** 2 + (s[o + 2]! - cam.z) ** 2;
      live.push(i);
    }
    this.ids = live;
    // Far ones first, so near smoke covers them.
    const order = [...live].sort((a, b) => this.keys[b]! - this.keys[a]!), A = this.A.array as Float32Array, B = this.B.array as Float32Array, C = this.C.array as Float32Array;
    order.forEach((i, j) => {
      const o = i * 12, q = j * 4, u = 1 - s[o + 6]! / s[o + 7]!, k = this.kind[i]!;
      A[q] = s[o]!; A[q + 1] = s[o + 1]! + (k < 4 ? s[o + 8]! * 0.35 : 0); A[q + 2] = s[o + 2]!; A[q + 3] = s[o + 8]!;
      B[q] = s[o + 3]!; B[q + 1] = s[o + 4]!; B[q + 2] = s[o + 5]!; B[q + 3] = s[o + 9]! * (k < 4 ? smooth(0, 0.07, u) * (1 - u) ** 1.35 : 1 - u * u);
      C[q] = this.col[i * 3]!; C[q + 1] = this.col[i * 3 + 1]!; C[q + 2] = this.col[i * 3 + 2]!; C[q + 3] = k + s[o + 10]!;
    });
    this.g.instanceCount = order.length;
    this.mesh.visible = order.length > 0;
    for (const a of [this.A, this.B, this.C]) { a.clearUpdateRanges(); a.addUpdateRange(0, order.length * 4); a.needsUpdate = true; }
  }
  clear() { for (const i of this.ids) this.free.push(i); this.ids = []; this.g.instanceCount = 0; }
  get count() { return this.ids.length; }
  dispose() { this.g.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

/** Black rubber, ruts in the snow and tracks through the grass, laid down in one long ring buffer. */
class Skids {
  readonly mesh: THREE.Mesh;
  private P: THREE.BufferAttribute; private D: THREE.BufferAttribute;
  private g = new THREE.BufferGeometry();
  private at = 0;
  private dirty: [number, number] | null = null;
  /** last cross-section per wheel: position, side, strength, distance along */
  private last = new Map<number, { x: number; y: number; z: number; sx: number; sz: number; k: number; u: number }>();
  constructor(private n: number) {
    this.P = new THREE.BufferAttribute(new Float32Array(n * 12), 3); this.D = new THREE.BufferAttribute(new Float32Array(n * 16), 4);
    this.P.setUsage(THREE.DynamicDrawUsage); this.D.setUsage(THREE.DynamicDrawUsage);
    const I = new Uint32Array(n * 6);
    for (let i = 0; i < n; i++) I.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
    this.g.setAttribute('position', this.P); this.g.setAttribute('aD', this.D); this.g.setIndex(new THREE.BufferAttribute(I, 1));
    this.mesh = new THREE.Mesh(this.g, new THREE.ShaderMaterial({
      uniforms: withGlobals(), transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      vertexShader: 'attribute vec4 aD; varying vec4 vD; varying vec3 vWPos; void main(){ vD = aD; vWPos = position; vec4 v = viewMatrix * vec4( position, 1.0 ); gl_Position = projectionMatrix * v; }',
      // Multiplies what is already there, so marks pick up the light of the road under them.
      fragmentShader: /* glsl */ `
#include <common>
varying vec4 vD; varying vec3 vWPos;
${PARS}
void main() {
	float e = 1.0 - pow( abs( vD.x ), 5.0 );
	float n = texture2D( uNoise, vec2( vD.x * 0.11 + vD.w * 7.0, vD.y * 0.016 ) ).b, t = texture2D( uNoise, vec2( vD.x * 0.02, vD.y * 0.35 ) ).b;
	float a = vD.z * e * ( 0.55 + 0.75 * n ) * ( 0.8 + 0.4 * t );
	vec3 fd = vWPos - cameraPosition; a *= 1.0 - fogAmount( fd, length( fd ) );
	vec3 tint = vD.w > 0.5 ? vec3( 0.62, 0.68, 0.78 ) : vec3( 0.13 );
	gl_FragColor = vec4( mix( vec3( 1.0 ), tint, clamp( a, 0.0, 0.92 ) ), 1.0 );
}`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = -4;
  }
  /** Extends the mark of wheel `id`; strength 0 lifts it off. */
  lay(id: number, x: number, y: number, z: number, sx: number, sz: number, half: number, k: number, snow: boolean) {
    const l = this.last.get(id);
    if (k < 0.03) { if (l) this.last.delete(id); return; }
    if (!l) { this.last.set(id, { x, y, z, sx: sx * half, sz: sz * half, k: 0, u: 0 }); return; }
    const d = Math.hypot(x - l.x, z - l.z);
    if (d < 0.22) return;
    if (d < 4) {
      const i = this.at, P = this.P.array as Float32Array, D = this.D.array as Float32Array, w = snow ? 1 : 0, ax = sx * half, az = sz * half;
      P.set([l.x - l.sx, l.y, l.z - l.sz, l.x + l.sx, l.y, l.z + l.sz, x - ax, y, z - az, x + ax, y, z + az], i * 12);
      D.set([-1, l.u, l.k, w, 1, l.u, l.k, w, -1, l.u + d, k, w, 1, l.u + d, k, w], i * 16);
      this.dirty = this.dirty ? [Math.min(this.dirty[0], i), Math.max(this.dirty[1], i)] : [i, i];
      this.at = (i + 1) % this.n;
    }
    l.x = x; l.y = y; l.z = z; l.sx = sx * half; l.sz = sz * half; l.k = d < 4 ? k : 0; l.u += d;
  }
  flush() {
    if (!this.dirty) return;
    const [a, b] = this.dirty;
    this.P.clearUpdateRanges(); this.D.clearUpdateRanges();
    this.P.addUpdateRange(a * 12, (b - a + 1) * 12); this.D.addUpdateRange(a * 16, (b - a + 1) * 16);
    this.P.needsUpdate = this.D.needsUpdate = true;
    this.dirty = null;
  }
  clear() { (this.P.array as Float32Array).fill(0); (this.D.array as Float32Array).fill(0); this.P.clearUpdateRanges(); this.D.clearUpdateRanges(); this.P.needsUpdate = this.D.needsUpdate = true; this.last.clear(); this.at = 0; this.dirty = null; }
  dispose() { this.g.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

/** Soft darkness under each car, which overcast skies and night lamps would otherwise miss. */
class Contact {
  readonly mesh: THREE.InstancedMesh;
  private a: THREE.InstancedBufferAttribute;
  constructor(n: number) {
    const g = new THREE.PlaneGeometry(2.9, 5.5).rotateX(-Math.PI / 2);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(n), 1); this.a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iK', this.a);
    this.mesh = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
      blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      vertexShader: 'attribute float iK; varying vec2 vP; varying float vK; void main(){ vP = position.xz; vK = iK; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4( position.x, 0.02, position.z, 1.0 ); }',
      fragmentShader: /* glsl */ `
varying vec2 vP; varying float vK;
void main() {
	vec2 q = max( abs( vP ) - vec2( 0.62, 1.86 ), 0.0 ); float d = length( q );
	float a = exp( - d * d * 5.5 ) * 0.72;
	// Tyres press the darkest spots.
	vec2 t = vec2( abs( vP.x ) - 0.8, min( abs( vP.y - 1.33 ), abs( vP.y + 1.12 ) ) );
	a = max( a, 0.9 * exp( - dot( t * vec2( 5.6, 4.2 ), t * vec2( 5.6, 4.2 ) ) ) );
	gl_FragColor = vec4( vec3( 1.0 - a * vK ), 1.0 );
}`,
    }), n);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.mesh.frustumCulled = false; this.mesh.renderOrder = -3;
  }
  update(poses: CarPose[], k: number) {
    let n = 0;
    for (const p of poses) if (p.visible && !p.ghost && n < this.mesh.instanceMatrix.count) { p.matrix.toArray(this.mesh.instanceMatrix.array, n * 16); this.a.setX(n++, k); }
    this.mesh.count = n; this.mesh.instanceMatrix.needsUpdate = true; this.a.needsUpdate = true;
  }
  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.dispose(); }
}

const WHITE = [0.86, 0.87, 0.89] as const, WATER = [0.92, 0.96, 1] as const, SNOW = [0.95, 0.97, 1] as const;

/** One car's worth of input for the effects. */
export interface FxCar { id: number; sim: CarSim; pose: CarPose }

/** Weather around the camera and everything the tyres throw up. */
export class Effects {
  readonly group = new THREE.Group();
  readonly puffs: Puffs;
  readonly debris: Debris;
  private rain: Fall;
  private snow: Fall;
  private splash: Splashes;
  private skids: Skids;
  private contact: Contact;
  private amb = { value: new THREE.Color(1, 1, 1) };
  private wind = new THREE.Vector2();
  private vel = new THREE.Vector3();
  private lastCam = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private cam = new THREE.Vector3();
  private r = new Rng(17);
  private due = new Float32Array(96);
  private flashAt = 9;
  private flash = 0;
  /** called when lightning strikes, with its distance in metres */
  onThunder: (dist: number) => void = () => {};
  /** height of the road at a point, or null away from it */
  ground: (x: number, z: number) => number | null = () => null;
  /** 0..1 how sheltered a spot is from rain and snow */
  cover: (x: number, z: number) => number = () => 0;
  /** colour of loose dirt beside this track */
  dirt: readonly [number, number, number] = [0.42, 0.34, 0.24];

  constructor(private stage: Stage) {
    const k = stage.q.particles;
    this.rain = new Fall(Math.round(5200 * k), false, this.amb); this.snow = new Fall(Math.round(5600 * k), true, this.amb);
    this.splash = new Splashes(Math.round(420 * k), this.amb); this.puffs = new Puffs(Math.min(1400, Math.round(900 * k)), this.amb);
    this.skids = new Skids(3000); this.contact = new Contact(14); this.debris = new Debris(stage.q.id === 'low' ? 120 : 480);
    for (const m of [this.rain.mesh, this.snow.mesh, this.splash.mesh, this.puffs.mesh, this.skids.mesh, this.contact.mesh, this.debris.mesh]) { m.matrixAutoUpdate = false; this.group.add(m); }
    stage.scene.add(this.group);
  }

  /** Forgets marks and particles, for a new track or weather. */
  reset() {
    this.puffs.clear(); this.skids.clear(); this.debris.clear(); this.flash = 0; G.uFlash.value = 0; this.flashAt = 5 + this.r.next() * 9;
    this.lastCam.set(NaN, 0, 0);
  }

  update(dt: number, cars: FxCar[], poses: CarPose[], inside: boolean, hero: CarPose) {
    const { stage } = this, cam = stage.camera, wx = G.uWx.value, w = G.uCloud.value.w, t = G.uTime.value;
    cam.updateMatrixWorld();
    this.cam.setFromMatrixPosition(cam.matrixWorld);
    this.wind.set(w * (2.6 + 1.2 * Math.sin(t * 0.31)), w * (1.1 + 1.3 * Math.sin(t * 0.23 + 2)));
    if (Number.isNaN(this.lastCam.x)) this.lastCam.copy(this.cam);
    if (dt > 0) { this.vel.subVectors(this.cam, this.lastCam).divideScalar(dt); if (this.vel.lengthSq() > 160 * 160) this.vel.set(0, 0, 0); }
    this.lastCam.copy(this.cam);
    // Ambient brightness of floating things follows the sky.
    const sky = stage.sky.ambient, night = G.uNight.value;
    this.amb.value.setRGB(sky.r, sky.g, sky.b).multiplyScalar(stage.env?.envPower ?? 1);
    this.rain.update(dt, wx.z, cam, this.vel, this.wind, stage.post.height, hero.matrix);
    this.snow.update(dt, stage.env?.snowfall ?? 0, cam, this.vel, this.wind, stage.post.height, hero.matrix);
    cam.getWorldDirection(this.fwd); this.fwd.y = 0; this.fwd.normalize();
    this.splash.update(dt, wx.z * (1 - this.cover(this.cam.x, this.cam.z)) * smooth(26, 8, this.vel.length() * 0.6), this.cam, this.fwd, this.ground);
    this.contact.update(poses, 0.92 - 0.2 * sat(stage.env?.sunPower ?? 0) * (1 - night));
    if (dt > 0) for (const c of cars) this.car(c, dt, this.cover(c.sim.px, c.sim.pz) > 0.5 ? DRY : wx);
    this.skids.flush();
    this.debris.update(dt, this.wind, this.ground);
    this.puffs.update(dt, this.cam, this.wind, this.ground);
    this.storm(dt, wx.z);
    stage.post.lensRain = inside ? 0 : (1 - this.cover(this.cam.x, this.cam.z)) * wx.z * 0.32 * smooth(0.3, 1, wx.z);
  }

  /** Everything that flies off when a car hits something at `v` m/s. (nx, nz) points into the car. */
  impact(sim: CarSim, body: readonly [number, number, number], v: number, x: number, z: number, nx: number, nz: number, what: 'tree' | 'wall' | 'car' | 'metal') {
    const y = sim.py, r = this.r, P = this.puffs, D = this.debris, k = sat((v - 3) / 17), rate = this.stage.q.particles, j = (a: number) => (r.next() - 0.5) * 2 * a;
    const bx = nx * v * 0.3 + sim.vx * 0.4, bz = nz * v * 0.3 + sim.vz * 0.4;
    if (what === 'tree') {
      // The crown shakes and lets go of its leaves; bark splinters at the trunk.
      const snow = G.uWx.value.w > 0.5, tx = x - nx * 0.4, tz = z - nz * 0.4;
      for (let i = 0; i < 3; i++) D.burst(Bit.Leaf, Math.round((8 + 26 * k) * rate), tx, y + 2.6 + i * 1.3, tz, 0, -0.4, 0, 1.6, 0.085, i === 1 ? [0.2, 0.17, 0.05] : [0.09, 0.15, 0.04], 1.7);
      D.burst(Bit.Bark, Math.round(3 + 12 * k), x, y + 0.2, z, bx, 1.5, bz, 2.6, 0.12, [0.16, 0.11, 0.07]);
      for (let i = 0; i < (snow ? 26 : 7) * rate * (0.4 + k); i++) P.emit(snow ? Puff.Snow : Puff.Dust, tx + j(1.6), y + 1.2 + r.next() * 3.6, tz + j(1.6), j(0.8), -0.8, j(0.8), snow ? 1.2 : 0.35, snow ? 2 : 1.3, snow ? SNOW : this.dirt);
    } else for (let i = 0; i < (8 + 34 * k) * rate; i++) P.emit(Puff.Spark, x, y + j(0.3), z, bx * r.next() + j(5), r.next() * 4.2, bz * r.next() + j(5), 1, 1, [1, 0.55 + 0.25 * r.next(), 0.2]);
    if (what === 'wall') for (let i = 0; i < 9 * k * rate; i++) P.emit(Puff.Dust, x + j(0.4), y + j(0.3), z + j(0.4), bx * 0.4 + j(1.4), 0.5 + r.next(), bz * 0.4 + j(1.4), 0.8, 1.3, [0.62, 0.6, 0.57]);
    if (v > 5) D.burst(Bit.Shard, Math.round(2 + 13 * k), x, y, z, bx, 1.8, bz, 2.8, 0.2, body);
    if (v > 5) D.burst(Bit.Shard, Math.round(2 + 8 * k), x, y - 0.1, z, bx, 1.4, bz, 2.6, 0.17, [0.02, 0.02, 0.022]);
    if (v > 8) D.burst(Bit.Glass, Math.round(26 * k * rate), x, y + 0.2, z, bx, 2.2, bz, 3.2, 0.035, [0.75, 0.85, 0.88]);
  }

  /** Steam from a broken radiator, darker smoke when it is really bad. */
  private steam(sim: CarSim, pose: CarPose, id: number, dt: number) {
    const d = pose.dmg, front = Math.max(d[0]!, d[1]!, d[2]!), rear = Math.max(d[5]!, d[6]!, d[7]!), r = this.r, F = sim.axis(2), U = sim.axis(1);
    [front, rear].forEach((k, i) => {
      if (k < 0.55) return;
      const key = 64 + ((id * 2 + i) & 31), a = i ? -1.75 : 1.6, dark = k > 0.85 && i === 0 ? 0.32 : 0.8;
      this.due[key]! += dt * (6 + 26 * (k - 0.55)) * this.stage.q.particles;
      while (this.due[key]! >= 1) {
        this.due[key]!--;
        const o = (r.next() - 0.5) * 0.7, L = sim.axis(0);
        this.puffs.emit(Puff.Smoke, pose.pos.x + F[0] * a + L[0] * o + U[0] * 0.75, pose.pos.y + F[1] * a + U[1] * 0.75, pose.pos.z + F[2] * a + L[2] * o + U[2] * 0.75, sim.vx * 0.55, 1.1 + r.next() * 0.7, sim.vz * 0.55, 0.5 + 0.5 * k, 0.9, [dark, dark, dark * 1.03]);
      }
    });
  }

  private storm(dt: number, rain: number) {
    if (rain > 0.8 && (this.flashAt -= dt) < 0) {
      this.flashAt = 7 + this.r.next() * 16; this.flash = 0.7 + this.r.next() * 0.6;
      this.onThunder(400 + this.r.next() * 2200);
    }
    this.flash *= Math.exp(-dt * 5.5);
    // Lightning stutters.
    G.uFlash.value = this.flash > 0.02 ? this.flash * (Math.sin(G.uTime.value * 71) > -0.2 ? 1 : 0.25) : 0;
  }

  private car({ id, sim, pose }: FxCar, dt: number, wx: THREE.Vector4) {
    const near = pose.pos.distanceToSquared(this.cam) < 150 * 150, v = Math.abs(sim.speed), r = this.r, L = sim.axis(0), F = sim.axis(2), P = this.puffs, rate = this.stage.q.particles;
    const wet = wx.x, rain = Math.max(wx.z, wet > 0.5 ? 0.4 : 0), cover = wx.w;
    sim.wheels.forEach((q, i) => {
      const key = (id * 4 + i) & 63, half = i < 2 ? 0.115 : 0.14, road = q.kind === Surf.Road || q.kind === Surf.Kerb || q.kind === Surf.Paved, soft = !road;
      const slide = q.ground ? Math.hypot(q.slipLat, q.slipLong * Math.max(v, 2.6)) : 0, over = q.ground ? smooth(1.15, 2.6, q.slip) * smooth(1.5, 6, slide) : 0;
      if (near) {
        const mark = !q.ground || pose.ghost ? 0 : cover > 0.5 ? (v > 0.6 ? 0.3 + 0.3 * over : 0) : soft ? (v > 1.5 ? 0.32 : 0) : over * (1 - 0.75 * wet) * clamp(q.load / 4200, 0.3, 1.1) * 0.82;
        this.skids.lay(key, q.x, q.y + 0.012, q.z, L[0], L[2], half, mark, cover > 0.5);
      } else this.skids.lay(key, 0, 0, 0, 0, 0, 0, 0, false);
      if (!near || !q.ground) return;
      const push = (n: number, f: () => void) => {
        // Fractions carry over, so slow trickles still come out evenly.
        this.due[key]! += n * dt * rate;
        for (let c = 0; this.due[key]! >= 1 && c < 6; c++) { this.due[key]!--; f(); }
        if (this.due[key]! > 2) this.due[key] = 0;
      };
      const back = 0.3, bx = q.x - F[0] * back, bz = q.z - F[2] * back, j = (a: number) => (r.next() - 0.5) * a;
      if (cover > 0.5) {
        if (v > 5) push((4 + v * 0.42 + over * 34) * (soft ? 1.8 : 1), () => { const u = r.next(); P.emit(Puff.Snow, bx + j(0.3), q.y + 0.08, bz + j(0.3), sim.vx * (0.35 + 0.3 * u) + j(1.6), 0.6 + v * 0.026 * u + over, sim.vz * (0.35 + 0.3 * u) + j(1.6), 0.55 + 0.5 * sat(v / 40) + over * 0.4, 0.8 + v * 0.012, SNOW); });
      } else if (soft) {
        if (v > 4) {
          const k = sat(v / 28) + over;
          push((wet > 0.5 ? 5 : 15) * k, () => { const u = r.next(), c = this.dirt, d = wet > 0.5 ? 0.42 : 1; P.emit(Puff.Dust, bx + j(0.3), q.y + 0.1, bz + j(0.3), sim.vx * 0.4 * u + j(2), 0.7 + 1.3 * u, sim.vz * 0.4 * u + j(2), 0.8 * Math.min(k, 1.2), 1, [c[0] * d, c[1] * d, c[2] * d]); if (r.next() < 0.5) P.emit(Puff.Grit, bx, q.y + 0.05, bz, sim.vx * (0.3 + 0.5 * u) + j(3), 2 + 3 * u, sim.vz * (0.3 + 0.5 * u) + j(3), 1, 0.6 + u, [c[0] * 0.5, c[1] * 0.5, c[2] * 0.5]); });
        }
      } else if (wet > 0.5) {
        const k = smooth(6, 42, v) * (0.35 + 0.65 * rain);
        if (k > 0.02) push(46 * k * (i > 1 ? 1 : 0.55), () => { const u = r.next(); P.emit(Puff.Spray, bx + j(0.35), q.y + 0.1, bz + j(0.35), sim.vx * (0.42 + 0.3 * u) + j(2.2), 1.1 + v * 0.045 * u, sim.vz * (0.42 + 0.3 * u) + j(2.2), 0.62 + 0.6 * k, 0.9 + v * 0.016, WATER); });
      } else if (over > 0.12) push(34 * over, () => P.emit(Puff.Smoke, bx + j(0.25), q.y + 0.08, bz + j(0.25), sim.vx * 0.22 + j(1), 0.35 + r.next() * 0.5, sim.vz * 0.22 + j(1), 0.5 + 0.7 * over, 1, WHITE));
    });
    if (near && !pose.ghost) this.steam(sim, pose, id, dt);
    if (near && (sim.scrape > 0.15 || sim.hit > 4)) {
      const y = pose.pos.y + 0.35, n = Math.min(10, (sim.scrape * 90 * dt + (sim.hit > 4 ? 5 : 0)) * rate + r.next());
      for (let i = 1; i < n; i++) { const u = r.next(); P.emit(Puff.Spark, sim.hitX, y + (r.next() - 0.5) * 0.4, sim.hitZ, sim.vx * (0.3 + 0.6 * u) + (r.next() - 0.5) * 5, r.next() * 3.4, sim.vz * (0.3 + 0.6 * u) + (r.next() - 0.5) * 5, 1, 0.8 + 0.6 * u, [1, 0.42 + 0.3 * u, 0.12]); }
    }
  }

  dispose() {
    this.group.removeFromParent();
    for (const p of [this.rain, this.snow, this.splash, this.puffs, this.skids, this.contact, this.debris]) p.dispose();
  }
}
