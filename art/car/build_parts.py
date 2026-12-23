"""Bolt-on exterior parts. All positions are read from the body surface, so they follow it exactly."""
import importlib
import carlib, build_body
importlib.reload(carlib)
from carlib import *
from build_body import FW, RW, RF, RR, HR, O
C = "RC_Parts"

def both(name, V, F, m, face_mat=None, smooth=True, sharp=None, uvs=None, collname=None):
    """add the mirrored twin on the other side of the car"""
    V = np.asarray(V, float); n = len(V); V2 = np.vstack([V, V * [-1, 1, 1]]); F2 = [tuple(f) for f in F] + [tuple(n + i for i in reversed(f)) for f in F]
    o = mesh_obj(name, V2, F2, m, collname or C, face_mat=None if face_mat is None else list(face_mat) * 2, smooth=smooth, uvs=None if uvs is None else np.vstack([uvs, uvs]))
    if sharp: autosmooth(o, sharp)
    return o

def autosmooth(o, deg):
    o.data.set_sharp_from_angle(angle=math.radians(deg))

def tube(path, radius, seg=8, closed=False, up=(0, 0, 1)):
    P = np.asarray(path, float); n = len(P); r = np.broadcast_to(radius, (n,)); V = []
    T = np.roll(P, -1, 0) - np.roll(P, 1, 0) if closed else np.gradient(P, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True)
    a = np.array(up, float)
    for i in range(n):
        a = a - T[i] * (a @ T[i]); a /= np.linalg.norm(a) + 1e-9; b = np.cross(T[i], a)
        for k in range(seg):
            t = 2 * np.pi * k / seg; V.append(P[i] + r[i] * (np.cos(t) * a + np.sin(t) * b))
    F = grid_faces(n, seg, closed_u=closed, closed_v=True)
    if not closed: F += [tuple(range(seg))[::-1], tuple((n - 1) * seg + k for k in range(seg))]
    return np.array(V), F

def lathe(profile, seg, axis_o, axis_d, u, closed_prof=False, flip=False, arc=(0, 2 * np.pi)):
    """profile: list of (along-axis, radius)"""
    p = np.asarray(profile, float); d = np.array(axis_d, float); d /= np.linalg.norm(d); u = np.array(u, float); u -= d * (u @ d); u /= np.linalg.norm(u); w = np.cross(d, u)
    whole = abs(arc[1] - arc[0] - 2 * np.pi) < 1e-6; th = np.linspace(arc[0], arc[1], seg, endpoint=not whole)
    V = np.array([axis_o + d * a + r * (np.cos(t) * u + np.sin(t) * w) for t in th for a, r in p])
    return V, grid_faces(seg, len(p), closed_u=whole, closed_v=closed_prof, flip=flip)

def box(c, s, R=None, bev=0.0):
    c = np.array(c, float); h = np.array(s, float) / 2
    if bev <= 0:
        V = np.array([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)], float) * h
        F = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    else:
        V = []; ix = {}
        for x in (-1, 1):
            for y in (-1, 1):
                for z in (-1, 1):
                    for ax in range(3):
                        p = np.array([x, y, z]) * (h - bev); p[ax] = (x, y, z)[ax] * h[ax]; ix[(x, y, z, ax)] = len(V); V.append(p)
        F = []; g = lambda *k: ix[k]; V = np.array(V)
        for ax in range(3):
            o = [i for i in range(3) if i != ax]
            for s_ in (-1, 1):
                q = []
                for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    k = [0, 0, 0]; k[ax] = s_; k[o[0]] = a; k[o[1]] = b; q.append(g(*k, ax))
                F.append(q)
        for ax in range(3):                                   # edges parallel to ax
            o = [i for i in range(3) if i != ax]
            for a in (-1, 1):
                for b in (-1, 1):
                    k0 = [0, 0, 0]; k0[ax] = -1; k0[o[0]] = a; k0[o[1]] = b; k1 = list(k0); k1[ax] = 1
                    F.append([g(*k0, o[0]), g(*k1, o[0]), g(*k1, o[1]), g(*k0, o[1])])
        for x in (-1, 1):
            for y in (-1, 1):
                for z in (-1, 1): F.append([g(x, y, z, 0), g(x, y, z, 1), g(x, y, z, 2)])
        F2 = []
        for f in F:                                            # orient outward
            P = V[list(f)]; n = np.cross(P[1] - P[0], P[2] - P[0]); F2.append(tuple(f) if n @ P.mean(0) > 0 else tuple(reversed(f)))
        F = F2
    if R is not None: V = V @ np.array(R, float).T
    return V + c, F

def join(parts):
    V = []; F = []; M = []; n = 0
    for p in parts:
        v, f = p[0], p[1]; m = p[2] if len(p) > 2 else 0
        V.append(np.asarray(v, float)); F += [tuple(n + i for i in q) for q in f]; M += [m] * len(f); n += len(v)
    return np.vstack(V), F, M

def on_surface(q, kind, pts2d, h=0.0):
    out = []
    for a, b in pts2d:
        r = q[kind](a, b); out.append(r[0] + r[1] * h)
    return np.array(out)

def build(q):
    wipe(C); X = np.array([1.0, 0, 0])
    # ---- arch lips + inner return, wheel wells
    lips = []; wells = []
    for (yc, zc), R, zl, zr in ((FW, RF, .150, .150), (RW, RR, .150, .225)):
        path = [(yc - R, z, -1, 0) for z in np.linspace(zl, zc, 5)[:-1]] + [(yc - R * np.cos(t), zc + R * np.sin(t), -np.cos(t), np.sin(t)) for t in np.linspace(0, np.pi, 40)] + [(yc + R, z, 1, 0) for z in np.linspace(zc, zr, 5)[1:]]
        prof = [(.026, -.0010), (.020, .0014), (.012, .0036), (.005, .0040), (.000, .0022), (-.0018, -.0020)]; V = []
        for y, z, ry, rz in path:
            for r, h in prof:
                p, n = q['side'](y + ry * r, max(z + rz * r, .128)); V.append(p + n * h)
            p, n = q['side'](y, z); V += [np.array([p[0] - .028, y - ry * .0018, z - rz * .0018]), np.array([p[0] - .085, y + ry * .008, z + rz * .008])]
        k = len(prof) + 2; lips.append((V, grid_faces(len(path), k)))
        th = np.linspace(-.42, np.pi + .42, 26); W = []
        for t in th:
            r = R + .010; y, z = yc - r * np.cos(t), max(zc + r * np.sin(t), .125)
            for x in (.90, .60, .40): W.append((x, y, z))
        wells.append((W, grid_faces(len(th), 3, flip=True)))
        n0 = len(W); D = [(.40, yc, zc)] + [(.40, yc - (R + .01) * np.cos(t), max(zc + (R + .01) * np.sin(t), .125)) for t in th]
        wells.append((D, [(0, i + 1, i + 2) for i in range(len(th) - 1)]))
    v, f, _ = join(lips); both("ArchLips", v, f, 'Paint')
    v, f, _ = join(wells); both("WheelWells", v, f, 'Satin', sharp=40)
    # ---- ducktail
    xs = np.linspace(0, .668, 30); V = []
    for x in xs:
        s = x / .668; ye = 2.158 - .118 * s**2.6; y0 = 1.850 - .05 * s**2; h = .074 * (1 - s**7) ** .8; row = []
        for t in np.linspace(0, 1, 13):
            y = y0 + (ye - y0) * t; p, n = q['top'](x, min(y, 2.115 - .115 * s**2.4)); row.append((x, y, p[2] - .0012 + (h + .004 * s) * t**2.1 + max(0, y - 2.09) * .30 * (1 - s**4)))
        z = row[-1][2]; bz = .772 - .046 * s**2.2; row += [(x, ye + .0045, z - .003), (x, ye + .004, z - .010), (x, ye - .010, z - .020 - .010 * (1 - s))]
        r = q['rear'](x, bz); yb = r[0][1] - .002; row += [(x, (ye - .018 + yb) / 2, (z - .03 + bz) / 2), (x, yb, bz)]; V += row
    k = len(V) // len(xs); both("Ducktail", V, grid_faces(len(xs), k, flip=True), 'Paint', sharp=48)
    # ---- splitter, skirts, floor, diffuser (carbon)
    lip = np.array(q['lip']); lip = lip[(lip[:, 1] < -1.735) | (lip[:, 0] < .5)]; T = np.gradient(lip[:, :2], axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True); Nn = np.stack([-T[:, 1], T[:, 0]], 1); Nn *= np.where(Nn @ np.array([.35, -1.0]) > 0, 1, -1)[:, None]
    ln = np.linspace(0, 1, len(lip)); out = .046 * (1 - .35 * ln**4); V = []
    for p, n, o in zip(lip, Nn, out):
        b = p[:2] - n * .10; e = p[:2] + n * o; V += [(*b, .112), (*(p[:2] + n * .0), .112), (*(e - n * .004), .110), (*e, .1065), (*e, .1015), (*(e - n * .005), .098), (*b, .098)]
    parts = [(V, grid_faces(len(lip), 7, closed_v=True))]
    v, f, _ = join(parts); both("Splitter", v, f, 'Carbon', sharp=35)
    ys = np.linspace(-.930, .705, 26); V = []
    for y in ys:
        x = q['side'](y, .150)[0][0]; e = .034 * min(1, (y + .945) / .10) * (1 if y < .60 else 1); V += [(x - .05, y, .128), (x + .002, y, .128), (x + e, y, .1225), (x + e + .001, y, .1175), (x + e - .003, y, .113), (x - .05, y, .113)]
    fin = [(q['side'](.70, .15)[0][0] + .033 + dx, y, z) for dx in (0, .004) for y, z in ((.50, .121), (.705, .121), (.705, .172), (.655, .172))]
    v, f, _ = join([(V, grid_faces(len(ys), 6, closed_v=True)), (fin, [(0, 1, 2, 3), (7, 6, 5, 4), (0, 3, 7, 4), (3, 2, 6, 7), (2, 1, 5, 6)])]); both("Skirts", v, f, 'Carbon', sharp=35)
    fl = []
    for y0, y1, x in ((-2.10, -1.95, .60), (-1.95, -1.71, .78), (-1.71, -.94, .42), (-.94, .72, .875), (.72, 1.52, .42), (1.52, 1.78, .66)): fl.append(([(0, y0, .114), (x, y0, .114), (x, y1, .114), (0, y1, .114)], [(3, 2, 1, 0)]))
    v, f, _ = join(fl); both("Floor", v, f, 'Satin', smooth=False)
    V = []; ys = np.linspace(1.74, 2.215, 9)
    for y in ys:
        t = (y - 1.74) / .475; z = .114 + .135 * t**1.6
        for x in (0, .30, .64): V.append((x, y, z))
    parts = [(V, grid_faces(len(ys), 3))]
    for x in (.095, .285, .475, .640):
        pr = [(y, .114 + .135 * ((y - 1.74) / .475) ** 1.6) for y in np.linspace(1.80, 2.225, 7)]; F = []; V = []
        for dx in (-.0035, .0035):
            for y, z in pr: V.append((x + dx, y, z + .004))
            for y, z in pr: V.append((x + dx, y, max(.100, z - .070 - .02 * (y - 1.8))))
        n = len(pr)
        for i in range(n - 1): F += [(i, i + 1, n + i + 1, n + i), (2 * n + i, 3 * n + i, 3 * n + i + 1, 2 * n + i + 1), (n + i, n + i + 1, 3 * n + i + 1, 3 * n + i)]
        F += [(n - 1, 3 * n - 1, 4 * n - 1, 2 * n - 1)]; parts.append((V, F))
    v, f, _ = join(parts); both("Diffuser", v, f, 'Carbon', smooth=False)
    # ---- exhausts: twin tips either side
    ex = []; exi = []
    for x, z in ((.395, .268), (.492, .272)):
        y = q['rear'](x, z)[0][1]
        ex.append(lathe([(-.06, .0395), (.024, .0405), (.030, .0400), (.032, .0385), (.030, .0370), (.020, .0360), (-.055, .0350)], 28, np.array([x, y, z]), (0, 1, 0), (1, 0, 0)))
        exi.append(lathe([(-.052, .0352), (-.052, .0001)], 28, np.array([x, y, z]), (0, 1, 0), (1, 0, 0)))
    v, f, _ = join(ex); both("Exhaust", v, f, 'Chrome'); v, f, _ = join(exi); both("ExhaustIn", v, f, 'Gap')
    # ---- mirrors
    mc = np.array([.952, -.470, .968]); V = []; ts = np.linspace(0, 1, 12); ns = 28
    for t in ts:
        s = max((1 - (1 - t) ** 2.4), 0) ** .55; y = -.082 + .120 * t
        for k in range(ns):
            a = 2 * np.pi * k / ns; ca, sa = np.cos(a), np.sin(a); e = 2 / 2.7; x = np.sign(ca) * abs(ca) ** e * .102 * s; z = np.sign(sa) * abs(sa) ** e * .057 * s
            V.append(mc + [x + .010 * (1 - t), y + .018 * (x / .102), z * (1 + .10 * x / .102) + .004 * (1 - t)])
    v, f, m = join([(V, grid_faces(len(ts), ns, closed_v=True))]); both("Mirrors", v, f, 'Paint')
    rim = np.array(V[-ns:]); inn = rim * 1; ctr = rim.mean(0); inn = ctr + (rim - ctr) * .93; gl = ctr + (rim - ctr) * .90 + [0, -.006, 0]
    v, f, m = join([(np.vstack([rim, inn, gl]), grid_faces(3, ns, closed_v=True))]); both("MirrorBezel", v, f, 'Trim', sharp=30)
    uv = np.vstack([[.5, .5], (gl[:, [0, 2]] - ctr[[0, 2]]) / [.204, .114] + .5]); v = np.vstack([[gl.mean(0)], gl]); both("MirrorGlass", v, [(0, 1 + (k + 1) % ns, 1 + k) for k in range(ns)], 'MirrorGlass', smooth=False, uvs=uv)
    a0 = q['side'](-.43, .905)[0] - [.012, 0, 0]; sec = []
    for t in np.linspace(0, 1, 7):
        p = a0 * (1 - t) + (mc + [-.055, .0, -.050]) * t + [0, 0, -.012 * np.sin(np.pi * t)]
        for k in range(10):
            a = 2 * np.pi * k / 10; sec.append(p + [0, np.cos(a) * (.036 - .012 * t), np.sin(a) * .0085])
    both("MirrorArms", sec, grid_faces(7, 10, closed_v=True), 'Trim')
    # ---- door handles
    ph = []; g = []
    for a in np.linspace(-1, 1, 15):
        for b in np.linspace(-1, 1, 7):
            w = .0132 * np.sqrt(max(1 - max(abs(a) - .82, 0) ** 2 / .18**2, 0)); y, z = .425 + a * .068, .795 + b * w; p, n = q['side'](y, z); ph.append(p + n * (.0050 * (1 - abs(b) ** 4) * (1 - abs(a) ** 10) - .0004))
    both("Handles", ph, grid_faces(15, 7), 'Paint')
    for a in np.linspace(0, 2 * np.pi, 40, endpoint=False):
        y, z = .425 + .070 * np.sign(np.cos(a)) * abs(np.cos(a)) ** .5, .795 + .0150 * np.sign(np.sin(a)) * abs(np.sin(a)) ** .8; g.append((y, z))
    gi = on_surface(q, 'side', g, .0006); go = on_surface(q, 'side', [(.425 + (y - .425) * 1.035, .795 + (z - .795) * 1.17) for y, z in g], .0006); both("HandleGap", np.vstack([gi, go]), [(k, (k + 1) % 40, 40 + (k + 1) % 40, 40 + k) for k in range(40)], 'Gap')
    # ---- engine-lid slats + high brake light
    sl = []
    for x in np.arange(.036, .43, .040):
        ys = np.linspace(1.640 + .012 * (x / .4) ** 2, 1.842 - .010 * (x / .4), 6)
        P = np.array([q['top'](x, y)[0] for y in ys]); V = []
        for p in P: V += [p + [-.0085, 0, -.0030], p + [.0085, 0, -.0030], p + [.0060, 0, -.0200], p + [-.0060, 0, -.0200]]
        sl.append((V, grid_faces(6, 4, closed_v=True) + [(0, 1, 2, 3), (23, 22, 21, 20)]))
    v, f, _ = join(sl); both("Slats", v, f, 'Satin', sharp=30)
    p = q['top'](0, 1.612)[0]; v, f = box(p + [0, 0, .0015], (.34, .010, .006), bev=.002); mesh_obj("BrakeHigh", v, f, 'BrakeLED', C, smooth=False)
    # ---- headlight internals
    hc, ha = q['hc'], q['ha']; u = np.cross([0, 0, 1], ha); u /= np.linalg.norm(u); w = np.cross(ha, u); seg = 44; rim = []
    for k in range(seg):
        t = 2 * np.pi * k / seg; o = hc + HR * (np.cos(t) * u + np.sin(t) * w); r = q['bvh'].ray_cast(Vector(o + ha * .4), Vector(-ha)); rim.append(np.array(r[0]))
    rim = np.array(rim); tt = (rim - hc) @ ha; ring = lambda r, d, mixv: np.array([hc + ha * ((tt[k] * mixv) + d) + HR * r * (np.cos(2 * np.pi * k / seg) * u + np.sin(2 * np.pi * k / seg) * w) for k in range(seg)])
    B = np.vstack([ring(1.0, -.0005, 1), ring(.985, -.012, 1), ring(.93, -.032, .6), ring(.80, -.052, .3), ring(.55, -.062, .1), ring(.44, -.050, 0), ring(.40, -.050, 0)])
    both("HeadBowl", B, grid_faces(7, seg, closed_v=True, flip=True), 'Trim', sharp=50)
    dr = [hc + ha * (tt[k] * .55 - .022) + HR * .80 * (np.cos(2 * np.pi * k / seg) * u + np.sin(2 * np.pi * k / seg) * w) for k in range(seg)]
    v, f = tube(dr, .0062, 8, closed=True, up=ha); both("HeadDRL", v, f, 'DRL')
    L = [lathe([(-.050, HR * .46), (-.026, HR * .44), (-.022, HR * .40), (-.024, HR * .36)], 30, hc, ha, u)]; v, f, _ = join(L); both("HeadBarrel", v, f, 'Chrome', sharp=35)
    a = np.linspace(0, np.pi / 2, 7); v, f = lathe([(-.026 + .013 * np.sin(x), max(HR * .37 * np.cos(x), .0002)) for x in a], 30, hc, ha, u); both("HeadProjector", v, f, 'HeadLED')
    st = []                                          # front daytime strips: four LED segments per side
    for a, b in ((.556, .616), (.622, .682), (.688, .748), (.754, .812)):
        V = []
        for x in np.linspace(a, b, 5):
            for dz in (-.0042, .0042):
                p, n = q['front'](x, .3805 - .010 * max(0, (x - .70) / .11) ** 2 + dz); V.append(p + n * .0012)
        st.append((V, grid_faces(5, 2)))
    v, f, _ = join(st); both("HeadStrip", v, f, 'DRL')
    # ---- light bar internals
    zc = lambda x: float(np.interp(x, [0, .45, .66, .81, .908], [.731, .727, .716, .688, .640])); xs = np.concatenate([np.linspace(0, .78, 22), np.linspace(.80, .895, 8)]); V = []
    for x in xs:
        for dz in (-.0055, .0055):
            r = q['rear'](x, zc(x) + dz); V.append(r[0] - r[1] * .0115)
    both("TailStrip", V, grid_faces(len(xs), 2, flip=True), 'TailLED'); br = []
    for row, (o, hh) in enumerate(((.0145, .0042), (-.0145, .0042))):
        for x0 in np.arange(.60, .88, .034):
            V = [];
            for x in (x0, x0 + .013, x0 + .026):
                for dz in (-hh, hh):
                    r = q['rear'](min(x, .893), zc(min(x, .893)) + o * (1 - .28 * (x > .8)) + dz); V.append(r[0] - r[1] * .012)
            br.append((V, grid_faces(3, 2, flip=True)))
    v, f, _ = join(br); both("BrakeStrips", v, f, 'BrakeLED')
    rv = [];
    for x in (.31, .37, .43):
        for z in (.392, .404):
            r = q['rear'](x, z); rv.append(r[0] + r[1] * .0012)
    both("ReverseLight", rv, grid_faces(3, 2, flip=True), 'ReverseLED')
    # ---- plate, tow hook, badge
    y = max(q['rear'](0, z)[0][1] for z in (.496, .52, .55)) - .006; mesh_obj("Plate", [(-.225, y, .496), (.225, y, .496), (.225, y, .604), (-.225, y, .604)], [(1, 0, 3, 2)], 'Plate', C, smooth=False, uvs=[(1, 0), (0, 0), (0, 1), (1, 1)][::1] if False else [(0, 0), (1, 0), (1, 1), (0, 1)])
    p = q['front'](-.40, .425)[0]; t = np.linspace(0, 2 * np.pi, 20, endpoint=False); v, f = tube([p + [0, -.030 - .020 * np.cos(a), .020 * np.sin(a)] for a in t], .0048, 7, closed=True, up=(1, 0, 0)); v2, f2 = tube([p + [0, .02, 0], p + [0, -.012, 0]], .006, 8); v, f, _ = join([(v, f), (v2, f2)]); mesh_obj("TowHook", v, f, 'Caliper', C)
    cu = bpy.data.curves.new("BadgeC", 'FONT'); cu.body = "FLATSIX"; cu.size = .046; cu.extrude = .0016; cu.space_character = 1.75; cu.align_x = 'CENTER'; cu.align_y = 'CENTER'; cu.resolution_u = 3
    to = bpy.data.objects.new("BadgeT", cu); scene().collection.objects.link(to); dg = scene().view_layers[0].depsgraph; dg.update(); me = to.evaluated_get(dg).to_mesh(); me.calc_loop_triangles()
    V = np.array([v.co[:] for v in me.vertices]); F = [tuple(t.vertices) for t in me.loop_triangles]; bpy.data.objects.remove(to); bpy.data.curves.remove(cu); W = []
    for x, yy, zz in V:                       # wrap text on the tail panel
        r = q['rear'](x, .652 + yy); W.append((-x, r[0][1] + .0008 + (zz + .0016) * 1.0, .652 + yy))
    mesh_obj("Badge", W, [tuple(reversed(f)) for f in F] if False else F, 'Chrome', C, smooth=False)
    # ---- wipers (own origin at the pivot, Z = glass normal: the game sweeps them)
    for nm, x0, ln in (("Wiper_L", .335, .52), ("Wiper_R", -.235, .54)):
        r = q['front'](x0, .905); piv = np.array([x0, r[0][1] - .006, r[0][2] - .012]); mid = q['front'](x0 * .6, 1.02); n = mid[1]
        n = n / np.linalg.norm(n); xa = np.array([-1.0, 0, 0]); xa = xa - n * (xa @ n); xa /= np.linalg.norm(xa); ya = np.cross(n, xa)
        v1, f1 = tube([(0, 0, .010), (.10, .004, .016), (ln * .55, .010, .014)], [.0065, .0055, .004], 6); v2, f2 = box((ln * .56, .012, .008), (ln * .84, .007, .010), bev=.002); v3, f3 = lathe([(-.012, .013), (.012, .013), (.016, .009), (.016, .0001)], 12, np.zeros(3), (0, 0, 1), (1, 0, 0))
        v, f, _ = join([(v1, f1), (v2, f2), (v3, f3)]); o = mesh_obj(nm, v, f, 'Satin', C, smooth=False); o.matrix_world = Matrix((*[(xa[i], ya[i], n[i], piv[i]) for i in range(3)], (0, 0, 0, 1)))
