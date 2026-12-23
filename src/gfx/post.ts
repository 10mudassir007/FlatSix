import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { G } from './globals';
import type { Quality } from './quality';

/** Most cars that get their own motion vectors. */
const MAX_BOXES = 6;

export interface Grade {
  exposure: number;
  /** multiplied into shadows, mids and highlights */
  lift: [number, number, number];
  gamma: [number, number, number];
  gain: [number, number, number];
  saturation: number;
  contrast: number;
  vignette: number;
  bloom: number;
  grain: number;
  aberration: number;
  /** 0 punchy film curve .. 1 soft curve that holds colour in bright neon */
  agx: number;
}

export interface MotionBox {
  cur: THREE.Matrix4;
  prev: THREE.Matrix4;
}

const VERT = 'varying vec2 vUv;\nvoid main(){ vUv = uv; gl_Position = vec4( position.xy, 1.0, 1.0 ); }';
const mk = (frag: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, unknown> = {}) =>
  new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: `varying vec2 vUv;\n${frag}`, uniforms, defines,
    depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
  });

/** Evenly spread numbers in 0..1. */
const halton = (i: number, b: number) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };

const LUMA = 'float luma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }\n';

export class Post {
  readonly main: THREE.WebGLRenderTarget;
  private half: THREE.WebGLRenderTarget;
  private ao: THREE.WebGLRenderTarget | null = null;
  private aoB: THREE.WebGLRenderTarget | null = null;
  private vel: THREE.WebGLRenderTarget | null = null;
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  private ldr: THREE.WebGLRenderTarget;
  private quad = new FullScreenQuad();
  private mDepth: THREE.ShaderMaterial;
  private mAO: THREE.ShaderMaterial;
  private mAOBlur: THREE.ShaderMaterial;
  private mVel: THREE.ShaderMaterial;
  private mDown: THREE.ShaderMaterial;
  private mUp: THREE.ShaderMaterial;
  private mFinal: THREE.ShaderMaterial;
  private mPresent: THREE.ShaderMaterial;
  /** Rebuilds a full-size, smooth-edged picture from several smaller, slightly shifted ones. */
  private mTaa: THREE.ShaderMaterial | null = null;
  private hist: THREE.WebGLRenderTarget[] = [];
  private turn = 0;
  private readonly taa: boolean;
  /** whether the glow is blended back up to half size, or only to a quarter */
  private readonly fineGlow: boolean;
  /** this frame's shift, as a fraction of the picture */
  private jit = new THREE.Vector2();
  private plain = new THREE.Matrix4();
  /** inverse projection without the shift, for anything that must not tremble */
  readonly plainInverse = new THREE.Matrix4();
  private shifted = new THREE.Matrix4();
  private prevVP = new THREE.Matrix4();
  private vp = new THREE.Matrix4();
  private boxInv = Array.from({ length: MAX_BOXES }, () => new THREE.Matrix4());
  private boxMot = Array.from({ length: MAX_BOXES }, () => new THREE.Matrix4());
  private hasPrev = false;
  /** size the scene is drawn at */
  width = 1;
  height = 1;
  /** size of the finished picture */
  outW = 1;
  outH = 1;
  /** 0..1 rain on the lens */
  lensRain = 0;
  blurScale = 1;
  /** metres from the eye that never blur, for cockpit views */
  stillWithin = 0;
  fade = 0;
  fadeColor = new THREE.Color(0, 0, 0);
  flashWhite = 0;
  speedLines = 0;

  constructor(private gl: THREE.WebGLRenderer, private q: Quality) {
    this.taa = q.taa;
    const type = q.hdr16 ? THREE.HalfFloatType : THREE.UnsignedInt101111Type;
    const format = q.hdr16 ? THREE.RGBAFormat : THREE.RGBFormat;
    const depth = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.main = new THREE.WebGLRenderTarget(4, 4, { type, format, samples: q.samples, depthTexture: depth, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
    const lin = { type, format, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter } as const;
    this.half = new THREE.WebGLRenderTarget(2, 2, { type: THREE.FloatType, format: THREE.RedFormat, depthBuffer: false, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
    if (q.ao) {
      const o = { type: THREE.UnsignedByteType, format: THREE.RedFormat, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter } as const;
      this.ao = new THREE.WebGLRenderTarget(2, 2, o);
      this.aoB = new THREE.WebGLRenderTarget(2, 2, o);
    }
    if (q.motionBlur)
      this.vel = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
    // Glow has no use for more than 11 bits a channel, and half the memory traffic is worth having.
    const glow = { ...lin, type: THREE.UnsignedInt101111Type, format: THREE.RGBFormat } as const;
    for (let i = 0; i < q.bloomMips; i++) {
      // The first one is also what wet roads reflect; they need blurred versions of it.
      this.down.push(new THREE.WebGLRenderTarget(2, 2, i === 0 && q.ssrSteps ? { ...glow, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter } : glow));
      if (i < q.bloomMips - 1) this.up.push(new THREE.WebGLRenderTarget(2, 2, glow));
    }
    this.fineGlow = q.bloomMips > 5;
    if (this.taa) this.hist = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, lin));
    this.ldr = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });

    this.mDepth = mk(
      /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec2 uNF;
void main() {
	ivec2 p = ivec2( gl_FragCoord.xy ) * 2;
	float a = texelFetch( tDepth, p, 0 ).r, b = texelFetch( tDepth, p + ivec2( 1, 1 ), 0 ).r;
	float d = min( a, b );
	gl_FragColor = vec4( uNF.x * uNF.y / ( uNF.y - d * ( uNF.y - uNF.x ) ), 0.0, 0.0, 1.0 );
}`,
      { tDepth: { value: depth }, uNF: { value: new THREE.Vector2() } },
    );

    this.mAO = mk(
      /* glsl */ `
uniform highp sampler2D tHalf;
uniform vec4 uProj;
uniform vec2 uTexel;
uniform float uFrame;
vec3 vpos( vec2 uv ) { float z = textureLod( tHalf, uv, 0.0 ).r; return vec3( ( uv * 2.0 - 1.0 + uProj.zw ) * uProj.xy * z, - z ); }
void main() {
	vec3 p = vpos( vUv );
	if ( - p.z > 220.0 ) { gl_FragColor = vec4( 1.0 ); return; }
	vec3 r = vpos( vUv + vec2( uTexel.x, 0.0 ) ), l = vpos( vUv - vec2( uTexel.x, 0.0 ) );
	vec3 t = vpos( vUv + vec2( 0.0, uTexel.y ) ), b = vpos( vUv - vec2( 0.0, uTexel.y ) );
	vec3 dx = abs( r.z - p.z ) < abs( l.z - p.z ) ? r - p : p - l;
	vec3 dy = abs( t.z - p.z ) < abs( b.z - p.z ) ? t - p : p - b;
	vec3 n = normalize( cross( dx, dy ) );
	// World radius grows with distance so far trees and walls still ground themselves.
	float R = mix( 0.55, 3.2, smoothstep( 4.0, 90.0, - p.z ) );
	vec2 sr = min( vec2( R / uProj.x, R / uProj.y ) * 0.5 / - p.z, vec2( 0.16 ) );
	float ph = fract( 52.9829189 * fract( dot( gl_FragCoord.xy + uFrame * 5.588, vec2( 0.06711056, 0.00583715 ) ) ) );
	float occ = 0.0;
	for ( int i = 0; i < AO_TAPS; i ++ ) {
		float k = ( float( i ) + ph ) / float( AO_TAPS );
		float a = 2.3999632 * float( i ) + ph * 6.2831853;
		vec3 v = vpos( vUv + vec2( cos( a ), sin( a ) ) * sr * sqrt( k ) ) - p;
		float d2 = dot( v, v );
		occ += max( dot( v, n ) - 0.012 * - p.z * 0.12 - 0.012, 0.0 ) / ( d2 + 0.02 ) * R * smoothstep( R * R * 1.6, R * R * 0.2, d2 );
	}
	float ao = max( 1.0 - occ * 1.35 / float( AO_TAPS ), 0.0 );
	gl_FragColor = vec4( mix( pow( ao, 1.35 ), 1.0, smoothstep( 120.0, 220.0, - p.z ) ), 0.0, 0.0, 1.0 );
}`,
      { tHalf: { value: this.half.texture }, uProj: { value: new THREE.Vector4() }, uTexel: { value: new THREE.Vector2() }, uFrame: { value: 0 } },
      { AO_TAPS: Math.max(q.ao, 1) },
    );
    this.mAOBlur = mk(
      /* glsl */ `
uniform sampler2D tAO;
uniform highp sampler2D tHalf;
uniform vec2 uDir;
void main() {
	float z = texture2D( tHalf, vUv ).r, s = texture2D( tAO, vUv ).r, w = 1.0;
	for ( int i = 1; i < 4; i ++ ) {
		for ( int k = - 1; k < 2; k += 2 ) {
			vec2 u = vUv + uDir * float( i * k );
			float dz = abs( texture2D( tHalf, u ).r - z ) / ( z * 0.04 + 0.05 );
			float g = exp( - float( i * i ) * 0.16 ) * max( 0.0, 1.0 - dz );
			s += texture2D( tAO, u ).r * g; w += g;
		}
	}
	gl_FragColor = vec4( s / w, 0.0, 0.0, 1.0 );
}`,
      { tAO: { value: null }, tHalf: { value: this.half.texture }, uDir: { value: new THREE.Vector2() } },
    );

    if (this.taa)
      this.mTaa = mk(
        /* glsl */ `
uniform sampler2D tCur, tHist, tAO;
uniform highp sampler2D tDepth;
uniform vec4 uR, uO; // size and texel of the drawn picture, and of the finished one
uniform vec4 uProj;
uniform vec2 uJit, uNF, uK; // shift of this frame, clip planes, exposure and whether history is usable
uniform mat4 uCam, uPrevVP;
uniform mat4 uBoxInv[ ${MAX_BOXES} ];
uniform mat4 uBoxMot[ ${MAX_BOXES} ];
uniform int uBoxes;
// Averaging happens on a compressed scale, so one glaring pixel cannot outvote its neighbours.
vec3 squash( vec3 c ) { c = max( c, 0.0 ) * uK.x; return c / ( 1.0 + max( c.r, max( c.g, c.b ) ) ); }
vec3 unsquash( vec3 c ) { return c / ( max( 1.0 - max( c.r, max( c.g, c.b ) ), 0.002 ) * uK.x ); }
vec3 toY( vec3 c ) { return vec3( dot( c, vec3( 0.25, 0.5, 0.25 ) ), 0.5 * ( c.r - c.b ), dot( c, vec3( - 0.25, 0.5, - 0.25 ) ) ); }
vec3 fromY( vec3 c ) { float t = c.x - c.z; return vec3( t + c.y, c.x + c.z, t - c.y ); }
vec3 was( vec2 p ) { return squash( textureLod( tHist, p, 0.0 ).rgb ); }
// Sharp (Catmull-Rom) lookup, so detail survives being moved every frame.
vec3 history( vec2 uv ) {
	vec2 p = uv * uO.xy, c = floor( p - 0.5 ) + 0.5, f = p - c;
	vec2 w0 = f * ( - 0.5 + f * ( 1.0 - 0.5 * f ) ), w1 = 1.0 + f * f * ( - 2.5 + 1.5 * f ), w2 = f * ( 0.5 + f * ( 2.0 - 1.5 * f ) ), w3 = f * f * ( - 0.5 + 0.5 * f );
	vec2 w = w1 + w2, a = ( c - 1.0 ) * uO.zw, b = ( c + w2 / w ) * uO.zw, d = ( c + 2.0 ) * uO.zw;
	float k0 = w.x * w0.y, k1 = w0.x * w.y, k2 = w.x * w.y, k3 = w3.x * w.y, k4 = w.x * w3.y;
	vec3 s = was( vec2( b.x, a.y ) ) * k0 + was( vec2( a.x, b.y ) ) * k1 + was( b ) * k2 + was( vec2( d.x, b.y ) ) * k3 + was( vec2( b.x, d.y ) ) * k4;
	return max( s / ( k0 + k1 + k2 + k3 + k4 ), 0.0 );
}
void main() {
	vec2 p = ( vUv + uJit ) * uR.xy;
	ivec2 ip = ivec2( floor( p ) ), hi = ivec2( uR.xy ) - 1, bp = ip;
	vec2 f = p - vec2( ip ) - 0.5;
	float ratio = uO.x * uR.z, ws = 0.0, live = 0.0, near = 1.0;
	vec3 sum = vec3( 0.0 ), m1 = vec3( 0.0 ), m2 = vec3( 0.0 ), lo = vec3( 9.0 ), top = vec3( - 9.0 );
	for ( int i = 0; i < 5; i ++ ) {
		// The pixel itself and its four neighbours.
		ivec2 off = i == 0 ? ivec2( 0 ) : i == 1 ? ivec2( 1, 0 ) : i == 2 ? ivec2( - 1, 0 ) : i == 3 ? ivec2( 0, 1 ) : ivec2( 0, - 1 );
		ivec2 q = clamp( ip + off, ivec2( 0 ), hi );
		vec4 s = texelFetch( tCur, q, 0 );
		vec3 c = toY( squash( s.rgb ) );
		vec2 o = vec2( off ) - f;
		float w = exp( - 2.29 * ratio * dot( o, o ) );
		sum += c * w; ws += w; m1 += c; m2 += c * c; lo = min( lo, c ); top = max( top, c );
		live += clamp( ( 1.0 - s.a ) * 3.0, 0.0, 1.0 ) * w;
		// Edges follow whatever is in front of them.
		float z = texelFetch( tDepth, q, 0 ).r;
		if ( z < near ) { near = z; bp = q; }
	}
	vec3 cur = sum / ws; live /= ws; m1 /= 5.0;
	vec3 dev = sqrt( max( m2 / 5.0 - m1 * m1, 0.0 ) );

	// Where was this spot in the last frame? Cars carry their own motion.
	vec2 at = ( vec2( bp ) + 0.5 ) * uR.zw;
	float z = uNF.x * uNF.y / ( uNF.y - near * ( uNF.y - uNF.x ) );
	vec4 w = uCam * vec4( ( at * 2.0 - 1.0 + uProj.zw ) * uProj.xy * z, - z, 1.0 ), o = w;
	if ( z < 90.0 ) {
		for ( int i = 0; i < uBoxes; i ++ ) {
			vec3 q = ( uBoxInv[ i ] * w ).xyz;
			if ( abs( q.x ) < 1.14 && q.y > 0.035 && q.y < 1.55 && abs( q.z ) < 2.45 ) { o = uBoxMot[ i ] * w; break; }
		}
	}
	vec4 pc = uPrevVP * o;
	vec2 vel = pc.w > 0.02 ? at - uJit - ( pc.xy / pc.w * 0.5 + 0.5 ) : vec2( 0.0 ), h = vUv - vel;
	float mv = length( vel * uO.xy );

	#ifdef HAS_AO
	{
		// Contact shading belongs to ambient light, so bright sunlit pixels keep most of theirs.
		float l = cur.x / max( 1.0 - cur.x, 0.02 ), k = mix( texture2D( tAO, vUv + uJit ).r, 1.0, smoothstep( 0.6, 5.0, l ) * 0.6 );
		cur *= k; m1 *= k; dev *= k; lo *= vec3( k ); top *= vec3( k );
	}
	#endif
	float a = 1.0;
	vec3 old = cur;
	if ( uK.y > 0.5 && h.x > 0.0 && h.y > 0.0 && h.x < 1.0 && h.y < 1.0 ) {
		old = toY( history( h ) );
		// History may only hold what the neighbourhood could plausibly show now.
		vec3 e = dev * mix( 1.7, 1.05, smoothstep( 0.2, 5.0, mv ) ) + 0.0015, d = old - m1, r = abs( d ) / e;
		float t = max( r.x, max( r.y, r.z ) );
		if ( t > 1.0 ) old = m1 + d / t;
		old = clamp( old, lo - 0.004, top + 0.004 );
		// Trust this frame most where one of its samples landed right on the pixel.
		a = mix( 0.05, 0.1, smoothstep( 0.0, 4.0, mv ) ) * mix( 0.4, 1.5, exp( - 1.8 * ratio * ratio * dot( f, f ) ) );
		a = max( a, live * 0.8 );
	}
	gl_FragColor = vec4( max( unsquash( fromY( mix( old, cur, a ) ) ), 0.0 ), 1.0 );
}`,
        {
          tCur: { value: this.main.texture }, tHist: { value: null }, tAO: { value: this.ao?.texture ?? null }, tDepth: { value: depth },
          uR: { value: new THREE.Vector4() }, uO: { value: new THREE.Vector4() }, uProj: { value: new THREE.Vector4() }, uJit: { value: this.jit }, uNF: { value: new THREE.Vector2() }, uK: { value: new THREE.Vector2(1, 0) },
          uCam: { value: new THREE.Matrix4() }, uPrevVP: { value: this.prevVP }, uBoxInv: { value: this.boxInv }, uBoxMot: { value: this.boxMot }, uBoxes: { value: 0 },
        },
        q.ao ? { HAS_AO: 1 } : {},
      );

    this.mVel = mk(
      /* glsl */ `
uniform highp sampler2D tHalf;
uniform vec4 uProj;
uniform mat4 uCam;
uniform mat4 uPrevVP;
uniform mat4 uBoxInv[ ${MAX_BOXES} ];
uniform mat4 uBoxMot[ ${MAX_BOXES} ];
uniform int uBoxes;
uniform vec2 uMax;
uniform float uShutter;
uniform float uNear;
uniform vec2 uJit;
void main() {
	float z = texture2D( tHalf, vUv ).r;
	// The cabin moves with the driver's head, so it never streaks.
	if ( z < uNear ) { gl_FragColor = vec4( 0.0, 0.0, 0.0, 1.0 ); return; }
	vec4 w = uCam * vec4( ( vUv * 2.0 - 1.0 + uProj.zw ) * uProj.xy * z, - z, 1.0 );
	vec4 o = w;
	for ( int i = 0; i < uBoxes; i ++ ) {
		vec3 q = ( uBoxInv[ i ] * w ).xyz;
		// Leave the contact patch out so the road under the car still streaks.
		if ( abs( q.x ) < 1.12 && q.y > 0.05 && q.y < 1.5 && abs( q.z ) < 2.45 ) { o = uBoxMot[ i ] * w; break; }
	}
	vec4 pc = uPrevVP * o;
	vec2 v = pc.w > 0.05 ? ( vUv - uJit - ( pc.xy / pc.w * 0.5 + 0.5 ) ) * uShutter : vec2( 0.0 );
	float l = length( v / uMax );
	gl_FragColor = vec4( l > 1.0 ? v / l : v, 0.0, 1.0 );
}`,
      {
        tHalf: { value: this.half.texture }, uProj: { value: new THREE.Vector4() }, uCam: { value: new THREE.Matrix4() },
        uPrevVP: { value: this.prevVP }, uBoxInv: { value: this.boxInv }, uBoxMot: { value: this.boxMot }, uBoxes: { value: 0 },
        uMax: { value: new THREE.Vector2(0.05, 0.05) }, uShutter: { value: 1 }, uNear: { value: 0 }, uJit: { value: this.jit },
      },
    );

    this.mDown = mk(
      /* glsl */ `
${LUMA}
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uFirst;
vec3 s( float x, float y ) { return texture2D( tSrc, vUv + vec2( x, y ) * uTexel ).rgb; }
vec3 k( vec3 c ) { return c / ( 1.0 + luma( c ) * 0.25 ); }
void main() {
	#ifdef QUICK
	if ( uFirst > 0.5 ) {
		// The rebuilt picture is already steady, so a plain average will do.
		vec3 q = ( k( s( - 1., 1. ) ) + k( s( 1., 1. ) ) + k( s( - 1., - 1. ) ) + k( s( 1., - 1. ) ) ) * 0.25;
		gl_FragColor = vec4( min( q / max( 1.0 - luma( q ) * 0.25, 0.02 ), vec3( 90.0 ) ), 1.0 );
		return;
	}
	#endif
	vec3 a = s( - 2., 2. ), b = s( 0., 2. ), c = s( 2., 2. ), d = s( - 2., 0. ), e = s( 0., 0. ), f = s( 2., 0. );
	vec3 g = s( - 2., - 2. ), h = s( 0., - 2. ), i = s( 2., - 2. ), j = s( - 1., 1. ), l = s( 1., 1. ), m = s( - 1., - 1. ), n = s( 1., - 1. );
	vec3 o;
	if ( uFirst > 0.5 ) {
		// Weight by brightness once, so single hot pixels do not flicker.
		vec3 g0 = k( ( j + l + m + n ) * 0.25 ), g1 = k( ( a + b + d + e ) * 0.25 ), g2 = k( ( b + c + e + f ) * 0.25 ), g3 = k( ( d + e + g + h ) * 0.25 ), g4 = k( ( e + f + h + i ) * 0.25 );
		o = g0 * 0.5 + ( g1 + g2 + g3 + g4 ) * 0.125;
		o = o / max( 1.0 - luma( o ) * 0.25, 0.02 );
		o = min( o, vec3( 90.0 ) );
	} else o = e * 0.125 + ( a + c + g + i ) * 0.03125 + ( b + d + f + h ) * 0.0625 + ( j + l + m + n ) * 0.125;
	gl_FragColor = vec4( max( o, 0.0 ), 1.0 );
}`,
      { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } },
      this.taa && !this.fineGlow ? { QUICK: 1 } : {},
    );
    this.mUp = mk(
      /* glsl */ `
uniform sampler2D tSrc, tAdd;
uniform vec2 uTexel;
uniform float uMix;
vec3 s( float x, float y ) { return texture2D( tSrc, vUv + vec2( x, y ) * uTexel ).rgb; }
void main() {
	vec3 b = s( 0., 0. ) * 4.0 + ( s( - 1., 0. ) + s( 1., 0. ) + s( 0., 1. ) + s( 0., - 1. ) ) * 2.0 + s( - 1., 1. ) + s( 1., 1. ) + s( - 1., - 1. ) + s( 1., - 1. );
	gl_FragColor = vec4( mix( texture2D( tAdd, vUv ).rgb, b / 16.0, uMix ), 1.0 );
}`,
      { tSrc: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() }, uMix: { value: 0.62 } },
    );

    this.mFinal = mk(
      /* glsl */ `
${LUMA}
uniform sampler2D tMain, tBloom, tNoise;
uniform sampler2D tAO, tVel;
uniform vec2 uRes;
uniform vec4 uG0; // exposure, saturation, contrast, vignette
uniform vec4 uG1; // bloom, grain, aberration, time
uniform vec3 uLift, uGamma, uGain;
uniform float uTone;
uniform vec4 uFx; // lens rain, fade, white flash, speed
uniform vec3 uFadeCol;

// AgX: holds colour in very bright light far better than a per-channel curve.
vec3 agx( vec3 c ) {
	const mat3 A = mat3( 0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104 );
	c = A * c;
	c = clamp( ( log2( max( c, 1e-10 ) ) + 12.47393 ) / 16.5, 0.0, 1.0 );
	vec3 x2 = c * c, x4 = x2 * x2;
	return 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
}
vec3 agxInv( vec3 c ) {
	const mat3 B = mat3( 1.19687900512017, - 0.0528968517574562, - 0.0529716355144438, - 0.0980208811401368, 1.15190312990417, - 0.0980434501171241, - 0.0990297440797205, - 0.0989611768448433, 1.15107367264116 );
	return B * c;
}

// Filmic curve fitted to ACES: deeper blacks and richer paint than AgX in daylight.
vec3 aces( vec3 c ) {
	c = mat3( 0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777 ) * c;
	vec3 a = c * ( c + 0.0245786 ) - 0.000090537, b = c * ( 0.983729 * c + 0.4329510 ) + 0.238081;
	c = mat3( 1.60475, - 0.10208, - 0.00327, - 0.53108, 1.10813, - 0.07276, - 0.07367, - 0.00605, 1.07602 ) * ( a / b );
	return pow( clamp( c, 0.0, 1.0 ), vec3( 1.0 / 2.2 ) );
}

vec2 drops( vec2 uv, float t, out float mask ) {
	// Rain on the lens: slow beads plus a few running streaks.
	vec2 off = vec2( 0.0 ); mask = 0.0;
	float asp = uRes.x / uRes.y;
	for ( int L = 0; L < 2; L ++ ) {
		float sc = L == 0 ? 7.0 : 15.0;
		vec2 p = uv * vec2( asp, 1.0 ) * sc;
		if ( L == 0 ) p.y += t * 0.55;
		vec2 g = floor( p );
		vec4 r = texture2D( tNoise, ( g + 0.5 ) / 512.0 );
		float life = fract( r.a * 7.0 + t * ( 0.09 + 0.12 * fract( r.a * 31.0 ) ) );
		vec2 c = vec2( 0.2 + 0.6 * fract( r.a * 13.0 ), 0.2 + 0.6 * fract( r.a * 71.0 ) );
		vec2 f = fract( p ) - c;
		f.y *= L == 0 ? 0.62 : 0.85;
		float rad = ( L == 0 ? 0.15 : 0.2 ) * smoothstep( 0.0, 0.12, life ) * ( 1.0 - life ) * step( 0.62, fract( r.a * 53.0 ) );
		float d = length( f );
		float m = smoothstep( rad, rad * 0.5, d );
		off += f / max( rad, 0.01 ) * m * 0.035;
		mask += m;
	}
	return off;
}

void main() {
	vec2 uv = vUv;
	float t = uG1.w, dm = 0.0;
	if ( uFx.x > 0.01 ) { vec2 o = drops( uv, t, dm ); uv = clamp( uv - o * uFx.x, 0.001, 0.999 ); }
	vec2 cd = uv - 0.5;
	vec3 c;
	#if MB_TAPS > 0
	vec2 v = texture2D( tVel, uv ).rg;
	float vl = length( v * uRes );
	if ( vl > 1.2 ) {
		float ph = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5;
		vec4 s = vec4( 0.0 );
		for ( int i = 0; i < MB_TAPS; i ++ ) {
			vec2 u = uv + v * ( ( float( i ) + 0.5 + ph ) / float( MB_TAPS ) - 0.5 );
			float tv = length( texture2D( tVel, u ).rg * uRes );
			// Skip taps that land on something standing still in frame, like your own car.
			float w = 0.02 + smoothstep( 0.12, 0.5, tv / vl );
			s += vec4( min( texture2D( tMain, u ).rgb, vec3( 60.0 ) ), 1.0 ) * w;
		}
		c = s.rgb / s.a;
	} else
	#endif
	{
		c = texture2D( tMain, uv ).rgb;
	}
	float ca = uG1.z * dot( cd, cd );
	if ( ca > 0.0002 ) {
		c.r = mix( c.r, texture2D( tMain, uv - cd * ca ).r, 0.7 );
		c.b = mix( c.b, texture2D( tMain, uv + cd * ca ).b, 0.7 );
	}
	#ifdef HAS_AO
	float ao = texture2D( tAO, uv ).r;
	// Contact shading belongs to ambient light, so bright sunlit pixels keep most of theirs.
	c *= mix( ao, 1.0, smoothstep( 0.6, 5.0, luma( c ) * uG0.x ) * 0.6 );
	#endif
	vec3 bl = texture2D( tBloom, uv ).rgb;
	c = mix( c, bl, min( uG1.x + dm * uFx.x * 0.25, 0.9 ) );
	float vg = 1.0 - uG0.w * smoothstep( 0.18, 0.95, dot( cd, cd ) * 2.4 );
	c *= uG0.x * vg;
	c = max( c, 0.0 );
	// AgX keeps neon from clipping to flat primaries, ACES keeps daylight paint rich.
	c = mix( aces( c * 1.25 ), clamp( agxInv( agx( c ) ), 0.0, 1.0 ), uTone );
	c = pow( max( c * uGain + uLift * ( 1.0 - c ), 0.0 ), 1.0 / uGamma );
	c = ( c - 0.45 ) * uG0.z + 0.45;
	float l = luma( c );
	c = clamp( l + ( c - l ) * uG0.y, 0.0, 1.0 );
	float gr = texture2D( tNoise, gl_FragCoord.xy / 512.0 + fract( vec2( t * 7.13, t * 3.71 ) * 13.7 ) ).a - 0.5;
	c += gr * ( uG1.y * ( 1.0 - 0.6 * l ) + 1.0 / 255.0 );
	c = mix( c, vec3( 1.0 ), uFx.z );
	c = mix( c, uFadeCol, uFx.y );
	gl_FragColor = vec4( c, 1.0 );
}`,
      {
        tMain: { value: this.main.texture }, tBloom: { value: null }, tNoise: G.uNoise, tAO: { value: this.ao?.texture ?? null }, tVel: { value: this.vel?.texture ?? null },
        uRes: { value: new THREE.Vector2() }, uG0: { value: new THREE.Vector4(1, 1, 1, 0.3) }, uG1: { value: new THREE.Vector4(0.04, 0.02, 0, 0) },
        uLift: { value: new THREE.Vector3() }, uGamma: { value: new THREE.Vector3(1, 1, 1) }, uGain: { value: new THREE.Vector3(1, 1, 1) },
        uTone: { value: 0 }, uFx: { value: new THREE.Vector4() }, uFadeCol: { value: this.fadeColor },
      },
      { MB_TAPS: q.motionBlur, ...(q.ao && !this.taa ? { HAS_AO: 1 } : {}) },
    );

    this.mPresent = mk(
      /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uSharp;
${LUMA}
vec3 t( vec2 o ) { return texture2D( tSrc, vUv + o * uTexel ).rgb; }
void main() {
	vec3 m = t( vec2( 0.0 ) );
	#ifdef FXAA
	vec3 nw = t( vec2( - 1., - 1. ) ), ne = t( vec2( 1., - 1. ) ), sw = t( vec2( - 1., 1. ) ), se = t( vec2( 1., 1. ) );
	float lnw = luma( nw ), lne = luma( ne ), lsw = luma( sw ), lse = luma( se ), lm = luma( m );
	float mn = min( lm, min( min( lnw, lne ), min( lsw, lse ) ) ), mx = max( lm, max( max( lnw, lne ), max( lsw, lse ) ) );
	if ( mx - mn > max( 0.03, mx * 0.1 ) ) {
		vec2 d = vec2( - ( ( lnw + lne ) - ( lsw + lse ) ), ( lnw + lsw ) - ( lne + lse ) );
		float rd = max( ( lnw + lne + lsw + lse ) * 0.03125, 0.0078125 );
		d = clamp( d / ( min( abs( d.x ), abs( d.y ) ) + rd ), - 8.0, 8.0 );
		vec3 a = 0.5 * ( t( d * ( 1.0 / 3.0 - 0.5 ) ) + t( d * ( 2.0 / 3.0 - 0.5 ) ) );
		vec3 b = a * 0.5 + 0.25 * ( t( d * - 0.5 ) + t( d * 0.5 ) );
		float lb = luma( b );
		m = ( lb < mn || lb > mx ) ? a : b;
	}
	#endif
	vec3 n = t( vec2( 0., - 1. ) ), s = t( vec2( 0., 1. ) ), e = t( vec2( 1., 0. ) ), w = t( vec2( - 1., 0. ) );
	vec3 lo = min( m, min( min( n, s ), min( e, w ) ) ), hi = max( m, max( max( n, s ), max( e, w ) ) );
	vec3 amp = sqrt( clamp( min( lo, 1.0 - hi ) / max( hi, 0.004 ), 0.0, 1.0 ) );
	vec3 k = - amp * uSharp;
	gl_FragColor = vec4( clamp( ( m + ( n + s + e + w ) * k ) / ( 1.0 + 4.0 * k ), 0.0, 1.0 ), 1.0 );
}`,
      { tSrc: { value: this.ldr.texture }, uTexel: { value: new THREE.Vector2() }, uSharp: { value: this.taa ? 0.17 : 0.13 } },
      q.samples || this.taa ? {} : { FXAA: 1 },
    );
    G.uPrevDepth.value = this.half.texture;
  }

  /** @param w size to draw at  @param W size of the finished picture */
  setSize(w: number, h: number, W = w, H = h) {
    const even = (n: number) => Math.max(16, Math.round(n / 2) * 2);
    w = even(w); h = even(h);
    // Without a history to rebuild from, everything stays at the size it was drawn.
    W = this.taa ? even(W) : w; H = this.taa ? even(H) : h;
    if (w !== this.width || h !== this.height) {
      this.width = w; this.height = h;
      this.main.setSize(w, h);
      for (const t of [this.half, this.ao, this.aoB, this.vel]) t?.setSize(w >> 1, h >> 1);
    }
    if (W === this.outW && H === this.outH) return;
    this.outW = W; this.outH = H;
    for (const t of [this.ldr, ...this.hist]) t.setSize(W, H);
    let mw = W >> 1, mh = H >> 1;
    this.down.forEach((d, i) => {
      d.setSize(mw, mh);
      this.up[i]?.setSize(mw, mh);
      mw = Math.max(2, mw >> 1);
      mh = Math.max(2, mh >> 1);
    });
    this.hasPrev = false;
  }

  /** Call after teleports so the first frame does not smear across the map. */
  cut() {
    this.hasPrev = false;
  }

  /**
   * Nudges the lens by a fraction of a pixel, a different one each frame.
   * Returns a function that puts it back.
   */
  shift(cam: THREE.PerspectiveCamera) {
    this.plain.copy(cam.projectionMatrix);
    this.plainInverse.copy(cam.projectionMatrixInverse);
    if (this.taa) {
      const k = (this.turn++ % 16) + 1;
      this.jit.set((halton(k, 2) - 0.5) / this.width, (halton(k, 3) - 0.5) / this.height);
      const e = cam.projectionMatrix.elements;
      e[8]! -= 2 * this.jit.x; e[9]! -= 2 * this.jit.y;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    this.shifted.copy(cam.projectionMatrixInverse);
    return () => { cam.projectionMatrix.copy(this.plain); cam.projectionMatrixInverse.copy(this.plainInverse); };
  }

  private draw(m: THREE.ShaderMaterial, rt: THREE.WebGLRenderTarget | null) {
    this.quad.material = m;
    this.gl.setRenderTarget(rt);
    this.quad.render(this.gl);
  }

  run(cam: THREE.PerspectiveCamera, grade: Grade, boxes: MotionBox[], dt: number, out: THREE.WebGLRenderTarget | null = null) {
    const gl = this.gl, q = this.q, u = this.mFinal.uniforms;
    const auto = gl.autoClear;
    gl.autoClear = false;
    this.vp.multiplyMatrices(this.plain, cam.matrixWorldInverse);
    const inv = this.shifted.elements;
    this.mDepth.uniforms.uNF!.value.set(cam.near, cam.far);
    this.draw(this.mDepth, this.half);

    if (this.ao && this.aoB) {
      const a = this.mAO.uniforms;
      a.uProj!.value.set(inv[0], inv[5], inv[12]! / inv[0]!, inv[13]! / inv[5]!);
      a.uTexel!.value.set(2 / this.width, 2 / this.height);
      a.uFrame!.value = (a.uFrame!.value + 1) % 8;
      this.draw(this.mAO, this.ao);
      const b = this.mAOBlur.uniforms;
      b.tAO!.value = this.ao.texture;
      b.uDir!.value.set(2 / this.width, 0);
      this.draw(this.mAOBlur, this.aoB);
      b.tAO!.value = this.aoB.texture;
      b.uDir!.value.set(0, 2 / this.height);
      this.draw(this.mAOBlur, this.ao);
    }
    if (!this.hasPrev) this.prevVP.copy(this.vp);
    const n = Math.min(boxes.length, MAX_BOXES);
    for (let i = 0; i < n; i++) {
      this.boxInv[i]!.copy(boxes[i]!.cur).invert();
      this.boxMot[i]!.multiplyMatrices(this.hasPrev ? boxes[i]!.prev : boxes[i]!.cur, this.boxInv[i]!);
    }
    let pic: THREE.WebGLRenderTarget = this.main;
    if (this.mTaa) {
      const v = this.mTaa.uniforms, [old, now] = this.turn % 2 ? [this.hist[0]!, this.hist[1]!] : [this.hist[1]!, this.hist[0]!];
      v.tHist!.value = old.texture;
      v.uR!.value.set(this.width, this.height, 1 / this.width, 1 / this.height);
      v.uO!.value.set(this.outW, this.outH, 1 / this.outW, 1 / this.outH);
      v.uProj!.value.set(inv[0], inv[5], inv[12]! / inv[0]!, inv[13]! / inv[5]!);
      v.uNF!.value.set(cam.near, cam.far);
      v.uK!.value.set(grade.exposure, this.hasPrev ? 1 : 0);
      v.uCam!.value.copy(cam.matrixWorld);
      v.uBoxes!.value = n;
      this.draw(this.mTaa, now);
      pic = now;
    }
    if (this.vel) {
      const v = this.mVel.uniforms;
      v.uProj!.value.set(inv[0], inv[5], inv[12]! / inv[0]!, inv[13]! / inv[5]!);
      v.uCam!.value.copy(cam.matrixWorld);
      v.uBoxes!.value = n;
      v.uNear!.value = this.stillWithin;
      v.uMax!.value.set(0.045, 0.045 * (this.width / this.height));
      // A fixed shutter time keeps blur length independent of frame rate.
      v.uShutter!.value = Math.min(1.2, (0.0095 * this.blurScale) / Math.max(dt, 1 / 240));
      this.draw(this.mVel, this.vel);
    }

    const d = this.mDown.uniforms;
    let src = pic;
    this.down.forEach((t, i) => {
      d.tSrc!.value = src.texture;
      d.uTexel!.value.set(1 / src.width, 1 / src.height);
      d.uFirst!.value = i === 0 ? 1 : 0;
      this.draw(this.mDown, t);
      src = t;
    });
    const up = this.mUp.uniforms;
    let low: THREE.WebGLRenderTarget = this.down[this.down.length - 1]!;
    for (let i = this.up.length - 1; i >= (this.fineGlow ? 0 : 1); i--) {
      up.tSrc!.value = low.texture;
      up.tAdd!.value = this.down[i]!.texture;
      up.uTexel!.value.set(1 / low.width, 1 / low.height);
      this.draw(this.mUp, this.up[i]!);
      low = this.up[i]!;
    }

    u.tBloom!.value = low.texture;
    u.tMain!.value = pic.texture;
    u.uRes!.value.set(this.outW, this.outH);
    u.uG0!.value.set(grade.exposure, grade.saturation, grade.contrast, grade.vignette);
    u.uG1!.value.set(grade.bloom, grade.grain, grade.aberration, G.uTime.value % 1000);
    u.uTone!.value = grade.agx;
    u.uLift!.value.set(...grade.lift);
    u.uGamma!.value.set(...grade.gamma);
    u.uGain!.value.set(...grade.gain);
    u.uFx!.value.set(this.lensRain, this.fade, this.flashWhite, this.speedLines);
    this.draw(this.mFinal, this.ldr);
    this.mPresent.uniforms.uTexel!.value.set(1 / this.outW, 1 / this.outH);
    this.draw(this.mPresent, out);

    G.uPrevColor.value = this.down[0]!.texture;
    G.uPrevVP.value.copy(this.vp);
    G.uSSR.value.z = cam.near;
    G.uSSR.value.w = cam.far;
    this.prevVP.copy(this.vp);
    this.hasPrev = true;
    gl.autoClear = auto;
  }

  dispose() {
    for (const t of [this.main, this.half, this.ao, this.aoB, this.vel, this.ldr, ...this.hist, ...this.down, ...this.up]) t?.dispose();
    for (const m of [this.mDepth, this.mAO, this.mAOBlur, this.mVel, this.mDown, this.mUp, this.mFinal, this.mPresent, this.mTaa]) m?.dispose();
    this.quad.dispose();
  }
}
