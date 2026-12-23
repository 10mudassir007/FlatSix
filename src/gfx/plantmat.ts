import * as THREE from 'three';
import { patch, withGlobals } from './chunks';
import type { Quality } from './quality';

export type SheetId = 'fir' | 'oak' | 'shrub';
/** Every plant in the game, photographed from eight sides into sprite sheets. */
export const enum Plant { FirA, FirB, FirC, Oak, BushA, BushB, Heath, Grass }

interface Species {
  sheet: SheetId;
  /** first cell's corner and size, pixels */
  at: [number, number, number, number];
  cols: number;
  views: number;
  /** metres covered by one cell */
  size: [number, number];
  /** part of the cell's height the plant fills */
  crop: number;
  /** outline half-widths at the foot, a third of the way up and at the top */
  shape: [number, number, number];
}
const SPECIES: Species[] = [
  { sheet: 'fir', at: [0, 0, 256, 512], cols: 8, views: 8, size: [5.932, 11.864], crop: 0.745, shape: [0.98, 0.98, 0.42] },
  { sheet: 'fir', at: [0, 512, 256, 512], cols: 8, views: 8, size: [4.795, 9.591], crop: 0.81, shape: [0.98, 0.98, 0.32] },
  { sheet: 'fir', at: [0, 1024, 256, 512], cols: 8, views: 8, size: [4.798, 9.595], crop: 0.61, shape: [0.98, 0.98, 0.4] },
  { sheet: 'oak', at: [0, 0, 512, 512], cols: 4, views: 8, size: [4.66, 4.66], crop: 0.98, shape: [0.7, 0.98, 0.98] },
  { sheet: 'shrub', at: [0, 0, 256, 256], cols: 8, views: 8, size: [2.513, 2.513], crop: 0.93, shape: [0.6, 0.98, 0.8] },
  { sheet: 'shrub', at: [0, 256, 256, 256], cols: 8, views: 8, size: [1.926, 1.926], crop: 0.88, shape: [0.6, 0.98, 0.9] },
  { sheet: 'shrub', at: [0, 512, 256, 128], cols: 8, views: 8, size: [0.598, 0.299], crop: 0.78, shape: [1, 1, 1] },
  { sheet: 'shrub', at: [0, 640, 1024, 256], cols: 1, views: 2, size: [1.268, 0.317], crop: 0.98, shape: [0.42, 0.42, 0.3] },
];
const SHEET_H: Record<SheetId, number> = { fir: 1536, oak: 1024, shrub: 1152 };
export const plantHeight = (p: Plant) => SPECIES[p]!.size[1] * SPECIES[p]!.crop;
export const plantWidth = (p: Plant) => SPECIES[p]!.size[0] * SPECIES[p]!.shape[1];
export const plantSheet = (p: Plant) => SPECIES[p]!.sheet;

export interface PlantSheet {
  color: THREE.Texture;
  normal: THREE.Texture;
}

const cache = new Map<string, Promise<PlantSheet>>();
/** Loads a sprite sheet once; later calls share it. */
export function loadSheet(id: SheetId, q: Quality) {
  let p = cache.get(id);
  if (!p) {
    const one = async (k: string, srgb: boolean) => {
      const r = await fetch(`plants/${id}_${k}.webp`);
      if (!r.ok) throw new Error(`plants/${id}_${k}.webp: ${r.status}`);
      const blob = await r.blob(), half = q.id === 'low' ? { resizeWidth: 1024, resizeHeight: SHEET_H[id] / 2, resizeQuality: 'medium' as const } : {};
      const t = new THREE.Texture(await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...half }));
      t.flipY = false;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.anisotropy = Math.min(4, q.aniso);
      t.needsUpdate = true;
      return t;
    };
    p = Promise.all([one('c', true), one('n', false)]).then(([color, normal]) => ({ color, normal }));
    cache.set(id, p);
    p.catch(() => cache.delete(id));
  }
  return p;
}

const N = SPECIES.length;
const table = {
  uSpA: { value: SPECIES.map((s) => new THREE.Vector4(s.at[0] / 2048, s.at[1] / SHEET_H[s.sheet], s.at[2] / 2048, s.at[3] / SHEET_H[s.sheet])) },
  uSpB: { value: SPECIES.map((s) => new THREE.Vector4(s.size[0], s.size[1], s.cols, s.views)) },
  uSpC: { value: SPECIES.map((s) => new THREE.Vector4(...s.shape, s.crop)) },
};

const V_PARS = /* glsl */ `
attribute vec4 iA; // x, y, z, scale
attribute vec4 iB; // species + turn, width factor (negative: crown only, no trunk), tint, shade at the foot
uniform vec4 uSpA[ ${N} ], uSpB[ ${N} ], uSpC[ ${N} ];
uniform float uFade;
varying vec4 vPuv;
varying vec4 vPk; // view blend, height 0..1, tint, foot shade
`;
/** Turns the card towards the viewer (or the sun, for shadows) and picks the two nearest photographs. */
const V_POS = (dir: string) => /* glsl */ `
	int sp = int( iB.x );
	vec4 pA = uSpA[ sp ], pB = uSpB[ sp ], pC = uSpC[ sp ];
	vec2 pDir = ${dir};
	pDir /= max( length( pDir ), 1e-3 );
	float cr = iB.y < 0.0 ? 0.4 : 0.0, py = mix( cr, 1.0, position.y );
	float pw = position.y < 0.2 && cr == 0.0 ? pC.x : ( position.y < 0.6 ? pC.y : pC.z );
	float pk = iA.w;
	#ifdef P_FADE
		pk *= 1.0 - smoothstep( uFade * 0.55, uFade, length( cameraPosition.xz - iA.xz ) );
	#endif
	float hw = pw * pB.x * 0.5 * pk * abs( iB.y ), hh = py * pC.w * pB.y * pk;
	transformed = iA.xyz + vec3( pDir.y, 0.0, - pDir.x ) * ( position.x * hw ) + vec3( 0.0, hh, 0.0 );
	float sway = ( sin( uTime * 1.7 + iA.x * 0.31 + iA.z * 0.23 ) + 0.5 * sin( uTime * 3.9 + iA.x * 0.83 ) ) * uCloud.w * hh;
	transformed.xz += vec2( 0.8, 0.6 ) * sway * hh * 0.0016 * P_SWAY;
	float pf = fract( atan( pDir.x, pDir.y ) * 0.15915494 - fract( iB.x ) ) * pB.w;
	float k0 = min( floor( pf ), pB.w - 1.0 ), k1 = mod( k0 + 1.0, pB.w );
	vec2 pq = vec2( 0.5 + position.x * pw * 0.5, 1.0 - py * pC.w );
	vPuv.xy = pA.xy + ( vec2( mod( k0, pB.z ), floor( k0 / pB.z ) ) + pq ) * pA.zw;
	vPuv.zw = pA.xy + ( vec2( mod( k1, pB.z ), floor( k1 / pB.z ) ) + pq ) * pA.zw;
	vPk = vec4( smoothstep( 0.2, 0.8, pf - k0 ), py, iB.z, iB.w );
`;
const sample = (bias: string) => /* glsl */ `
	vec4 p0 = texture2D( uPlantC, vPuv.xy, ${bias} ), p1 = texture2D( uPlantC, vPuv.zw, ${bias} );
	// Small mipmaps average leaves with gaps; lift alpha so distant trees keep their body.
	vec2 pdx = dFdx( vPuv.xy ) * uPlantS, pdy = dFdy( vPuv.xy ) * uPlantS;
	float plod = 0.5 * log2( max( max( dot( pdx, pdx ), dot( pdy, pdy ) ), 1e-6 ) ) + ${bias};
	float pLift = 1.0 + max( plod, 0.0 ) * 0.38;
	float w0 = p0.a * ( 1.0 - vPk.x ), w1 = p1.a * vPk.x, pa = ( w0 + w1 ) * pLift;
`;

export interface PlantLook {
  tint: THREE.Color;
  /** light passing through leaves */
  through: number;
  sway: number;
  /** 0..1 how far shading leans on "up", for grass that should match the ground */
  up: number;
}

export function plantMaterial(s: PlantSheet, id: SheetId, look: PlantLook, q: Quality, fade = 0) {
  const size = new THREE.Vector2(2048, SHEET_H[id]);
  const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaTest: 0.42, roughness: 0.9 });
  m.alphaToCoverage = q.samples > 0;
  return patch(m, {
    key: `plant-${fade ? 'f' : 'n'}`,
    defines: { P_SWAY: '1.0', ...(fade ? { P_FADE: 1 } : {}) },
    uniforms: {
      ...table, uPlantC: { value: s.color }, uPlantN: { value: s.normal }, uPlantS: { value: size }, uFade: { value: fade },
      uPTint: { value: look.tint }, uPLook: { value: new THREE.Vector4(look.through, look.sway, look.up, 0) },
    },
    vPars: `${V_PARS}\nuniform float uTime; uniform vec4 uCloud; uniform vec3 uSunDir; varying vec3 vPdir;`,
    vPos: `${V_POS('cameraPosition.xz - iA.xz')}\n\tvPdir = vec3( pDir.x, 0.0, pDir.y );`,
    // Shade is looked up on the sunny side of the plant, so it never falls on its own card.
    vEnd: /* glsl */ `
#if defined( USE_SHADOWMAP ) && NUM_SUN_LIGHT_SHADOWS > 0
	vSunShadowWorldPosition.xyz += uSunDir * min( pB.x * 0.55 * pk * abs( iB.y ) / max( length( uSunDir.xz ), 0.2 ), 12.0 );
	vSunShadowWorldNormal = vec3( 0.0 );
#endif`,
    fPars: /* glsl */ `
varying vec4 vPuv, vPk; varying vec3 vPdir;
uniform sampler2D uPlantC, uPlantN; uniform vec2 uPlantS; uniform vec3 uPTint; uniform vec4 uPLook;
vec3 pN; float gAO;`,
    fColor: /* glsl */ `
{
	${sample('uMip')}
	vec3 c = ( p0.rgb * w0 + p1.rgb * w1 ) / max( w0 + w1, 1e-4 );
	// Close up the sheet runs out of pixels, so fine noise stands in for needles and leaves.
	float near1 = 1.0 - smoothstep( - 2.2, - 0.2, plod );
	float fine = texture2D( uNoise, vPuv.xy * uPlantS / 512.0 * 5.0 ).b - 0.5;
	pa += fine * 0.7 * near1 * step( 0.05, pa );
	vec3 n = ( texture2D( uPlantN, vPuv.xy ).rgb * w0 + texture2D( uPlantN, vPuv.zw ).rgb * w1 ) / max( w0 + w1, 1e-4 );
	vec2 nx = n.xy * 2.0 - 1.0;
	vec3 N = vec3( vPdir.z, 0.0, - vPdir.x ) * nx.x + vec3( 0.0, nx.y, 0.0 ) + vPdir * sqrt( max( 1.0 - dot( nx, nx ), 0.0 ) );
	N = mix( N, vec3( 0.0, 1.0, 0.0 ), uPLook.z );
	pN = normalize( N );
	gAO = mix( 0.35, 1.0, n.b ) * mix( vPk.w, 1.0, smoothstep( 0.0, 0.55, vPk.y ) );
	c *= uPTint * mix( vec3( 0.72, 0.80, 0.78 ), vec3( 1.28, 1.16, 0.98 ), vPk.z ) * ( 1.0 + fine * 0.6 * near1 );
	c *= 1.0 - 0.28 * uWx.x;
	if ( uWx.w > 0.001 ) {
		float sn = smoothstep( 0.18, 0.72, pN.y * 0.62 + n.b * 0.42 + fine * 0.35 + ( vPk.z - 0.5 ) * 0.2 ) * uWx.w;
		c = mix( c, vec3( 0.66, 0.72, 0.80 ), sn * 0.9 ); gAO = mix( gAO, max( gAO, 0.8 ), sn );
	}
	diffuseColor = vec4( c, clamp( pa, 0.0, 1.0 ) );
}`,
    fNormal: 'normal = normalize( ( viewMatrix * vec4( pN, 0.0 ) ).xyz );',
    // Leaves need soft, wrapped light and a glow when backlit, not glossy highlights.
    fLights: /* glsl */ `
#undef RE_Direct
#undef RE_IndirectSpecular
void RE_Direct_Plant( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	float nl = dot( geometryNormal, directLight.direction );
	float d = saturate( nl * 0.72 + 0.28 );
	float t = pow( saturate( - dot( geometryViewDir, directLight.direction ) ), 3.0 ) * 0.9 + saturate( - nl ) * 0.45;
	vec3 leaf = material.diffuseColor * d + material.diffuseColor * vec3( 1.25, 1.35, 0.55 ) * t * uPLook.x;
	reflectedLight.directDiffuse += directLight.color * leaf * ( RECIPROCAL_PI * ( 0.45 + 0.55 * gAO ) );
}
#define RE_Direct RE_Direct_Plant`,
    fLit: 'reflectedLight.indirectDiffuse *= gAO;',
  });
}

/** Casts the plant's silhouette as the sun sees it. */
export function plantDepthMaterial(s: PlantSheet, id: SheetId) {
  const m = new THREE.MeshDepthMaterial({ alphaTest: 0.4 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, withGlobals(table), { uPlantC: { value: s.color }, uPlantS: { value: new THREE.Vector2(2048, SHEET_H[id]) }, uFade: { value: 0 } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n#define P_SWAY 1.0\n${V_PARS}\nuniform float uTime; uniform vec4 uCloud; uniform vec3 uSunDir;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${V_POS('uSunDir.xz')}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vPuv, vPk; uniform sampler2D uPlantC; uniform vec2 uPlantS;')
      .replace('#include <map_fragment>', `{ ${sample('0.0')}\n\tdiffuseColor.a = pa; }`);
  };
  m.customProgramCacheKey = () => 'plant-depth';
  return m;
}
