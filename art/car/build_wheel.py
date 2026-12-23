"""One wheel (axle = local X, outer face = +X) shared by all four corners, plus front/rear calipers."""
import importlib
import carlib, build_parts
importlib.reload(carlib)
from carlib import *
from build_parts import lathe, join, autosmooth, box
C = "RC_Wheel"
R, HW = .350, .155                                   # rear size; the front is a scaled instance
X = np.array([1., 0, 0]); Z = np.array([0, 0, 1.]); ZERO = np.zeros(3)

def build(seg=72, detail=True):
    wipe(C)
    # tyre: bead -> sidewall -> shoulder -> four grooves -> shoulder -> sidewall -> bead
    half = [(HW - .018, .268), (HW - .004, .276), (HW + .001, .292), (HW + .0015, .307), (HW - .003, .324), (HW - .013, .3395), (HW - .026, .3468)]
    g = lambda x: [(x + .0055, .3500), (x + .0045, .3435), (x - .0045, .3435), (x - .0055, .3500)]
    tread = [(.104, .3496)] + (g(.082) + g(.030) + g(-.030) + g(-.082) if detail else [(.05, .3505), (0, .3505), (-.05, .3505)]) + [(-.104, .3496)]
    prof = half + tread + [(-x, r) for x, r in reversed(half)]
    V, F = lathe(prof, seg, ZERO, X, Z, flip=False); n = len(prof)
    p = np.array(prof); d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]); hs = d[len(half) - 1]; tot = d[-1]
    vv = np.where(d <= hs, d / hs * .25, np.where(d >= tot - hs, .75 + (d - (tot - hs)) / hs * .25, .25 + (d - hs) / (tot - 2 * hs) * .5))
    # duplicate the seam column so UVs do not wrap backwards
    V = np.vstack([V, V[:n]]); F = grid_faces(seg + 1, n); uv = np.array([(i / seg, vv[j]) for i in range(seg + 1) for j in range(n)])
    P0 = V[F[n * 3 + 2][0]]; a, b, c_ = (V[F[5][k]] for k in (0, 1, 2)); nn = np.cross(b - a, c_ - a); m = (a + c_) / 2
    if nn @ (m * [0, 1, 1]) < 0: F = [tuple(reversed(f)) for f in F]
    o = mesh_obj("Wheel_Tire", V, F, 'Rubber', C, uvs=uv); autosmooth(o, 50)
    # rim barrel with a machined lip
    lip = [(.1485, .2750), (.1515, .2715), (.1515, .2655), (.1480, .2615)]; bar = [(.1480, .2615), (.140, .2585), (.118, .2560), (.050, .2470), (-.050, .2410), (-.125, .2450), (-.146, .2600), (-.148, .2750)]
    parts = [(*lathe(lip, seg, ZERO, X, Z), 1), (*lathe(bar, seg, ZERO, X, Z), 0)]
    # five twin spokes, concave towards the centre lock
    def arm(a0, a1):
        S = []; k = 9
        for i in range(k):
            t = i / (k - 1); r = .050 + .209 * t; a = a0 + (a1 - a0) * t ** 1.15; w = (.0150 - .0045 * np.sin(np.pi * min(t * 1.25, 1)) + .0060 * max(0, (t - .82) / .18) ** 2); th = .036 - .017 * t
            xf = .092 + .050 * t ** 1.75; e = np.array([0, np.sin(a), np.cos(a)]); tn = np.array([0, np.cos(a), -np.sin(a)])
            for q, dx in ((-w * .80, -th), (-w, -.0075), (-w * .72, -.0008), (-w * .30, .0), (w * .30, .0), (w * .72, -.0008), (w, -.0075), (w * .80, -th)): S.append(e * r + tn * q + X * (xf + dx))
        return np.array(S), grid_faces(k, 8, closed_v=True, flip=True)
    for i in range(5):
        c = i * 2 * np.pi / 5
        for s in (-1, 1): parts.append((*arm(c + s * .165, c + s * .262), 0))
        # web that ties each pair together near the hub
        e = lambda r, a, x: np.array([x, r * np.sin(a), r * np.cos(a)])
        W = [e(.050, c - .2, .0905), e(.050, c + .2, .0905), e(.098, c + .175, .0985), e(.112, c, .1010), e(.098, c - .175, .0985)]; W2 = [w - X * .022 for w in W]
        parts.append((W + W2, [(0, 1, 2, 3, 4), (9, 8, 7, 6, 5)] + [(k, 5 + k, 5 + (k + 1) % 5, (k + 1) % 5) for k in range(5)], 0))
    hub = [(.030, .070), (.078, .066), (.090, .060), (.0945, .054), (.0945, .040), (.0925, .036), (.0925, .0001)]; parts.append((*lathe(hub, 40, ZERO, X, Z, flip=True), 0))
    v, f, m = join(parts); o = mesh_obj("Wheel_Rim", v, f, ['Alloy', 'AlloyLip'], C, face_mat=m)
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=[fc for fc in bm.faces if len(fc.verts) == 5 or True]); 
    for fc in bm.faces:                               # barrel faces must look at the axle
        c = fc.calc_center_median(); rr = math.hypot(c.y, c.z)
        if rr > .238 and abs(fc.normal.x) < .75 and fc.normal.y * c.y + fc.normal.z * c.z > 0 and len(fc.verts) == 4 and fc.calc_area() > 4e-4 and c.x < .1475: fc.normal_flip()
    bm.to_mesh(o.data); bm.free(); autosmooth(o, 38)
    # centre-lock nut
    a = np.arange(6) * np.pi / 3; nut = []
    for x, r in ((.092, .0290), (.113, .0290), (.117, .0255), (.117, .0165), (.106, .0150)): nut += [np.array([x, r * np.sin(t), r * np.cos(t)]) for t in a]
    F = grid_faces(5, 6, closed_v=True) + [tuple(24 + k for k in range(6))]; ring = lathe([(.092, .0370), (.098, .0360), (.099, .0320), (.094, .0300)], 30, ZERO, X, Z, flip=True)
    v, f, _ = join([(nut, F), ring]); o = mesh_obj("Wheel_Nut", v, f, 'Caliper', C); bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free(); autosmooth(o, 30)
    # vented disc: UV = (angle, radius) for the drilled/brushed texture
    pr = [(.048, .092), (.048, .192), (.0465, .194), (.036, .194), (.0355, .186), (.0295, .186), (.029, .194), (.0185, .194), (.017, .192), (.017, .092)]
    V, _ = lathe(pr, 60, ZERO, X, Z); n = len(pr); V = np.vstack([V, V[:n]]); uv = np.array([(i / 60 * 4, (r - .092) / .102) for i in range(61) for _x, r in pr])
    o = mesh_obj("Wheel_Disc", V, grid_faces(61, n, flip=True), 'Disc', C, uvs=uv); autosmooth(o, 30)
    v, f = lathe([(.030, .094), (.056, .092), (.062, .086), (.062, .040)], 40, ZERO, X, Z, flip=True); autosmooth(mesh_obj("Wheel_Hat", v, f, 'Satin', C), 35)
    # calipers: 6-pot block bridging the disc. angle 0 = up, + = towards -Y... front trails, rear leads
    def cal(name, ang):
        S = []; k = 13; sp = .86
        for i in range(k):
            t = i / (k - 1) * 2 - 1; a = ang + t * sp / 2; e = np.array([0, np.sin(a), np.cos(a)]); en = 1 - .30 * abs(t) ** 6; bul = .004 * np.cos(t * np.pi * 3) ** 2
            for x, r in ((.071 + bul, .132), (.076 + bul, .142), (.077 + bul, .176), (.072 + bul, .200), (.060, .2115), (.004, .2115), (-.006, .204), (-.010, .176), (-.009, .142), (-.004, .132)):
                rr = .172 + (r - .172) * en; S.append(e * rr + X * (.033 + (x - .033) * en))
        F = grid_faces(k, 10, closed_v=True) + [tuple(range(10)), tuple(120 + i for i in range(10))]
        o = mesh_obj(name, S, F, 'Caliper', C); bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free(); autosmooth(o, 42); return o
    cal("Caliper_F", math.radians(72)); cal("Caliper_R", math.radians(-72))
    # park the prototypes and show placed instances on the car
    place()

POS = dict(FL=(.780, -1.33, .335), FR=(-.780, -1.33, .335), RL=(.805, 1.12, .350), RR=(-.805, 1.12, .350))
def place():
    wipe("RC_WheelsPlaced"); c = coll("RC_WheelsPlaced"); src = bpy.data.collections[C]
    for k, p in POS.items():
        s = (.13 / .155, .335 / .35, .335 / .35) if k[0] == 'F' else (1, 1, 1); rot = Matrix.Identity(4) if k[1] == 'L' else Matrix.Rotation(math.pi, 4, 'Z')
        for o in src.objects:
            if o.name.startswith("RC_Caliper") and not o.name.startswith("RC_Caliper_" + (k[0] if k[1] == 'L' else {'F': 'R', 'R': 'F'}[k[0]])): continue
            d = bpy.data.objects.new(f"RC_{k}_{o.name[3:]}", o.data); d.matrix_world = Matrix.Translation(p) @ rot @ Matrix.Diagonal((*s, 1)); c.objects.link(d)
    for o in src.objects: o.hide_viewport = True; o.hide_render = True
