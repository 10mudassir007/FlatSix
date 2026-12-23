"""Shared helpers for building the race car inside Blender.

The body is one continuous bicubic B-spline surface (smooth reflections), and every
panel line / window / wheel arch is an exact cut along a signed-distance outline.
"""
import bpy, bmesh, math
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

SCENE = "RaceCar"

# ------------------------------------------------------------------ scene
def scene():
    sc = bpy.data.scenes.get(SCENE)
    if sc is None:
        sc = bpy.data.scenes.new(SCENE)
        sc.render.engine = 'BLENDER_EEVEE'
    return sc

def coll(name):
    c = bpy.data.collections.get(name)
    if c is None:
        c = bpy.data.collections.new(name)
        scene().collection.children.link(c)
    return c

def wipe(collname):
    """Remove everything this build previously generated in one collection."""
    c = bpy.data.collections.get(collname)
    if not c: return
    for o in list(c.objects):
        d = o.data; bpy.data.objects.remove(o, do_unlink=True)
        if d is not None and d.users == 0:
            {'Mesh': bpy.data.meshes, 'Curve': bpy.data.curves}.get(type(d).__name__, bpy.data.meshes).remove(d)

# -------------------------------------------------------------- materials
MATS = {
    # name:            (base rgb,             metal, rough, coat, alpha, emission rgb/strength)
    'Paint':           ((0.80, 0.155, 0.012),  0.35, 0.28, 1.0, 1.0, None),
    'Glass':           ((0.012, 0.014, 0.017), 0.0,  0.02, 0.0, 0.42, None),
    'GlassDark':       ((0.008, 0.009, 0.011), 0.0,  0.02, 0.0, 0.72, None),
    'Trim':            ((0.012, 0.012, 0.013), 0.0,  0.16, 0.6, 1.0, None),
    'Satin':           ((0.022, 0.022, 0.024), 0.0,  0.52, 0.0, 1.0, None),
    'Gap':             ((0.002, 0.002, 0.002), 0.0,  0.90, 0.0, 1.0, None),
    'Carbon':          ((0.030, 0.031, 0.034), 0.2,  0.34, 0.8, 1.0, None),
    'Chrome':          ((0.86, 0.87, 0.89),    1.0,  0.07, 0.0, 1.0, None),
    'Alloy':           ((0.075, 0.077, 0.083), 1.0,  0.30, 0.3, 1.0, None),
    'AlloyLip':        ((0.62, 0.63, 0.65),    1.0,  0.20, 0.0, 1.0, None),
    'Rubber':          ((0.022, 0.022, 0.023), 0.0,  0.86, 0.0, 1.0, None),
    'Disc':            ((0.43, 0.42, 0.41),    1.0,  0.34, 0.0, 1.0, None),
    'Caliper':         ((0.62, 0.018, 0.014),  0.1,  0.26, 0.7, 1.0, None),
    'HeadLens':        ((0.85, 0.90, 0.95),    0.0,  0.02, 0.0, 0.14, None),
    'DRL':             ((1.0, 1.0, 1.0),       0.0,  0.30, 0.0, 1.0, ((0.86, 0.93, 1.0), 9.0)),
    'HeadLED':         ((1.0, 1.0, 1.0),       0.0,  0.20, 0.0, 1.0, ((0.95, 0.97, 1.0), 6.0)),
    'TailLens':        ((0.22, 0.004, 0.004),  0.0,  0.06, 1.0, 0.55, None),
    'TailLED':         ((0.70, 0.01, 0.01),    0.0,  0.30, 0.0, 1.0, ((1.0, 0.035, 0.02), 5.0)),
    'BrakeLED':        ((0.60, 0.01, 0.01),    0.0,  0.30, 0.0, 1.0, ((1.0, 0.03, 0.015), 2.0)),
    'ReverseLED':      ((0.8, 0.8, 0.8),       0.0,  0.25, 0.0, 1.0, None),
    'Amber':           ((0.9, 0.35, 0.02),     0.0,  0.25, 0.0, 1.0, None),
    'Mesh':            ((0.008, 0.008, 0.009), 0.3,  0.60, 0.0, 1.0, None),
    'Plate':           ((0.80, 0.80, 0.78),    0.0,  0.35, 0.0, 1.0, None),
    'MirrorGlass':     ((0.80, 0.82, 0.85),    1.0,  0.03, 0.0, 1.0, None),
    'Leather':         ((0.028, 0.026, 0.026), 0.0,  0.48, 0.0, 1.0, None),
    'Alcantara':       ((0.034, 0.034, 0.037), 0.0,  0.92, 0.0, 1.0, None),
    'Dash':            ((0.018, 0.018, 0.020), 0.0,  0.62, 0.0, 1.0, None),
    'Carpet':          ((0.020, 0.019, 0.019), 0.0,  0.97, 0.0, 1.0, None),
    'Accent':          ((0.80, 0.155, 0.012),  0.0,  0.45, 0.0, 1.0, None),
    'GaugeFace':       ((0.010, 0.010, 0.011), 0.0,  0.45, 0.0, 1.0, None),
    'GaugeMark':       ((0.92, 0.91, 0.86),    0.0,  0.60, 0.0, 1.0, ((0.95, 0.94, 0.88), 0.9)),
    'GaugeRed':        ((0.90, 0.04, 0.02),    0.0,  0.50, 0.0, 1.0, ((1.0, 0.05, 0.02), 1.6)),
    'Needle':          ((1.0, 0.30, 0.03),     0.0,  0.40, 0.0, 1.0, ((1.0, 0.25, 0.02), 2.4)),
    'Screen':          ((0.01, 0.01, 0.012),   0.0,  0.15, 0.0, 1.0, None),
}

def mat(name):
    m = bpy.data.materials.get("RC_" + name)
    if m is None:
        m = bpy.data.materials.new("RC_" + name)
    if not m.get("rc_built"):
        base, metal, rough, coat, alpha, em = MATS[name]
        if not m.node_tree: m.use_nodes = True
        b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        b.inputs['Base Color'].default_value = (*base, 1)
        b.inputs['Metallic'].default_value = metal
        b.inputs['Roughness'].default_value = rough
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.03
        b.inputs['Alpha'].default_value = alpha
        if em:
            b.inputs['Emission Color'].default_value = (*em[0], 1)
            b.inputs['Emission Strength'].default_value = em[1]
        m.diffuse_color = (*base, alpha); m.metallic = metal; m.roughness = rough
        if alpha < 1: m.surface_render_method = 'BLENDED'
        m["rc_built"] = True
    return m

# ----------------------------------------------------------- mesh creation
PFX = "RC_"                                       # every generated object is prefixed so it can never clash with the source model
def ob(name): return bpy.data.objects[PFX + name]

def mesh_obj(name, verts, faces, mats, collname, face_mat=None, smooth=True, normals=None, uvs=None):
    name = PFX + name
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
    for m in (mats if isinstance(mats, (list, tuple)) else [mats]): me.materials.append(mat(m))
    if face_mat is not None: me.polygons.foreach_set('material_index', np.asarray(face_mat, np.int32))
    me.polygons.foreach_set('use_smooth', np.full(len(me.polygons), smooth))
    if uvs is not None:
        l = me.uv_layers.new(name='UVMap'); idx = np.zeros(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', idx)
        l.data.foreach_set('uv', np.asarray(uvs, np.float32)[idx].ravel())
    me.update()
    if normals is not None: me.normals_split_custom_set_from_vertices([tuple(map(float, n)) for n in normals])
    o = bpy.data.objects.new(name, me); coll(collname).objects.link(o)
    return o

def grid_faces(nu, nv, closed_u=False, closed_v=False, flip=False, base=0):
    f = []
    for i in range(nu if closed_u else nu - 1):
        for j in range(nv if closed_v else nv - 1):
            a = base + i * nv + j; b = base + ((i + 1) % nu) * nv + j
            c = base + ((i + 1) % nu) * nv + (j + 1) % nv; d = base + i * nv + (j + 1) % nv
            f.append((a, d, c, b) if flip else (a, b, c, d))
    return f

# ------------------------------------------------------- B-spline surface
def _basis(n_ctrl, per_span):
    """rows: samples, cols: control points (with 1 phantom each side)."""
    ns = (n_ctrl - 1) * per_span + 1
    B = np.zeros((ns, n_ctrl + 2)); D = np.zeros_like(B)
    for s in range(ns):
        k = min(s // per_span, n_ctrl - 2); t = s / per_span - k
        B[s, k:k + 4] += [(1 - t) ** 3 / 6, (3 * t**3 - 6 * t**2 + 4) / 6, (-3 * t**3 + 3 * t**2 + 3 * t + 1) / 6, t**3 / 6]
        D[s, k:k + 4] += [-(1 - t) ** 2 / 2, (3 * t**2 - 4 * t) / 2, (-3 * t**2 + 2 * t + 1) / 2, t**2 / 2]
    return B, D

def bspline_surface(net, su, sv, sym=True):
    """net: (Ni,Nj,3). Column 0 is the car centre line; mirrored phantom => smooth across it."""
    P = np.asarray(net, float); Ni, Nj, _ = P.shape
    Q = np.zeros((Ni + 2, Nj + 2, 3)); Q[1:-1, 1:-1] = P
    Q[1:-1, 0] = P[:, 1] * [-1, 1, 1] if sym else 2 * P[:, 0] - P[:, 1]
    Q[1:-1, -1] = 2 * P[:, -1] - P[:, -2]
    Q[0] = 2 * Q[1] - Q[2]; Q[-1] = 2 * Q[-2] - Q[-3]
    Bu, Du = _basis(Ni, su); Bv, Dv = _basis(Nj, sv)
    S = np.einsum('ai,bj,ijk->abk', Bu, Bv, Q)
    Su = np.einsum('ai,bj,ijk->abk', Du, Bv, Q); Sv = np.einsum('ai,bj,ijk->abk', Bu, Dv, Q)
    N = np.cross(Sv, Su); N /= np.maximum(np.linalg.norm(N, axis=2, keepdims=True), 1e-9)
    if sym: S[:, 0, 0] = 0
    return S, N

# ------------------------------------------------------------------- SDFs
def catmull(pts, n=10, closed=True):
    p = np.asarray(pts, float); m = len(p); out = []
    rng = range(m) if closed else range(m - 1)
    for i in rng:
        a, b, c, d = (p[(i - 1) % m], p[i], p[(i + 1) % m], p[(i + 2) % m]) if closed else (p[max(i - 1, 0)], p[i], p[i + 1], p[min(i + 2, m - 1)])
        for k in range(n):
            t = k / n
            out.append(0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t**3))
    if not closed: out.append(p[-1])
    return np.array(out)

def round_poly(pts, r, n=6):
    """polygon with circular-ish corner rounding (quadratic bezier), r may be per-corner."""
    p = np.asarray(pts, float); m = len(p); r = np.broadcast_to(r, (m,)); out = []
    for i in range(m):
        a, b, c = p[i - 1], p[i], p[(i + 1) % m]
        la, lc = np.linalg.norm(a - b), np.linalg.norm(c - b); rr = min(r[i], la * .49, lc * .49)
        s, e = b + (a - b) / la * rr, b + (c - b) / lc * rr
        if rr < 1e-6: out.append(b); continue
        for k in range(n + 1):
            t = k / n; out.append((1 - t) ** 2 * s + 2 * t * (1 - t) * b + t * t * e)
    return np.array(out)

def sd_poly(q, poly):
    """signed distance (negative inside) from points q (N,2) to a closed polygon."""
    a = poly; b = np.roll(poly, -1, 0); d2 = np.full(len(q), 1e18); inside = np.zeros(len(q), bool)
    for p0, p1 in zip(a, b):
        e = p1 - p0; w = q - p0; L = e @ e
        if L < 1e-14: continue
        t = np.clip((w @ e) / L, 0, 1); d2 = np.minimum(d2, ((w - t[:, None] * e) ** 2).sum(1))
        c = ((p0[1] <= q[:, 1]) & (p1[1] > q[:, 1])) | ((p1[1] <= q[:, 1]) & (p0[1] > q[:, 1]))
        with np.errstate(divide='ignore', invalid='ignore'):
            xi = p0[0] + (q[:, 1] - p0[1]) / (p1[1] - p0[1]) * e[0]
        inside ^= c & (q[:, 0] < xi)
    return np.where(inside, -1, 1) * np.sqrt(d2)

# ------------------------------------------------------- exact iso cutting
class Cutter:
    """bmesh wrapper: cut along f(P)=0 where f maps (N,3)->(N,), keeping smooth surface normals."""
    def __init__(self, V, N, F):
        self.bm = bmesh.new(); self.nl = self.bm.verts.layers.float_vector.new('sn'); self.rl = self.bm.faces.layers.int.new('region')
        vs = []
        for p, n in zip(V, N):
            v = self.bm.verts.new(p); v[self.nl] = n; vs.append(v)
        for f in F:
            q = [vs[i] for i in f]
            if len(set(q)) >= 3: self.bm.faces.new(q)
        self.bm.verts.index_update()
    def co(self, verts=None):
        verts = list(self.bm.verts) if verts is None else verts
        return verts, np.array([v.co[:] for v in verts])
    def cut(self, f, where=None):
        bm = self.bm; verts, P = self.co(); val = f(P); eps = 2e-5
        val[np.abs(val) < eps] = 0.0; D = dict(zip(verts, val))
        ok = None
        if where is not None: ok = dict(zip(verts, where(P)))
        cross = [e for e in bm.edges if D[e.verts[0]] * D[e.verts[1]] < 0 and (ok is None or (ok[e.verts[0]] and ok[e.verts[1]]))]
        if not cross: return
        A = np.array([e.verts[0].co[:] for e in cross]); B = np.array([e.verts[1].co[:] for e in cross])
        fa = np.array([D[e.verts[0]] for e in cross]); lo = np.zeros(len(cross)); hi = np.ones(len(cross))
        for _ in range(18):
            mid = (lo + hi) / 2; fm = f(A + (B - A) * mid[:, None]); s = np.sign(fm) == np.sign(fa); lo = np.where(s, mid, lo); hi = np.where(s, hi, mid)
        T = (lo + hi) / 2; touched = set()
        for e, t in zip(cross, T):
            v0, v1 = e.verts; n = v0[self.nl].lerp(v1[self.nl], float(t)); p = v0.co.lerp(v1.co, float(t))
            ne, nv = bmesh.utils.edge_split(e, v0, float(t)); nv.co = p; nv[self.nl] = n.normalized(); D[nv] = 0.0
            touched.update(nv.link_faces)
        for fc in list(touched):
            if not fc.is_valid: continue
            z = [v for v in fc.verts if D.get(v, 1) == 0.0]
            if len(z) < 2: continue
            for i in range(len(z)):
                done = False
                for k in range(i + 1, len(z)):
                    a, b = z[i], z[k]
                    if bm.edges.get((a, b)) is None:
                        nf, _l = bmesh.utils.face_split(fc, a, b)
                        if nf: nf[self.rl] = fc[self.rl]
                        done = True; break
                if done: break
        bm.verts.index_update()
    def refine(self, f, band, project, where=None):
        """split faces near an outline once; new vertices are put back on the true smooth surface."""
        fs, Cc = self.centers(); m = np.abs(f(Cc)) < band
        if where is not None: m &= where(Cc)
        es = set(e for fc, k in zip(fs, m) if k for e in fc.edges)
        if not es: return
        r = bmesh.ops.subdivide_edges(self.bm, edges=list(es), cuts=1, use_grid_fill=True)
        for v in set(g for g in r['geom_inner'] if isinstance(g, bmesh.types.BMVert)):
            p, n = project(v.co, abs(v.co.x) < 1e-6)
            v.co = p; v[self.nl] = n
        self.bm.verts.index_update()
    def centers(self):
        fs = list(self.bm.faces); return fs, np.array([f.calc_center_median()[:] for f in fs])
    def tag(self, f, region, only=None):
        fs, C = self.centers(); m = f(C) < 0
        for fc, k in zip(fs, m):
            if k and (only is None or fc[self.rl] in only): fc[self.rl] = region
    def delete(self, region):
        bmesh.ops.delete(self.bm, geom=[f for f in self.bm.faces if f[self.rl] == region], context='FACES')
    def groove(self, f, half=0.0021, depth=0.006, region=5, only=(0,), where=None):
        """real panel gap: cut both lips + centre, push the centre in."""
        for o in (-half, half, 0.0): self.cut(lambda P, o=o: f(P) - o, where)
        g = lambda P: np.abs(f(P)) - half
        fs, C = self.centers(); m = g(C) < 0; w = np.ones(len(C), bool) if where is None else where(C)
        for fc, k, ww in zip(fs, m, w):
            if k and ww and fc[self.rl] in only and np.abs(f(np.array([v.co[:] for v in fc.verts]))).max() < half * 1.6: fc[self.rl] = region
        vs = [v for v in self.bm.verts if v.link_faces and all(fc[self.rl] == region for fc in v.link_faces)]
        if vs:
            _, P = self.co(vs)
            for v, d in zip(vs, f(P)):
                if abs(d) < half * .5: v.co -= v[self.nl] * depth
    def extract(self, regions):
        """-> verts, normals, faces, region-per-face for the given regions (welded)."""
        idx = {}; V = []; N = []; F = []; R = []
        for fc in self.bm.faces:
            if fc[self.rl] not in regions: continue
            q = []
            for v in fc.verts:
                if v not in idx: idx[v] = len(V); V.append(v.co[:]); N.append(v[self.nl][:])
                q.append(idx[v])
            F.append(q); R.append(fc[self.rl])
        return np.array(V), np.array(N), F, R

def mirror_mesh(V, N, F, extra=None, weld=1e-4):
    """mirror across x=0 and weld the centre line."""
    V = np.asarray(V); N = np.asarray(N); n = len(V); m = np.array([-1, 1, 1.0]); idx = np.zeros(n, int); V2 = []; N2 = []; k = n
    for i in range(n):
        if abs(V[i, 0]) < weld: idx[i] = i
        else: idx[i] = k; k += 1; V2.append(V[i] * m); N2.append(N[i] * m)
    F2 = [tuple(idx[j] for j in reversed(f)) for f in F]
    out = (np.vstack([V, np.array(V2).reshape(-1, 3)]), np.vstack([N, np.array(N2).reshape(-1, 3)]), list(map(tuple, F)) + F2)
    return out + ((list(extra) + list(extra)),) if extra is not None else out
