import bpy, sys, glob, os
from mathutils import Vector
for p in sys.argv[sys.argv.index('--')+1:]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    (bpy.ops.wm.obj_import if p.endswith('.obj') else bpy.ops.import_scene.gltf)(filepath=p)
    bpy.context.view_layer.update()
    lo=Vector((9e9,)*3); hi=-lo
    for o in bpy.data.objects:
        if o.type!='MESH': continue
        cs=[o.matrix_world@Vector(c) for c in o.bound_box]
        for c in cs:
            lo=Vector(map(min,lo,c)); hi=Vector(map(max,hi,c))
        if len(bpy.data.objects)<30: print('   ',o.name,len(o.data.vertices),[m.name for m in o.data.materials if m], [round(x,3) for x in cs[0]],[round(x,3) for x in cs[6]])
    print('ASSET',os.path.basename(p),[round(x,3) for x in lo],[round(x,3) for x in hi])
