import * as THREE from 'three';
import { patch } from './chunks';
import { Layer, type LayerSet } from './layers';
import type { Theme } from '../world/tracks';

/** Helpers for sampling the shared texture arrays in world space. */
export const ARR_PARS = /* glsl */ `
uniform sampler2DArray uTexC, uTexN;
varying vec3 vWN;
vec3 pN; // world normal being built up
vec3 colAt( float id, vec2 uv ) { return texture( uTexC, vec3( uv, id ), uMip ).rgb; }
vec3 nrmAt( float id, vec2 uv ) { vec3 n = texture( uTexN, vec3( uv, id ), uMip ).rgb; return vec3( n.xy * 2.0 - 1.0, n.z ); }
float lum( vec3 c ) { return dot( c, vec3( 0.3, 0.6, 0.1 ) ); }
float aa( float e, float v ) { float w = max( fwidth( v ), 1e-5 ); return clamp( ( v - e ) / w + 0.5, 0.0, 1.0 ); }
`;
const WN_SET = 'vWN = normalize( mat3( modelMatrix ) * objectNormal );';
const TO_VIEW = 'normal = normalize( ( viewMatrix * vec4( normalize( pN ), 0.0 ) ).xyz );';

/** Drops of rain hitting standing water, as a slope. */
const RIPPLES = /* glsl */ `
vec2 ripples( vec2 p, float t ) {
	vec2 s = vec2( 0.0 );
	for ( int k = 0; k < 2; k ++ ) {
		vec2 q = p * ( k == 0 ? 2.6 : 4.1 ) + float( k ) * 17.3;
		vec2 g = floor( q ), f = fract( q ) - 0.5;
		vec4 r = textureLod( uNoise, ( g + 0.5 ) / 512.0, 0.0 );
		float ph = fract( t * ( 1.1 + 0.5 * r.a ) + r.a * 23.0 );
		vec2 c = ( vec2( fract( r.a * 91.0 ), fract( r.a * 57.0 ) ) - 0.5 ) * 0.5;
		vec2 d = f - c;
		float l = length( d ), w = l - ph * 0.42;
		s += d / max( l, 0.02 ) * sin( w * 60.0 ) * exp( - abs( w ) * 24.0 ) * ( 1.0 - ph ) * smoothstep( 0.5, 0.3, l );
	}
	return s;
}`;

interface GroundLook {
  base: number; second: number; dirt: number; rock: number; gravel: number;
  tint: [THREE.Color, THREE.Color, THREE.Color, THREE.Color, THREE.Color];
  canopy: THREE.Color;
}
const c3 = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

/** Target average colours; textures are scaled so each lands on its target. */
function look(theme: Theme, L: LayerSet): GroundLook {
  const to = (layer: Layer, t: THREE.Color) => c3(t.r / L.mean[layer]!.r, t.g / L.mean[layer]!.g, t.b / L.mean[layer]!.b);
  if (theme === 'alpine')
    return {
      base: Layer.Green, second: Layer.DryGrass, dirt: Layer.Forest, rock: Layer.Cliff, gravel: Layer.Gravel,
      tint: [to(Layer.Green, c3(0.066, 0.108, 0.022)), to(Layer.DryGrass, c3(0.098, 0.12, 0.034)), to(Layer.Forest, c3(0.085, 0.07, 0.04)), to(Layer.Cliff, c3(0.2, 0.19, 0.175)), to(Layer.Gravel, c3(0.3, 0.275, 0.235))],
      canopy: c3(0.018, 0.034, 0.014),
    };
  if (theme === 'coast')
    return {
      base: Layer.DryGrass, second: Layer.Green, dirt: Layer.Sand, rock: Layer.Cliff, gravel: Layer.Gravel,
      tint: [to(Layer.DryGrass, c3(0.17, 0.145, 0.062)), to(Layer.Green, c3(0.1, 0.112, 0.04)), to(Layer.Sand, c3(0.34, 0.265, 0.17)), to(Layer.Cliff, c3(0.36, 0.27, 0.18)), to(Layer.Gravel, c3(0.36, 0.31, 0.235))],
      canopy: c3(0.032, 0.045, 0.018),
    };
  if (theme === 'pass')
    return {
      base: Layer.Green, second: Layer.DryGrass, dirt: Layer.Scree, rock: Layer.Cliff, gravel: Layer.Gravel,
      tint: [to(Layer.Green, c3(0.078, 0.116, 0.024)), to(Layer.DryGrass, c3(0.125, 0.128, 0.036)), to(Layer.Scree, c3(0.15, 0.115, 0.075)), to(Layer.Cliff, c3(0.2, 0.145, 0.1)), to(Layer.Gravel, c3(0.27, 0.24, 0.2))],
      canopy: c3(0.02, 0.036, 0.014),
    };
  if (theme === 'loch')
    return {
      base: Layer.DryGrass, second: Layer.Green, dirt: Layer.Forest, rock: Layer.Cliff, gravel: Layer.Gravel,
      tint: [to(Layer.DryGrass, c3(0.15, 0.122, 0.05)), to(Layer.Green, c3(0.088, 0.105, 0.034)), to(Layer.Forest, c3(0.105, 0.066, 0.05)), to(Layer.Cliff, c3(0.2, 0.185, 0.165)), to(Layer.Gravel, c3(0.27, 0.25, 0.22))],
      canopy: c3(0.04, 0.046, 0.02),
    };
  if (theme === 'redwood')
    return {
      base: Layer.Green, second: Layer.Forest, dirt: Layer.Forest, rock: Layer.Cliff, gravel: Layer.Forest,
      tint: [to(Layer.Green, c3(0.052, 0.082, 0.02)), to(Layer.Forest, c3(0.1, 0.062, 0.034)), to(Layer.Forest, c3(0.115, 0.066, 0.036)), to(Layer.Cliff, c3(0.13, 0.115, 0.1)), to(Layer.Forest, c3(0.15, 0.092, 0.052))],
      canopy: c3(0.014, 0.028, 0.012),
    };
  if (theme === 'sindh')
    return {
      base: Layer.Sand, second: Layer.DryGrass, dirt: Layer.Gravel, rock: Layer.Cliff, gravel: Layer.Pavers,
      tint: [to(Layer.Sand, c3(0.4, 0.295, 0.17)), to(Layer.DryGrass, c3(0.25, 0.2, 0.115)), to(Layer.Gravel, c3(0.32, 0.245, 0.15)), to(Layer.Cliff, c3(0.3, 0.25, 0.18)), to(Layer.Pavers, c3(0.25, 0.245, 0.24))],
      canopy: c3(0.05, 0.055, 0.025),
    };
  return {
    base: Layer.Pavers, second: Layer.Slab, dirt: Layer.Slab, rock: Layer.Slab, gravel: Layer.Pavers,
    tint: [to(Layer.Pavers, c3(0.24, 0.235, 0.225)), to(Layer.Slab, c3(0.2, 0.198, 0.19)), to(Layer.Slab, c3(0.2, 0.198, 0.19)), to(Layer.Slab, c3(0.2, 0.198, 0.19)), to(Layer.Pavers, c3(0.24, 0.235, 0.225))],
    canopy: c3(0.05, 0.05, 0.05),
  };
}

/** Grass, scree, cliffs and forest floor, blended per pixel. */
export function terrainMaterial(theme: Theme, L: LayerSet, detail: boolean) {
  const k = look(theme, L);
  return patch(new THREE.MeshStandardMaterial(), {
    key: `terrain-${detail ? 'hi' : 'lo'}-${theme === 'city' ? 'c' : 'n'}`,
    defines: { ...(detail ? { T_DETAIL: 1 } : {}), ...(theme === 'city' ? { T_CITY: 1 } : {}) },
    uniforms: {
      uTexC: { value: L.color }, uTexN: { value: L.normal },
      uLay: { value: new THREE.Vector4(k.base, k.second, k.dirt, k.rock) }, uLayG: { value: k.gravel },
      uTint: { value: k.tint }, uCanopy: { value: k.canopy },
    },
    vPars: 'attribute vec4 aMix; attribute float aEdge;\nvarying vec4 vMix; varying float vEdge; varying vec3 vWN;',
    vPos: `vMix = aMix; vEdge = aEdge; ${WN_SET}`,
    fPars: /* glsl */ `
${ARR_PARS}
varying vec4 vMix; varying float vEdge;
uniform vec4 uLay; uniform float uLayG; uniform vec3 uTint[ 5 ]; uniform vec3 uCanopy;
float gRough;
void over( inout vec3 c, inout vec3 n, vec3 c2, vec3 n2, float w ) {
	// Taller bits of the incoming layer show first, so edges look broken rather than faded.
	float h = clamp( ( w * 1.5 - 0.25 ) + ( lum( c2 ) - lum( c ) ) * 1.2, 0.0, 1.0 ) * step( 0.004, w );
	h = smoothstep( 0.15, 0.85, h );
	c = mix( c, c2, h ); n = mix( n, n2, h );
}`,
    fColor: /* glsl */ `
{
	float dist = length( vWPos - cameraPosition );
	vec2 p = vWPos.xz;
	vec3 N = normalize( vWN );
	#ifdef T_CITY
	vec2 un = p * 0.22, uf = p * 0.051 + 0.37;
	#else
	vec2 un = p * 0.27, uf = mat2( 0.8, 0.6, - 0.6, 0.8 ) * p * mix( 0.043, 0.0062, smoothstep( 260.0, 900.0, dist ) );
	#endif
	float far = smoothstep( 18.0, 130.0, dist );
	vec4 nz = texture2D( uNoise, p * 0.0061 );
	vec4 nf = texture2D( uNoise, p * 0.031 );
	vec3 c = mix( colAt( uLay.x, un ), colAt( uLay.x, uf ), mix( 0.35, 1.0, far ) ) * uTint[ 0 ];
	vec3 n = far < 0.99 ? nrmAt( uLay.x, un ) : vec3( 0.0, 0.0, 0.85 );
	#ifdef T_DETAIL
	{
		float w = smoothstep( 0.44, 0.66, nz.g * 0.65 + nf.b * 0.35 );
		if ( w > 0.01 ) over( c, n, mix( colAt( uLay.y, un * 0.83 ), colAt( uLay.y, uf ), mix( 0.3, 1.0, far ) ) * uTint[ 1 ], nrmAt( uLay.y, un * 0.83 ), w );
	}
	#endif
	float wd = vMix.x + ( nf.g - 0.5 ) * 0.5;
	if ( vMix.x > 0.02 && wd > 0.05 ) over( c, n, mix( colAt( uLay.z, un * 1.1 ), colAt( uLay.z, uf * 1.3 ), far * 0.8 ) * uTint[ 2 ], nrmAt( uLay.z, un * 1.1 ), wd );
	#ifndef T_CITY
	// Broad colour drift keeps hillsides from looking like one tile repeated.
	c *= mix( vec3( 0.78, 0.86, 0.80 ), vec3( 1.22, 1.12, 1.05 ), nz.r );
	c *= 0.86 + 0.28 * nf.r;
	#else
	c *= 0.82 + 0.36 * nz.g;
	#endif
	pN = N + vec3( n.x, 0.0, - n.y ) * mix( 0.85, 0.35, far );
	gRough = mix( n.z, 0.95, 0.35 );
	if ( vMix.y > 0.01 ) {
		// Steep faces are projected from the side.
		vec3 a = pow( abs( N ), vec3( 5.0 ) ); a /= a.x + a.y + a.z;
		vec3 rc = vec3( 0.0 ), rn = vec3( 0.0 );
		float rs = mix( 0.13, 0.045, far * 0.7 ) * mix( 1.0, 0.12, smoothstep( 260.0, 900.0, dist ) );
		if ( a.x > 0.03 ) { vec2 u = vec2( vWPos.z, - vWPos.y ) * rs; rc += colAt( uLay.w, u ) * a.x; vec3 t = nrmAt( uLay.w, u ); rn += vec3( 0.0, t.y, t.x ) * a.x; }
		if ( a.z > 0.03 ) { vec2 u = vec2( vWPos.x, - vWPos.y ) * rs; rc += colAt( uLay.w, u ) * a.z; vec3 t = nrmAt( uLay.w, u ); rn += vec3( t.x, t.y, 0.0 ) * a.z; }
		if ( a.y > 0.03 ) { vec2 u = p * rs; rc += colAt( uLay.w, u ) * a.y; vec3 t = nrmAt( uLay.w, u ); rn += vec3( t.x, 0.0, - t.y ) * a.y; }
		rc *= uTint[ 3 ] * ( 0.72 + 0.56 * nz.b );
		float w = smoothstep( 0.32, 0.68, vMix.y + ( lum( rc ) / max( lum( uTint[ 3 ] ) * 0.3, 0.01 ) - 0.5 ) * 0.18 + ( nf.g - 0.5 ) * 0.3 );
		c = mix( c, rc, w ); pN = mix( pN, N + rn * 1.15, w ); gRough = mix( gRough, 0.86, w );
	}
	if ( vEdge > 0.01 ) {
		vec2 u = p * 0.42;
		float w = vEdge + ( nf.b - 0.5 ) * 0.55 * ( 1.0 - vEdge * vEdge );
		if ( w > 0.08 ) {
			vec3 gc = colAt( uLayG, u ) * uTint[ 4 ], gn = nrmAt( uLayG, u );
			w = smoothstep( 0.3, 0.62, w + ( lum( gc ) - 0.25 ) * 0.4 );
			c = mix( c, gc, w ); pN = mix( pN, N + vec3( gn.x, 0.0, - gn.y ), w ); gRough = mix( gRough, 0.9, w );
		}
	}
	#ifndef T_CITY
	// Beyond the last drawn tree the hillside itself takes on the colour of the canopy.
	float can = vMix.z * smoothstep( 420.0, 900.0, dist ) * ( 1.0 - smoothstep( 0.3, 0.7, vMix.y ) );
	if ( can > 0.01 ) {
		vec4 t1 = texture2D( uNoise, p * 0.019 );
		c = mix( c, uCanopy * ( 0.45 + 1.2 * t1.b ), can );
		pN = mix( pN, normalize( N + vec3( t1.b - 0.5, 0.0, t1.g - 0.5 ) * 0.9 ), can );
	}
	#endif
	c *= vMix.w;
	float wet = uWx.x;
	c *= 1.0 - 0.42 * wet; gRough = mix( gRough, gRough * 0.62, wet );
	float cover = uWx.w;
	if ( cover > 0.001 ) {
		vec2 u = p * 0.19;
		vec3 sn = nrmAt( ${Layer.Snow}.0, u );
		float s = smoothstep( 0.44, 0.80, pN.y / length( pN ) + ( nf.b - 0.5 ) * 0.42 + ( nz.g - 0.5 ) * 0.2 ) * cover;
		// Blades and stones stick out where the cover is thin.
		s *= 0.9 + 0.1 * smoothstep( 0.25, 0.6, nf.g );
		c = mix( c, vec3( 0.74, 0.79, 0.87 ) * ( 0.9 + 0.12 * nf.r ), s );
		pN = mix( pN, N + vec3( sn.x, 0.0, - sn.y ) * mix( 0.55, 0.15, far ) + vec3( nz.g - 0.5, 0.0, nz.b - 0.5 ) * 0.25, s );
		gRough = mix( gRough, 0.72, s );
	}
	diffuseColor.rgb = c;
}`,
    fSurface: 'roughnessFactor = clamp( gRough, 0.2, 1.0 ); metalnessFactor = 0.0;',
    fNormal: TO_VIEW,
    fLit: 'reflectedLight.indirectSpecular *= 0.55 + 0.45 * uWx.x;',
  });
}

/** Screen-space reflections from last frame, for wet and icy roads. */
const SSR = /* glsl */ `
uniform sampler2D uPrevColor;
uniform highp sampler2D uPrevDepth;
uniform mat4 uPrevVP;
uniform vec4 uSSR;
/** Averages the picture along a vertical streak: rough water tilts reflections up and down far more than sideways. */
vec3 smear( vec2 uv, float b, float ph ) {
	vec3 s = vec3( 0.0 ); float w = 0.0;
	int n = b < 0.0025 ? 1 : 6;
	float lod = n > 1 ? clamp( log2( b * 200.0 ), 0.0, 4.0 ) : 0.0;
	for ( int i = 0; i < n; i ++ ) {
		float k = n > 1 ? ( float( i ) + ph ) / 3.0 - 1.0 : 0.0, g = exp( - k * k * 2.6 );
		vec2 q = uv + vec2( ( fract( ph * 7.0 + float( i ) * 0.618 ) - 0.5 ) * b * 0.09, k * b );
		if ( q.y > 0.995 ) continue;
		s += min( textureLod( uPrevColor, max( q, 0.002 ), lod ).rgb, vec3( 30.0 ) ) * g; w += g;
	}
	return s / max( w, 1e-3 );
}
vec4 traceSSR( vec3 P, vec3 R, float ph, float spread ) {
	float far0 = length( P - cameraPosition );
	float t = 0.25 + ph * 0.5, st = 0.5;
	int n = int( uSSR.y );
	float pt = 0.0;
	for ( int i = 0; i < n; i ++ ) {
		vec4 c = uPrevVP * vec4( P + R * t, 1.0 );
		if ( c.w < 0.2 ) break;
		vec2 uv = c.xy / c.w * 0.5 + 0.5;
		if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 ) break;
		float dz = c.w - textureLod( uPrevDepth, uv, 0.0 ).r;
		if ( dz > 0.0 && dz < st * 1.6 + 0.6 ) {
			float lo = pt, hi = t;
			for ( int k = 0; k < 4; k ++ ) {
				float m = 0.5 * ( lo + hi );
				vec4 q = uPrevVP * vec4( P + R * m, 1.0 );
				vec2 u = q.xy / q.w * 0.5 + 0.5;
				if ( q.w > textureLod( uPrevDepth, u, 0.0 ).r ) { hi = m; uv = u; } else lo = m;
			}
			float edge = smoothstep( 0.0, 0.08, uv.x ) * smoothstep( 1.0, 0.92, uv.x ) * smoothstep( 1.0, 0.86, uv.y );
			// What touches the water stays sharp; what stands far behind it smears.
			return vec4( smear( uv, spread * hi / ( hi + far0 * 0.6 ), ph ), edge );
		}
		pt = t; t += st; st *= 1.42;
	}
	// Nothing nearby: look where the ray would end up in the distance, at far buildings, lamps and clouds.
	vec4 c = uPrevVP * vec4( R, 0.0 );
	if ( c.w < 0.01 ) return vec4( 0.0 );
	vec2 uv = c.xy / c.w * 0.5 + 0.5;
	if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 ) return vec4( 0.0 );
	float edge = smoothstep( 0.0, 0.08, uv.x ) * smoothstep( 1.0, 0.92, uv.x ) * smoothstep( 1.0, 0.8, uv.y );
	float clear = smoothstep( 9.0, 22.0, textureLod( uPrevDepth, uv, 0.0 ).r );
	return vec4( smear( uv, spread, ph ), edge * clear );
}`;

export interface RoadLook {
  /** 0 fresh circuit asphalt .. 1 cracked public road */
  age: number;
  /** centre markings: 0 none, 1 dashed white, 2 double yellow */
  centre: number;
  gridSlots: number;
  /** stretch with a double yellow line instead, as distances along the lap */
  yellow?: [number, number];
}

export function roadMaterial(L: LayerSet, r: RoadLook, length: number, ssr: boolean) {
  const target = 0.078;
  const s = (l: Layer, m: number) => { const c = L.mean[l]!; return new THREE.Vector3(m / c.r, m / c.g, (m * 1.03) / c.b); };
  return patch(new THREE.MeshStandardMaterial(), {
    key: `road-${ssr ? 's' : 'n'}`,
    defines: ssr ? { SSR: 1 } : {},
    uniforms: {
      uTexC: { value: L.color }, uTexN: { value: L.normal }, uRoad: { value: new THREE.Vector4(r.age, r.centre, r.gridSlots, length) }, uYellow: { value: new THREE.Vector2(...(r.yellow ?? [-1, -1])) },
      uAspA: { value: s(Layer.Asphalt, target) }, uAspB: { value: s(Layer.OldAsphalt, target * 1.12) },
    },
    // aRoad: offset, distance, racing line offset, half width.  aHeat: braking, corner load, speed limit.
    vPars: 'attribute vec4 aRoad; attribute vec4 aHeat;\nvarying vec4 vRoad; varying vec4 vHeat; varying vec3 vWN;',
    vPos: `vRoad = aRoad; vHeat = aHeat; ${WN_SET}`,
    fPars: /* glsl */ `
${ARR_PARS}
varying vec4 vRoad; varying vec4 vHeat;
uniform vec4 uGuide; vec3 gGuide;
uniform vec4 uRoad; uniform vec2 uYellow; uniform vec3 uAspA, uAspB;
float gRough, gPud, gPaint, gFilm;
${ssr ? SSR : ''}
${RIPPLES}
float box( vec2 p, vec2 a, vec2 b ) { return aa( a.x, p.x ) * ( 1.0 - aa( b.x, p.x ) ) * aa( a.y, p.y ) * ( 1.0 - aa( b.y, p.y ) ); }
`,
    fColor: /* glsl */ `
{
	float d = vRoad.x, s = vRoad.y, hw = vRoad.w, ad = abs( d );
	vec2 p = vWPos.xz;
	float dist = length( vWPos - cameraPosition );
	vec3 N = normalize( vWN );
	vec4 nz = texture2D( uNoise, p * 0.0087 ), nf = texture2D( uNoise, p * 0.053 ), ng = texture2D( uNoise, p * 0.37 );
	vec2 un = p * 0.36;
	float far = smoothstep( 14.0, 80.0, dist );
	vec3 c = colAt( 0.0, un ) * uAspA;
	vec3 n = nrmAt( 0.0, un );
	{
		// Older, cracked stretches and squared-off repair patches.
		float w = smoothstep( 0.60 - uRoad.x * 0.34, 0.74 - uRoad.x * 0.3, nz.g * 0.6 + nz.r * 0.4 );
		vec2 pg = vec2( floor( s / 7.3 ), step( 0.0, d ) );
		vec4 pr = textureLod( uNoise, ( pg + vec2( 0.5, 90.5 ) ) / 512.0, 0.0 );
		float patchOn = step( 0.90 - uRoad.x * 0.12, pr.a );
		if ( w > 0.01 ) {
			vec2 u2 = p * 0.24;
			vec3 c2 = colAt( 1.0, u2 ) * uAspB, n2 = nrmAt( 1.0, u2 );
			c = mix( c, c2, w ); n = mix( n, n2, w );
		}
		if ( patchOn > 0.5 ) {
			vec2 q = vec2( fract( s / 7.3 ) * 7.3, ad );
			vec2 a = vec2( 0.6 + 2.0 * fract( pr.a * 37.0 ), 0.7 + 1.4 * fract( pr.a * 71.0 ) ), b = a + vec2( 2.2 + 2.0 * fract( pr.a * 131.0 ), 1.5 + 1.6 * fract( pr.a * 53.0 ) );
			float in1 = box( q, a, b ), in2 = box( q, a + 0.05, b - 0.05 );
			c *= mix( 1.0, 0.74, in1 ); c = mix( c, c * 0.45, in1 - in2 );
		}
	}
	c *= 0.80 + 0.26 * nz.g + 0.2 * nf.g;
	c *= mix( 1.0, 0.72 + 0.56 * nf.b, 0.55 * ( 1.0 - far ) );
	gRough = mix( n.z, 0.88, 0.45 );

	// Rubber laid down along the racing line, thicker where cars brake and turn.
	float rl = d - vRoad.z;
	float band = exp( - rl * rl / 2.6 );
	float wheel = exp( - pow2( ( abs( rl ) - 0.78 ) / 0.30 ) );
	float streak = texture2D( uNoise, vec2( d * 0.31, s * 0.0021 ) ).b;
	float rub = band * ( 0.22 + 0.5 * vHeat.x + 0.34 * vHeat.y ) + wheel * ( 0.16 + 0.42 * vHeat.x );
	rub = clamp( rub * ( 0.55 + 0.9 * streak ), 0.0, 0.85 );
	c = mix( c, vec3( 0.0125, 0.0125, 0.0135 ), rub * 0.78 );
	gRough = mix( gRough, 0.62, rub * 0.7 );
	{
		// Individual lock-ups before the slow corners.
		float lane = floor( d * 4.5 );
		vec4 r = textureLod( uNoise, vec2( ( lane + 0.5 ) / 512.0, ( floor( s / 34.0 ) + 0.5 ) / 512.0 ), 0.0 );
		float along = fract( s / 34.0 ), on = step( 1.0 - 0.34 * vHeat.x, r.a );
		float sk = on * smoothstep( 0.0, 0.12, along ) * smoothstep( 0.55 + 0.4 * fract( r.a * 17.0 ), 0.2, along ) * smoothstep( 0.5, 0.28, abs( fract( d * 4.5 ) - 0.5 ) );
		c = mix( c, vec3( 0.011 ), sk * 0.7 * smoothstep( 0.25, 0.6, nf.b + 0.2 ) );
	}
	// Dust and marbles gather at the edges.
	float ed = smoothstep( hw - 1.5, hw, ad );
	c = mix( c, vec3( 0.115, 0.104, 0.086 ), ed * 0.38 * smoothstep( 0.3, 0.75, nf.g + ng.b * 0.25 ) );

	// Paint, worn where tyres cross it.
	float wear = smoothstep( 0.30, 0.62, ng.b * 0.55 + nf.b * 0.5 + 0.17 - rub * 0.45 - uRoad.x * 0.09 );
	float line = aa( hw - 0.36, ad ) * ( 1.0 - aa( hw - 0.22, ad ) );
	float mid = s > uYellow.x && s < uYellow.y ? 2.0 : uRoad.y;
	if ( mid > 2.5 ) line = max( line, ( 1.0 - aa( 0.07, ad ) ) * step( fract( s / 9.0 ), 0.36 ) );
	else if ( mid > 1.5 ) {
		float y = aa( 0.07, ad ) * ( 1.0 - aa( 0.19, ad ) );
		c = mix( c, vec3( 0.52, 0.33, 0.035 ), y * wear ); gPaint = y * wear;
	} else if ( mid > 0.5 ) {
		float y = ( 1.0 - aa( 0.07, abs( ad - hw * 0.333 ) ) ) * step( fract( s / 9.0 ), 0.34 );
		line = max( line, y );
	}
	float sg = s > uRoad.w * 0.5 ? s - uRoad.w : s;
	if ( sg > - 90.0 && sg < 3.0 ) {
		// Start line and staggered grid boxes.
		float inR = step( ad, hw - 0.36 );
		vec2 ck = floor( vec2( ( d + 40.0 ) / 0.45, sg / 0.45 ) );
		float chk = mod( ck.x + ck.y, 2.0 ), on = aa( 0.0, sg ) * ( 1.0 - aa( 0.9, sg ) ) * inR;
		c = mix( c, mix( vec3( 0.015 ), vec3( 0.62 ), chk ), on * 0.92 ); gPaint = max( gPaint, on );
		if ( uRoad.z > 0.5 && sg < - 4.0 ) {
			float row = floor( ( - sg - 4.0 ) / 8.0 ), f = fract( ( - sg - 4.0 ) / 8.0 ) * 8.0, lane = mod( row, 2.0 ) < 0.5 ? - 1.0 : 1.0;
			if ( row < uRoad.z ) {
				float x = d - lane * hw * 0.42;
				float bx = box( vec2( abs( x ), f ), vec2( - 1.0, 0.0 ), vec2( 1.3, 0.16 ) ) + box( vec2( abs( x ), f ), vec2( 1.16, 0.0 ), vec2( 1.3, 1.5 ) );
				line = max( line, clamp( bx, 0.0, 1.0 ) );
			}
		}
	}
	c = mix( c, vec3( 0.60, 0.60, 0.585 ), line * wear * 0.92 );
	gPaint = max( gPaint, line * wear );
	gRough = mix( gRough, 0.55, gPaint );
	n.xy *= mix( 1.0, 0.55, max( gPaint, rub * 0.5 ) );

	// Water: a film everywhere, standing pools in the low spots.
	float wet = uWx.x, low = nz.r * 0.55 + nz.g * 0.27 + nf.r * 0.18 + 0.07 * smoothstep( 0.45, 1.0, ad / hw ) - 0.05 * band;
	gPud = smoothstep( 0.0, 0.055, low - mix( 1.05, 0.50, uWx.y ) ) * step( 0.01, uWx.y );
	gFilm = wet * mix( 0.72, 1.0, smoothstep( 0.35, 0.6, low ) );
	vec2 rp = vec2( 0.0 );
	if ( uWx.z > 0.01 && dist < 45.0 && wet > 0.1 ) rp = ripples( p, uTime ) * uWx.z * ( 1.0 - smoothstep( 20.0, 45.0, dist ) );
	c *= mix( 1.0, 0.46, gFilm * ( 1.0 - 0.5 * gPaint ) );
	c = mix( c, c * 0.55, gPud );
	// Water fills the pores first where wheels have pressed the surface flat.
	float slick = smoothstep( 0.3, 0.75, nf.g * 0.55 + nz.b * 0.35 + wheel * 0.28 );
	gRough = mix( gRough, mix( 0.30, 0.15, slick ), gFilm * 0.94 );
	gRough = mix( gRough, 0.035, gPud );
	n.xy *= mix( 1.0, 0.42 - 0.2 * slick, gFilm ) * ( 1.0 - gPud );
	pN = N + vec3( n.x, 0.0, - n.y ) * mix( 0.75, 0.25, far );
	pN.xz += rp * mix( 0.1, 0.34, gPud );

	// Snow: ploughed flat, worn to slush where wheels run, polished to ice in places.
	float cov = uWx.w;
	if ( cov > 0.001 ) {
		float ruts = max( exp( - pow2( ( abs( rl ) - 0.80 ) / 0.36 ) ), 0.55 * band );
		float bare = smoothstep( 0.42, 0.95, ruts * ( 0.75 + 0.5 * vHeat.x ) + ( nf.b - 0.5 ) * 0.7 + ( nz.g - 0.5 ) * 0.45 );
		float ice = smoothstep( 0.66, 0.74, nz.b * 0.5 + nz.g * 0.5 ) * ( 1.0 - smoothstep( 0.6, 1.0, ad / hw ) );
		float s1 = cov * ( 1.0 - bare * 0.86 );
		vec3 sn = nrmAt( ${Layer.Snow}.0, p * 0.3 );
		vec3 sc = mix( vec3( 0.50, 0.55, 0.62 ), vec3( 0.74, 0.79, 0.86 ), smoothstep( 0.2, 0.9, ad / hw + nf.r * 0.5 - ruts * 0.5 ) );
		sc *= 0.86 + 0.22 * ng.b;
		c = mix( c * 0.6, sc, s1 );
		pN = mix( pN, N + vec3( sn.x, 0.0, - sn.y ) * mix( 0.6, 0.2, far ) + vec3( nf.b - 0.5, 0.0, nf.g - 0.5 ) * 0.22, s1 );
		gRough = mix( mix( 0.3, 0.7, s1 ), 0.13, ice * 0.85 * cov );
		c = mix( c, vec3( 0.30, 0.38, 0.45 ), ice * 0.65 * cov );
		gPud = max( gPud, ice * 0.35 * cov ); gPaint *= 1.0 - s1;
	}
	// Driving line: arrowheads along the best path, coloured by how the car's speed compares with the road's limit.
	gGuide = vec3( 0.0 );
	if ( uGuide.x > 0.5 ) {
		float to = s - uGuide.w; if ( to < - uRoad.w * 0.5 ) to += uRoad.w; if ( to > uRoad.w * 0.5 ) to -= uRoad.w;
		float lim = vHeat.z * 80.0 * uGuide.z;
		float show = smoothstep( 5.0, 12.0, to ) * ( 1.0 - smoothstep( 90.0, 170.0, to ) );
		if ( uGuide.x < 1.5 ) show *= 1.0 - smoothstep( 50.0, 60.0, lim );
		if ( show > 0.004 && abs( rl ) < 0.7 ) {
			// What the car would be doing by the time it gets there, if it braked now, decides the colour.
			float over = uGuide.y - lim;
			vec3 g = mix( vec3( 0.02, 0.75, 0.16 ), vec3( 0.95, 0.60, 0.02 ), smoothstep( - 3.0, 0.5, over ) );
			g = mix( g, vec3( 1.0, 0.045, 0.02 ), smoothstep( 1.0, 5.0, over ) );
			float a = abs( rl ), q = fract( ( s - a * 1.3 ) / 2.6 ) * 2.6, soft = max( fwidth( s ), 0.02 );
			float m = smoothstep( 0.0, soft, q ) * ( 1.0 - smoothstep( 1.25, 1.25 + soft, q ) );
			m = mix( m, 0.48, smoothstep( 0.6, 2.2, soft ) ) * ( 1.0 - aa( 0.46, a ) ) * show;
			c = mix( c, g * 0.55, m * 0.8 ); gGuide = g * m; gRough = mix( gRough, 0.6, m * 0.6 );
		}
	}
	diffuseColor.rgb = c;
}`,
    fSurface: 'roughnessFactor = clamp( gRough, 0.03, 1.0 ); metalnessFactor = 0.0;',
    fEmissive: 'totalEmissiveRadiance += gGuide * mix( 0.85, 0.3, uNight );',
    fNormal: TO_VIEW,
    fLit: /* glsl */ `
{
	#ifdef SSR
	if ( uSSR.x > 0.01 && roughnessFactor < 0.5 ) {
		vec3 V = normalize( cameraPosition - vWPos );
		// Reflect off a calmer surface than the lighting uses; raw grain only adds sparkle.
		vec3 Ns = normalize( mix( normalize( vWN ), normalize( pN ), mix( 0.16, 0.8, gPud ) ) );
		vec3 R = reflect( - V, Ns );
		float nv = saturate( dot( Ns, V ) );
		if ( R.y > 0.0 ) {
			float ph = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) + fract( uTime * 7.13 ) * 5.0 );
			vec4 h = traceSSR( vWPos + vec3( 0.0, 0.02, 0.0 ), R, ph, max( roughnessFactor - 0.035, 0.0 ) * 0.95 );
			float F = 0.024 + 0.976 * pow( 1.0 - nv, 4.6 ) * ( 1.0 - roughnessFactor * 0.6 );
			reflectedLight.indirectSpecular = mix( reflectedLight.indirectSpecular, h.rgb * F, h.a * min( uSSR.x * 1.2, 1.0 ) );
		}
	}
	#endif
	reflectedLight.indirectSpecular *= mix( 0.6, 1.0, max( gFilm, gPud ) );
}`,
  });
}

/** Painted concrete kerbs. */
export function kerbMaterial(L: LayerSet, a: THREE.ColorRepresentation, b: THREE.ColorRepresentation) {
  return patch(new THREE.MeshStandardMaterial(), {
    key: 'kerb',
    uniforms: { uTexC: { value: L.color }, uTexN: { value: L.normal }, uKA: { value: new THREE.Color(a) }, uKB: { value: new THREE.Color(b) }, uKM: { value: 1 / lumOf(L.mean[Layer.Concrete]!) } },
    vPars: 'attribute vec2 aKerb;\nvarying vec2 vKerb; varying vec3 vWN;',
    vPos: `vKerb = aKerb; ${WN_SET}`,
    fPars: `${ARR_PARS}\nvarying vec2 vKerb; uniform vec3 uKA, uKB; uniform float uKM; float gRough;`,
    fColor: /* glsl */ `
{
	vec2 p = vWPos.xz;
	vec3 N = normalize( vWN );
	float t = colAt( ${Layer.Concrete}.0, p * 0.6 ).g * uKM;
	vec3 n = nrmAt( ${Layer.Concrete}.0, p * 0.6 );
	float st = vKerb.y / 1.5, w = max( fwidth( st ), 1e-4 );
	float f = abs( fract( st * 0.5 ) - 0.5 ) * 2.0;
	float m = clamp( ( f - 0.5 ) / ( w * 1.0 ) + 0.5, 0.0, 1.0 );
	vec4 nf = texture2D( uNoise, p * 0.11 );
	float wear = smoothstep( 0.28, 0.6, nf.b * 0.6 + nf.g * 0.4 + 0.1 );
	vec3 c = mix( uKA, uKB, m );
	c = mix( vec3( 0.2 ), c, wear * 0.92 ) * ( 0.62 + 0.4 * t );
	// Tyre marks scuffed over the front edge.
	c *= mix( 1.0, 0.45, smoothstep( 0.75, 0.0, vKerb.x ) * smoothstep( 0.35, 0.7, texture2D( uNoise, vec2( vKerb.x * 0.2, vKerb.y * 0.013 ) ).b ) );
	float rib = sin( vKerb.y * 20.944 );
	pN = N + vec3( n.x, 0.0, - n.y ) * 0.5 + vec3( dFdx( 0.0 ) );
	gRough = 0.6 + 0.25 * ( 1.0 - wear );
	c *= 0.94 + 0.06 * rib;
	diffuseColor.rgb = c;
}`,
    fSurface: 'roughnessFactor = gRough; metalnessFactor = 0.0;',
    fNormal: TO_VIEW,
    wet: 1, snow: 0.7,
  });
}
const lumOf = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/**
 * One material for all scenery: walls, posts, stands, gantries. Each vertex
 * carries its tint, texture layer, roughness, metalness and glow.
 */
export function propMaterial(L: LayerSet, double = false) {
  return patch(new THREE.MeshStandardMaterial({ side: double ? THREE.DoubleSide : THREE.FrontSide }), {
    key: `prop-${double ? 2 : 1}`,
    uniforms: { uTexC: { value: L.color }, uTexN: { value: L.normal }, uMeans: { value: L.mean.map((c) => new THREE.Vector3(1 / Math.max(c.r, 0.01), 1 / Math.max(c.g, 0.01), 1 / Math.max(c.b, 0.01))) } },
    vPars: 'attribute vec4 aTint, aProp;\nvarying vec4 vTint; varying vec4 vProp; varying vec3 vWN; varying vec2 vPUv;',
    vPos: `vTint = vec4( aTint.rgb * aTint.rgb, aTint.a ); vProp = vec4( floor( aProp.x * 255.0 + 0.5 ), aProp.yz, floor( aProp.w * 255.0 + 0.5 ) ); vPUv = uv; ${WN_SET}`,
    fPars: `${ARR_PARS}\nvarying vec4 vTint; varying vec4 vProp; varying vec2 vPUv; uniform vec3 uMeans[ 13 ]; float gRough;`,
    fColor: /* glsl */ `
{
	vec3 N = normalize( vWN ) * ( gl_FrontFacing ? 1.0 : - 1.0 );
	vec3 c = vTint.rgb;
	pN = N; gRough = vProp.y;
	vec4 nf = texture2D( uNoise, vPUv * 0.17 );
	if ( vProp.x < 20.0 ) {
		vec3 t = colAt( vProp.x, vPUv ) * uMeans[ int( vProp.x + 0.5 ) ];
		vec3 n = nrmAt( vProp.x, vPUv );
		c *= t;
		// Build a tangent frame from the axis the face is closest to.
		vec3 T = abs( N.y ) > 0.7 ? vec3( 1.0, 0.0, 0.0 ) : normalize( vec3( N.z, 0.0, - N.x ) ), B = cross( N, T );
		pN = normalize( N + T * n.x * 0.8 + B * n.y * 0.8 );
		gRough = clamp( gRough * ( 0.6 + 0.5 * n.z ), 0.05, 1.0 );
	}
	c *= 0.84 + 0.32 * nf.g;
	diffuseColor.rgb = c;
}`,
    fSurface: 'roughnessFactor = gRough; metalnessFactor = vProp.z;',
    fNormal: TO_VIEW,
    fEmissive: /* glsl */ `
if ( vProp.w > 0.5 ) {
	float gl = floor( vProp.w + 0.5 );
	float e = gl <= 100.0 ? gl * 0.3 * uNight : ( gl <= 200.0 ? ( gl - 100.0 ) * 0.2 * uCyber : ( gl - 200.0 ) * 0.3 );
	totalEmissiveRadiance += vTint.rgb * e;
}`,
    fLit: 'reflectedLight.indirectDiffuse *= vTint.a; reflectedLight.indirectSpecular *= vTint.a;',
    wet: 0.8, snow: 0.9,
  });
}
