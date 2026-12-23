import * as THREE from 'three';
import type { Quality } from './quality';

/** Ground and wall materials, in the order they sit in the texture arrays. */
export const enum Layer {
  Asphalt, OldAsphalt, Gravel, Forest, DryGrass, Green, Scree, Cliff, Snow, Sand, Concrete, Slab, Pavers,
}
const COUNT = 13;
/** Average linear colour of each texture, measured offline, for tinting towards a target. */
const MEANS: [number, number, number][] = [
  [0.0516, 0.0423, 0.0339], // 00
  [0.0869, 0.0860, 0.0757], // 01
  [0.3256, 0.3107, 0.2668], // 02
  [0.1930, 0.1644, 0.0797], // 03
  [0.1189, 0.0865, 0.0186], // 04
  [0.0789, 0.0757, 0.0120], // 05
  [0.1469, 0.1043, 0.0436], // 06
  [0.2184, 0.1370, 0.0785], // 07
  [0.2680, 0.2664, 0.2750], // 08
  [0.2301, 0.1926, 0.1600], // 09
  [0.2596, 0.2315, 0.1586], // 10
  [0.0895, 0.0917, 0.0856], // 11
  [0.2270, 0.1887, 0.1503], // 12
];
/** aProp layer value for plain painted surfaces with no texture. */
export const NO_LAYER = 255;

export interface LayerSet {
  color: THREE.DataArrayTexture;
  normal: THREE.DataArrayTexture;
  /** average linear colour of each layer, for tinting towards a target */
  mean: THREE.Color[];
  dispose(): void;
}

/** Streams the photo textures straight into two GPU texture arrays. */
export async function loadLayers(gl: THREE.WebGLRenderer, q: Quality, onStep?: () => void): Promise<LayerSet> {
  const S = q.texSize;
  const make = (srgb: boolean) => {
    const t = new THREE.DataArrayTexture(null, S, S, COUNT);
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = q.aniso;
    t.needsUpdate = true;
    t.source.dataReady = false; // allocate only; the images are uploaded below
    gl.initTexture(t);
    return t;
  };
  const color = make(true), normal = make(false);
  const g = gl.getContext() as WebGL2RenderingContext;
  const raw = (t: THREE.Texture) => (gl.properties.get(t) as { __webglTexture: WebGLTexture }).__webglTexture;
  const put = async (file: string, t: THREE.Texture, i: number) => {
    const r = await fetch(file);
    if (!r.ok) throw new Error(`${file}: ${r.status}`);
    const b = await createImageBitmap(await r.blob(), { resizeWidth: S, resizeHeight: S, resizeQuality: 'high', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D_ARRAY, raw(t));
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    g.pixelStorei(g.UNPACK_ALIGNMENT, 4);
    g.pixelStorei(g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE);
    g.texSubImage3D(g.TEXTURE_2D_ARRAY, 0, 0, 0, i, S, S, 1, g.RGBA, g.UNSIGNED_BYTE, b);
    b.close();
    onStep?.();
  };
  const jobs: Promise<void>[] = [];
  for (let i = 0; i < COUNT; i++) {
    const n = String(i).padStart(2, '0');
    jobs.push(put(`tex/${n}_c.webp`, color, i), put(`tex/${n}_n.webp`, normal, i));
  }
  await Promise.all(jobs);
  for (const t of [color, normal]) {
    g.bindTexture(g.TEXTURE_2D_ARRAY, raw(t));
    g.generateMipmap(g.TEXTURE_2D_ARRAY);
  }
  gl.resetState();
  return { color, normal, mean: MEANS.map((c) => new THREE.Color(...c)), dispose() { color.dispose(); normal.dispose(); } };
}
