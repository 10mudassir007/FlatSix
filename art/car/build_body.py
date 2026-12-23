"""Exterior: shell, panel gaps, glass, lights, intakes, arches, aero and trim."""
import importlib, sys
import carlib, body_net
importlib.reload(carlib); importlib.reload(body_net)
from carlib import *
C = "RC_Body"

FW, RW = (-1.33, 0.335), (1.12, 0.350)      # wheel centres (y, z) - same as the original model
RF, RR = 0.374, 0.390                        # arch radii

def full(half):                              # half outline (x>=0, first/last on centre line) -> closed symmetric polygon
    h = np.asarray(half, float); m = h[::-1] * [-1, 1]
    return np.vstack([h, m[1:-1] if abs(h[0][0]) < 1e-9 and abs(h[-1][0]) < 1e-9 else m])

# --- outlines ---------------------------------------------------------------
O = {}
O['dlo'] = round_poly([(-.475,.921),(-.34,.992),(-.14,1.098),(.02,1.160),(.20,1.196),(.42,1.204),(.64,1.178),(.84,1.118),(1.02,1.038),(1.135,.982),(1.05,.957),(.70,.945),(.20,.934),(-.20,.926)],
                      [.012,.05,.08,.09,.10,.10,.10,.10,.08,.018,.05,.1,.1,.1])
O['wind'] = round_poly(full([(0,.889),(.28,.891),(.48,.899),(.598,.915),(.566,1.03),(.535,1.125),(.505,1.192),(.30,1.210),(0,1.216)]), .035)
O['rearw'] = round_poly(full([(0,.858),(.24,.863),(.41,.880),(.468,1.06),(.496,1.28),(.512,1.47),(.40,1.542),(.22,1.556),(0,1.560)]), .05)
O['hood'] = round_poly(full([(0,-2.035),(.25,-2.024),(.43,-1.985),(.515,-1.90),(.548,-1.72),(.575,-1.40),(.608,-1.02),(.622,-.815),(.46,-.845),(.22,-.876),(0,-.884)]), [.05,.05,.06,.08,.1,.1,.1,.03,.1,.1,.05]+[.05]*9 if False else .055)
O['cowl'] = round_poly(full([(0,-.878),(.22,-.870),(.46,-.838),(.625,-.805),(.655,-.70),(.640,-.56),(.40,-.50),(0,-.50)]), .02)
O['door'] = round_poly([(-.585,.222),(-.640,.45),(-.640,.70),(-.598,.842),(-.45,.940),(0,1.12),(.48,1.12),(.545,.93),(.540,.70),(.510,.45),(.435,.222)], [.055,.15,.15,.09,.05,.05,.05,.05,.15,.15,.06])
O['deck'] = round_poly(full([(0,1.590),(.30,1.585),(.505,1.572),(.575,1.66),(.612,1.86),(.640,2.045),(.42,2.108),(0,2.132)]), .05)
O['louvre'] = round_poly(full([(0,1.632),(.34,1.628),(.412,1.655),(.452,1.800),(.430,1.835),(0,1.850)]), .02)
O['intC'] = round_poly(full([(0,.168),(.40,.168),(.455,.205),(.430,.305),(.365,.338),(0,.340)]), .025)
O['intS'] = round_poly([(.535,.185),(.790,.195),(.842,.250),(.822,.330),(.770,.352),(.585,.345),(.520,.285)], .022)
O['drlS'] = round_poly([(.560,.372),(.790,.381),(.832,.372),(.836,.383),(.795,.396),(.560,.386)], .004)
O['tail'] = round_poly(full([(0,.706),(.45,.702),(.66,.690),(.80,.664),(.905,.625),(.912,.655),(.815,.712),(.66,.742),(.45,.752),(0,.756)]), .014)
O['plate'] = round_poly(full([(0,.485),(.262,.485),(.275,.500),(.275,.602),(.262,.615),(0,.615)]), .008)
O['side'] = round_poly([(.602,.560),(.655,.590),(.700,.700),(.706,.800),(.672,.842),(.640,.800),(.615,.690)], .02)
O['ventR'] = round_poly([(.640,.345),(.800,.370),(.862,.420),(.866,.520),(.835,.545),(.770,.470),(.650,.425)], .018)

def head_frame(q):
    """headlight centre and axis from the surface itself, so the lens is flush with the fender."""
    c, n = q['front'](.702, .672); a = np.array(n) * .62 + np.array([.10, -.80, .22]) * .38
    return np.array(c), a / np.linalg.norm(a)
HR = 0.101

def build(su=8, sv=6, lod=0):
    wipe(C)
    S, N = bspline_surface(body_net.NET, su, sv); nu, nv, _ = S.shape
    V, NN, F = S.reshape(-1, 3), N.reshape(-1, 3), grid_faces(nu, nv, flip=True)
    # analytic-ish surface queries from a dense copy of the uncut skin
    Sd, Nd = bspline_surface(body_net.NET, 14, 12); Fd = grid_faces(*Sd.shape[:2], flip=True); Vd, NNd = Sd.reshape(-1, 3), Nd.reshape(-1, 3)
    bvh = BVHTree.FromPolygons([tuple(v) for v in Vd], Fd)
    def ray(o, d):
        p, n, i, _ = bvh.ray_cast(Vector(o), Vector(d))
        if p is None: return None
        w = np.array([1 / max((Vector(Vd[k]) - p).length, 1e-6) for k in Fd[i]]); nn = (NNd[list(Fd[i])] * w[:, None]).sum(0)
        return np.array(p), nn / np.linalg.norm(nn)
    def tryray(mk, a, b, ax):                   # near an open edge: walk inward until the skin is hit, keep the asked height
        for k in range(40):
            for sg in ((ax, -ax) if k else (ax,)):
                r = mk(a, b + .008 * k * sg)
                if r is not None: return r
        raise RuntimeError(f"no surface near {a:.3f},{b:.3f}")
    q = dict(side=lambda y, z: tryray(lambda a, b: ray((2, a, b), (-1, 0, 0)), y, z, 1), top=lambda x, y: tryray(lambda a, b: ray((a, b, 3), (0, 0, -1)), x, y, -np.sign(y)),
             front=lambda x, z: tryray(lambda a, b: ray((a, -4, b), (0, 1, 0)), x, z, 1), rear=lambda x, z: tryray(lambda a, b: ray((a, 4, b), (0, -1, 0)), x, z, 1), bvh=bvh)
    def mir(fn):                                # queries accept negative x too
        def g(x, b):
            r = fn(abs(x), b); return r if x >= 0 else (r[0] * [-1, 1, 1], r[1] * [-1, 1, 1])
        return g
    for k in ('top', 'front', 'rear'): q[k] = mir(q[k])
    K = Cutter(V, NN, F)
    X, Y, Z = (lambda P: P[:, 0]), (lambda P: P[:, 1]), (lambda P: P[:, 2]); BIG = 9.0
    lim = lambda f, ok: (lambda P: np.where(ok(P), f(P), BIG))
    def project(co, mid):
        p, n, i, _ = bvh.find_nearest(co); w = np.array([1 / max((Vector(Vd[k]) - p).length, 1e-6) for k in Fd[i]]); nn = (NNd[list(Fd[i])] * w[:, None]).sum(0); nn /= np.linalg.norm(nn)
        if mid: p = Vector((0, p.y, p.z)); nn = nn * [0, 1, 1]; nn /= np.linalg.norm(nn)
        return p, Vector(nn)
    # wheel arches
    def arch(c, R): return lambda P: np.hypot(P[:, 1] - c[0], np.maximum(P[:, 2] - c[1], 0)) - R
    side_only = lambda P: P[:, 0] > .55
    for c, R in ((FW, RF), (RW, RR)):
        near = lambda P, c=c: (P[:, 0] > .55) & (np.abs(P[:, 1] - c[0]) < .62) & (P[:, 2] < .86)
        K.cut(arch(c, R), near); K.tag(lim(arch(c, R), near), 99)
    K.delete(99)
    # glass
    yz = lambda k: (lambda P: sd_poly(P[:, [1, 2]], O[k])); xz = lambda k: (lambda P: sd_poly(P[:, [0, 2]], O[k])); xy = lambda k: (lambda P: sd_poly(P[:, [0, 1]], O[k]))
    dlo_ok = lambda P: (P[:, 0] > .45) & (P[:, 2] > .885)
    if lod == 0: K.refine(yz('dlo'), .016, project, lambda P: (P[:, 0] > .45) & (P[:, 2] > .885) & ((P[:, 1] < -.30) | (P[:, 1] > .92)))
    for o in (.007, -.007): K.cut(lambda P, o=o: yz('dlo')(P) - o, dlo_ok)
    K.tag(lim(lambda P: yz('dlo')(P) - .007, dlo_ok), 4); K.tag(lim(lambda P: yz('dlo')(P) + .007, dlo_ok), 2)
    bp = lambda P: np.abs(P[:, 1] - (.525 + .10 * (P[:, 2] - .93))) - .022              # B pillar
    K.cut(bp, dlo_ok); K.tag(lim(bp, dlo_ok), 4, only=(2,))
    sail = lambda P: P[:, 1] - (-.335 + .25 * (P[:, 2] - .93)); K.cut(sail, dlo_ok); K.tag(lim(sail, dlo_ok), 4, only=(2,))
    w_ok = lambda P: (P[:, 1] > -.86) & (P[:, 1] < .06) & (P[:, 2] > .86)
    cow = lambda P: (P[:, 1] < -.48) & (P[:, 2] > .78) & (P[:, 2] < .96)
    K.cut(xy('cowl'), cow); K.tag(lim(xy('cowl'), cow), 6)
    for o in (0, -.022): K.cut(lambda P, o=o: xz('wind')(P) - o, w_ok)
    K.tag(lim(xz('wind'), w_ok), 7); K.tag(lim(lambda P: xz('wind')(P) + .022, w_ok), 1)
    r_ok = lambda P: (P[:, 1] > .75) & (P[:, 2] > .93)
    for o in (0, -.020): K.cut(lambda P, o=o: xy('rearw')(P) - o, r_ok)
    K.tag(lim(xy('rearw'), r_ok), 8); K.tag(lim(lambda P: xy('rearw')(P) + .020, r_ok), 3)
    # headlight
    hc, ha = head_frame(q)
    def hl(P):
        d = P - hc; t = d @ ha; return np.linalg.norm(d - t[:, None] * ha, axis=1) - HR
    h_ok = lambda P: (P[:, 0] > .45) & (P[:, 1] < -1.65)
    if lod == 0: K.refine(hl, .022, project, h_ok)
    for o in (.0065, 0): K.cut(lambda P, o=o: hl(P) - o, h_ok)
    K.tag(lim(lambda P: hl(P) - .0065, h_ok), 4); K.tag(lim(hl, h_ok), 10)
    # intakes, light bar, plate, vents
    fr = lambda P: P[:, 1] < -1.72; bk = lambda P: P[:, 1] > 1.55
    if lod == 0:
        for k in ('intC', 'intS'): K.refine(xz(k), .020, project, fr)
        for k, w_ in (('tail', bk), ('plate', lambda P: P[:, 1] > 2.0), ('ventR', bk)): K.refine(xz(k), .018, project, w_)
        K.refine(yz('side'), .020, project, lambda P: (P[:, 0] > .7) & (P[:, 1] > .5) & (P[:, 1] < .8))
        K.refine(xy('louvre'), .016, project, lambda P: (P[:, 1] > 1.55) & (P[:, 1] < 1.95) & (P[:, 2] > .8))
    for k, r in (('intC', 11), ('intS', 11)): K.cut(xz(k), fr); K.tag(lim(xz(k), fr), r)
    K.cut(xz('tail'), bk); K.tag(lim(xz('tail'), bk), 13)
    pl = lambda P: P[:, 1] > 2.0
    K.cut(xz('plate'), pl); K.tag(lim(xz('plate'), pl), 14)
    K.cut(xz('ventR'), bk); K.tag(lim(xz('ventR'), bk), 11)
    sv_ok = lambda P: (P[:, 0] > .7) & (P[:, 1] > .5) & (P[:, 1] < .8)
    K.cut(yz('side'), sv_ok); K.tag(lim(yz('side'), sv_ok), 11)
    lo = lambda P: (P[:, 1] > 1.55) & (P[:, 1] < 1.95) & (P[:, 2] > .8)
    K.cut(xy('louvre'), lo); K.tag(lim(xy('louvre'), lo), 15)
    # lower body in satin black (front lip, skirts, diffuser area)
    lowz = lambda P: np.where(P[:, 1] < -1.5, .150, np.where(P[:, 1] > 1.35, .318, .188)) - P[:, 2]
    low = lambda P: -lowz(P)
    for rng in ((-9, -1.5), (-1.5, 1.35), (1.35, 9)):
        K.cut(low, lambda P, r=rng: (P[:, 1] > r[0]) & (P[:, 1] < r[1]))
    K.tag(low, 6, only=(0,))
    # panel gaps (true grooves)
    if lod == 0:
        K.groove(yz('door'), where=lambda P: (P[:, 0] > .6))
        K.groove(xy('hood'), where=lambda P: (P[:, 1] < -.80) & (P[:, 2] > .52))
        K.groove(xy('deck'), where=lambda P: (P[:, 1] > 1.55) & (P[:, 2] > .76))
        fb = lambda P: P[:, 2] - np.interp(P[:, 1], [-2.0, -1.86, -1.68], [.555, .530, .500])
        K.groove(fb, where=lambda P: (P[:, 0] > .70) & (P[:, 1] < -1.60) & (P[:, 1] > -1.97) & (P[:, 2] < .60))
        rb = lambda P: P[:, 2] - np.interp(P[:, 1], [1.45, 1.70, 1.92], [.555, .590, .632])
        K.groove(rb, where=lambda P: (P[:, 0] > .70) & (P[:, 1] > 1.42) & (P[:, 1] < 1.93) & (P[:, 2] > .5) & (P[:, 2] < .66))
    # ---------------------------------------------------------------- output
    R2M = {0: 'Paint', 4: 'Trim', 5: 'Gap', 6: 'Satin', 7: 'Trim', 8: 'Trim', 12: 'DRL'}; names = ['Paint', 'Trim', 'Gap', 'Satin', 'DRL']
    v, n, f, r = K.extract(R2M.keys()); v, n, f, r = mirror_mesh(v, n, f, r)
    body = mesh_obj("Body", v, f, names, C, face_mat=[names.index(R2M[k]) for k in r], normals=n)
    def patch(name, regions, m, push=0.0, dome=None):
        v, n, f, _ = K.extract(regions)
        if not len(v): return None
        v = v + n * push
        if dome is not None: v = v + n * dome(v)[:, None]
        v, n, f = mirror_mesh(v, n, f); return mesh_obj(name, v, f, m, C, normals=n)
    patch("Glass_Wind", (1,), 'Glass', -.0015); patch("Glass_Side", (2,), 'GlassDark', -.003); patch("Glass_Rear", (3,), 'GlassDark', -.0015)
    patch("HeadLens", (10,), 'HeadLens', .001, dome=lambda P: .010 * np.clip(1 - (hl(P) + HR) ** 2 / HR**2, 0, 1) ** .8)
    patch("TailLens", (13,), 'TailLens', .002)
    # recessed regions: walls + back plate
    def recess(name, region, depth_vec, back, wall, keep=None):
        fs = [fc for fc in K.bm.faces if fc[K.rl] == region and (keep is None or keep(np.array(fc.calc_center_median()[:])))]
        if not fs: return
        fset = set(fs); idx = {}; Vv = []; Ff = []; Mm = []
        def vid(vt, back_):
            k = (vt, back_)
            if k not in idx:
                p = np.array(vt.co[:]); d = depth_vec(p, np.array(vt[K.nl][:])) if callable(depth_vec) else np.array(depth_vec)
                idx[k] = len(Vv); Vv.append(p + d if back_ else p)
            return idx[k]
        for fc in fs: Ff.append([vid(x, True) for x in fc.verts]); Mm.append(0)
        for fc in fs:
            for l in fc.loops:
                o = [x for x in l.edge.link_faces if x is not fc]
                if (not o or o[0] not in fset) and not all(abs(x.co.x) < 1e-5 for x in l.edge.verts):
                    a, b = l.vert, l.link_loop_next.vert; Ff.append([vid(a, False), vid(a, True), vid(b, True), vid(b, False)][::-1]); Mm.append(1)
        Vv = np.array(Vv); v, n, f, m = mirror_mesh(Vv, np.tile([0, 0, 1.0], (len(Vv), 1)), Ff, Mm)
        return mesh_obj(name, v, f, [back, wall], C, face_mat=m, smooth=False)
    recess("Intake_Front", 11, lambda p, n: np.array([0, .075, 0]), 'Mesh', 'Satin', keep=lambda c: c[1] < -1.5)
    recess("Intake_Side", 11, lambda p, n: np.array([-.045, .055 * np.clip((.71 - p[1]) / .11, 0, 1), 0]), 'Mesh', 'Satin', keep=lambda c: .4 < c[1] < .9)
    recess("Vent_Rear", 11, lambda p, n: -n * .035, 'Mesh', 'Satin', keep=lambda c: c[1] > 1.5)
    recess("TailHousing", 13, lambda p, n: -n * .026, 'Satin', 'Satin'); recess("PlateRecess", 14, (0, -.014, 0), 'Satin', 'Trim')
    recess("LouvreBay", 15, (0, -.004, -.030), 'Mesh', 'Satin')
    # headliner / pillar trim: the greenhouse skin offset inwards, with walls closing every window edge
    keep = {}
    for fc in K.bm.faces:
        c = fc.calc_center_median()
        if fc[K.rl] in (0, 4, 5) and c.z > .885 and -.60 < c.y < 1.60: keep[fc] = 1
    idx = {}; IV = []; IF = []; IM = []
    def iv(vt, k):
        if (vt, k) not in idx:
            n = np.array(vt[K.nl][:]); p = np.array(vt.co[:]) - n * (.020 if k else .0012); p[0] = 0 if abs(vt.co.x) < 1e-6 else p[0]; idx[(vt, k)] = len(IV); IV.append(p)
        return idx[(vt, k)]
    for fc in keep:
        IF.append([iv(v, 1) for v in fc.verts][::-1]); IM.append(0)
        for l in fc.loops:
            if not any(o in keep for o in l.edge.link_faces if o is not fc) and abs(l.vert.co.x) + abs(l.link_loop_next.vert.co.x) > 1e-5:
                a, b = l.vert, l.link_loop_next.vert; IF.append([iv(a, 0), iv(b, 0), iv(b, 1), iv(a, 1)][::-1]); IM.append(1)
    v, n, f, m = mirror_mesh(np.array(IV), np.tile([0, 0, 1.0], (len(IV), 1)), IF, IM); io = mesh_obj("InnerShell", v, f, ['Alcantara', 'Trim'], C, face_mat=m); io.data.set_sharp_from_angle(angle=math.radians(35))
    K.bm.free()
    q.update(hc=hc, ha=ha, body=body, lip=S[0], tailip=S[-1], S=S); return q

if __name__ in ("__main__", "build_body_run"):
    build()
