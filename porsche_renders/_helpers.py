
import bpy, mathutils, os
OUT=r"C:\Users\hp\Desktop\porsche_renders"
def shot(name,loc,tgt,lens=35,res=(960,540),samples=24,dof=None,fstop=2.8,roll=0):
    sc=bpy.context.scene; cam=bpy.data.objects["Cine_Cam"]; sc.camera=cam
    cam.location=loc
    d=mathutils.Vector(tgt)-mathutils.Vector(loc)
    q=d.to_track_quat('-Z','Y'); e=q.to_euler(); e.rotate_axis('Z',roll) if False else None
    cam.rotation_euler=q.to_euler()
    if roll:
        m=cam.rotation_euler.to_matrix()@mathutils.Matrix.Rotation(roll,3,'Z'); cam.rotation_euler=m.to_euler()
    cam.data.lens=lens; cam.data.clip_start=0.02; cam.data.clip_end=200
    if dof:
        cam.data.dof.use_dof=True; cam.data.dof.focus_distance=(mathutils.Vector(dof)-mathutils.Vector(loc)).length; cam.data.dof.aperture_fstop=fstop
    else: cam.data.dof.use_dof=False
    sc.render.resolution_x,sc.render.resolution_y=res; sc.render.resolution_percentage=100
    try: sc.eevee.taa_render_samples=samples
    except: pass
    p=os.path.join(OUT,name+".png"); sc.render.filepath=p; sc.render.image_settings.file_format='PNG'
    bpy.ops.render.render(write_still=True)
    return p
def show(p):
    n=os.path.basename(p); o=bpy.data.images.get(n)
    if o: bpy.data.images.remove(o)
    img=bpy.data.images.load(p)
    for a in bpy.context.window.screen.areas:
        if a.type=='VIEW_3D' and not any(x.type=='IMAGE_EDITOR' for x in bpy.context.window.screen.areas):
            a.ui_type='IMAGE_EDITOR'
    for a in bpy.context.window.screen.areas:
        if a.type=='IMAGE_EDITOR':
            a.spaces.active.image=img
            with bpy.context.temp_override(area=a,region=[r for r in a.regions if r.type=='WINDOW'][0]):
                bpy.ops.image.view_all(fit_view=True)
