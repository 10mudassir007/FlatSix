export type QualityId = 'low' | 'medium' | 'high' | 'ultra';

export interface Quality {
  id: QualityId;
  name: string;
  /** multisampling; with neither this nor `taa`, edges are smoothed by FXAA */
  samples: number;
  /** builds the picture up over several frames, which also allows drawing fewer pixels in each */
  taa: boolean;
  hdr16: boolean;
  /** highest device pixel ratio used */
  dpr: number;
  shadow: { cascades: number; size: number; far: number; splits: number[] };
  ao: number;
  bloomMips: number;
  motionBlur: number;
  ssrSteps: number;
  /** live cube map for car reflections: face size and faces drawn per frame */
  cube: { size: number; every: number };
  grass: number;
  trees: number;
  treeMeshes: boolean;
  gridTexels: number;
  carLights: number;
  /** distances at which opponents drop to simpler models */
  lod: [number, number];
  texSize: number;
  aniso: number;
  particles: number;
  viewDist: number;
}

export const QUALITY: Record<QualityId, Quality> = {
  low: {
    id: 'low', name: 'Low', samples: 0, taa: false, hdr16: false, dpr: 1,
    shadow: { cascades: 2, size: 1024, far: 110, splits: [16, 110] },
    ao: 0, bloomMips: 4, motionBlur: 0, ssrSteps: 0, cube: { size: 0, every: 0 },
    grass: 0, trees: 0.55, treeMeshes: false, gridTexels: 1, carLights: 2, lod: [7, 26], texSize: 512, aniso: 2, particles: 0.45, viewDist: 2600,
  },
  medium: {
    id: 'medium', name: 'Medium', samples: 0, taa: true, hdr16: true, dpr: 1,
    shadow: { cascades: 2, size: 1536, far: 170, splits: [20, 170] },
    ao: 5, bloomMips: 5, motionBlur: 5, ssrSteps: 9, cube: { size: 128, every: 2 },
    grass: 0.4, trees: 0.8, treeMeshes: false, gridTexels: 1, carLights: 3, lod: [11, 30], texSize: 1024, aniso: 4, particles: 0.7, viewDist: 3600,
  },
  high: {
    id: 'high', name: 'High', samples: 0, taa: true, hdr16: true, dpr: 1.5,
    shadow: { cascades: 3, size: 1536, far: 300, splits: [14, 70, 300] },
    ao: 8, bloomMips: 6, motionBlur: 10, ssrSteps: 14, cube: { size: 256, every: 1 },
    grass: 1, trees: 1, treeMeshes: true, gridTexels: 2, carLights: 5, lod: [16, 55], texSize: 1024, aniso: 8, particles: 1, viewDist: 4600,
  },
  ultra: {
    id: 'ultra', name: 'Ultra', samples: 0, taa: true, hdr16: true, dpr: 2,
    shadow: { cascades: 3, size: 2048, far: 420, splits: [16, 90, 420] },
    ao: 12, bloomMips: 6, motionBlur: 14, ssrSteps: 20, cube: { size: 256, every: 1 },
    grass: 1.6, trees: 1, treeMeshes: true, gridTexels: 2, carLights: 6, lod: [26, 90], texSize: 1024, aniso: 16, particles: 1.3, viewDist: 6000,
  },
};

/** Guesses a preset from the graphics chip. Automatic resolution covers the rest. */
export function pickQuality(): QualityId {
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) throw new Error('webgl2');
  const info = probe.getExtension('WEBGL_debug_renderer_info');
  const name = String(probe.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : probe.RENDERER));
  probe.getExtension('WEBGL_lose_context')?.loseContext();
  if (/swiftshader|llvmpipe|basic render/i.test(name)) return 'low';
  if (/adreno|mali|powervr|apple gpu/i.test(name)) return matchMedia('(pointer: coarse)').matches ? 'low' : 'medium';
  if (/rtx|radeon (rx|pro)|arc\b.*[ab]\d{3}|apple m\d+ (pro|max|ultra)/i.test(name)) return 'ultra';
  if (/gtx|quadro|geforce|apple m\d/i.test(name)) return 'high';
  if (/intel.*\b(u?hd) graphics/i.test(name)) return 'low';
  return 'medium';
}
