import * as THREE from 'three';
import { patch } from './chunks';
import { ARR_PARS } from './groundmat';
import type { LayerSet } from './layers';

/**
 * Buildings. Windows, frames, shopfronts and the rooms behind the glass are all
 * drawn by the shader from metres along the wall and metres above the street.
 *
 * aFac: seed, style (0 punched, 1 ribbon, 2 curtain wall, 3 tall sash), storey height / 8, wall texture layer / 255
 */
export function facadeMaterial(L: LayerSet) {
  return patch(new THREE.MeshStandardMaterial(), {
    key: 'facade',
    uniforms: { uTexC: { value: L.color }, uTexN: { value: L.normal }, uMeans: { value: L.mean.map((c) => new THREE.Vector3(1 / Math.max(c.r, 0.01), 1 / Math.max(c.g, 0.01), 1 / Math.max(c.b, 0.01))) } },
    vPars: 'attribute vec4 aFac; attribute vec3 aTint;\nvarying vec2 vUvM; varying vec4 vFac; varying vec3 vTintC; varying vec3 vWN;',
    vPos: 'vUvM = uv; vFac = aFac; vTintC = aTint * aTint; vWN = normalize( mat3( modelMatrix ) * objectNormal );',
    fPars: /* glsl */ `
${ARR_PARS}
varying vec2 vUvM; varying vec4 vFac; varying vec3 vTintC; uniform vec3 uMeans[ 13 ];
float gRough, gMetal; vec3 gEmit;
float h21( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
// Anti-aliased box: 1 inside a..b.
float bar( float x, float a, float b, float w ) { return clamp( ( x - a ) / w + 0.5, 0.0, 1.0 ) * clamp( ( b - x ) / w + 0.5, 0.0, 1.0 ); }
vec3 room( vec2 f, vec2 size, vec3 V, vec2 id, float seed, float lit ) {
	// Follow the view ray into a box behind the glass.
	vec3 p = vec3( ( f - 0.5 ) * size, 0.0 ), hs = vec3( size * 0.5, 4.6 );
	float tx = ( sign( V.x ) * hs.x - p.x ) / ( abs( V.x ) < 1e-3 ? 1e-3 : V.x ), ty = ( sign( V.y ) * hs.y - p.y ) / ( abs( V.y ) < 1e-3 ? 1e-3 : V.y ), tz = hs.z / max( V.z, 1e-3 );
	float t = min( min( tx, ty ), tz );
	vec3 h = p + V * t;
	float r = h21( id * 3.7 + seed * 91.0 );
	vec3 wall = mix( vec3( 0.62, 0.55, 0.44 ), vec3( 0.42, 0.50, 0.56 ), r );
	vec3 c = wall;
	if ( tz <= tx && tz <= ty ) {
		// Shelves, screens and doorways along the back wall.
		vec2 q = h.xy / size + 0.5;
		float k = h21( floor( vec2( q.x * 5.0, q.y * 4.0 ) ) + id * 7.0 + seed );
		c *= mix( 1.0, 0.45 + 0.8 * k, step( q.y, 0.62 ) );
	} else if ( ty < tx ) c = h.y > 0.0 ? vec3( 0.72 ) + 1.6 * bar( h.x / size.x, - 0.2, 0.2, 0.05 ) * step( 0.4, fract( h.z * 0.42 ) ) * lit : vec3( 0.20, 0.16, 0.13 );
	else c *= 0.78;
	// Somebody's desk near the window.
	c *= 1.0 - 0.55 * step( h.y, - size.y * 0.22 ) * step( 0.45, r );
	return c * mix( 1.0, 0.5, h.z / hs.z );
}`,
    fColor: /* glsl */ `
{
	vec3 N = normalize( vWN );
	vec3 T = normalize( vec3( N.z, 0.0, - N.x ) );
	vec3 dir = normalize( vWPos - cameraPosition );
	vec3 V = vec3( dot( dir, T ), dir.y, - dot( dir, N ) );
	float seed = floor( vFac.x * 255.0 + 0.5 ) / 255.0, fh = vFac.z * 8.0;
	int style = int( vFac.y * 255.0 + 0.5 ), layer = int( vFac.w * 255.0 + 0.5 );
	vec2 uv = vUvM;
	float gh = 4.7; bool shop = uv.y < gh;
	// Bay width and window margins: left/right, sill, head.
	float bw = shop ? 5.2 : ( style == 0 ? 3.1 : style == 1 ? 6.4 : style == 2 ? 1.62 : 2.3 );
	bw *= 0.86 + 0.3 * fract( seed * 7.31 );
	vec3 mg = shop ? vec3( 0.05, 0.10, 0.70 ) : style == 0 ? vec3( 0.23, 0.27, 0.84 ) : style == 1 ? vec3( 0.012, 0.32, 0.83 ) : style == 2 ? vec3( 0.028, 0.05, 0.975 ) : vec3( 0.25, 0.16, 0.86 );
	vec2 size = vec2( bw, shop ? gh : fh );
	vec2 cell = vec2( uv.x / bw, shop ? uv.y / gh : ( uv.y - gh ) / fh ), id = floor( cell ), f = cell - id;
	if ( shop ) id.y = - 1.0;
	vec2 fw = max( fwidth( cell ), 1e-4 );
	float nearW = 1.0 - smoothstep( 0.18, 0.55, max( fw.x, fw.y ) );
	float win = bar( f.x, mg.x, 1.0 - mg.x, fw.x ) * bar( f.y, mg.y, mg.z, fw.y );
	win = mix( ( 1.0 - 2.0 * mg.x ) * ( mg.z - mg.y ), win, nearW );
	float rnd = h21( id + seed * 57.0 ), rnd2 = h21( id * 1.7 + seed * 23.0 + 5.0 );

	// Wall
	vec2 tuv = uv * 0.32;
	vec3 wc = colAt( float( layer ), tuv ) * uMeans[ layer ] * vTintC;
	vec3 wn = nrmAt( float( layer ), tuv );
	vec4 nz = texture2D( uNoise, uv * vec2( 0.011, 0.007 ) + seed * 3.0 );
	wc *= 0.74 + 0.42 * nz.g;
	// Rain streaks under sills and grime near the pavement.
	wc *= 1.0 - 0.28 * smoothstep( 0.45, 0.8, texture2D( uNoise, vec2( uv.x * 0.16, uv.y * 0.012 + seed ) ).b ) * ( style == 2 ? 0.3 : 1.0 );
	wc *= mix( 0.72, 1.0, smoothstep( 0.0, 2.2, uv.y ) );
	float band = shop ? bar( uv.y, 3.42, 4.25, fwidth( uv.y ) + 1e-4 ) : 0.0;
	if ( shop ) wc = mix( wc * 0.85, vec3( 0.02 ) + 0.10 * vec3( fract( seed * 13.0 ), fract( seed * 29.0 ), fract( seed * 41.0 ) ), band );
	else if ( style != 2 ) wc *= 1.0 - 0.35 * bar( f.y, 0.965, 1.0, fw.y ) * nearW;
	pN = normalize( N + ( T * wn.x + vec3( 0.0, 1.0, 0.0 ) * wn.y ) * 0.7 );
	gRough = 0.88; gMetal = 0.0; gEmit = vec3( 0.0 );

	// Glass
	float cool = style == 2 ? 1.0 : 0.0;
	vec3 tint = mix( vec3( 0.05, 0.055, 0.06 ), mix( vec3( 0.10, 0.19, 0.22 ), vec3( 0.17, 0.17, 0.20 ), fract( seed * 5.0 ) ), cool );
	float litP = shop ? 0.72 : mix( 0.17, 0.30, cool ) + 0.14 * fract( seed * 17.0 );
	// Whole floors are often lit together in offices.
	float lit = step( 1.0 - litP, mix( rnd, h21( vec2( id.y, seed * 31.0 ) ), cool * 0.55 ) );
	vec3 lampC = mix( vec3( 1.0, 0.60, 0.27 ), mix( vec3( 1.0, 0.80, 0.56 ), vec3( 0.80, 0.91, 1.0 ), cool ), step( 0.62 - 0.30 * cool, rnd2 ) );
	// Neon-lit rooms keep to the city's own palette: cyan, magenta, violet, amber and cold white.
	vec3 neonC = rnd2 < 0.30 ? vec3( 0.05, 0.62, 1.0 ) : rnd2 < 0.54 ? vec3( 1.0, 0.10, 0.52 ) : rnd2 < 0.74 ? vec3( 0.42, 0.16, 1.0 ) : rnd2 < 0.88 ? vec3( 1.0, 0.48, 0.16 ) : vec3( 0.72, 0.86, 1.0 );
	lampC = mix( lampC, mix( lampC * 0.5, neonC * 1.25, 0.88 ), uCyber );
	vec3 inside = room( vec2( f.x, f.y ), size, V, id, seed, lit );
	inside = mix( vec3( 0.42 ), inside, nearW );
	// Blinds drawn part of the way down.
	float blind = shop ? 0.0 : step( 0.42, rnd2 ) * step( mg.z - ( mg.z - mg.y ) * fract( rnd * 7.0 ) * 0.85, f.y ) * nearW;
	inside = mix( inside, vec3( 0.66, 0.63, 0.57 ) * ( 0.9 + 0.1 * sin( f.y * size.y * 90.0 ) ), blind );
	// Mullions
	float mull = 0.0;
	if ( ! shop && style != 2 ) mull = max( bar( f.x, 0.487, 0.513, fw.x ), bar( f.y, mg.z - 0.23, mg.z - 0.205, fw.y ) );
	if ( shop ) mull = max( max( bar( f.x, 0.32, 0.334, fw.x ), bar( f.x, 0.666, 0.68, fw.x ) ), bar( f.y, 0.56, 0.575, fw.y ) );
	mull *= nearW;
	float glass = win * ( 1.0 - mull );
	// Depth of the reveal: shadow under the head and down one side.
	float rev = ( 1.0 - smoothstep( 0.0, 0.07, mg.z - f.y ) ) * 0.65 * nearW * ( style == 2 ? 0.3 : 1.0 );
	vec3 gc = tint * ( 0.5 + 0.5 * cool ) + inside * 0.035 * ( 1.0 - cool * 0.6 );
	vec3 c = mix( wc, vec3( 0.035, 0.037, 0.04 ), win * mull );
	c = mix( c, gc, glass );
	c *= 1.0 - rev * win;
	gRough = mix( gRough, mix( 0.10, 0.045, nearW ), glass );
	gMetal = mix( 0.0, mix( 0.35, 0.86, cool ), glass );
	// Panes are never perfectly flat, so each one mirrors a slightly different piece of sky.
	vec2 tilt = ( vec2( rnd, rnd2 ) - 0.5 ) * 0.045 + ( f - 0.5 ) * 0.02;
	pN = normalize( mix( pN, N + T * tilt.x + vec3( 0.0, tilt.y, 0.0 ), glass ) );
	gEmit = inside * lampC * lit * glass * ( 1.0 - rev ) * uNight * ( shop ? 0.85 : 0.62 ) * ( 0.35 + 1.0 * rnd ) * mix( 1.0, 1.7, uCyber );
	if ( shop && band > 0.01 ) {
		// Shop signs: rows of blocky lettering.
		float sx = f.x * 15.0, on = step( 0.2, h21( vec2( floor( sx ), id.x + seed * 71.0 ) ) ) * bar( fract( sx ), 0.14, 0.86, fwidth( sx ) + 1e-3 ) * bar( ( uv.y - 3.42 ) / 0.83, 0.24, 0.76, fwidth( uv.y ) * 1.2 + 1e-3 ) * bar( f.x, 0.16, 0.84, 0.01 );
		vec3 sc = mix( mix( vec3( 1.0, 0.80, 0.55 ), 0.5 + 0.5 * cos( 6.2832 * ( vec3( 0.0, 0.33, 0.67 ) + rnd ) ), 0.35 ), neonC, uCyber );
		c = mix( c, sc * 0.7, on * band ); gEmit += sc * on * band * uNight * ( 2.2 + 3.0 * uCyber );
	}
	c *= 1.0 - 0.3 * uWx.x * ( 1.0 - glass ); gRough = mix( gRough, gRough * 0.6, uWx.x * ( 1.0 - glass ) );
	if ( uWx.w > 0.01 ) { float sn = uWx.w * ( 1.0 - glass ) * smoothstep( 0.62, 0.8, texture2D( uNoise, uv * 0.06 ).b + 0.25 * bar( f.y, mg.y - 0.07, mg.y, 0.02 ) * float( ! shop ) * 2.0 ); c = mix( c, vec3( 0.75, 0.79, 0.86 ), sn * 0.8 ); }
	diffuseColor.rgb = c;
}`,
    fSurface: 'roughnessFactor = gRough; metalnessFactor = gMetal;',
    fNormal: 'normal = normalize( ( viewMatrix * vec4( pN, 0.0 ) ).xyz );',
    fEmissive: 'totalEmissiveRadiance += gEmit;',
  });
}
