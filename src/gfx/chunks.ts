import * as THREE from 'three';
import { G, MAX_CAR_LIGHTS } from './globals';

const C = THREE.ShaderChunk as unknown as Record<string, string>;

/** Declarations every fogged material shares. */
export const FS_PARS = /* glsl */ `
varying vec3 vWPos;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform sampler2D uHorizon;
uniform vec4 uFogP;
uniform vec4 uFogQ;
uniform vec3 uFogTint;
uniform sampler2D uNoise;
uniform float uMip;
uniform vec4 uWx;
uniform vec4 uCloud;
uniform float uNight;
uniform float uCyber;
uniform float uFlash;
uniform vec4 uCaveA, uCaveB, uCaveC;
// The weather at this spot: uWx, but dry under a roof.
vec4 gWx;

/** Metres into the tunnel from its nearer end, negative outside it. */
float caveAt( vec3 p ) {
	if ( uCaveA.w < 0.5 ) return - 1e3;
	vec2 v = p.xz - uCaveA.xy;
	float r = length( v ), a = atan( uCaveB.x * v.y - uCaveB.y * v.x, dot( uCaveB.xy, v ) );
	return min( ( uCaveB.z - abs( a ) ) * uCaveA.z, abs( r - uCaveA.z ) < uCaveA.w && p.y < uCaveB.w ? 1e3 : - 1e3 );
}

vec3 fogColorAt( vec3 d ) {
	vec3 c = texture2D( uHorizon, vec2( atan( d.z, d.x ) * 0.15915494 + 0.5, 0.5 ) ).rgb * uFogTint * uFogQ.w;
	float s = max( dot( d, uSunDir ), 0.0 );
	return c + uSunCol * pow( s, uFogQ.z ) * uFogP.w + vec3( 0.55, 0.6, 0.75 ) * uFlash * 0.35;
}

float fogAmount( vec3 toP, float t ) {
	// Exponential height fog integrated along the view ray.
	float b = uFogP.y;
	float dy = toP.y * b;
	float k = uFogP.x * exp( - b * ( cameraPosition.y - uFogP.z ) );
	float f = abs( dy ) > 1e-3 ? ( 1.0 - exp( - dy ) ) / dy : 1.0 - 0.5 * dy;
	return min( 1.0 - exp( - k * f * max( t - uFogQ.y, 0.0 ) ), uFogQ.x );
}

vec3 applyFog( vec3 col, vec3 wp ) {
	vec3 d = wp - cameraPosition;
	float t = length( d );
	float f = fogAmount( d, t );
	if ( uCaveC.w > 0.0 && caveAt( wp ) > 0.0 ) f *= 1.0 - 0.9 * uCaveC.w;
	return mix( col, fogColorAt( d / t ), f );
}

float cloudShade( vec3 wp ) {
	vec2 p = wp.xz + uCloud.yz;
	float n = texture2D( uNoise, p * 0.00042 ).r * 0.68 + texture2D( uNoise, p * 0.0016 ).g * 0.32;
	return mix( 1.0, smoothstep( 0.36, 0.62, n ), uCloud.x );
}
`;

C.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
varying vec3 vWPos;
#endif
`;
C.fog_vertex = /* glsl */ `
#ifdef USE_FOG
	vec4 fsW = vec4( transformed, 1.0 );
	#ifdef USE_INSTANCING
		fsW = instanceMatrix * fsW;
	#endif
	vWPos = ( modelMatrix * fsW ).xyz;
#endif
`;
C.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
${FS_PARS}
#endif
`;
C.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_ADD
		// Additive surfaces fade out instead of turning into fog.
		{ vec3 fd = vWPos - cameraPosition; gl_FragColor.rgb *= 1.0 - fogAmount( fd, length( fd ) ); }
	#elif defined( FOG_PREMUL )
		{
			vec3 fd = vWPos - cameraPosition;
			float ft = length( fd );
			gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColorAt( fd / ft ) * gl_FragColor.a, fogAmount( fd, ft ) );
		}
	#else
		gl_FragColor.rgb = applyFog( gl_FragColor.rgb, vWPos );
	#endif
#endif
`;

/** Street lamps, neon and car lights, evaluated from a world-space grid. */
C.fs_local_pars = /* glsl */ `
#ifdef FSX
uniform float uGridOn;
uniform float uGridGain;
uniform int uGridN;
uniform int uFour;
uniform sampler2D uGridIdx;
uniform sampler2D uGridLights;
uniform vec4 uGridP;
uniform vec4 uCL[ ${MAX_CAR_LIGHTS * 3} ];
uniform int uCLn;

float beam( vec2 a ) {
	// Tangents of the angle right and up from the lamp axis.
	float cut = 0.012 + clamp( a.x, 0.0, 0.3 ) * 0.10;
	float below = 1.0 - smoothstep( cut - 0.022, cut + 0.03, a.y );
	float hot = exp( - pow2( a.x / 0.20 ) - pow2( ( a.y + 0.012 ) / 0.045 ) );
	float mid = exp( - pow2( a.x / 0.50 ) - pow2( ( a.y + 0.055 ) / 0.080 ) );
	float wide = exp( - pow2( a.x / 1.15 ) - pow2( ( a.y + 0.14 ) / 0.20 ) );
	return ( hot * 5.2 + mid * 2.4 + wide * 1.15 ) * below + 0.05 * exp( - dot( a, a ) * 3.0 );
}
#endif
`;

C.fs_local_lights = /* glsl */ `
#if defined( FSX ) && defined( RE_Direct )
if ( uCaveA.w > 0.5 ) {
	float cv = caveAt( vWPos );
	if ( cv > - 26.0 ) {
		// Two rows of lamps along the roof, close enough together to act as strips of light.
		vec2 v = vWPos.xz - uCaveA.xy; float r = length( v ); vec2 rd = v / r;
		float along = atan( uCaveB.x * v.y - uCaveB.y * v.x, dot( uCaveB.xy, v ) ) * uCaveA.z;
		float win = smoothstep( - 26.0, 6.0, cv ), beat = 0.78 + 0.22 * cos( along * 1.3963 );
		for ( int i = 0; i < 2; i ++ ) {
			vec2 L = vec2( ( i == 0 ? - 6.2 : 6.2 ) - ( r - uCaveA.z ), uCaveB.w - 2.3 - vWPos.y );
			float d2 = dot( L, L ) + 0.4;
			vec3 Ln = normalize( vec3( rd.x * L.x, L.y, rd.y * L.x ) );
			directLight.direction = ( viewMatrix * vec4( Ln, 0.0 ) ).xyz;
			directLight.color = uCaveC.rgb * ( win * beat / sqrt( d2 ) );
			directLight.visible = true;
			RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		}
	}
}
if ( uGridOn > 0.5 ) {
	vec2 gc = ( vWPos.xz - uGridP.xy ) * uGridP.z;
	if ( gc.x > 0.0 && gc.y > 0.0 && gc.x < uGridP.w && gc.y < uGridP.w ) {
		ivec2 cell = ivec2( gc );
		for ( int t = 0; t < uGridN; t ++ ) {
			vec4 ids = texelFetch( uGridIdx, ivec2( cell.x * 2 + t, cell.y ), 0 );
			if ( ids.x < 0.0 ) break;
			for ( int c = 0; c < uFour; c ++ ) {
				int id = int( ids[ c ] );
				if ( id < 0 ) break;
				ivec2 lp = ivec2( ( id & 255 ) * 3, id >> 8 );
				vec4 A = texelFetch( uGridLights, lp, 0 );
				vec3 Lv = A.xyz - vWPos;
				vec4 D = texelFetch( uGridLights, lp + ivec2( 2, 0 ), 0 );
				vec4 B = texelFetch( uGridLights, lp + ivec2( 1, 0 ), 0 );
				if ( B.w > 1.5 ) {
					// Tube: light from the nearest point on the segment.
					float h = clamp( - dot( Lv, D.xyz ), - D.w, D.w );
					Lv += D.xyz * h;
				}
				float d2 = dot( Lv, Lv );
				float r2 = A.w * A.w;
				if ( d2 < r2 ) {
					float d1 = sqrt( d2 );
					vec3 Ln = Lv / d1;
					float w = pow2( 1.0 - pow2( d2 / r2 ) );
					float at = w / ( d2 + 0.35 );
					if ( B.w > 0.5 && B.w < 1.5 ) at *= smoothstep( D.w, mix( D.w, 1.0, 0.55 ), - dot( Ln, D.xyz ) );
					directLight.direction = ( viewMatrix * vec4( Ln, 0.0 ) ).xyz;
					directLight.color = B.rgb * ( at * uGridGain );
					directLight.visible = true;
					RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
				}
			}
		}
	}
}
for ( int i = 0; i < uCLn; i ++ ) {
	vec4 cA = uCL[ i * 3 ], cB = uCL[ i * 3 + 1 ], cC = uCL[ i * 3 + 2 ];
	#ifdef FS_OWN_CAR
	if ( i == 0 ) continue;
	#endif
	vec3 rel = vWPos - cA.xyz;
	float along = dot( rel, cB.xyz );
	float far2 = dot( rel, rel );
	if ( cA.w > 0.0 && along > 1.9 && far2 < 26000.0 ) {
		vec3 lp = rel - cB.xyz * 1.9 - cC.xyz * 0.62;
		float z = dot( lp, cB.xyz ) + 0.02;
		vec3 rt = cross( cC.xyz, cB.xyz );
		vec2 a = vec2( - dot( lp, rt ), dot( lp, cC.xyz ) ) / z;
		float I = beam( a ) * cA.w;
		if ( I > 0.004 ) {
			float dd = dot( lp, lp );
			vec3 Lw = - lp / sqrt( dd );
			float fall = I / ( dd * 0.55 + 6.0 + sqrt( dd ) * 1.2 );
			directLight.direction = ( viewMatrix * vec4( Lw, 0.0 ) ).xyz;
			directLight.color = vec3( 1.0, 0.955, 0.89 ) * fall * 130.0;
			directLight.visible = true;
			RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
			// Asphalt and paint send some light straight back to the driver.
			reflectedLight.directDiffuse += directLight.color * material.diffuseContribution * 0.24;
		}
	}
	if ( cB.w > 0.0 && along < - 1.2 && far2 < 320.0 ) {
		vec3 lp = rel + cB.xyz * 2.25 - cC.xyz * 0.25;
		float dd = dot( lp, lp );
		vec3 Lw = - lp / sqrt( dd );
		float back = smoothstep( 0.0, 0.7, dot( Lw, cB.xyz ) + 0.25 );
		directLight.direction = ( viewMatrix * vec4( Lw, 0.0 ) ).xyz;
		directLight.color = vec3( 1.0, 0.035, 0.012 ) * ( cB.w * back * pow2( saturate( 1.0 - dd / 260.0 ) ) / ( dd + 0.8 ) );
		directLight.visible = true;
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		reflectedLight.directDiffuse += directLight.color * material.diffuseContribution * 0.08;
	}
}
if ( uFlash > 0.001 && caveAt( vWPos ) < 4.0 ) {
	directLight.direction = ( viewMatrix * vec4( normalize( vec3( 0.35, 0.85, - 0.4 ) ), 0.0 ) ).xyz;
	directLight.color = vec3( 0.75, 0.82, 1.0 ) * uFlash * 2.4;
	directLight.visible = true;
	RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
}
#endif
`;

/** Rain soaks and darkens surfaces; snow settles on whatever faces up. */
C.fs_weather = /* glsl */ `
#if defined( FSX ) && defined( WX )
{
	vec3 fsN = transformNormalByInverseViewMatrix( normal, viewMatrix );
	#ifdef WX_WET
	float fsWet = gWx.x * float( WX_WET );
	if ( fsWet > 0.001 ) {
		float por = saturate( ( roughnessFactor - 0.45 ) * 2.2 ) * ( 1.0 - metalnessFactor );
		diffuseColor.rgb *= 1.0 - fsWet * por * 0.5;
		roughnessFactor = mix( roughnessFactor, mix( roughnessFactor * 0.62, 0.16, saturate( fsN.y ) ), fsWet * 0.85 );
	}
	#endif
	#ifdef WX_SNOW
	float fsCover = gWx.w * float( WX_SNOW );
	if ( fsCover > 0.001 ) {
		float nz = texture2D( uNoise, vWPos.xz * 0.21 ).b * 0.6 + texture2D( uNoise, vWPos.xz * 0.93 ).g * 0.4;
		float s = smoothstep( 0.42, 0.78, fsN.y + ( nz - 0.5 ) * 0.45 ) * fsCover;
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.80, 0.84, 0.90 ), s );
		roughnessFactor = mix( roughnessFactor, 0.82, s );
		metalnessFactor *= 1.0 - s;
		totalEmissiveRadiance *= 1.0 - s * 0.7;
	}
	#endif
}
#endif
`;

let installed = false;

/** Patches three's shared shader source. Must run before any material compiles. */
export function installChunks(opts: { cascades: number; gridTexels: number }) {
  const cascade = /#define SUN_LIGHT_CASCADES \d+/;
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment!.replace(cascade, `#define SUN_LIGHT_CASCADES ${opts.cascades}`);
  G.uGridN.value = opts.gridTexels;
  if (installed) return;
  installed = true;

  C.lights_pars_begin += '\n#include <fs_local_pars>\n';
  const sunCall = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
  const src = C.lights_fragment_begin!;
  const at = src.indexOf('getSunLightInfo( sunLight, directLight );');
  const call = src.indexOf(sunCall, at);
  if (at < 0 || call < 0) throw new Error('three.js light shader changed: sun light call not found');
  C.lights_fragment_begin =
    src.slice(0, call) + '#ifdef FSX\n\t\tdirectLight.color *= cloudShade( vWPos ) * smoothstep( 9.0, 1.0, caveAt( vWPos ) );\n\t\t#endif\n\t\t' + src.slice(call);
  const rect = C.lights_fragment_begin.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )');
  if (rect < 0) throw new Error('three.js light shader changed: area light block not found');
  C.lights_fragment_begin =
    C.lights_fragment_begin.slice(0, rect) + '#include <fs_local_lights>\n\n' + C.lights_fragment_begin.slice(rect);

  // Daylight reaches only a little way into a tunnel; past that the walls light each other.
  C.aomap_fragment += /* glsl */ `
#ifdef FSX
if ( uCaveA.w > 0.5 ) {
	float cv = caveAt( vWPos );
	if ( cv > 0.0 ) {
		float day = exp( - cv / 13.0 );
		reflectedLight.indirectDiffuse *= day;
		#ifndef DYN_CUBE
		reflectedLight.indirectSpecular *= day;
		#endif
		reflectedLight.indirectDiffuse += material.diffuseContribution * uCaveC.rgb * 0.055;
		reflectedLight.indirectSpecular += material.specularColor * uCaveC.rgb * 0.02 * ( 1.0 - 0.6 * material.roughness );
	}
}
#endif
`;

  // Cars can swap the static sky reflection for a live cube map of the track.
  C.envmap_physical_pars_fragment =
    /* glsl */ `
#ifdef DYN_CUBE
	uniform samplerCube uDynCube;
	uniform float uDynK;
#endif
` +
    C.envmap_physical_pars_fragment!.replace(
      /return envMapColor\.rgb \* envMapIntensity;\s*#else/,
      /* glsl */ `vec3 envOut = envMapColor.rgb * envMapIntensity;
			#ifdef DYN_CUBE
				vec3 dynC = textureLod( uDynCube, reflectVec, roughness * 6.5 ).rgb;
				envOut = mix( envOut, dynC, uDynK * ( 1.0 - smoothstep( 0.35, 0.75, roughness ) ) );
			#endif
			return envOut;

		#else`,
    );
  if (!C.envmap_physical_pars_fragment.includes('dynC')) throw new Error('three.js environment shader changed');
}

export interface PatchOpts {
  key: string;
  defines?: Record<string, string | number>;
  uniforms?: Record<string, THREE.IUniform>;
  /** declarations */
  vPars?: string;
  fPars?: string;
  /** after `objectNormal` is set */
  vNormal?: string;
  /** after `transformed` is set */
  vPos?: string;
  /** at the very end of the vertex shader */
  vEnd?: string;
  /** edits `diffuseColor` */
  fColor?: string;
  /** edits `roughnessFactor` and `metalnessFactor` */
  fSurface?: string;
  /** edits the view-space `normal` */
  fNormal?: string;
  /** edits `totalEmissiveRadiance` */
  fEmissive?: string;
  /** edits the `material` struct once it is filled in */
  fMaterial?: string;
  /** after direct and image-based light, before they are summed */
  fLit?: string;
  /** edits `outgoingLight` */
  fEnd?: string;
  /** replaces lighting functions, after three's own are declared */
  fLights?: string;
  /** how strongly rain and snow affect this surface, 0 to disable */
  wet?: number;
  snow?: number;
  /** moves in and out of shelter, so it stays wet under a roof */
  mobile?: boolean;
}

const inject = (src: string, anchor: string, code: string | undefined, before = false) => {
  if (!code) return src;
  if (!src.includes(anchor)) throw new Error(`shader anchor missing: ${anchor}`);
  return src.replace(anchor, before ? `${code}\n${anchor}` : `${anchor}\n${code}`);
};

/** Adds the game's shared lighting, fog and weather to a standard material. */
export function patch<T extends THREE.MeshStandardMaterial>(mat: T, o: PatchOpts): T {
  const m = mat as THREE.MeshStandardMaterial & { defines: Record<string, unknown> };
  m.defines = { ...m.defines, FSX: 1, ...o.defines };
  if (o.wet || o.snow) m.defines.WX = 1;
  if (o.wet) m.defines.WX_WET = o.wet.toFixed(2);
  if (o.snow) m.defines.WX_SNOW = o.snow.toFixed(2);
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, G, o.uniforms);
    let v = s.vertexShader, f = s.fragmentShader;
    v = inject(v, '#include <common>', o.vPars);
    v = inject(v, '#include <beginnormal_vertex>', o.vNormal);
    v = inject(v, '#include <begin_vertex>', o.vPos);
    v = inject(v, '#include <fog_vertex>', o.vEnd);
    const dry = (c: string | undefined) => c?.replace(/\buWx\b/g, 'gWx');
    f = inject(f, '#include <fog_pars_fragment>', dry(o.fPars));
    f = f.replace('#include <map_fragment>', C.map_fragment!.replace('texture2D( map, vMapUv )', 'texture2D( map, vMapUv, uMip )'));
    f = inject(f, '#include <color_fragment>', `gWx = uWx${o.mobile ? '' : ' * ( 1.0 - smoothstep( - 1.0, 5.0, caveAt( vWPos ) ) )'};\n${dry(o.fColor) ?? ''}`);
    f = inject(f, '#include <metalnessmap_fragment>', dry(o.fSurface));
    f = inject(f, '#include <normal_fragment_maps>', dry(o.fNormal));
    f = inject(f, '#include <emissivemap_fragment>', `${dry(o.fEmissive) ?? ''}\n#include <fs_weather>`);
    f = inject(f, '#include <lights_physical_fragment>', dry(o.fMaterial));
    f = inject(f, '#include <aomap_fragment>', dry(o.fLit));
    f = inject(f, '#include <opaque_fragment>', dry(o.fEnd), true);
    f = inject(f, '#include <lights_physical_pars_fragment>', o.fLights);
    s.vertexShader = v;
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => o.key;
  return mat;
}

/** Uniform set for hand-written shaders that use FS_PARS. */
export const withGlobals = (u: Record<string, THREE.IUniform> = {}) => ({ ...G, ...u });
