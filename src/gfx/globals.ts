import * as THREE from 'three';

/** Most cars whose head and tail lights are evaluated per pixel. */
export const MAX_CAR_LIGHTS = 6;

const px = (r: number, g: number, b: number, a = 255) => {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
  t.needsUpdate = true;
  return t;
};
const black = px(0, 0, 0);
const grey = px(128, 128, 128);
const none = new THREE.DataTexture(new Float32Array([-1, -1, -1, -1]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
none.needsUpdate = true;

/**
 * Uniforms shared by every material in the game. Each patched material points at
 * these same objects, so changing a value here changes the whole scene.
 */
export const G = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.3).normalize() },
  uSunCol: { value: new THREE.Color(1, 1, 1) },
  uHorizon: { value: grey as THREE.Texture },
  /** density, height falloff, base height, sun scatter strength */
  uFogP: { value: new THREE.Vector4(0.0006, 0.02, 0, 0.1) },
  /** max opacity, start distance, sun scatter power, brightness */
  uFogQ: { value: new THREE.Vector4(1, 10, 8, 1) },
  uFogTint: { value: new THREE.Color(1, 1, 1) },
  uNoise: { value: grey as THREE.Texture },
  /** sharper or softer texture reads, in mipmap levels */
  uMip: { value: 0 },
  /** wetness, puddles, rain rate, snow cover */
  uWx: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** cloud shadow strength, cloud drift x, cloud drift z, wind */
  uCloud: { value: new THREE.Vector4(0, 0, 0, 1) },
  /** 0 day .. 1 night: lamps, windows and signs */
  uNight: { value: 0 },
  uCyber: { value: 0 },
  uGridOn: { value: 0 },
  uGridIdx: { value: none as THREE.Texture },
  uGridLights: { value: none as THREE.Texture },
  /** origin x, origin z, 1 / cell size, cells per side */
  uGridP: { value: new THREE.Vector4(0, 0, 1, 1) },
  uGridGain: { value: 1 },
  uGridN: { value: 1 },
  uFour: { value: 4 },
  uCL: { value: Array.from({ length: MAX_CAR_LIGHTS * 3 }, () => new THREE.Vector4()) },
  uCLn: { value: 0 },
  uPrevColor: { value: black as THREE.Texture },
  uPrevDepth: { value: black as THREE.Texture },
  uPrevVP: { value: new THREE.Matrix4() },
  /** strength, steps, near, far */
  uSSR: { value: new THREE.Vector4(0, 12, 0.1, 1000) },
  uDynCube: { value: null as THREE.Texture | null },
  uDynK: { value: 0 },
  uFlash: { value: 0 },
  /** tunnel: centre x and z of the circle it follows, radius, half width (0 where there is none) */
  uCaveA: { value: new THREE.Vector4(0, 0, 1, 0) },
  /** direction from that centre to the middle of the tunnel, half the angle it covers, height of its roof above sea level */
  uCaveB: { value: new THREE.Vector4(1, 0, 0, 0) },
  /** light of the tunnel's lamps; w: 1 while the camera is inside */
  uCaveC: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** driving line: 0 off, 1 corners, 2 everywhere; the player's speed; share of the dry limits; distance along the lap */
  uGuide: { value: new THREE.Vector4(0, 0, 1, 0) },
};

export type Globals = typeof G;
