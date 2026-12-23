import * as THREE from 'three';
import { SunLightShadow } from 'three/addons/lights/SunLightShadow.js';

const _orient = new THREE.Matrix4();
const _toLight = new THREE.Matrix4();
const _dir = new THREE.Vector3();
const _up = new THREE.Vector3();
const _c = new THREE.Vector3();
const _pts = Array.from({ length: 8 }, () => new THREE.Vector3());

interface Internals {
  _cameras: THREE.OrthographicCamera[];
  _matrices: THREE.Matrix4[];
  _frustums: THREE.Frustum[];
  _cascadeData: THREE.Vector4[];
  _viewports: THREE.Vector4[];
  _viewportCount: number;
  _frameExtents: THREE.Vector2;
  _updateMatrix(cam: THREE.Camera, m: THREE.Matrix4, f: THREE.Frustum, v: THREE.Vector4): void;
}

/**
 * Sun shadow with hand-picked cascade distances. The stock class spaces its
 * cascades by formula, which wastes the sharp one on empty road; here the first
 * always covers the player's car.
 */
export class GameSunShadow extends SunLightShadow {
  splits: number[];
  /** how far above the view casters are still caught */
  ceiling = 320;
  /** steady inverse projection; the camera's own one trembles from frame to frame */
  inverse: THREE.Matrix4 | null = null;

  constructor(splits: number[], size: number) {
    super();
    this.splits = splits;
    this.mapSize.set(size, size);
    this.radius = 1.6;
    const s = this as unknown as Internals;
    const n = splits.length;
    s._cameras = []; s._matrices = []; s._frustums = []; s._cascadeData = []; s._viewports = [];
    for (let i = 0; i < n; i++) {
      s._cameras.push(new THREE.OrthographicCamera());
      s._matrices.push(new THREE.Matrix4());
      s._frustums.push(new THREE.Frustum());
      s._cascadeData.push(new THREE.Vector4());
      s._viewports.push(new THREE.Vector4());
    }
    s._viewportCount = n;
    s._frameExtents.set(n, 1);
  }

  override updateMatrices(light: THREE.Light, view?: THREE.Camera) {
    if (!view) return;
    const cam = view as THREE.PerspectiveCamera;
    const s = this as unknown as Internals;
    const n = this.splits.length;
    const inset = (Math.ceil(this.radius) + 1) / this.mapSize.x;
    const res = this.mapSize.x * (1 - 2 * inset);
    _dir.setFromMatrixPosition(light.matrixWorld).negate().normalize();
    _up.set(0, 1, 0);
    if (Math.abs(_up.dot(_dir)) > 0.99) _up.set(0, 0, 1);
    _orient.lookAt(_c.set(0, 0, 0), _dir, _up);
    _toLight.copy(_orient).transpose().multiply(cam.matrixWorld);

    // Slopes of the view frustum edges.
    const inv = (this.inverse ?? cam.projectionMatrixInverse).elements;
    const tx = Math.abs(inv[0]!), ty = Math.abs(inv[5]!);
    const ox = inv[12]!, oy = inv[13]!;
    let near = cam.near;
    for (let i = 0; i < n; i++) {
      s._viewports[i]!.set(i + inset, inset, 1 - 2 * inset, 1 - 2 * inset);
      const far = this.splits[i]!;
      const fade = far - (far - near) * 0.12;
      s._cascadeData[i]!.set(i === 0 ? -1e10 : near, far, fade, 0);
      let k = 0;
      _c.set(0, 0, 0);
      for (const z of [near, far])
        for (const sx of [-1, 1])
          for (const sy of [-1, 1]) {
            const p = _pts[k++]!;
            p.set((sx * tx + ox) * z, (sy * ty + oy) * z, -z).applyMatrix4(_toLight);
            _c.add(p);
          }
      _c.multiplyScalar(1 / 8);
      let r2 = 0, minZ = Infinity, maxZ = -Infinity;
      for (const p of _pts) {
        r2 = Math.max(r2, p.distanceToSquared(_c));
        minZ = Math.min(minZ, p.z);
        maxZ = Math.max(maxZ, p.z);
      }
      // Round the radius so tiny field-of-view changes do not make shadows crawl.
      const r = Math.ceil(Math.sqrt(r2) * 4) / 4 / (1 - 1 / res);
      const texel = (2 * r) / res;
      _c.x = Math.round(_c.x / texel) * texel;
      _c.y = Math.round(_c.y / texel) * texel;
      const top = _c.z + r + this.ceiling;
      _c.z = top;
      _c.applyMatrix4(_orient);
      const c = s._cameras[i]!;
      c.position.copy(_c);
      c.quaternion.setFromRotationMatrix(_orient);
      c.left = -r; c.right = r; c.top = r; c.bottom = -r;
      c.near = 0.1;
      c.far = this.ceiling + 2 * r + 20;
      c.updateProjectionMatrix();
      c.updateMatrixWorld();
      s._updateMatrix(c, s._matrices[i]!, s._frustums[i]!, s._viewports[i]!);
      near = fade;
    }
  }
}
