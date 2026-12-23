"""LODs, baked ambient occlusion and GLB export."""
import importlib, os, time
import carlib, build_body, build_parts, build_wheel, build_interior
from carlib import *
OUT = r"D:\Portfolio\RADNOM\Projects\RACING GAME\art\export"
GLASS = ("Glass", "HeadLens", "TailLens")

def objs(*colls): return [o for c in colls for o in bpy.data.collections[c].objects if o.type == 'MESH']

def decimate(o, ratio):
    m = o.modifiers.new("d", 'DECIMATE'); m.ratio = ratio; dg = scene().view_layers[0].depsgraph; dg.update()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); o.modifiers.clear(); old = o.data; o.data = me
    if old.users == 0: bpy.data.meshes.remove(old)
    o.data.set_sharp_from_angle(angle=math.radians(45)); return o

def lod1():
    """lighter car for opponents: same surfaces sampled coarser, no gaps, simplified cabin and wheels"""
    for c in ("RC1_Body", "RC1_Parts", "RC1_Wheel", "RC1_Interior"): wipe(c)
    keep = (carlib.PFX, build_body.C, build_parts.C, build_wheel.C)
    try:
        carlib.PFX = "RC1_"; build_body.C, build_parts.C, build_wheel.C = "RC1_Body", "RC1_Parts", "RC1_Wheel"
        q = build_body.build(4, 3, lod=1); build_parts.build(q); pl = build_wheel.place; build_wheel.place = lambda: None
        try: build_wheel.build(seg=30, detail=False)
        finally: build_wheel.place = pl
    finally: carlib.PFX, build_body.C, build_parts.C, build_wheel.C = keep
    drop = ("HandleGap", "ReverseLight", "TowHook", "Badge", "Wiper_L", "Wiper_R", "MirrorBezel", "HeadBarrel", "ExhaustIn", "LouvreBay", "Vent_Rear")
    for c in ("RC1_Body", "RC1_Parts"):
        for o in list(bpy.data.collections[c].objects):
            if o.name[4:].split(".")[0] in drop: bpy.data.objects.remove(o, do_unlink=True)
    c = coll("RC1_Interior")
    for n, r in (("Dash", .35), ("Seat_Driver", .28), ("Seat_Pass", .28), ("SteeringWheel", .18), ("RollCage", .30), ("Driver", .45), ("DriverArms", .5), ("DoorCards", .3), ("Floor_In", 1), ("BinnacleHood", .3)):
        s = ob(n); d = bpy.data.objects.new("RC1_" + n, s.data.copy()); d.matrix_world = s.matrix_world.copy(); c.objects.link(d)
        if r < 1: decimate(d, r)
    for c_, table in (("RC1_Parts", dict(ArchLips=.45, WheelWells=.5, Mirrors=.30, MirrorArms=.4, Ducktail=.5, HeadDRL=.35, HeadBowl=.4, HeadProjector=.4, Exhaust=.35, Handles=.4, Splitter=.6, Skirts=.6, BrakeStrips=1, Slats=.7)), ("RC1_Wheel", dict(Wheel_Rim=.55, Wheel_Disc=.35, Wheel_Hat=.35, Wheel_Nut=.5, Caliper_F=.5, Caliper_R=.5)), ("RC1_Body", dict(InnerShell=.5, HeadLens=.6))):
        for n, r in table.items():
            o = bpy.data.objects.get("RC1_" + n)
            if o and r < 1: decimate(o, r)

def lod2():
    """far silhouette: everything but the cabin, collapsed hard"""
    wipe("RC2"); c = coll("RC2"); dg = scene().view_layers[0].depsgraph
    for src in [o for o in objs("RC1_Body", "RC1_Parts") if o.name[4:] not in ("InnerShell", "Slats", "HeadBowl", "Handles", "MirrorArms", "MirrorGlass", "Floor", "WheelWells", "HeadLens", "TailLens")] :
        n = src.name[4:]; r = {"Body": .22, "Ducktail": .3, "ArchLips": .25}.get(n, .4); d = bpy.data.objects.new("RC2_" + n, src.data.copy()); c.objects.link(d)
        if len(d.data.polygons) > 40: decimate(d, r)

def bake_ao(group, hidden=(), samples=24, dist=1.2):
    """Cycles AO -> per-vertex colour 'AO'. Glass never occludes."""
    sc = scene(); win = bpy.context.window; win.scene = sc; vl = sc.view_layers[0]; eng = sc.render.engine; state = {}
    sc.render.engine = 'CYCLES'; sc.cycles.samples = samples; sc.cycles.device = 'CPU'; sc.world = sc.world or bpy.data.worlds.new("RC_World"); sc.world.light_settings.distance = dist
    names = set(o.name for o in group) | set(hidden)
    for o in sc.objects:
        state[o] = (o.hide_render, o.hide_viewport); vis = o in group or o.name in hidden
        gl = any(g in o.name for g in GLASS); o.hide_viewport = not vis; o.hide_render = not vis
    try:
        for o in vl.objects: o.select_set(False)
        todo = []
        for o in group:
            me = o.data; a = me.color_attributes.get("AO") or me.color_attributes.new("AO", 'BYTE_COLOR', 'POINT'); me.color_attributes.active_color = a; me.color_attributes.render_color_index = list(me.color_attributes).index(a)
            if any(g in o.name for g in GLASS):
                a.data.foreach_set("color", np.ones(len(a.data) * 4, np.float32)); o.hide_render = True; o.hide_viewport = True
            else: todo.append(o)
        vl.update()
        for o in todo: o.select_set(True)
        vl.objects.active = todo[0]
        bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
    finally:
        for o, (a, b) in state.items(): o.hide_render, o.hide_viewport = a, b
        sc.render.engine = eng

def export(name, group):
    os.makedirs(OUT, exist_ok=True); sc = scene(); bpy.context.window.scene = sc; vl = sc.view_layers[0]
    st = {o: o.hide_viewport for o in group}
    for o in vl.objects: o.select_set(False)
    for o in group: o.hide_viewport = False
    vl.update()
    for o in group: o.select_set(True)
    vl.objects.active = group[0]; p = os.path.join(OUT, name + ".glb"); props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    kw = dict(filepath=p, export_format='GLB', use_selection=True, use_active_scene=True, export_apply=True, export_yup=True, export_animations=False, export_skins=False, export_morph=False, export_texcoords=True, export_normals=True, export_materials='EXPORT', export_cameras=False, export_lights=False)
    if 'export_vertex_color' in props: kw['export_vertex_color'] = 'ACTIVE'
    if 'export_active_vertex_color_when_no_material' in props: kw['export_active_vertex_color_when_no_material'] = True
    bpy.ops.export_scene.gltf(**kw)
    for o, h in st.items(): o.hide_viewport = h
    return p, os.path.getsize(p)
