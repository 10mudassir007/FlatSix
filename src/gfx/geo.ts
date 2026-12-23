import * as THREE from 'three';

/** Grows a merged mesh with arbitrary extra attributes, then bakes it to typed arrays. */
export class GeoBuilder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  extra: Record<string, { size: number; data: number[]; norm?: boolean }> = {};
  idx: number[] = [];
  get count() {
    return this.pos.length / 3;
  }

  channel(name: string, size: number, norm = false) {
    return (this.extra[name] ??= { size, data: [], norm });
  }

  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, v = 0) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, v);
    return this.count - 1;
  }

  /** Appends a geometry; `each` supplies extra channel values per vertex. */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4 | null, each?: (i: number, b: GeoBuilder) => void) {
    const p = g.attributes.position!, n = g.attributes.normal!, uv = g.attributes.uv;
    const base = this.count;
    const v = new THREE.Vector3(), nm = new THREE.Matrix3();
    if (m) nm.getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p as THREE.BufferAttribute, i);
      if (m) v.applyMatrix4(m);
      this.pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n as THREE.BufferAttribute, i);
      if (m) v.applyMatrix3(nm);
      v.normalize();
      this.nor.push(v.x, v.y, v.z);
      this.uv.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
      each?.(i, this);
    }
    const flip = m ? m.determinant() < 0 : false;
    const ix = g.index;
    const n3 = ix ? ix.count : p.count;
    for (let i = 0; i < n3; i += 3) {
      const a = ix ? ix.getX(i) : i, b = ix ? ix.getX(i + 1) : i + 1, c = ix ? ix.getX(i + 2) : i + 2;
      if (flip) this.idx.push(base + a, base + c, base + b);
      else this.idx.push(base + a, base + b, base + c);
    }
  }

  build(opts: { uv?: boolean } = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    const n16 = new Int16Array(this.nor.length);
    for (let i = 0; i < n16.length; i++) n16[i] = Math.round(Math.max(-1, Math.min(1, this.nor[i]!)) * 32767);
    g.setAttribute('normal', new THREE.BufferAttribute(n16, 3, true));
    if (opts.uv !== false) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    for (const [k, e] of Object.entries(this.extra)) {
      if (e.data.length !== this.count * e.size) throw new Error(`channel ${k}: ${e.data.length} values for ${this.count} vertices`);
      g.setAttribute(k, e.norm ? new THREE.BufferAttribute(Uint8Array.from(e.data, (v) => Math.round(Math.max(0, Math.min(1, v)) * 255)), e.size, true) : new THREE.BufferAttribute(new Float32Array(e.data), e.size));
    }
    g.setIndex(this.count > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.idx), 1) : new THREE.BufferAttribute(new Uint16Array(this.idx), 1));
    g.computeBoundingSphere();
    return g;
  }
}
