import * as THREE from 'three';
import { FS_PARS, patch, withGlobals } from './chunks';

/** Surface look of each Blender material: colour, roughness, metalness, pattern, light channel. */
export const enum Pat {
  None, Carbon, Mesh, Fabric, Leather, Tyre, Disc, Rim, Accent, Caliper, Helmet,
}
export const enum Chan {
  None, DRL, Head, Tail, Brake, Reverse,
}
type Row = [hex: number, rough: number, metal: number, pat: Pat, chan: Chan];
export const CAR_SURFACES: Record<string, Row> = {
  RC_Trim: [0x111214, 0.42, 0, Pat.None, Chan.None],
  RC_Gap: [0x020203, 0.95, 0, Pat.None, Chan.None],
  RC_Satin: [0x121315, 0.58, 0, Pat.None, Chan.None],
  RC_Carbon: [0x17181b, 0.28, 0.1, Pat.Carbon, Chan.None],
  RC_Mesh: [0x0c0c0e, 0.55, 0.3, Pat.Mesh, Chan.None],
  RC_Chrome: [0xe0e1e4, 0.13, 1, Pat.None, Chan.None],
  RC_Alloy: [0x2b2d31, 0.32, 0.92, Pat.Rim, Chan.None],
  RC_AlloyLip: [0xc6c9cf, 0.2, 1, Pat.None, Chan.None],
  RC_Rubber: [0x141415, 0.88, 0, Pat.Tyre, Chan.None],
  RC_Disc: [0x9b9b9d, 0.36, 1, Pat.Disc, Chan.None],
  RC_Caliper: [0xd8a010, 0.36, 0.1, Pat.Caliper, Chan.None],
  RC_Dash: [0x222327, 0.78, 0, Pat.Leather, Chan.None],
  RC_Alcantara: [0x2f2f34, 0.96, 0, Pat.Fabric, Chan.None],
  RC_Leather: [0x222226, 0.62, 0, Pat.Leather, Chan.None],
  RC_Accent: [0xb8320e, 0.4, 0, Pat.Accent, Chan.None],
  RC_Carpet: [0x0e0e10, 1, 0, Pat.Fabric, Chan.None],
  RC_Plate: [0xeeeeea, 0.22, 0, Pat.Helmet, Chan.None],
  RC_MirrorGlass: [0xa9b2bc, 0.04, 1, Pat.None, Chan.None],
  RC_GaugeFace: [0x08090a, 0.5, 0, Pat.None, Chan.None],
  RC_Screen: [0x08090a, 0.2, 0, Pat.None, Chan.None],
  RC_Needle: [0xff4a14, 0.5, 0, Pat.None, Chan.None],
  RC_DRL: [0xf4f8ff, 0.3, 0, Pat.None, Chan.DRL],
  RC_HeadLED: [0xe8eefb, 0.12, 0.2, Pat.None, Chan.Head],
  RC_TailLED: [0x7a0a08, 0.25, 0, Pat.None, Chan.Tail],
  RC_BrakeLED: [0x7a0a08, 0.25, 0, Pat.None, Chan.Brake],
  RC_ReverseLED: [0xdadde2, 0.25, 0, Pat.None, Chan.Reverse],
};
export const GLASS_SURFACES: Record<string, [hex: number, opacity: number]> = {
  RC_Glass: [0x0a1210, 0.2],
  RC_GlassDark: [0x050608, 0.72],
  RC_HeadLens: [0x101418, 0.06],
  RC_TailLens: [0x5a0404, 0.6],
};

/**
 * Rotates car-space vectors into view space, per instance. Never mark varyings
 * `flat`: on Windows, browsers then add a geometry shader that halves the frame rate.
 */
const O2V_PARS = 'varying mat3 vO2V;';
const O2V_SET = /* glsl */ `
#ifdef USE_INSTANCING
	vO2V = mat3( modelViewMatrix ) * mat3( instanceMatrix );
#else
	vO2V = mat3( modelViewMatrix );
#endif`;

/**
 * Pushes bodywork in where the car has been hit. The same function moves paint, trim, glass and
 * shadow, so panels stay together; `dentAt` below repeats it for parts placed from script.
 */
const DENT = /* glsl */ `
attribute vec4 iDmgA, iDmgB; // front left, middle, right, left side; right side, rear left, middle, right
float gDent;
vec3 dent( vec3 p ) {
	float l = smoothstep( -0.05, 0.7, p.x ), r = smoothstep( -0.05, 0.7, - p.x ), m = 1.0 - smoothstep( 0.25, 0.8, abs( p.x ) );
	// Folded, not wavy: nearly triangular waves meet in tight ridges.
	vec3 w = asin( 0.9 * sin( 6.2832 * vec3( p.x * 1.15 + p.y * 0.9 + 0.21, p.x * 2.1 - p.z * 1.3 + p.y * 1.7 + 0.4, p.z * 2.6 + p.x * 1.4 + 0.13 ) ) ) / 1.12;
	float n = w.x * 0.75 + w.y * 0.5 + w.z * 0.25;
	float f = max( max( iDmgA.x * l, iDmgA.z * r ), iDmgA.y * m ), b = max( max( iDmgB.y * l, iDmgB.w * r ), iDmgB.z * m );
	float zf = smoothstep( 0.95, 2.15, p.z ), zb = smoothstep( 1.1, 2.15, - p.z ), door = ( 1.0 - smoothstep( 0.5, 1.5, abs( p.z ) ) ) * ( 1.0 - smoothstep( 0.8, 1.1, p.y ) );
	float s = door * ( iDmgA.w * smoothstep( 0.5, 0.88, p.x ) + iDmgB.x * smoothstep( 0.5, 0.88, - p.x ) );
	float lid = smoothstep( 0.52, 0.74, p.y );
	vec3 q = p;
	q.z -= f * zf * zf * ( 0.34 + 0.13 * n );
	q.z += b * zb * zb * ( 0.3 + 0.12 * n );
	// The bonnet folds up in the middle, bumpers sag.
	float fold = smoothstep( 0.9, 1.3, p.z ) * ( 1.0 - smoothstep( 1.5, 2.0, p.z ) );
	q.y += f * fold * lid * ( 0.085 + 0.05 * w.y ) - ( f * zf * zf + b * zb * zb ) * ( 1.0 - lid ) * 0.05 + b * zb * lid * 0.03 * n;
	q.x -= sign( p.x ) * ( ( f * zf * zf + b * zb * zb ) * abs( p.x ) * ( 0.09 + 0.05 * w.y ) + s * ( 0.045 + 0.03 * n ) );
	gDent = max( max( f * zf, b * zb ), s );
	return q;
}`;

/** Where a point of the bodywork ends up; a plain copy of the shader's `dent`. */
export function dentAt(x: number, y: number, z: number, d: ArrayLike<number>): [number, number, number] {
  const S = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const l = S(-0.05, 0.7, x), r = S(-0.05, 0.7, -x), m = 1 - S(0.25, 0.8, Math.abs(x));
  const T = (v: number) => Math.asin(0.9 * Math.sin(6.2832 * v)) / 1.12, n = T(x * 1.15 + y * 0.9 + 0.21) * 0.75 + T(x * 2.1 - z * 1.3 + y * 1.7 + 0.4) * 0.5 + T(z * 2.6 + x * 1.4 + 0.13) * 0.25;
  const f = Math.max(d[0]! * l, d[2]! * r, d[1]! * m), b = Math.max(d[5]! * l, d[7]! * r, d[6]! * m), zf = S(0.95, 2.15, z), zb = S(1.1, 2.15, -z), lid = S(0.52, 0.74, y);
  return [x, y - (f * zf * zf + b * zb * zb) * (1 - lid) * 0.05, z - f * zf * zf * (0.34 + 0.13 * n) + b * zb * zb * (0.3 + 0.12 * n)];
}

/** Cracks running out from a point of impact, 0..1. */
export const CRACKS = /* glsl */ `
float cracks( vec2 d, float reach ) {
	float r = length( d ), a = atan( d.y, d.x );
	vec2 nz = texture2D( uNoise, d * 0.55 ).gb - 0.5;
	float t = a * 2.7 + nz.x * 1.3 + r * nz.y * 3.0, id = floor( t + 0.5 );
	float h = fract( sin( id * 12.9898 ) * 43758.5 ), w = fwidth( d.x ) + fwidth( d.y );
	float spoke = abs( t - id ) / 2.7 * r, q = r * 7.0 + h * 0.9 + nz.y * 1.4, ring = abs( fract( q ) - 0.5 ) / 7.0;
	float lw = 0.0011 + w * 0.55;
	float c = ( 1.0 - smoothstep( lw * 0.4, lw, spoke ) ) * step( r, reach * ( 0.45 + 0.55 * h ) );
	c = max( c, ( 1.0 - smoothstep( lw * 0.4, lw, ring ) ) * step( r, reach * ( 0.25 + 0.4 * h ) ) * 0.8 );
	return max( c * min( 1.0, 0.0028 / lw + 0.25 ), smoothstep( 0.045, 0.0, r ) * 0.7 );
}`;

/** The car's shadow, with its dents. */
export function dentedDepth() {
  const m = new THREE.MeshDepthMaterial();
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${DENT}`).replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = dent( transformed );');
  };
  m.customProgramCacheKey = () => 'dent-depth';
  return m;
}

/** Turns smooth panels into folded sheet metal. Expects `vDent`. */
const CREASE = /* glsl */ `
if ( vDent > 0.015 ) {
	vec3 fn = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
	float k = smoothstep( 0.015, 0.3, vDent );
	normal = normalize( mix( normal, fn, k * 0.9 ) );
	vec2 du = domUv( vOP, vON ) * 0.9;
	vec4 d0 = texture2D( uNoise, du ), d1 = texture2D( uNoise, du * 2.7 + 0.31 );
	normal = normalize( normal + vO2V * ( vec3( d0.g + d1.b, d0.b + d1.g, d0.r + d1.r ) - 1.0 ) * k * 0.4 );
	nonPerturbedNormal = normal;
}`;

const OBJ_PLANE = /* glsl */ `
vec2 domUv( vec3 p, vec3 n ) {
	vec3 a = abs( n );
	return a.y > max( a.x, a.z ) ? p.xz : ( a.x > a.z ? p.zy : p.xy );
}
float objLod( vec3 p, float texels ) {
	return log2( max( length( dFdx( p ) ), length( dFdy( p ) ) ) * texels + 1e-6 );
}
float aa( float e, float v ) { float w = max( fwidth( v ), 1e-5 ); return clamp( ( v - e ) / w + 0.5, 0.0, 1.0 ); }
`;

const BEADS = /* glsl */ `
// Water beads: a jittered grid of small domes, returned as a slope.
vec2 beads( vec2 p, float dens ) {
	vec2 g = floor( p ), f = fract( p );
	vec4 r = textureLod( uNoise, ( g + 0.5 ) / 512.0, 0.0 );
	vec4 r2 = textureLod( uNoise, ( g.yx + 37.5 ) / 512.0, 0.0 );
	float on = step( r2.a, dens );
	vec2 c = vec2( r.a, fract( r.a * 57.0 + r2.a * 13.0 ) ) * 0.5 + 0.25;
	float rad = mix( 0.12, 0.3, fract( r2.a * 91.0 ) );
	vec2 d = f - c;
	float l = length( d );
	return on * d / rad * smoothstep( rad, rad * 0.55, l ) * 1.6;
}
`;

/** Clear-coated car paint with flake, liveries, numbers, dirt and rain beads. */
export function paintMaterial(digits: THREE.Texture, o: { full: boolean; dyn: boolean }) {
  const mat = o.full
    ? new THREE.MeshPhysicalMaterial({ clearcoat: 1, clearcoatRoughness: 0.03 })
    : new THREE.MeshStandardMaterial();
  const full = o.full;
  return patch(mat, {
    mobile: true,
    key: `paint-${full ? 'f' : 's'}-${o.dyn ? 'd' : 'n'}`,
    defines: o.dyn ? { DYN_CUBE: 1 } : {},
    uniforms: { uDigits: { value: digits } },
    wet: 0.5,
    snow: 0.17,
    vPars: /* glsl */ `
attribute vec4 aCol;
attribute vec4 iPaint, iPaint2, iCar;
${O2V_PARS}
${DENT}
varying vec3 vOP, vON;
varying float vAO, vPlate, vDent;
varying vec4 vPaint, vPaint2;
varying vec4 vCar;`,
    vPos: /* glsl */ `
vOP = position; vON = normal; vAO = aCol.a; vPlate = aCol.g;
vPaint = iPaint; vPaint2 = iPaint2; vCar = iCar;
if ( aCol.g > 0.5 ) { const vec3 pc = vec3( 0.0, 0.55, -2.12 ); transformed += dent( pc ) - pc - vec3( 0.0, 0.0, 0.07 * iDmgB.z ); }
else transformed = dent( transformed );
vDent = gDent;
${O2V_SET}`,
    fPars: /* glsl */ `
uniform sampler2D uDigits;
${O2V_PARS}
varying vec3 vOP, vON;
varying float vDent, vAO, vPlate; // number plates share this material; painted parts store no green
varying vec4 vPaint, vPaint2;
varying vec4 vCar;
vec4 pGrad;
float pFin, pCoat, pCoatR;
${OBJ_PLANE}
${BEADS}
float digit( float d, vec2 p ) {
	float in01 = step( 0.0, p.x ) * step( p.x, 1.0 ) * step( 0.0, p.y ) * step( p.y, 1.0 );
	return in01 * textureGrad( uDigits, vec2( ( d + 0.04 + p.x * 0.92 ) / 10.0, p.y ), pGrad.xy, pGrad.zw ).r;
}
float number( float n, vec2 p ) {
	// p is -1..1 across the roundel
	float t = floor( n / 10.0 ), two = step( 9.5, n );
	vec2 k = mix( vec2( 0.62, 0.52 ), vec2( 0.70, 0.56 ), two );
	float o = 0.36 * two;
	return max( two * digit( t, ( p + vec2( o, 0.0 ) ) * k + 0.5 ), digit( n - t * 10.0, ( p - vec2( o, 0.0 ) ) * k + 0.5 ) );
}`,
    fColor: /* glsl */ `
{
	vec3 c = vPaint.rgb;
	vec3 c2 = vPaint2.rgb;
	bool plate = vPlate > 0.5;
	pGrad = plate ? vec4( dFdx( vOP.xy ), dFdy( vOP.xy ) ) * vec4( 1.5, 12.0, 1.5, 12.0 ) : vec4( dFdx( vOP.xz ), dFdy( vOP.xz ) ) * 0.4;
	pFin = floor( vPaint.w + 0.5 );
	pCoat = 1.0; pCoatR = 0.028;
	float id = floor( vPaint2.w + 0.5 );
	float ax = abs( vOP.x ), m = 0.0;
	float topF = smoothstep( 0.25, 0.4, abs( vON.y ) + abs( vON.z ) * 0.55 );
	if ( id > 0.5 && id < 1.5 ) {
		m = aa( 0.045, ax ) * ( 1.0 - aa( 0.225, ax ) ) * topF;
	} else if ( id > 1.5 && id < 2.5 ) {
		float h = vOP.y - ( 0.44 + 0.035 * vOP.z );
		m = max( 1.0 - aa( 0.0, h ), aa( 0.022, h ) * ( 1.0 - aa( 0.034, h ) ) );
	} else if ( id > 2.5 && id < 3.5 ) {
		float s = vOP.z * 0.86 + vOP.y * 1.25 + 0.55;
		m = aa( 0.0, s ) * ( 1.0 - aa( 0.42, s ) ) + aa( 0.5, s ) * ( 1.0 - aa( 0.57, s ) );
	} else if ( id > 3.5 && id < 4.5 ) {
		m = ( 1.0 - aa( 0.17, ax ) ) * topF + aa( 0.2, ax ) * ( 1.0 - aa( 0.215, ax ) ) * topF;
	} else if ( id > 4.5 ) {
		// Half-tone fade from the tail forward.
		vec2 hp = domUv( vOP, vON ) * 21.0;
		hp = mat2( 0.8, 0.6, - 0.6, 0.8 ) * hp;
		float r = length( fract( hp ) - 0.5 );
		float f = smoothstep( 0.9, - 1.7, vOP.z ) * 0.78;
		m = aa( 0.0, f - r );
		m = mix( m, smoothstep( 0.15, 0.7, f ), smoothstep( 0.25, 0.9, fwidth( hp.x ) ) );
	}
	c = mix( c, c2, m );
	if ( vCar.x > 0.5 ) {
		vec2 rp = vec2( 9.0 );
		if ( abs( vON.x ) > 0.55 ) rp = vec2( ( - 0.10 - vOP.z ) * sign( vOP.x ), vOP.y - 0.60 ) / 0.205;
		else if ( vON.y > 0.5 && vOP.z > 0.7 ) rp = vec2( vOP.x - 0.36, 1.32 - vOP.z ) / 0.165;
		float rr = length( rp );
		if ( rr < 1.15 ) {
			c = mix( c, vec3( 0.88 ), 1.0 - aa( 1.0, rr ) );
			c = mix( c, vec3( 0.012 ), max( number( vCar.x, rp * 1.08 ), aa( 0.93, rr ) * ( 1.0 - aa( 0.965, rr ) ) ) );
		}
	}
	if ( plate ) {
		pFin = 0.0;
		c = mix( vec3( 0.8, 0.79, 0.75 ), vPaint.rgb, step( 0.187, vOP.x ) );
		if ( vCar.x > 0.5 ) c = mix( c, vec3( 0.012 ), number( vCar.x, vec2( - vOP.x - 0.018, vOP.y - 0.55 ) / 0.057 ) );
	}
	diffuseColor.rgb = c;
}`,
    fSurface: /* glsl */ `
roughnessFactor = 0.48; metalnessFactor = 0.0;
if ( pFin > 0.5 && pFin < 1.5 ) { roughnessFactor = 0.36; metalnessFactor = 0.72; }
else if ( pFin > 1.5 && pFin < 2.5 ) { roughnessFactor = 0.5; metalnessFactor = 0.35; pCoat = 0.9; pCoatR = 0.42; }
else if ( pFin > 2.5 ) { roughnessFactor = 0.3; metalnessFactor = 0.8; }
#ifndef USE_CLEARCOAT
roughnessFactor = mix( 0.16, 0.45, step( 1.5, pFin ) * step( pFin, 2.5 ) ); metalnessFactor *= 0.5;
#endif
{
	float grime = texture2D( uNoise, domUv( vOP, vON ) * 0.83 ).b;
	float d = vCar.y * smoothstep( 0.62, 0.12, vOP.y ) * smoothstep( 0.25, 0.7, grime + 0.25 );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.115, 0.095, 0.075 ), d * 0.75 );
	roughnessFactor = mix( roughnessFactor, 0.9, d ); metalnessFactor *= 1.0 - d; pCoat *= 1.0 - d * 0.85;
	if ( vDent > 0.03 ) {
		// Scrapes run along the car; the worst spots are down to primer and bare metal.
		vec2 su = domUv( vOP, vON );
		su = abs( vON.x ) > 0.6 ? su : su.yx;
		float s1 = texture2D( uNoise, su * vec2( 0.3, 5.2 ) ).b, s2 = texture2D( uNoise, su * vec2( 0.06, 1.9 ) + 0.17 ).b, s3 = texture2D( uNoise, su * 0.8 ).g;
		float hurt = smoothstep( 0.05, 1.0, vDent ), at = s1 * 0.36 + s2 * 0.34 + s3 * 0.3, cut = mix( 0.8, 0.53, hurt );
		float primer = smoothstep( cut, cut + 0.02, at ), bare = smoothstep( cut + 0.025, cut + 0.06, at );
		float soot = smoothstep( 0.4, 1.0, vDent ) * smoothstep( 0.4, 0.62, texture2D( uNoise, su * 0.31 + 0.5 ).g ) * 0.5;
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.2, 0.195, 0.185 ), primer * 0.9 );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.42, 0.41, 0.4 ), bare );
		diffuseColor.rgb *= 1.0 - soot;
		metalnessFactor = mix( metalnessFactor, 0.85, bare ); roughnessFactor = mix( mix( roughnessFactor, 0.75, primer ), 0.42, bare );
		pCoat *= 1.0 - max( primer, bare ); pCoatR += hurt * 0.12;
	}
}`,
    fNormal: full
      ? /* glsl */ `
${CREASE}
if ( pFin > 0.5 && ( pFin < 1.5 || pFin > 2.5 ) ) {
	vec2 fu = domUv( vOP, vON ) * 2.3;
	float lod = objLod( vOP, 2.3 * 512.0 ) + 0.35;
	if ( lod < 5.0 ) {
		vec2 fl = vec2( textureLod( uNoise, fu, lod ).a, textureLod( uNoise, fu.yx + 0.37, lod ).a ) - 0.5;
		normal = normalize( normal + ( vO2V * vec3( fl.x, fl.y, - fl.x ) ) * 0.3 );
	}
}`
      : CREASE,
    fMaterial: full
      ? /* glsl */ `
{
	float nv = saturate( dot( normal, normalize( vViewPosition ) ) );
	if ( pFin > 0.5 ) material.diffuseColor *= mix( 0.5, 1.0, pow( nv, 0.7 ) );
	if ( pFin > 2.5 ) {
		vec3 sh = 0.5 + 0.5 * cos( 6.2831 * ( vec3( 0.0, 0.33, 0.67 ) + ( 1.0 - nv ) * 0.55 ) );
		material.specularColorBlended = mix( material.specularColorBlended, material.specularColorBlended * 0.45 + sh * 0.35 * max( vPaint.r, max( vPaint.g, vPaint.b ) ), smoothstep( 0.1, 0.9, 1.0 - nv ) );
	}
	material.clearcoat = pCoat;
	material.clearcoatRoughness = pCoatR + geometryRoughness * 0.6;
	if ( uWx.z > 0.01 ) {
		vec2 bp = domUv( vOP, vON );
		float fd = 1.0 - smoothstep( 0.35, 1.1, fwidth( bp.x * 90.0 ) + fwidth( bp.y * 90.0 ) );
		if ( fd > 0.0 ) {
			vec2 b = ( beads( bp * 95.0, 0.6 ) + beads( bp * 48.0 + 7.3, 0.4 ) ) * fd * uWx.z * 0.55;
			vec3 a = abs( vON );
			vec3 off = a.y > max( a.x, a.z ) ? vec3( b.x, 0.0, b.y ) : ( a.x > a.z ? vec3( 0.0, b.y, b.x ) : vec3( b.x, b.y, 0.0 ) );
			clearcoatNormal = normalize( clearcoatNormal + vO2V * off );
		}
	}
}`
      : '',
    fLit: /* glsl */ `
{
	float ao = vAO;
	reflectedLight.indirectDiffuse *= ao;
	float so = saturate( ao * 1.25 );
	reflectedLight.indirectSpecular *= so;
	#ifdef USE_CLEARCOAT
	clearcoatSpecularIndirect *= so;
	#endif
}`,
  });
}

/** Everything on the car that is not paint or glass, driven by per-vertex surface data. */
export function solidMaterial(o: { dyn: boolean; cabin?: boolean; wheel?: boolean; body?: boolean }) {
  return patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), {
    mobile: true,
    key: `solid-${o.dyn ? 'd' : 'n'}${o.cabin ? 'c' : ''}${o.wheel ? 'w' : ''}${o.body ? 'b' : ''}`,
    defines: { ...(o.body ? { BODY: 1 } : {}), ...(o.dyn ? { DYN_CUBE: 1 } : {}), ...(o.cabin ? { CABIN: 1, FS_OWN_CAR: 1 } : {}), ...(o.wheel ? { WHEEL: 1 } : {}) },
    wet: o.cabin ? 0 : 0.6,
    snow: o.cabin || o.wheel ? 0 : 0.16,
    vPars: /* glsl */ `
attribute vec4 aCol, aMat;
attribute vec4 iLit, iRim, iAcc;
${O2V_PARS}
#ifdef BODY
${DENT}
varying float vDent, vAlive;
#endif
varying vec3 vOP, vON, vCol, vRim, vAcc;
varying vec2 vTUv;
varying vec4 vMat, vLit;
varying float vAO, vHeat, vCal;`,
    vPos: /* glsl */ `
vOP = position; vON = normal; vCol = aCol.rgb * aCol.rgb; vAO = aCol.a;
vMat = vec4( aMat.xy, floor( aMat.zw * 255.0 + 0.5 ) );
vLit = iLit; vRim = iRim.rgb; vHeat = iRim.w; vAcc = iAcc.rgb; vCal = iAcc.w;
vTUv = vec2( 0.0 );
#ifdef WHEEL
vTUv = uv;
#endif
#ifdef BODY
transformed = dent( transformed ); vDent = gDent;
// Lamps go out once their corner is badly bent.
vAlive = 1.0 - smoothstep( 0.5, 0.56, position.z > 0.0 ? ( position.x > 0.0 ? iDmgA.x : iDmgA.z ) : ( position.x > 0.0 ? iDmgB.y : iDmgB.w ) );
#endif
${O2V_SET}`,
    fPars: /* glsl */ `
${O2V_PARS}
varying vec3 vOP, vON, vCol, vRim, vAcc;
varying vec2 vTUv;
varying vec4 vMat, vLit;
varying float vAO, vHeat, vCal;
#ifdef BODY
varying float vDent, vAlive;
#endif
vec2 pSlope;
${OBJ_PLANE}
vec3 calCol( float i ) {
	return i < 0.5 ? vec3( 0.62, 0.36, 0.01 ) : i < 1.5 ? vec3( 0.55, 0.02, 0.015 ) : i < 2.5 ? vec3( 0.015, 0.05, 0.42 ) : i < 3.5 ? vec3( 0.02, 0.30, 0.04 ) : vec3( 0.02 );
}`,
    fColor: /* glsl */ `
diffuseColor.rgb = vCol; pSlope = vec2( 0.0 );`,
    fSurface: /* glsl */ `
roughnessFactor = vMat.x; metalnessFactor = vMat.y;
{
	float pat = vMat.z;
	vec2 q = domUv( vOP, vON );
	if ( pat < 0.5 ) {
	} else if ( pat < 1.5 ) {
		vec2 t = q * 165.0;
		float w = fwidth( t.x ) + fwidth( t.y );
		float fade = 1.0 - smoothstep( 0.5, 1.6, w );
		vec2 g = floor( t ), f = fract( t ) - 0.5;
		float over = step( 1.5, mod( g.x + g.y, 4.0 ) );
		float bump = over > 0.5 ? f.y : f.x;
		diffuseColor.rgb *= mix( 1.0, mix( 0.55, 1.6, over ) * ( 1.0 - bump * bump * 1.6 ), fade );
		pSlope = ( over > 0.5 ? vec2( 0.0, f.y ) : vec2( f.x, 0.0 ) ) * 0.55 * fade;
	} else if ( pat < 2.5 ) {
		vec2 t = q * 62.0; t.x *= 1.1547;
		t.y += mod( floor( t.x ), 2.0 ) * 0.5;
		vec2 p = abs( fract( t ) - 0.5 );
		float e = abs( max( p.x * 1.5 + p.y, p.y * 2.0 ) - 1.0 );
		float w = fwidth( e ) + 1e-4;
		float line = 1.0 - smoothstep( 0.2 - w, 0.2 + w, e );
		line = mix( line, 0.35, smoothstep( 0.35, 0.9, w ) );
		diffuseColor.rgb = mix( vec3( 0.0015 ), vec3( 0.03 ), line );
		roughnessFactor = mix( 1.0, 0.42, line ); metalnessFactor *= line;
	} else if ( pat < 3.5 ) {
		float n = texture2D( uNoise, q * 5.0 ).a;
		float n2 = texture2D( uNoise, q * 1.3 ).b;
		diffuseColor.rgb *= 0.72 + 0.34 * n + 0.35 * ( n2 - 0.5 );
	} else if ( pat < 4.5 ) {
		float n = texture2D( uNoise, q * 9.0 ).b;
		float n1 = texture2D( uNoise, q * 9.0 + vec2( 0.004, 0.0 ) ).b, n2 = texture2D( uNoise, q * 9.0 + vec2( 0.0, 0.004 ) ).b;
		pSlope = vec2( n1 - n, n2 - n ) * 2.2;
		roughnessFactor += ( n - 0.5 ) * 0.25;
	} else if ( pat < 5.5 ) {
		#ifdef WHEEL
		float v = vTUv.y;
		float worn = texture2D( uNoise, vec2( vTUv.x * 2.0, v * 2.0 ) ).b;
		if ( v > 0.25 && v < 0.75 ) {
			float tv = ( v - 0.5 ) * 4.0;
			float g = min( abs( abs( tv ) - 0.22 ), abs( abs( tv ) - 0.6 ) );
			float groove = 1.0 - smoothstep( 0.022, 0.04, g );
			float sipe = smoothstep( 0.07, 0.035, abs( fract( vTUv.x * 48.0 + abs( tv ) * 1.2 ) - 0.5 ) ) * step( 0.64, abs( tv ) );
			diffuseColor.rgb *= mix( 1.0, 0.25, max( groove, sipe ) ) * ( 0.85 + 0.4 * worn );
		} else {
			float sv = v < 0.5 ? v * 4.0 : ( 1.0 - v ) * 4.0;
			float ring = smoothstep( 0.02, 0.0, abs( sv - 0.82 ) ) + smoothstep( 0.012, 0.0, abs( sv - 0.2 ) );
			diffuseColor.rgb *= 0.9 + 0.3 * worn + ring * 0.8;
			roughnessFactor = 0.7;
		}
		#endif
	} else if ( pat < 6.5 ) {
		float br = texture2D( uNoise, vec2( length( vOP.yz ) * 9.0, 0.3 ) ).a;
		diffuseColor.rgb *= 0.75 + 0.35 * br;
		roughnessFactor += ( br - 0.5 ) * 0.16;
		float a = atan( vOP.z, vOP.y ), r = length( vOP.yz );
		float hole = length( vec2( ( fract( a * 5.73 + r * 26.0 ) - 0.5 ) / 5.73 * r, ( fract( r * 38.0 ) - 0.5 ) / 38.0 ) );
		diffuseColor.rgb *= mix( 0.06, 1.0, smoothstep( 0.0035, 0.0048, hole ) );
	} else if ( pat < 7.5 ) {
		diffuseColor.rgb = vRim;
	} else if ( pat < 8.5 ) {
		diffuseColor.rgb = vAcc;
	} else if ( pat < 9.5 ) {
		diffuseColor.rgb = calCol( vCal );
	} else {
		float band = aa( 0.0, abs( vOP.x - 0.37 ) - 0.03 );
		diffuseColor.rgb = mix( vAcc, vCol, band );
	}
}`,
    fNormal: /* glsl */ `
if ( pSlope != vec2( 0.0 ) ) {
	vec3 a = abs( vON );
	vec3 off = a.y > max( a.x, a.z ) ? vec3( pSlope.x, 0.0, pSlope.y ) : ( a.x > a.z ? vec3( 0.0, pSlope.y, pSlope.x ) : vec3( pSlope.x, pSlope.y, 0.0 ) );
	normal = normalize( normal - vO2V * off );
}
#ifdef BODY
${CREASE}
#endif`,
    fEmissive: /* glsl */ `
{
	float ch = vMat.w;
	#ifdef BODY
	if ( vAlive < 0.5 ) { ch = 0.0; }
	#endif
	if ( ch > 0.5 ) {
		if ( ch < 1.5 ) totalEmissiveRadiance += vec3( 0.93, 0.97, 1.0 ) * max( vLit.x * 13.0, 3.2 );
		else if ( ch < 2.5 ) totalEmissiveRadiance += vec3( 1.0, 0.96, 0.9 ) * vLit.x * 46.0;
		else if ( ch < 3.5 ) totalEmissiveRadiance += vec3( 1.0, 0.035, 0.012 ) * ( vLit.y * 3.4 + vLit.z * 11.0 );
		else if ( ch < 4.5 ) totalEmissiveRadiance += vec3( 1.0, 0.03, 0.01 ) * ( vLit.y * 1.2 + vLit.z * 17.0 );
		else totalEmissiveRadiance += vec3( 0.95, 0.97, 1.0 ) * vLit.w * 9.0;
	}
	#ifdef WHEEL
	if ( vMat.z > 5.5 && vMat.z < 6.5 ) totalEmissiveRadiance += vec3( 1.0, 0.16, 0.02 ) * vHeat * vHeat * 4.5;
	#endif
}`,
    fLit: /* glsl */ `
{
	#ifdef CABIN
	// Light bounces around a small cabin, so its corners never go fully dark.
	float ao = mix( 0.4, 1.0, vAO );
	reflectedLight.indirectDiffuse *= ao * 3.4;
	reflectedLight.indirectSpecular *= ao * ao * 1.3;
	#else
	reflectedLight.indirectDiffuse *= vAO;
	reflectedLight.indirectSpecular *= saturate( vAO * 1.15 );
	#endif
}`,
  });
}

/** Car windows and lamp lenses. Outputs premultiplied colour so reflections stay at full strength. */
export function glassMaterial(o: { dyn: boolean }) {
  const mat = new THREE.MeshStandardMaterial({
    transparent: true, depthWrite: false, roughness: 0.03, metalness: 0,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    side: THREE.FrontSide,
  });
  return patch(mat, {
    mobile: true,
    key: `glass-${o.dyn ? 'd' : 'n'}`,
    defines: { FOG_PREMUL: 1, ...(o.dyn ? { DYN_CUBE: 1 } : {}) },
    vPars: /* glsl */ `
attribute vec4 aCol, aMat;
attribute vec4 iLit;
${O2V_PARS}
${DENT}
varying vec4 vG;
varying vec3 vOP, vON;
varying float vTail;
varying vec4 vHurt;`,
    vPos: /* glsl */ `
vG = vec4( aCol.rgb * aCol.rgb, aMat.x ); vOP = position; vON = normal;
vTail = aMat.w > 0.001 ? iLit.y * 0.5 + iLit.z : 0.0;
transformed = dent( transformed );
// Which way the blow came from decides where the glass cracks.
vHurt.x = max( iDmgA.x, max( iDmgA.y, iDmgA.z ) ); vHurt.y = max( iDmgB.y, max( iDmgB.z, iDmgB.w ) ); vHurt.z = position.x > 0.0 ? iDmgA.w : iDmgB.x;
vHurt.w = iDmgA.x - iDmgA.z;
vTail *= 1.0 - smoothstep( 0.5, 0.56, position.x > 0.0 ? iDmgB.y : iDmgB.w );
${O2V_SET}`,
    fPars: /* glsl */ `
${O2V_PARS}
varying vec4 vG;
varying vec3 vOP, vON;
varying float vTail;
varying vec4 vHurt;
float gCrack;
${OBJ_PLANE}
${CRACKS}
${BEADS}`,
    fColor: /* glsl */ `
diffuseColor.rgb = vG.rgb; gCrack = 0.0;
if ( vHurt.x + vHurt.y + vHurt.z > 0.4 ) {
	bool lamp = abs( vOP.z ) > 1.55;
	float side = step( 0.62, abs( vON.x ) );
	float k = side > 0.5 ? max( vHurt.z, max( vHurt.x, vHurt.y ) * 0.6 ) : ( vOP.z > 0.0 ? max( vHurt.x, vHurt.z * 0.7 ) : vHurt.y );
	float reach = smoothstep( 0.4, 1.0, k );
	vec2 at = side > 0.5 ? vec2( vOP.z + 0.1, vOP.y - 0.98 ) : vec2( vOP.x - clamp( vHurt.w, -0.5, 0.5 ) * 0.8 - 0.12, vOP.y - 0.95 );
	if ( lamp ) at = vec2( abs( vOP.x ) - 0.62, vOP.y - 0.62 );
	if ( reach > 0.0 ) gCrack = cracks( at, reach * ( lamp ? 0.4 : 1.25 ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.75, 0.82, 0.84 ), gCrack );
}`,
    fSurface: 'roughnessFactor = 0.03;',
    fNormal: /* glsl */ `
if ( uWx.z > 0.01 ) {
	vec2 bp = domUv( vOP, vON );
	float fd = 1.0 - smoothstep( 0.35, 1.1, fwidth( bp.x * 90.0 ) + fwidth( bp.y * 90.0 ) );
	vec2 b = beads( bp * 90.0, 0.55 ) * fd * uWx.z * 0.6;
	normal = normalize( normal + vO2V * ( abs( vON.y ) > 0.5 ? vec3( b.x, 0.0, b.y ) : vec3( 0.0, b.y, b.x ) ) );
}`,
    fEnd: /* glsl */ `
{
	float nv = saturate( abs( dot( normal, geometryViewDir ) ) );
	float fr = 0.04 + 0.96 * pow( 1.0 - nv, 5.0 );
	float snowOn = uWx.w * smoothstep( 0.55, 0.9, vON.y ) * 0.35;
	outgoingLight = totalSpecular * 1.15 + totalDiffuse * vG.a + vec3( 1.0, 0.03, 0.01 ) * vTail * 1.1;
	diffuseColor.a = saturate( vG.a + fr + snowOn );
	outgoingLight += totalDiffuse * snowOn;
	outgoingLight = mix( outgoingLight, totalDiffuse + totalSpecular * 0.4, gCrack * 0.85 ); diffuseColor.a = max( diffuseColor.a, gCrack * 0.85 );
}`,
  });
}

/** Translucent disc that replaces spinning spokes at speed. */
export function wheelBlurMaterial() {
  const mat = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: 0.4, metalness: 0.85 });
  return patch(mat, {
    mobile: true,
    key: 'wheelblur',
    vPars: 'attribute float aCov;\nattribute vec4 iRim, iSpin;\nvarying vec4 vB;',
    vPos: 'vB = vec4( iRim.rgb, aCov * iSpin.x );',
    fPars: 'varying vec4 vB;',
    fColor: 'diffuseColor.rgb = vB.rgb * 0.8; diffuseColor.a = vB.a;',
    fLit: 'reflectedLight.indirectDiffuse *= 0.55; reflectedLight.indirectSpecular *= 0.55;',
  });
}

/** A see-through shell for the car that replays your best lap. */
export function ghostMaterials() {
  const vert = 'attribute vec4 iG; varying vec4 vG; varying vec3 vN, vWPos; void main(){ vG = iG; vN = mat3( instanceMatrix ) * normal; vec4 w = instanceMatrix * vec4( position, 1.0 ); vWPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
  const depth = new THREE.ShaderMaterial({ colorWrite: false, fog: false, vertexShader: 'void main(){ gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4( position, 1.0 ); }', fragmentShader: 'void main(){ gl_FragColor = vec4( 1.0 ); }' });
  depth.transparent = true;
  const shell = new THREE.ShaderMaterial({
    uniforms: withGlobals(), transparent: true, depthWrite: false, fog: false, vertexShader: vert,
    fragmentShader: /* glsl */ `
#include <common>
varying vec4 vG; varying vec3 vN, vWPos;
${FS_PARS.replace('varying vec3 vWPos;', '')}
void main() {
	vec3 V = normalize( cameraPosition - vWPos ), N = normalize( vN );
	float f = pow( 1.0 - abs( dot( N, V ) ), 2.0 ), k = mix( 2.6, 0.5, uNight );
	vec3 c = ( mix( vG.rgb, vec3( 0.75, 0.9, 1.0 ), 0.6 ) * ( 0.35 + 0.4 * max( N.y, 0.0 ) ) + vec3( 0.7, 0.88, 1.0 ) * f * 1.5 ) * k;
	gl_FragColor = vec4( applyFog( c, vWPos ), vG.a * ( 0.4 + 0.6 * f ) );
}`,
  });
  return { depth, shell };
}

/** 0-9 in one strip, for race numbers. */
export function digitTexture() {
  const c = document.createElement('canvas');
  c.width = 1280;
  c.height = 160;
  const x = c.getContext('2d')!;
  x.fillStyle = '#000';
  x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#fff';
  x.font = '800 158px "Archivo Variable", Archivo, "Arial Black", sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'alphabetic';
  for (let i = 0; i < 10; i++) x.fillText(String(i), 64 + i * 128, 136);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
