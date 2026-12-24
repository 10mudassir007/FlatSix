import * as THREE from 'three';
import { Rng } from '../core/math';
import { patch } from '../gfx/chunks';
import type { World } from './world';

/** Tiling ripples: slope x, slope z and height, summed from waves that fit the tile exactly. */
function waveTexture() {
  const N = 256, out = new Uint8Array(N * N * 4), r = new Rng(31), H = new Float32Array(N * N), W: [number, number, number, number][] = [];
  for (let i = 0; i < 34; i++) {
    const k = 2 + Math.pow(r.next(), 1.4) * 26, a = 0.5 + r.gauss() * 0.75, x = Math.round(Math.cos(a) * k), y = Math.round(Math.sin(a) * k);
    if (x || y) W.push([x, y, 1 / Math.pow(Math.hypot(x, y), 1.25), r.next() * 6.283]);
  }
  for (const [kx, ky, a, p] of W) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const s = Math.sin(((kx * x + ky * y) / N) * 6.28318 + p); H[y * N + x]! += a * (1 - Math.abs(s) * 1.1); }
  let m = 0; for (const h of H) m = Math.max(m, Math.abs(h));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, dx = (H[y * N + ((x + 1) % N)]! - H[y * N + ((x + N - 1) % N)]!) / m, dy = (H[((y + 1) % N) * N + x]! - H[((y + N - 1) % N) * N + x]!) / m;
    out[i * 4] = Math.max(0, Math.min(255, 128 + dx * 420)); out[i * 4 + 1] = Math.max(0, Math.min(255, 128 + dy * 420)); out[i * 4 + 2] = Math.max(0, Math.min(255, 128 + (H[i]! / m) * 127)); out[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(out, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

/** Open water beside the coast road, with swell, sun glitter and surf along the rocks. */
export function sea(w: World) {
  const { land } = w, wave = waveTexture();
  // Grid lines bunch up near the shore.
  const xs: number[] = [], zs: number[] = [];
  const loch = w.def.theme === 'loch';
  if (loch) {
    // A long inlet: fine along its middle, coarse towards both ends.
    for (let z = -330; z < 420; z += 9) zs.push(z);
    for (let z = 420, s = 14; z < 2600; z += s, s *= 1.2) { zs.push(z); zs.unshift(90 - z); }
    for (let x = -640; x < 700; x += 11) xs.push(x);
    for (let x = 700, s = 14; x < 5200; x += s, s *= 1.13) { xs.push(x); xs.unshift(60 - x); }
  } else {
    for (let x = -420; x < 620; x += 13) xs.push(x);
    for (let x = 620, s = 20; x < 9000; x += s, s *= 1.28) xs.push(x);
    for (let z = -2600, s = 260; z < -900; z += s, s = Math.max(20, s * 0.8)) zs.push(z);
    for (let z = -900; z < 1250; z += 15) zs.push(z);
    for (let z = 1250, s = 24; z < 9000; z += s, s *= 1.3) zs.push(z);
    zs.unshift(-9000, -5000, -3400);
  }
  const X = xs.length, Z = zs.length, pos = new Float32Array(X * Z * 3), off = new Float32Array(X * Z), idx: number[] = [];
  for (let j = 0; j < Z; j++) for (let i = 0; i < X; i++) { const k = j * X + i; pos[k * 3] = xs[i]!; pos[k * 3 + 1] = 0; pos[k * 3 + 2] = zs[j]!; off[k] = Math.max(-60, Math.min(900, land.offshore(xs[i]!, zs[j]!))); }
  for (let j = 0; j < Z - 1; j++) for (let i = 0; i < X - 1; i++) {
    const a = j * X + i;
    if (Math.max(off[a]!, off[a + 1]!, off[a + X]!, off[a + X + 1]!) < -34) continue;
    idx.push(a, a + X, a + 1, a + 1, a + X, a + X + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(X * Z * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('aOff', new THREE.BufferAttribute(off, 1));
  g.setIndex(idx); g.computeBoundingSphere();
  const m = w.own(patch(new THREE.MeshStandardMaterial({ roughness: 0.1 }), {
    key: 'sea', uniforms: { uWave: { value: wave }, uCalm: { value: loch ? 0.35 : 1 } },
    vPars: 'attribute float aOff; varying float vOff; uniform float uTime, uCalm; uniform vec4 uCloud;',
    vPos: /* glsl */ `
	vOff = aOff;
	float far0 = smoothstep( 700.0, 150.0, length( position - cameraPosition ) );
	transformed.y += ( sin( position.x * 0.071 + uTime * 0.9 ) * 0.22 + sin( position.z * 0.053 + position.x * 0.021 - uTime * 0.7 ) * 0.26 ) * uCalm * far0 * ( 0.6 + 0.6 * uCloud.w ) * smoothstep( - 8.0, 30.0, aOff );`,
    fPars: 'varying float vOff; uniform sampler2D uWave; uniform float uCalm; float gFoam, gRough; vec3 pN;',
    fColor: /* glsl */ `
{
	vec2 p = vWPos.xz; float dist = length( vWPos - cameraPosition ), t = uTime, wind = 0.55 + 0.5 * uCloud.w;
	vec3 a = texture2D( uWave, p * 0.021 + vec2( t * 0.011, t * 0.007 ) ).xyz - 0.5;
	vec3 b = texture2D( uWave, mat2( 0.8, 0.6, - 0.6, 0.8 ) * p * 0.0067 - vec2( t * 0.004, - t * 0.006 ) ).xyz - 0.5;
	vec3 d = texture2D( uWave, mat2( 0.96, - 0.28, 0.28, 0.96 ) * p * 0.083 + vec2( - t * 0.03, t * 0.021 ) ).xyz - 0.5;
	float fa = 1.0 - smoothstep( 60.0, 420.0, dist ), fd = 1.0 - smoothstep( 15.0, 110.0, dist );
	vec2 s = ( a.xy * 0.34 * mix( 0.35, 1.0, fa ) + b.xy * 0.30 + d.xy * 0.22 * fd ) * wind * mix( 0.62, 1.0, uCalm );
	pN = normalize( vec3( - s.x, 1.0, - s.y ) );
	// What the mipmaps smooth away becomes roughness, so far water still glitters.
	gRough = mix( 0.07, 0.27, smoothstep( 40.0, 900.0, dist ) ) * ( 0.8 + 0.4 * uCloud.w );
	float depth = clamp( vOff / 46.0, 0.0, 1.0 ), n = texture2D( uNoise, p * 0.013 + t * 0.002 ).g;
	vec3 deep = vec3( 0.004, 0.028, 0.044 ), shal = vec3( 0.030, 0.150, 0.145 ), sand = vec3( 0.13, 0.24, 0.19 );
	vec3 c = mix( sand, shal, smoothstep( - 0.05, 0.22, depth + ( n - 0.5 ) * 0.3 ) );
	c = mix( c, deep, smoothstep( 0.12, 1.0, depth + ( n - 0.5 ) * 0.35 ) );
	c += vec3( 0.0, 0.03, 0.028 ) * max( b.z + a.z, 0.0 ) * 1.6;
	c *= mix( 1.0, 0.55, max( uWx.x * ( 1.0 - uCyber ), uNight ) );
	// Surf rolls in towards the rocks and leaves lace behind it.
	float lace = texture2D( uNoise, p * 0.09 + s * 0.9 ).b * 0.6 + texture2D( uNoise, p * 0.23 - s ).b * 0.4;
	float roll = fract( vOff * 0.052 + t * 0.075 + n * 0.8 );
	float shore = ( 1.0 - smoothstep( 1.0, 24.0 * uCalm, vOff + ( n - 0.5 ) * 9.0 ) ) * mix( 0.35, 1.0, uCalm );
	float brk = smoothstep( 0.72, 0.98, roll ) * shore;
	gFoam = smoothstep( 0.62 - brk * 0.42 - 0.34 * ( 1.0 - smoothstep( - 1.0, 7.0, vOff ) ), 0.86 - brk * 0.3, lace + 0.12 * shore );
	// Whitecaps when it blows.
	gFoam = max( gFoam, smoothstep( 0.60, 0.72, lace * 0.55 + ( a.z + b.z ) * 0.85 ) * smoothstep( 0.45, 1.3, uCloud.w ) * 0.8 );
	c = mix( c, vec3( 0.72, 0.78, 0.79 ), gFoam * 0.92 );
	gRough = mix( gRough, 0.7, gFoam );
	diffuseColor.rgb = c;
}`,
    fSurface: 'roughnessFactor = gRough; metalnessFactor = 0.0;',
    fNormal: 'normal = normalize( ( viewMatrix * vec4( pN, 0.0 ) ).xyz );',
  }));
  const mesh = w.add(g, m, { reflect: true, order: 3 });
  mesh.receiveShadow = false;
  w.onDispose(() => wave.dispose());
}
