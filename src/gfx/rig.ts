import * as THREE from 'three';
import { clamp, damp, DEG, sat } from '../core/math';
import type { CarAssets, CarPose, RigPart } from './car';
import { CRACKS, dentAt } from './carmat';
import { patch } from './chunks';
import { G } from './globals';
import { LAYER_REFLECT, type Stage } from './stage';

/** Opponents seen in the mirrors. */
export const LAYER_MIRROR = 3;

/** What the dials and the centre display show. */
export interface DashInfo {
  rpm: number;
  /** km/h */
  speed: number;
  gear: number;
  oil: number;
  mph: boolean;
  time: string;
  last: string;
  best: string;
  /** seconds to the reference lap, or null */
  delta: number | null;
  note: string;
}

const SWEEP = 270 * DEG, FROM = -135 * DEG;
const FONT = '"Archivo Variable", Archivo, Arial, sans-serif';
type Put = (part: RigPart, m: THREE.Matrix4) => void;

const canvasTexture = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  // The model's texture coordinates run downwards, like the canvas.
  t.flipY = false;
  t.anisotropy = 4;
  return { t, x: c.getContext('2d')! };
};

/** Moving and live parts of the player's car: wheel, hands, dials, mirrors, wipers, windscreen. */
export class HeroRig {
  readonly group = new THREE.Group();
  readonly plateText = { value: '' };
  private dials = canvasTexture(1600, 320);
  private screen = canvasTexture(608, 192);
  private plate = canvasTexture(512, 128);
  private gear = -9;
  private shownPlate = '-';
  private screenAt = 0;
  private wheelA = 0;
  private needle = [0, 0, 0];
  private wipeT = 0;
  private wiping = 0;
  private rear: THREE.WebGLRenderTarget | null = null;
  private rearCam = new THREE.PerspectiveCamera(26, 4, 0.4, 900);
  private meshes: Record<string, THREE.Mesh> = {};
  private live: THREE.MeshStandardMaterial[] = [];
  private uni = { uWipeA: { value: new THREE.Matrix4() }, uWipeB: { value: new THREE.Matrix4() }, uWipe: { value: new THREE.Vector4(0, 1, 0, 0) }, uView: { value: new THREE.Vector2(1, 1) }, uCrack: { value: new THREE.Vector3() } };
  private m = new THREE.Matrix4();
  private r = new THREE.Matrix4();
  private rest = new THREE.Matrix4();
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private c = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private mirrorTick = 0;

  constructor(private stage: Stage, private assets: CarAssets) {
    this.drawDials(1);
    const lit = (t: THREE.Texture, glow: number) => {
      const m = patch(new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, roughness: 0.35, metalness: 0 }), { key: 'dash', defines: { FS_OWN_CAR: 1 } });
      m.userData.glow = glow;
      this.live.push(m);
      return m;
    };
    this.mesh('GaugeFaces', lit(this.dials.t, 1));
    this.mesh('Screen', lit(this.screen.t, 1));
    this.mesh('Plate', patch(new THREE.MeshStandardMaterial({ map: this.plate.t, roughness: 0.35 }), { key: 'plate', wet: 0.5 }));
    if (stage.q.id !== 'low') {
      this.rear = new THREE.WebGLRenderTarget(stage.q.id === 'medium' ? 512 : 768, stage.q.id === 'medium' ? 128 : 192, { type: THREE.HalfFloatType, samples: stage.q.id === 'medium' ? 0 : 2 });
      const mirror = new THREE.ShaderMaterial({
        uniforms: { tRear: { value: this.rear.texture } },
        vertexShader: 'varying vec2 vUv; varying float vX;\nvoid main() { vUv = uv; vX = position.x; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
        // The rear camera sees 84 degrees; each mirror shows its own slice of that, flipped as glass does.
        fragmentShader: /* glsl */ `
uniform sampler2D tRear;
varying vec2 vUv;
varying float vX;
void main() {
	vec2 u;
	if ( vX > 0.4 ) u = vec2( 0.62 + 0.30 * ( 1.0 - vUv.x ), 0.0 );
	else if ( vX < - 0.4 ) u = vec2( 0.08 + 0.30 * ( 1.0 - vUv.x ), 0.0 );
	else u = vec2( 0.30 + 0.40 * ( 1.0 - vUv.x ), 0.0 );
	u.x = 1.0 - u.x;
	u.y = 0.94 - vUv.y * 0.88;
	gl_FragColor = vec4( texture2D( tRear, u ).rgb * vec3( 0.80, 0.84, 0.86 ), 1.0 );
}`,
      });
      this.mesh('MirrorGlass', mirror); this.mesh('MirrorInGlass', mirror);
    }
    this.uni.uWipeA.value.copy(assets.rig.Wiper_L.matrix).invert();
    this.uni.uWipeB.value.copy(assets.rig.Wiper_R.matrix).invert();
    this.mesh('Glass_Wind', this.windscreen()).renderOrder = 30;
    stage.scene.add(this.group);
  }

  private mesh(part: RigPart, mat: THREE.Material) {
    const m = (this.meshes[part] = new THREE.Mesh(this.assets.rig[part].geo, mat));
    m.matrixAutoUpdate = false;
    m.frustumCulled = false;
    this.group.add(m);
    return m;
  }

  /** Clear glass from the driver's seat, with drops that bend the road behind them. */
  private windscreen() {
    const mat = new THREE.MeshStandardMaterial({
      transparent: true, depthWrite: false, roughness: 0.05, metalness: 0, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    return patch(mat, {
      key: 'windscreen', mobile: true, defines: { FS_OWN_CAR: 1, FOG_PREMUL: 1 }, uniforms: this.uni,
      vPars: 'varying vec3 vGl, vWa, vWb;\nuniform mat4 uWipeA, uWipeB;',
      vPos: 'vGl = position; vWa = ( uWipeA * vec4( position, 1.0 ) ).xyz; vWb = ( uWipeB * vec4( position, 1.0 ) ).xyz;',
      fPars: /* glsl */ `
varying vec3 vGl, vWa, vWb;
uniform sampler2D uPrevColor;
uniform vec4 uWipe; // time in cycle 0..1, seconds per cycle, wiping 0..1, airflow
uniform vec2 uView;
uniform vec3 uCrack; // where the glass was hit, and how far it has cracked
${CRACKS}
#define uDrops vec4( uWx.z, uWx.w * 0.5, 0.0, 0.0 )
float swept( vec3 l, float len ) {
	// Seconds since a blade last crossed this spot.
	float r = length( l.xz );
	if ( uWipe.z < 0.5 || r < 0.07 || r > len ) return 9.0;
	float th = atan( l.z, l.x ) / 1.75;
	if ( th < 0.0 || th > 1.0 ) return 9.0;
	float at = acos( 1.0 - 2.0 * th ) / 6.28318;
	return min( fract( uWipe.x - at ), fract( uWipe.x + at ) ) * uWipe.y;
}
vec3 drops( vec2 p, float cell, float age, float amt, float seed ) {
	vec2 g = floor( p / cell ), f = fract( p / cell ) - 0.5;
	vec4 r = textureLod( uNoise, ( g + 0.5 + seed ) / 512.0, 0.0 );
	vec4 s = textureLod( uNoise, ( g.yx + 61.5 + seed ) / 512.0, 0.0 );
	float life = fract( r.a + uTime * ( 0.09 + 0.2 * s.a ) );
	float born = fract( s.a * 37.0 + r.a * 11.0 );
	float on = step( fract( r.a * 71.0 ), amt ) * smoothstep( born * 1.5, born * 1.5 + 0.12, age ) * ( 1.0 - smoothstep( 0.75, 1.0, life ) );
	vec2 c = ( vec2( fract( r.a * 17.0 ), fract( s.a * 23.0 ) ) - 0.5 ) * 0.5;
	vec2 d = ( f - c ) * vec2( 1.0, 0.82 );
	float rad = mix( 0.16, 0.36, fract( s.a * 91.0 ) ) * smoothstep( 0.0, 0.12, life );
	float l = length( d ) / max( rad, 1e-3 );
	return vec3( d / max( rad, 1e-3 ), 1.0 - l ) * on * step( l, 1.0 );
}`,
      fEnd: /* glsl */ `
{
	vec4 dr = uDrops;
	float amt = dr.x + dr.y;
	float nv = abs( dot( normal, geometryViewDir ) );
	float fr = 0.03 + 0.5 * pow( 1.0 - nv, 4.0 );
	outgoingLight = totalSpecular * 0.55;
	diffuseColor.a = fr * 0.4;
	// A trace of road film that catches the light.
	float film = texture2D( uNoise, vGl.xz * 1.7 ).b * 0.012;
	outgoingLight += totalDiffuse * film; diffuseColor.a += film;
	float ck = uCrack.z > 0.01 ? cracks( vec2( vGl.x - uCrack.x, ( vGl.y - uCrack.y ) * 1.7 ), uCrack.z * 1.3 ) * 0.9 : 0.0;
	if ( amt > 0.01 ) {
		vec2 p = vec2( vGl.x, vGl.y * 1.35 - vGl.z * 0.72 );
		float age = min( swept( vWa, 0.52 ), swept( vWb, 0.535 ) );
		p.y -= uTime * uWipe.w * 0.02;
		vec3 a = drops( p, 0.0085, age, 0.7 * amt, 0.0 );
		vec3 b = drops( p + 0.37, 0.017, age, 0.5 * amt, 131.0 );
		vec3 c = drops( p * vec2( 1.0, 0.45 ) + 1.7, 0.03, age, 0.22 * dr.x, 257.0 );
		vec3 d = b.z > a.z ? b : a; if ( c.z > d.z ) d = c;
		vec2 sc = gl_FragCoord.xy / uView;
		if ( d.z > 0.0 ) {
			vec2 off = - d.xy * ( 0.05 + 0.10 * ( 1.0 - d.z ) );
			vec3 seen = texture2D( uPrevColor, clamp( sc + off, 0.01, 0.99 ) ).rgb;
			float rim = smoothstep( 0.0, 0.32, d.z );
			float spark = pow( saturate( d.y * 0.7 + 0.35 ), 8.0 ) * 0.35;
			outgoingLight = seen * ( 0.62 + 0.42 * rim ) + textureLod( uPrevColor, vec2( 0.5, 0.9 ), 4.0 ).rgb * spark;
			diffuseColor.a = 0.94;
		} else {
			// Thin smear left right behind the blade.
			float wetK = exp( - age * 5.0 ) * dr.x * step( age, 8.0 );
			vec3 seen = texture2D( uPrevColor, clamp( sc + ( texture2D( uNoise, p * 3.1 ).rg - 0.5 ) * 0.02, 0.01, 0.99 ) ).rgb;
			outgoingLight = mix( outgoingLight, seen, wetK * 0.7 ); diffuseColor.a = mix( diffuseColor.a, 1.0, wetK * 0.7 );
		}
	}
	outgoingLight = mix( outgoingLight, totalDiffuse * 0.9 + totalSpecular, ck ); diffuseColor.a = max( diffuseColor.a, ck );
}`,
    });
  }

  private drawDials(gear: number) {
    if (gear === this.gear) return;
    this.gear = gear;
    const { x, t } = this.dials, R = 158;
    x.fillStyle = '#050506';
    x.fillRect(0, 0, 1600, 320);
    const face = (i: number, max: number, step: number, minor: number, labels: (v: number) => string, title: string, red: number, size = 34) => {
      const cx = i * 320 + 160, cy = 160;
      x.save();
      x.translate(cx, cy);
      const ang = (v: number) => FROM + (v / max) * SWEEP - Math.PI / 2;
      if (red < max) { x.strokeStyle = '#ff4d17'; x.lineWidth = 11; x.beginPath(); x.arc(0, 0, R - 12, ang(red), ang(max)); x.stroke(); }
      for (let v = 0; v <= max + 1e-6; v += minor) {
        const big = Math.abs(v / step - Math.round(v / step)) < 1e-6, a = ang(v), r1 = big ? R - 30 : R - 19;
        x.strokeStyle = v >= red ? '#ff8a5e' : '#f1efe9';
        x.lineWidth = big ? 5 : 2.5;
        x.beginPath(); x.moveTo(Math.cos(a) * (R - 6), Math.sin(a) * (R - 6)); x.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); x.stroke();
        if (big) {
          x.fillStyle = '#f7f5ef'; x.font = `640 ${size}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
          x.fillText(labels(v), Math.cos(a) * (R - 54), Math.sin(a) * (R - 54));
        }
      }
      x.fillStyle = '#a9a69f'; x.font = `560 21px ${FONT}`; x.textAlign = 'center';
      x.fillText(title, 0, 62);
      x.restore();
    };
    face(0, 4, 2, 0.5, (v) => ['0', '', '½', '', '1'][v]!, 'FUEL', 9, 36);
    face(1, 320, 40, 10, String, 'km/h', 999, 29);
    face(2, 9, 1, 0.25, String, 'x1000', 8.4, 42);
    face(3, 160, 40, 10, String, 'OIL °C', 140, 31);
    face(4, 8, 2, 1, String, 'BAR', 9, 36);
    // Gear in the middle of the rev counter, where you look when shifting.
    x.save();
    x.translate(2 * 320 + 160, 160);
    x.fillStyle = '#ffffff'; x.font = `780 76px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(gear === 0 ? 'R' : String(gear), 0, 108);
    x.restore();
    // Fixed needles for the two outer dials.
    for (const [i, u] of [[0, 0.82], [4, 0.6]] as const) {
      x.save(); x.translate(i * 320 + 160, 160); x.rotate(FROM + SWEEP * u);
      x.fillStyle = '#ff5a22'; x.fillRect(-3, -112, 6, 124); x.fillStyle = '#1a1a1c'; x.beginPath(); x.arc(0, 0, 18, 0, 7); x.fill(); x.restore();
    }
    t.needsUpdate = true;
  }

  private drawScreen(d: DashInfo) {
    const { x, t } = this.screen;
    x.fillStyle = '#07090c'; x.fillRect(0, 0, 608, 192);
    x.textBaseline = 'alphabetic'; x.textAlign = 'left';
    x.fillStyle = '#ffffff'; x.font = `740 78px ${FONT}`; x.fillText(d.time, 24, 86);
    x.font = `560 25px ${FONT}`; x.fillStyle = '#9fa7b0'; x.fillText('Last', 26, 132); x.fillText('Best', 26, 168);
    x.fillStyle = '#ffffff'; x.font = `640 27px ${FONT}`; x.fillText(d.last, 96, 132); x.fillText(d.best, 96, 168);
    x.textAlign = 'right';
    if (d.delta !== null) {
      x.fillStyle = d.delta < 0 ? '#45d98b' : '#ff6a5c'; x.font = `760 62px ${FONT}`;
      x.fillText(`${d.delta < 0 ? '−' : '+'}${Math.abs(d.delta).toFixed(2)}`, 586, 82);
    }
    x.fillStyle = '#ffffff'; x.font = `640 30px ${FONT}`; x.fillText(d.note, 586, 160);
    t.needsUpdate = true;
  }

  private drawPlate(s: string) {
    this.shownPlate = s;
    const { x, t } = this.plate;
    // The plate's texture coordinates run right to left.
    x.setTransform(-1, 0, 0, 1, 512, 0);
    x.fillStyle = '#e9e7e0'; x.fillRect(0, 0, 512, 128);
    x.fillStyle = '#c8380e'; x.fillRect(0, 0, 44, 128);
    x.fillStyle = '#141416'; x.font = `800 98px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(s, 278, 70, 420);
    t.needsUpdate = true;
  }

  /** Puts the wipers down at once, for when the weather has been swapped. */
  park() {
    this.wiping = this.wipeT = 0;
  }

  /** Cracks the windscreen: `x` metres from the middle, `k` 0..1 how far. */
  crack(x: number, k: number) { this.uni.uCrack.value.set(x, 1.02, k); }

  /** @param rain how hard the wipers work: 0 off, 1 fast */
  update(p: CarPose, inside: boolean, d: DashInfo, rain: number, dt: number, put: Put) {
    const rig = this.assets.rig, car = p.matrix, w = this.stage;
    // The rim turns further than the road wheels, easing off near full lock so the hands stay believable.
    this.wheelA = damp(this.wheelA, 1.05 * Math.tanh((p.steer[0]! * 5.5) / 1.05), 26, dt);
    const spin = this.r.makeRotationY(this.wheelA), wheel = this.rest.multiplyMatrices(car, rig.SteeringWheel.matrix).multiply(spin);
    put('SteeringWheel', wheel);
    if (inside) {
      put('Hand_L', wheel); put('Hand_R', wheel);
      for (const s of [-1, 1]) {
        // Forearms run from the wrist to an elbow that follows the hand a little.
        this.a.set(0.243 * s, 0.088, 0).applyMatrix4(spin).applyMatrix4(rig.SteeringWheel.matrix);
        this.b.set(0.365 - 0.34 * s, 0.6, -0.08);
        this.c.set(0.243 * s, 0.088, 0).applyMatrix4(rig.SteeringWheel.matrix).negate().add(this.a).multiplyScalar(0.32);
        this.b.add(this.c).sub(this.a).normalize();
        this.q.setFromUnitVectors(this.c.set(0, 0, -1), this.b);
        put('Forearm', this.m.compose(this.a, this.q, this.c.set(1, 1, 1)).premultiply(car));
      }
      const vals = [sat(d.speed / 320), sat(d.rpm / 9000), sat(d.oil / 160)];
      (['Needle_Speed', 'Needle_RPM', 'Needle_Aux'] as const).forEach((n, i) => {
        this.needle[i] = damp(this.needle[i]!, vals[i]!, i === 1 ? 22 : 10, dt);
        put(n, this.m.multiplyMatrices(car, rig[n].matrix).multiply(this.r.makeRotationY(-(FROM + SWEEP * this.needle[i]!))));
      });
      this.drawDials(d.gear);
      if ((this.screenAt -= dt) < 0) { this.screenAt = 0.09; this.drawScreen(d); }
    }
    // Wipers finish their stroke before parking.
    const busy = rain > 0.05 || (this.wiping > 0 && this.wipeT > 0.02);
    const period = rain > 0.7 ? 1.05 : 1.9;
    this.wiping = busy ? 1 : 0;
    this.wipeT = busy ? (this.wipeT + dt / period) % 1 : 0;
    const swing = 1.75 * (0.5 - 0.5 * Math.cos(this.wipeT * Math.PI * 2));
    this.uni.uWipe.value.set(this.wipeT, period, this.wiping, clamp(d.speed / 60, 0, 3));
    this.uni.uView.value.set(w.post.width, w.post.height);
    this.r.makeRotationY(-swing);
    put('Wiper_L', this.m.multiplyMatrices(car, rig.Wiper_L.matrix).multiply(this.r));
    put('Wiper_R', this.m.multiplyMatrices(car, rig.Wiper_R.matrix).multiply(this.r));
    if (!inside || !this.rear) { put('MirrorGlass', car); put('MirrorInGlass', car); }

    if (this.plateText.value !== this.shownPlate) this.drawPlate(this.plateText.value);
    const night = G.uNight.value, glow = (0.85 - 0.45 * night) / Math.max(w.grade.exposure, 0.3);
    for (const m of this.live) m.emissiveIntensity = glow * (m.userData.glow as number);
    for (const [k, m] of Object.entries(this.meshes)) {
      m.visible = k === 'Plate' ? !inside : inside;
      m.matrix.copy(car);
      if (k === 'Plate') { const o = dentAt(0, 0.55, -2.12, p.dmg); m.matrix.multiply(this.r.makeTranslation(o[0], o[1] - 0.55, o[2] + 2.12 - 0.075 * p.dmg[6]!)); }
      m.matrixWorldNeedsUpdate = true;
    }
    if (inside && this.rear) this.mirror(car);
  }

  /** Renders the view behind the car, on alternate frames to save time. */
  private mirror(car: THREE.Matrix4) {
    const q = this.stage.q.id, every = q === 'medium' ? 3 : q === 'high' ? 2 : 1;
    if (this.mirrorTick++ % every) return;
    const gl = this.stage.gl, cam = this.rearCam;
    cam.position.set(0, 1.02, -1.75).applyMatrix4(car);
    this.q.setFromRotationMatrix(car);
    // A camera looks down its own -z, which is already backwards for a car facing +z.
    cam.quaternion.copy(this.q);
    cam.rotateX(-0.045);
    cam.layers.set(LAYER_REFLECT);
    cam.layers.enable(LAYER_MIRROR);
    cam.updateMatrixWorld();
    const auto = gl.shadowMap.autoUpdate, ssr = G.uSSR.value.x;
    gl.shadowMap.autoUpdate = false;
    G.uSSR.value.x = 0;
    gl.setRenderTarget(this.rear);
    gl.render(this.stage.scene, cam);
    gl.shadowMap.autoUpdate = auto;
    G.uSSR.value.x = ssr;
  }

  dispose() {
    this.group.removeFromParent();
    for (const m of Object.values(this.meshes)) (m.material as THREE.Material).dispose();
    this.rear?.dispose();
    for (const c of [this.dials, this.screen, this.plate]) c.t.dispose();
  }
}
