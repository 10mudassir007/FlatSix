import * as THREE from 'three';
import { FS_PARS, withGlobals } from './chunks';
import { G } from './globals';

/** Rows in the packed skies run from the zenith to 6 degrees below the horizon. */
const SPAN = (96 * Math.PI) / 180;

export interface SkyLook {
  file: string;
  /** encode scale baked into the image */
  scale: number;
  gain: number;
  tint: [number, number, number];
  saturation: number;
  /** >1 deepens the dark parts of the sky */
  contrast: number;
  pivot: number;
  /** turns to rotate the panorama by */
  rotation: number;
  sunDisc: number;
  sunSize: number;
  /** warm scatter low in the sky on the sun's side: colour and how fast it fades with height */
  glow?: [number, number, number, number];
}

const SKY_FN = /* glsl */ `
uniform sampler2D uSky;
uniform vec4 uSkyP;
uniform vec4 uSkyQ;
uniform vec3 uSkyTint;
uniform vec4 uGlow;
vec3 skyGrade( vec3 e ) {
	vec3 x = pow( e, vec3( 2.2 ) );
	vec3 c = x / max( 1.0 - x, 0.02 ) / uSkyP.x;
	float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	c = max( mix( vec3( l ), c, uSkyP.z ), 0.0 );
	c *= pow( max( l, 1e-4 ) / uSkyQ.y, uSkyP.w - 1.0 );
	return c * uSkyTint * uSkyP.y;
}
vec3 skyAt( vec3 d ) {
	float el = asin( clamp( d.y, - 0.09, 1.0 ) );
	vec2 uv = vec2( atan( d.z, d.x ) * 0.15915494 + 0.5 + uSkyQ.x, 1.0 - ( 1.57079633 - el ) / ${SPAN.toFixed(6)} );
	vec3 c = skyGrade( texture2D( uSky, uv ).rgb );
	if ( uGlow.w > 0.0 ) {
		float side = 0.5 + 0.5 * dot( normalize( d.xz + 1e-5 ), normalize( uSunDir.xz ) ), low = exp( - max( d.y, 0.0 ) * uGlow.w );
		// Clouds near the sun take on its colour, then the haze in front of them adds its own.
		vec3 hue = uGlow.rgb / max( uGlow.r, 1e-3 );
		c *= mix( vec3( 1.0 ), hue, low * ( 0.25 + 0.6 * side ) );
		c += uGlow.rgb * low * ( 0.10 + 0.90 * side * side * side );
	}
	return c;
}
`;

export class Sky {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private envScene = new THREE.Scene();
  private envMat: THREE.ShaderMaterial;
  private pmrem: THREE.PMREMGenerator;
  private rt: THREE.WebGLRenderTarget | null = null;
  private horizon: THREE.DataTexture;
  private cache = new Map<string, Promise<THREE.Texture>>();
  readonly uniforms: Record<string, THREE.IUniform>;
  /** average light from the upper half of the sky */
  readonly ambient = new THREE.Color(1, 1, 1);

  constructor(private gl: THREE.WebGLRenderer) {
    this.uniforms = {
      uSky: { value: null },
      uSkyP: { value: new THREE.Vector4(1, 1, 1, 1) },
      uSkyQ: { value: new THREE.Vector4(0, 0.4, 0, 0) },
      uSkyTint: { value: new THREE.Color(1, 1, 1) },
      uGlow: { value: new THREE.Vector4(0, 0, 0, 0) },
      uDisc: { value: new THREE.Vector4(0, 0.9999, 0, 0) },
      uGround: { value: new THREE.Color(0.1, 0.1, 0.08) },
      uHaze: { value: 1 },
    };
    this.mat = new THREE.ShaderMaterial({
      uniforms: withGlobals(this.uniforms),
      vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
	vDir = position;
	vec4 p = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1.0 );
	gl_Position = p.xyww;
}`,
      fragmentShader: /* glsl */ `
#include <common>
varying vec3 vDir;
${FS_PARS.replace('varying vec3 vWPos;', '')}
${SKY_FN}
uniform vec4 uDisc;
uniform float uHaze;
void main() {
	vec3 d = normalize( vDir );
	vec3 c = skyAt( d );
	float s = dot( d, uSunDir );
	c += uSunCol * uDisc.x * smoothstep( uDisc.y, mix( uDisc.y, 1.0, 0.35 ), s );
	// Melt into the fog colour so distant hills meet the sky cleanly.
	float k = smoothstep( uHaze, - 0.012, d.y );
	c = mix( c, fogColorAt( d ), k * k );
	c += vec3( 0.55, 0.62, 0.85 ) * uFlash * ( 0.35 + 0.65 * smoothstep( 0.6, 0.0, d.y ) );
	gl_FragColor = vec4( c, 1.0 );
}`,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 900;
    this.mesh.matrixAutoUpdate = false;

    this.envMat = new THREE.ShaderMaterial({
      uniforms: withGlobals(this.uniforms),
      vertexShader: 'varying vec3 vDir;\nvoid main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: /* glsl */ `
#include <common>
varying vec3 vDir;
uniform vec3 uSunDir;
${SKY_FN}
uniform vec3 uGround;
void main() {
	vec3 d = normalize( vDir );
	vec3 c = min( skyAt( vec3( d.x, max( d.y, 0.005 ), d.z ) ), vec3( 60.0 ) );
	gl_FragColor = vec4( mix( uGround, c, smoothstep( - 0.07, 0.012, d.y ) ), 1.0 );
}`,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), this.envMat));
    this.pmrem = new THREE.PMREMGenerator(gl);
    this.horizon = new THREE.DataTexture(new Float32Array(64 * 4), 64, 1, THREE.RGBAFormat, THREE.FloatType);
    this.horizon.wrapS = THREE.RepeatWrapping;
    this.horizon.magFilter = this.horizon.minFilter = THREE.LinearFilter;
    G.uHorizon.value = this.horizon;
  }

  load(file: string) {
    let p = this.cache.get(file);
    if (!p) {
      p = new THREE.TextureLoader().loadAsync(`sky/${file}.webp`).then((t) => {
        t.colorSpace = THREE.NoColorSpace;
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.ClampToEdgeWrapping;
        t.minFilter = t.magFilter = THREE.LinearFilter;
        t.generateMipmaps = false;
        return t;
      });
      this.cache.set(file, p);
    }
    return p;
  }

  /** Swaps the panorama, rebuilds image-based lighting and the horizon fog colours. */
  async apply(look: SkyLook, ground: THREE.Color, scene: THREE.Scene, sun: THREE.Vector3) {
    const tex = await this.load(look.file);
    G.uSunDir.value.copy(sun);
    const u = this.uniforms;
    u.uSky!.value = tex;
    u.uSkyP!.value.set(look.scale, look.gain, look.saturation, look.contrast);
    u.uSkyQ!.value.set(look.rotation, look.pivot, 0, 0);
    u.uSkyTint!.value.setRGB(...look.tint);
    u.uDisc!.value.set(look.sunDisc, Math.cos(look.sunSize), 0, 0);
    u.uGround!.value.copy(ground);
    u.uGlow!.value.set(...(look.glow ?? [0, 0, 0, 0]));
    this.buildHorizon(tex.image as HTMLImageElement, look);

    const old = this.rt;
    this.rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 100, { size: 256 });
    scene.environment = this.rt.texture;
    old?.dispose();
  }

  private buildHorizon(img: CanvasImageSource & { width: number; height: number }, look: SkyLook) {
    const W = 64, c = document.createElement('canvas');
    c.width = W;
    c.height = 4;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    // The band from 0.5 to 7 degrees above the horizon.
    const row = (deg: number) => ((90 - deg) / 96) * img.height;
    x.drawImage(img, 0, row(7), img.width, row(0.5) - row(7), 0, 0, W, 4);
    const d = x.getImageData(0, 0, W, 4).data;
    const raw = new Float32Array(W * 3);
    const decode = (px: Uint8ClampedArray, o: number, col: number[], w: number) => {
      for (let k = 0; k < 3; k++) { const e = Math.pow(px[o + k]! / 255, 2.2); col[k]! += (e / Math.max(1 - e, 0.02) / look.scale) * w; }
    };
    const grade = (col: number[]) => {
      const l = 0.2126 * col[0]! + 0.7152 * col[1]! + 0.0722 * col[2]!;
      const g = Math.pow(Math.max(l, 1e-4) / look.pivot, look.contrast - 1) * look.gain;
      return col.map((v, k) => Math.max(l + (v - l) * look.saturation, 0) * g * look.tint[k]!);
    };
    for (let i = 0; i < W; i++) {
      const col = [0, 0, 0];
      for (let y = 0; y < 4; y++) decode(d, (y * W + i) * 4, col, 0.25);
      raw.set(grade(col), i * 3);
    }
    // Average brightness of the whole dome, for lighting smoke, rain and snow.
    c.width = 32; c.height = 15;
    x.drawImage(img, 0, 0, img.width, row(0), 0, 0, 32, 15);
    const dome = x.getImageData(0, 0, 32, 15).data, sum = [0, 0, 0];
    let total = 0;
    for (let y = 0; y < 15; y++) for (let i = 0; i < 32; i++) {
      const w = Math.sin(((y + 0.5) / 15) * Math.PI * 0.5), one = [0, 0, 0];
      decode(dome, (y * 32 + i) * 4, one, 1);
      grade(one).forEach((v, k) => (sum[k]! += Math.min(v, 12) * w)); total += w;
    }
    const gl = look.glow ?? [0, 0, 0, 0];
    this.ambient.setRGB(sum[0]! / total + gl[0] * 0.12, sum[1]! / total + gl[1] * 0.12, sum[2]! / total + gl[2] * 0.12);
    const sd = G.uSunDir.value, sl = Math.hypot(sd.x, sd.z) || 1;
    const out = this.horizon.image.data as Float32Array;
    for (let i = 0; i < W; i++) {
      // Undo the panorama rotation so the texture is indexed by world direction.
      const at = i + look.rotation * W;
      for (let k = 0; k < 3; k++) {
        let s = 0, n = 0;
        for (let j = -5; j <= 5; j++) {
          const w = Math.exp((-j * j) / 9);
          s += raw[((((Math.round(at + j) % W) + W) % W) * 3) + k]! * w;
          n += w;
        }
        out[i * 4 + k] = s / n;
        if (gl[3] > 0) {
          // Same warm scatter the sky shader adds.
          const a = ((i + 0.5) / W - 0.5) * Math.PI * 2, side = 0.5 + 0.5 * ((Math.cos(a) * sd.x + Math.sin(a) * sd.z) / sl), low = Math.exp(-0.05 * gl[3]);
          out[i * 4 + k] = out[i * 4 + k]! * (1 + (gl[k]! / Math.max(gl[0], 1e-3) - 1) * low * (0.25 + 0.6 * side)) + gl[k]! * low * (0.1 + 0.9 * side ** 3);
        }
      }
      out[i * 4 + 3] = 1;
    }
    this.horizon.needsUpdate = true;
  }

  dispose() {
    this.rt?.dispose();
    this.pmrem.dispose();
    this.horizon.dispose();
    for (const p of this.cache.values()) p.then((t) => t.dispose());
  }
}
