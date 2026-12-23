"""Turn every piece of the car so its visible side is its front.

Blender draws both sides of a face, but game engines skip backs, and baked
ambient occlusion is measured on the front. For each connected piece this casts
rays from both sides towards outside viewpoints and the seats, then flips the
pieces that are only visible from behind.
"""
import bpy, bmesh, math, random
from mathutils import Vector
from mathutils.bvhtree import BVHTree

GLASS = ("Glass", "HeadLens", "TailLens")
SEATS = [Vector(p) for p in ((.365, .10, 1.06), (-.365, .10, 1.06), (.0, .55, .95), (.36, -.25, .80), (-.36, -.25, .80), (0, -.15, .70), (.37, -.55, .55), (-.37, -.55, .55))]


def outside(n=46):
    out = []
    for i in range(n):  # even spread of directions from slightly below the sills to overhead
        z = -.18 + 1.12 * (i + .5) / n
        z = min(z, .985)
        a = i * 2.399963
        r = math.sqrt(1 - z * z)
        out.append(Vector((r * math.cos(a), r * math.sin(a), z)))
    return out


def islands(bm):
    seen, out = set(), []
    for f in bm.faces:
        if f.index in seen: continue
        st, isl = [f], []
        seen.add(f.index)
        while st:
            g = st.pop()
            isl.append(g)
            for e in g.edges:
                for h in e.link_faces:
                    if h.index not in seen: seen.add(h.index); st.append(h)
        out.append(isl)
    return out


def bvh(objs):
    vs, ps = [], []
    for o in objs:
        if any(g in o.name for g in GLASS): continue
        b, mw = len(vs), o.matrix_world
        vs += [mw @ v.co for v in o.data.vertices]
        ps += [[b + i for i in p.vertices] for p in o.data.polygons]
    return BVHTree.FromPolygons(vs, ps)


def flip_faces(me, idx):
    idx = set(idx)
    cn = [Vector(n.vector) for n in me.corner_normals]
    want = {}
    for p in me.polygons:
        s = -1 if p.index in idx else 1
        for li in p.loop_indices: want[(p.index, me.loops[li].vertex_index)] = cn[li] * s
    bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
    bmesh.ops.reverse_faces(bm, faces=[bm.faces[i] for i in idx])
    bm.to_mesh(me); bm.free()
    me.normals_split_custom_set([want[(p.index, me.loops[li].vertex_index)] for p in me.polygons for li in p.loop_indices])
    me.update()


def fix(objs, seats=True, per=14, apply=True, skip=(), towards=None):
    """towards: count rays along this direction extra, e.g. the outer face of a wheel"""
    tree, dirs, rnd, log = bvh(objs), outside(), random.Random(3), []
    if towards: dirs = [(d, 1 + 6 * max(0, d.dot(towards))) for v in dirs for d in (v, Vector((v.x, v.y, -v.z)))]
    else: dirs = [(d, 1) for d in dirs]
    for o in objs:
        base = o.name.split("_", 1)[1]
        if base in skip: continue
        mw, nm = o.matrix_world, o.matrix_world.to_3x3().inverted().transposed()
        bm = bmesh.new(); bm.from_mesh(o.data); bm.faces.ensure_lookup_table()
        bad, n_i = [], 0
        for isl in islands(bm):
            n_i += 1
            big = sorted(isl, key=lambda f: -f.calc_area())[:max(per * 4, 40)]
            sc = [0., 0.]
            for f in rnd.sample(big, min(per, len(big))):
                p, n, a = mw @ f.calc_center_median(), (nm @ f.normal).normalized(), f.calc_area() ** .5
                for k, s in enumerate((1, -1)):
                    q = p + n * (s * 8e-4); hit = 0
                    for d, w in dirs:
                        if d.dot(n) * s > .08 and tree.ray_cast(q, d, 9)[0] is None: hit += w
                    if seats:
                        for e in SEATS:
                            v = e - q; l = v.length
                            if v.dot(n) * s > .03 * l and tree.ray_cast(q, v / l, l - 2e-3)[0] is None: hit += 5
                    sc[k] += hit * a
            if sc[1] > sc[0] * 1.15 + 1e-6: bad += [f.index for f in isl]
        nf = len(bm.faces); bm.free()
        if bad:
            log.append((base, len(bad), nf))
            if apply: flip_faces(o.data, bad)
    return log
