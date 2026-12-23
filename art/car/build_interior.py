"""Cockpit. Gauge faces / centre screen / mirrors carry UVs so the game can draw live content on them;
steering wheel, needles, shifter and driver are separate objects with useful pivots."""
import importlib
import carlib, build_parts
importlib.reload(carlib)
from carlib import *
from build_parts import tube, lathe, box, join, autosmooth, both
C = "RC_Interior"
XG = .365                                              # driver centre line
EYE = (.365, .115, 1.085)
WHEEL_C, WHEEL_TILT = np.array([.365, -.335, .812]), math.radians(24)
GAUGES = [(.183, .832, .0335), (.1035, .838, .0435), (0, .841, .0555), (-.1035, .838, .0435), (-.183, .832, .0335)]   # driver's left -> right
GT = math.radians(13)                                  # gauge plane tilt

def fixnormals(o, deg=None):
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free()
    if deg: autosmooth(o, deg)
    return o

def build(q):
    wipe(C)
    add = lambda n, v, f, m, deg=40, **k: (lambda o: (autosmooth(o, deg), o)[1])(mesh_obj(n, v, f, m, C, **k))
    side = lambda y, z: q['side'](y, z)
    # ------------------------------------------------ dash (loft across the car)
    xs = np.unique(np.round(np.concatenate([np.linspace(-.755, .755, 45), [XG - .262, XG - .255, XG + .255, XG + .262]]), 4)); V = []
    for x in xs:
        a = abs(x) / .755; yf = -.690 + .165 * (x / .6) ** 2; yf = min(yf, -.500); bn = abs(x - XG) < .2585; k = -.030 * a**3
        if not bn: P = [(yf, .868), (yf + (-.50 - yf) * .5, .886), (-.500 + k, .893), (-.458 + k, .891), (-.438 + k, .880), (-.430 + k, .862), (-.434 + k, .826), (-.438 + k, .790), (-.438 + k, .764), (-.450 + k, .700), (-.480 + k, .628), (-.54, .520), (-.62, .400), (-.70, .30)]
        else:      P = [(yf, .868), (yf + (-.54 - yf) * .5, .880), (-.545, .884), (-.535, .880), (-.530, .872), (-.525, .850), (-.518, .810), (-.508, .778), (-.440, .764), (-.450, .700), (-.480, .628), (-.54, .520), (-.62, .400), (-.70, .30)]
        V += [(x, y, z) for y, z in P]
    n = 14; F = grid_faces(len(xs), n, flip=True); fm = [1 if (i % (n - 1)) == 7 and not abs(V[f[0]][0] - XG) < .27 and V[f[0]][0] < XG else 0 for i, f in enumerate(F)]
    add("Dash", V, F, ['Dash', 'Accent'], 42, face_mat=fm)
    # ------------------------------------------------ binnacle hood + gauge panel
    us = np.linspace(-1, 1, 41); arc = lambda u: .064 * max(1 - abs(u) ** 2.7, 0) ** .92; V = []
    for y, base, s, dz in ((-.665, .880, .10, 0), (-.590, .884, .55, 0), (-.500, .876, .95, 0), (-.440, .872, 1.0, 0), (-.418, .869, 1.0, -.001), (-.413, .867, 1.0, -.006), (-.418, .865, 1.0, -.011), (-.440, .864, 1.0, -.013), (-.520, .864, 1.0, -.015)):
        V += [(XG + u * .256, y, base + s * arc(u) + dz) for u in us]
    add("BinnacleHood", V, grid_faces(9, len(us)), 'Alcantara', 50)
    V = []; gp = lambda x, z, h=0.0: np.array([XG + x, -.5015 - (z - .80) * math.tan(GT) + h * math.cos(GT), z + h * math.sin(GT)])
    for u in us: V += [gp(u * .254, .770), gp(u * .254, .864 + arc(u) - .012)]
    add("GaugePanel", V, grid_faces(len(us), 2, flip=True), 'Trim', smooth=False)
    for sx in (-1, 1): add(f"BinnacleSide_{'L' if sx > 0 else 'R'}", [(XG + sx * .256, y, z) for y, z in ((-.62, .876), (-.418, .869), (-.424, .775), (-.440, .764), (-.53, .764))], [(0, 1, 2, 3, 4)], 'Dash', smooth=False)
    gx, gu = np.array([-1., 0, 0]), np.array([0, -math.sin(GT), math.cos(GT)]); gn = np.cross(gx, gu); rings = []; faces = []; uvs = []; nt = 0
    for i, (x, z, r) in enumerate(GAUGES):
        c = gp(x, z, .0012); seg = 40; faces.append((np.vstack([[c], [c + r * (math.cos(t) * gx + math.sin(t) * gu) for t in np.arange(seg) * 2 * np.pi / seg]]), [(0, 1 + k, 1 + (k + 1) % seg) for k in range(seg)]))
        uvs += [((i + .5) / 5, .5)] + [((i + .5 + .495 * math.cos(t)) / 5, .5 + .495 * math.sin(t)) for t in np.arange(seg) * 2 * np.pi / seg]
        rings.append(lathe([(.000, r + .0040), (.0050, r + .0034), (.0062, r + .0016), (.0050, r + .0002), (.0014, r - .0004)], seg, c - gn * .0012, gn, gx, flip=True))
    v, f, _ = join(faces); add("GaugeFaces", v, f, 'GaugeFace', smooth=False, uvs=uvs); v, f, _ = join(rings); fixnormals(add("GaugeRings", v, f, 'Chrome', 50))
    for nm, i in (("Needle_Speed", 1), ("Needle_RPM", 2), ("Needle_Aux", 3)):       # pivot at the gauge centre, +Y = "up" on the dial, Z = towards the driver
        x, z, r = GAUGES[i]; L = r * .86; v1 = [(-.0011, -.012, .0026), (.0011, -.012, .0026), (.00055, L, .0022), (-.00055, L, .0022), (0, -.012, .0040), (0, L, .0026)]; v2, f2 = lathe([(.001, .0062), (.0045, .0058), (.0052, .0046), (.0052, .0001)], 18, np.zeros(3), (0, 0, 1), (1, 0, 0), flip=True)
        v, f, m = join([(v1, [(0, 4, 5, 3), (4, 1, 2, 5)], 0), (v2, f2, 1)]); o = mesh_obj(nm, v, f, ['Needle', 'Trim'], C, face_mat=m, smooth=False); p = gp(x, z, .0012)
        o.matrix_world = Matrix((*[(gx[k], gu[k], gn[k], p[k]) for k in range(3)], (0, 0, 0, 1)))
    # ------------------------------------------------ centre screen, vents
    sc0 = np.array([-.052, -.4265, .8265]); v, f = box(sc0, (.278, .012, .098), bev=.004); fixnormals(add("ScreenBezel", v, f, 'Trim', 30))
    add("Screen", [sc0 + [.1315, .0066, -.0415], sc0 + [-.1315, .0066, -.0415], sc0 + [-.1315, .0066, .0415], sc0 + [.1315, .0066, .0415]], [(0, 1, 2, 3)], 'Screen', smooth=False, uvs=[(0, 0), (1, 0), (1, 1), (0, 1)])
    ven = [];
    for cx, w, cz, h, n_, y in ((-.052, .270, .732, .036, 4, -.4395), (.690, .086, .824, .052, 5, -.4545), (-.690, .086, .824, .052, 5, -.4545), (-.42, .20, .824, .050, 5, -.4315)):
        ven.append((*box((cx, y - .004, cz), (w + .008, .010, h + .008)), 0))
        for k in range(n_): ven.append((*box((cx, y + .0035, cz - h / 2 + (k + .5) * h / n_), (w, .010, .0032), R=Matrix.Rotation(.35, 3, 'X')), 1))
        for sx in (-1, 1): ven.append((*box((cx + sx * (w / 2 + .002), y + .002, cz), (.004, .012, h + .008)), 1))
    v, f, m = join(ven); add("Vents", v, f, ['Gap', 'Trim'], smooth=False, face_mat=m)
    # ------------------------------------------------ steering wheel (local: +X driver's right, +Y up, +Z to driver)
    R0 = .176; V = []; seg = 80; tb = 12; ang = np.arange(seg) * 2 * np.pi / seg
    def rimpt(a, k=1.0):
        x, y = R0 * math.sin(a), R0 * math.cos(a); fl = -.152
        if y < fl: y = fl - (fl - y) * .30
        return np.array([x, y, 0]) * k
    for a in ang:
        p = rimpt(a); t = rimpt(a + .02) - rimpt(a - .02); t /= np.linalg.norm(t); o_ = np.cross(t, [0, 0, 1]); o_ = o_ if o_ @ p > 0 else -o_; g = 1 + .16 * math.exp(-((abs(math.degrees((a + np.pi) % (2 * np.pi) - np.pi)) - 72) / 22) ** 2)
        V += [p + o_ * .0140 * g * math.cos(b) + np.array([0, 0, 1]) * .0172 * g * math.sin(b) for b in np.arange(tb) * 2 * np.pi / tb]
    parts = [(V, grid_faces(seg, tb, closed_u=True, closed_v=True), 0)]; F = parts[0][1]
    mk = [1 if min(i // tb, seg - i // tb) <= 1 and i // tb != 1 + 1e9 and (i // tb in (0, seg - 1)) else 0 for i in range(len(F))]
    def spoke(a, w0, w1, r0, r1, z=0.004, th=.007):
        e, t = np.array([math.sin(a), math.cos(a), 0]), np.array([math.cos(a), -math.sin(a), 0]); P = []
        for i in range(6):
            k = i / 5; r = r0 + (r1 - r0) * k; w = w0 + (w1 - w0) * k - .006 * math.sin(math.pi * k); zz = z - .016 * (1 - k) ** 2 - .006 * k
            for s, h in ((-1, 0), (-.8, .0022), (.8, .0022), (1, 0), (1, -th), (-1, -th)): P.append(e * r + t * w * s + np.array([0, 0, zz + h]))
        return P, grid_faces(6, 6, closed_v=True)
    sp = [(*spoke(a, w0, w1, .040, r1), 0) for a, w0, w1, r1 in ((math.pi / 2 + .10, .021, .017, .172), (-math.pi / 2 - .10, .021, .017, .172), (math.pi - .16, .010, .0085, .158), (math.pi + .16, .010, .0085, .158))]
    hub = []; k = 36
    for r, z in ((1.0, -.034), (1.0, .000), (.96, .007), (.86, .0115), (.60, .0140), (.30, .0150), (.001, .0152)):
        for t in np.arange(k) * 2 * np.pi / k:
            c, s = math.cos(t), math.sin(t); hub.append((np.sign(c) * abs(c) ** .82 * .066 * r, np.sign(s) * abs(s) ** .82 * .056 * r - .004, z))
    pad = [];
    for s in (-1, 1): 
        o_ = [np.array([s * x, y, -.030]) for x, y in ((.070, -.012), (.132, -.004), (.142, .022), (.128, .040), (.078, .022))]; pad.append((o_ + [p + [0, 0, .0035] for p in o_], [(0, 1, 2, 3, 4), (5, 6, 7, 8, 9)] + [(i, (i + 1) % 5, 5 + (i + 1) % 5, 5 + i) for i in range(5)], 3))
    btn = [(*lathe([(0, .0085), (.006, .0080), (.007, .0065), (.007, .0001)], 16, np.array([s * .058, -.040, .004]), (0, 0, 1), (1, 0, 0)), m) for s, m in ((-1, 5), (1, 4))]
    v, f, m = join([(parts[0][0], F, 0)] + [(a, b, 1) for a, b, _ in sp] + [(hub, grid_faces(7, k, closed_v=True), 2)] + pad + btn + [(*lathe([(-.150, .030), (-.03, .026)], 20, np.zeros(3), (0, 0, 1), (1, 0, 0)), 2)])
    m = [4 if i < len(F) and mk[i] else x for i, x in enumerate(m)]
    o = fixnormals(mesh_obj("SteeringWheel", v, f, ['Alcantara', 'Alloy', 'Leather', 'Carbon', 'Accent', 'Caliper'], C, face_mat=m), 42)
    ct, st = math.cos(WHEEL_TILT), math.sin(WHEEL_TILT); xa, ya, za = np.array([-1., 0, 0]), np.array([0, -st, ct]), np.array([0, ct, st])
    o.matrix_world = Matrix((*[(xa[i], ya[i], za[i], WHEEL_C[i]) for i in range(3)], (0, 0, 0, 1)))
    # column shroud + stalks
    W = lambda x, y, z: WHEEL_C + xa * x + ya * y + za * z; V = []
    for z, w, h in ((-.040, .038, .030), (-.075, .046, .036), (-.170, .050, .040)): V += [W(math.cos(t) * w, math.sin(t) * h - .008, z) for t in np.arange(18) * 2 * np.pi / 18]
    st_ = [tube([W(s * .040, .008, -.062), W(s * .100, .018, -.058), W(s * .150, .022, -.050)], [.0055, .0050, .0065], 8) for s in (-1, 1)]; v, f, _ = join([(V, grid_faces(3, 18, closed_v=True))] + st_); fixnormals(add("Column", v, f, 'Dash', 40))
    # ------------------------------------------------ console + shifter
    V = []; ys = [-.52, -.46, -.40, -.30, -.18, -.02, .16, .34, .44]; tz = [.690, .672, .640, .580, .553, .540, .525, .505, .47]
    for y, z in zip(ys, tz):
        w = .105 - .022 * (y + .52); V += [(-w - .012, y, .16), (-w - .004, y, z - .06), (-w, y, z - .012), (-w + .012, y, z), (-.030, y, z - .003), (.030, y, z - .003), (w - .012, y, z), (w, y, z - .012), (w + .004, y, z - .06), (w + .012, y, .16)]
    F = grid_faces(len(ys), 10); fm = [1 if (i % 9) in (3, 4, 5) else 0 for i in range(len(F))]; fixnormals(add("Console", V, F, ['Dash', 'Carbon'], 40, face_mat=fm))
    bt = []
    for z, w in ((0, .044), (.012, .038), (.028, .024), (.042, .011), (.050, .0075)): bt += [np.array([math.copysign(abs(math.cos(t)) ** .7, math.cos(t)) * w, math.copysign(abs(math.sin(t)) ** .7, math.sin(t)) * w * 1.15, z]) for t in np.arange(20) * 2 * np.pi / 20]
    v3, f3 = lathe([(.120, .0085), (.126, .0165), (.138, .0215), (.150, .0225), (.162, .0200), (.170, .0125), (.172, .0001)], 24, np.zeros(3), (0, 0, 1), (1, 0, 0)); v2, f2 = tube([(0, 0, .040), (0, 0, .085), (0, 0, .126)], .0062, 12, up=(0, 1, 0)); v, f, m = join([(bt, grid_faces(5, 20, closed_v=True), 0), (v2, f2, 1), (v3, f3, 2)])
    o = fixnormals(mesh_obj("Shifter", v, f, ['Leather', 'Chrome', 'Alcantara'], C, face_mat=m), 45); o.matrix_world = Matrix.Translation((0, -.185, .551)) @ Matrix.Rotation(-.10, 4, 'X')
    # ------------------------------------------------ bucket seats (loft), harness
    def seat(cx):
        U = np.linspace(-1, 1, 15); pr = []; A = []
        for y, z, w, b in ((-.175, .385, .205, .010), (-.165, .425, .215, .018), (-.10, .432, .222, .045), (.05, .415, .228, .068), (.18, .402, .230, .078), (.255, .405, .228, .080)): A += [(cx + u * w, y, z + b * abs(u) ** 3.2) for u in U]
        pr.append((A, grid_faces(6, 15), 0)); A = []
        B = [(.250, .400, .228, .070), (.262, .470, .232, .085), (.292, .600, .236, .090), (.330, .740, .240, .085), (.366, .870, .240, .070), (.392, .950, .226, .050), (.408, .995, .168, .028), (.416, 1.040, .128, .018), (.420, 1.100, .122, .020), (.424, 1.150, .108, .016), (.438, 1.172, .092, .008)]
        for y, z, w, b in B: A += [(cx + u * w, y - b * abs(u) ** 3.0, z) for u in U]
        pr.append((A, grid_faces(len(B), 15), 0)); Bk = [(cx + u * w * 1.03, y + .052 + .030 * (1 - u * u) - (b + .040) * abs(u) ** 5, z) for y, z, w, b in B for u in U]; pr.append((Bk, grid_faces(len(B), 15, flip=True), 1))
        nB = len(B); E = np.vstack([np.array(A), np.array(Bk)]); off = nB * 15; ed = [(i * 15, (i + 1) * 15, off + (i + 1) * 15, off + i * 15) for i in range(nB - 1)] + [(i * 15 + 14, off + i * 15 + 14, off + (i + 1) * 15 + 14, (i + 1) * 15 + 14) for i in range(nB - 1)] + [((nB - 1) * 15 + j, (nB - 1) * 15 + j + 1, off + (nB - 1) * 15 + j + 1, off + (nB - 1) * 15 + j) for j in range(14)]; pr.append((E, ed, 0))
        sk = [(cx + u * w, y, z) for y, z, w in ((-.175, .385, .205), (-.16, .24, .19), (.26, .24, .20), (.33, .405, .22)) for u in (-1, 1)]; pr.append((sk, [(0, 1, 3, 2), (2, 3, 5, 4), (4, 5, 7, 6), (0, 2, 4, 6), (1, 7, 5, 3)], 1))
        for s in (-1, 1):
            H = []
            for y, z, w, b in B[1:7]:
                for dx in (-.024, .024):
                    u = (s * .072 + dx) / w; H.append((cx + s * .072 + dx, y - b * abs(u) ** 3 - .0045, z))
            pr.append((H, grid_faces(6, 2), 2))
        return join(pr)
    for cx, nm in ((XG, "Seat_Driver"), (-XG, "Seat_Pass")): v, f, m = seat(cx); fixnormals(add(nm, v, f, ['Alcantara', 'Carbon', 'Accent'], 55, face_mat=m))
    # ------------------------------------------------ door cards, sills, floor, bulkhead, cage
    V = []; ys = np.linspace(-.79, .60, 24); zs = [.250, .40, .54, .600, .625, .650, .78, .860, .900]; dep = [.115, .098, .092, .060, .056, .090, .082, .070, .036]
    for y in ys:
        for z, d in zip(zs, dep):
            z = min(z, .90 if y > -.5 else .90 + (y + .5) * .32); V.append((side(y, z)[0][0] - d - .012 * (max(y, -.6) / .65) ** 4 - .02 * max(0, -.55 - y), y, z))
    F = grid_faces(len(ys), len(zs)); fm = [1 if (i % 8) in (5, 6) else (2 if (i % 8) == 3 and 9 < i // 8 < 19 else 0) for i in range(len(F))]; both("DoorCards", V, F, ['Dash', 'Alcantara', 'Accent'], face_mat=fm, sharp=35, collname=C)
    fl = [([(-.80, -.86, .62), (.80, -.86, .62), (.80, -.74, .172), (-.80, -.74, .172)], [(0, 1, 2, 3)]), ([(-.80, -.74, .172), (.80, -.74, .172), (.80, .62, .172), (-.80, .62, .172)], [(0, 1, 2, 3)]), ([(-.80, .62, .172), (.80, .62, .172), (.80, .66, .80), (-.80, .66, .80)], [(0, 1, 2, 3)]), ([(-.80, .66, .80), (.80, .66, .80), (.74, 1.56, .86), (-.74, 1.56, .86)], [(0, 1, 2, 3)])]
    v, f, _ = join(fl); add("Floor_In", v, f, 'Carpet', smooth=False)
    cg = []; P = lambda *a: [np.array(x, float) for x in a]
    hoop = catmull([(-.63, .575, .19), (-.63, .575, .60), (-.625, .575, .90), (-.545, .580, 1.120), (-.43, .582, 1.205), (0, .584, 1.232), (.43, .582, 1.205), (.545, .580, 1.120), (.625, .575, .90), (.63, .575, .60), (.63, .575, .19)], 5, closed=False); cg.append(tube(hoop, .0195, 10, up=(0, 1, 0)))
    for a, b in (((-.62, .576, .86), (.62, .576, .86)), ((-.60, .576, .42), (.50, .580, 1.165)), ((.45, .585, 1.185), (.50, 1.36, .90)), ((-.45, .585, 1.185), (-.50, 1.36, .90)), ((.45, .60, 1.17), (-.49, 1.34, .905))): cg.append(tube(P(a, b), .0175, 10, up=(0, .3, 1)))
    v, f, _ = join(cg); fixnormals(add("RollCage", v, f, 'Accent', 60))
    pd = [];
    for x, w, h in ((.300, .052, .110), (.405, .085, .062), (.500, .055, .062)): pd.append(box((x, -.705, .285), (w, .012, h), R=Matrix.Rotation(-.55, 3, 'X'), bev=.003))
    v, f, _ = join(pd); add("Pedals", v, f, 'AlloyLip', smooth=False)
    # ------------------------------------------------ interior mirror, visors
    mc = np.array([.015, -.215, 1.142]); V = []; U = np.arange(32) * 2 * np.pi / 32; se = lambda t, w, h: np.array([math.copysign(abs(math.cos(t)) ** .55, math.cos(t)) * w, 0, math.copysign(abs(math.sin(t)) ** .55, math.sin(t)) * h]); yaw = Matrix.Rotation(-.36, 3, 'Z')
    for y, s in ((-.022, .55), (-.016, .92), (.000, 1.0), (.006, 1.0)): V += [np.array(yaw @ Vector(se(t, .110 * s, .031 * s) + [0, y, 0])) + mc for t in U]
    v2, f2 = tube([mc + [0, -.015, .01], [0, -.215 - .01, 1.185]], .008, 8); v, f, _ = join([(V, grid_faces(4, 32, closed_v=True)), (v2, f2)]); fixnormals(add("MirrorIn", v, f, 'Trim', 40))
    G = [np.array(yaw @ Vector(se(t, .106, .0275) + [0, .0055, 0])) + mc for t in U]; uv = [(.5, .5)] + [(.5 + .5 * se(t, 1, 1)[0], .5 + .5 * se(t, 1, 1)[2]) for t in U]; add("MirrorInGlass", [np.array(yaw @ Vector((0, .0055, 0))) + mc] + G, [(0, 1 + (k + 1) % 32, 1 + k) for k in range(32)], 'MirrorGlass', smooth=False, uvs=uv)
    vs = []
    for s in (-1, 1): vs.append(box((s * .265, .060, 1.178), (.31, .120, .012), R=Matrix.Rotation(.12, 3, 'X'), bev=.004))
    v, f, _ = join(vs); add("Visors", v, f, 'Alcantara', smooth=False)
    # ------------------------------------------------ driver (hidden in first person)
    D = []; hc = np.array([XG, .185, 1.090]); V = []
    for i in range(19):
        a = math.pi * i / 18; r = math.sin(a) ** .92; z = math.cos(a)
        for t in np.arange(36) * 2 * np.pi / 36: V.append(hc + [r * math.sin(t) * .124, -r * math.cos(t) * (.150 + .018 * (z < 0) * (math.cos(t) > 0)), z * .134 - .008 * (z < -.5)])
    D.append((V, grid_faces(19, 36, closed_v=True), 0)); V = []
    for i in range(6):
        z = -.030 + .078 * i / 5
        for t in np.linspace(-1.08, 1.08, 15): V.append(hc + [math.sin(t) * .1285 * (1 - .35 * (z / .134) ** 2), -math.cos(t) * .1575 * (1 - .32 * (z / .134) ** 2), z + .010])
    D.append((V, grid_faces(6, 15), 1)); V = []
    for y, z, w, d in ((.215, .44, .165, .115), (.225, .60, .170, .118), (.235, .76, .195, .122), (.235, .87, .215, .110), (.225, .930, .185, .085), (.205, .968, .080, .060), (.195, 1.00, .062, .058)): V += [np.array([XG + math.copysign(abs(math.cos(t)) ** .75, math.cos(t)) * w, y + math.sin(t) * d, z]) for t in np.arange(20) * 2 * np.pi / 20]
    D.append((V, grid_faces(7, 20, closed_v=True), 2))
    DA = []
    for s in (-1, 1):
        sh = np.array([XG + s * .195, .215, .885]); hd = W(-s * .176, .022, .012); el = (sh + hd) / 2 + [s * .085, .020, -.095]; DA.append((*tube(catmull([sh, sh * .4 + el * .6 + [s * .012, 0, 0], el, el * .45 + hd * .55, hd], 4, closed=False), np.concatenate([np.linspace(.056, .044, 8), np.linspace(.043, .031, 9)]), 10), 2)); DA.append((*lathe([(-.045, .028), (-.030, .037), (0, .041), (.028, .036), (.042, .018), (.044, .0001)], 12, hd, W(-s * .176, .06, .03) - hd, (1, 0, 0)), 3))
        th = [np.array([XG + s * .10, .19, .47]), np.array([XG + s * .14, -.12, .53]), np.array([XG + s * .10, -.42, .36]), np.array([XG + s * .09, -.62, .26])]; D.append((*tube(catmull(th, 4, closed=False), np.linspace(.082, .048, 13), 10), 2))
    v, f, m = join(D); fixnormals(add("Driver", v, f, ['Plate', 'Trim', 'Satin', 'Leather'], 60, face_mat=m))
    v, f, m = join(DA); fixnormals(add("DriverArms", v, f, ['Plate', 'Trim', 'Satin', 'Leather'], 60, face_mat=m))
    hands()

def hands():
    """gloved hands gripping the rim at a quarter to three. Built from capsules, fused with a voxel
    remesh and smoothed, in steering-wheel space (so the game just parents them to the wheel)."""
    def cap(path, rad, seg=12):
        P = np.array(path, float); r = np.array(rad, float); d0, d1 = P[0] - P[1], P[-1] - P[-2]; d0 /= np.linalg.norm(d0); d1 /= np.linalg.norm(d1); k = np.sin(np.linspace(np.pi / 2, 0, 5)[:-1]); c = np.cos(np.linspace(np.pi / 2, 0, 5)[:-1])
        PP = np.vstack([[P[0] + d0 * r[0] * a for a in k], P, [P[-1] + d1 * r[-1] * a for a in k[::-1]]]); rr = np.concatenate([np.maximum(c * r[0], .0006), r, np.maximum(c[::-1] * r[-1], .0006)]); return tube(PP, rr, seg, up=(.31, .52, .77))
    for s, nm in ((1, "Hand_R"), (-1, "Hand_L")):
        a = math.radians(84); o = np.array([math.sin(a), math.cos(a), 0]); t = np.array([-math.cos(a), math.sin(a), 0]); n = np.array([0, 0, 1.]); c = o * .1755
        L = lambda u, v, w: (c + o * u + n * v + t * w); g = []
        for w, k in ((-.034, .90), (-.0125, 1.0), (.0095, 1.02), (.0305, .95)):
            g.append(cap([L(.034, .020, w * .92), L(.0355 * k, -.004, w), L(.028 * k, -.0275, w), L(.004, -.0335, w), L(-.0165, -.0255, w), L(-.0235, -.0085, w + .001)], [.0120, .0118, .0108, .0102, .0098, .0088]))
        for w, r in ((-.036, .0165), (-.0135, .0185), (.0095, .0185), (.0310, .0165)): g.append(cap([L(.054, .062, w * .50 - .016), L(.046, .040, w * .80 - .006), L(.036, .016, w * .95)], [.0195, r, .0135]))
        g.append(cap([L(.040, .050, .006), L(.020, .0400, .026), L(.004, .0325, .042), L(-.0070, .0265, .0530)], [.0190, .0160, .0130, .0112])); g.append(cap([L(.066, .088, -.026), L(.056, .066, -.018)], [.0265, .0250]))
        v, f, _ = join(g); hb = mesh_obj(nm, v, f, ['Leather', 'Accent'], C); fixnormals(hb)
        m = hb.modifiers.new("r", 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = .0026; m.use_smooth_shade = True
        m = hb.modifiers.new("s", 'SMOOTH'); m.factor = .5; m.iterations = 7; m = hb.modifiers.new("d", 'DECIMATE'); m.ratio = .16
        dg = scene().view_layers[0].depsgraph; dg.update(); me = bpy.data.meshes.new_from_object(hb.evaluated_get(dg)); hb.modifiers.clear(); old = hb.data; hb.data = me; bpy.data.meshes.remove(old); me.name = nm
        if len(me.materials) < 2:
            me.materials.clear(); me.materials.append(mat('Leather')); me.materials.append(mat('Accent'))
        for p in me.polygons:                       # coloured panel on the back of the hand
            q = np.array(p.center) - c; u, vv, w = q @ o, q @ n, q @ t; k = (np.array(p.normal) @ (o * .75 + n * .65)); p.material_index = 1 if k > .55 and .010 < vv < .046 and -.036 < w < .026 else 0; p.use_smooth = True
        # wrist cuff + sleeve start
        if s < 0:
            for vt in me.vertices: vt.co.x *= -1
            me.flip_normals()
        hb.matrix_world = ob("SteeringWheel").matrix_world.copy()
    # forearm: origin at the wrist, +Y runs to the elbow (the game aims it every frame)
    sl = [(-.012, .0300), (.000, .0325), (.018, .0330), (.022, .0365), (.060, .0385), (.120, .0430), (.200, .0480), (.300, .0520)]; v, f = lathe([(y, r) for y, r in sl], 22, np.zeros(3), (0, 1, 0), (1, 0, 0)); fm = [1 if i % 7 in (3,) else 0 for i in range(len(f))]
    o = fixnormals(mesh_obj("Forearm", v, f, ['Satin', 'Accent'], C, face_mat=fm), 40); o.location = (XG + .10, .02, .72)
