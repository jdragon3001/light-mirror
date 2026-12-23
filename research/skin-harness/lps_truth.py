# Blender: known head, known lamp, each light path rendered alone. blender -b -P lps_truth.py -- <outdir>
import bpy, sys, math, json, os
from mathutils import Vector
OUT=sys.argv[sys.argv.index('--')+1]; os.makedirs(OUT,exist_ok=True)
D=os.path.abspath(os.path.join(os.path.dirname(__file__),'../../data/lps'))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=D+'/LeePerrySmith.glb')
o=[x for x in bpy.data.objects if x.type=='MESH'][0]
bpy.context.view_layer.objects.active=o; o.select_set(True)
bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
# glTF is y-up; the importer turned it z-up. Turn back so world == camera space
o.rotation_mode='XYZ'
M=__import__('mathutils').Matrix.Rotation(-math.pi/2,4,'X'); o.data.transform(M@o.matrix_world); o.matrix_world.identity()
vs=[v.co for v in o.data.vertices]
lo=Vector([min(v[i] for v in vs) for i in range(3)]); hi=Vector([max(v[i] for v in vs) for i in range(3)])
print('BBOX',lo,hi)
s=0.30/(hi.y-lo.y); c=(lo+hi)/2
for v in o.data.vertices: v.co=(v.co-c)*s+Vector((0,0,-0.62))
o.data.update()
for p in o.data.polygons: p.use_smooth=True
# The maps are drawn with v up, but the importer turned the model's v over: without this the lips land on the chin
for uv in o.data.uv_layers:
    for q in uv.data: q.uv.y=1-q.uv.y
sc=bpy.context.scene; sc.render.engine='CYCLES'
pr=bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type='METAL'; pr.get_devices()
for d in pr.devices: d.use=d.type=='METAL'
sc.cycles.device='GPU'; sc.cycles.use_denoising=False; sc.cycles.samples=384; sc.cycles.max_bounces=4
sc.render.resolution_x=sc.render.resolution_y=1000; sc.render.film_transparent=True; sc.view_settings.view_transform='Raw'
cam=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',cam); sc.collection.objects.link(co); sc.camera=co
cam.angle=math.radians(32); cam.clip_start=.01
w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True
for n in w.node_tree.nodes:
    if n.type=='BACKGROUND': n.inputs[0].default_value=(0,0,0,1)
lampd=bpy.data.lights.new('l','POINT'); lamp=bpy.data.objects.new('l',lampd); sc.collection.objects.link(lamp)
lampd.shadow_soft_size=0.05; I=0.4; lampd.energy=I*4*math.pi
if hasattr(lampd,'use_soft_falloff'): lampd.use_soft_falloff=False
vl=sc.view_layers[0]; vl.use_pass_position=True; vl.use_pass_normal=True; vl.use_pass_z=True
if hasattr(sc.render.image_settings,'media_type'): sc.render.image_settings.media_type='MULTI_LAYER_IMAGE'
sc.render.image_settings.file_format='OPEN_EXR_MULTILAYER'; sc.render.image_settings.color_depth='32'
def mat(kind,bump):
    m=bpy.data.materials.new(kind); m.use_nodes=True; t=m.node_tree; t.nodes.clear()
    out=t.nodes.new('ShaderNodeOutputMaterial')
    def img(f,cs):
        n=t.nodes.new('ShaderNodeTexImage'); n.image=bpy.data.images.load(D+'/'+f,check_existing=True); n.image.colorspace_settings.name=cs; return n
    nm=None
    if bump:
        i=img('Infinite-Level_02_Tangent_SmoothUV.jpg','Non-Color'); nm=t.nodes.new('ShaderNodeNormalMap'); t.links.new(i.outputs[0],nm.inputs['Color'])
    if kind=='albedo':
        b=t.nodes.new('ShaderNodeEmission'); t.links.new(img('Map-COL.jpg','sRGB').outputs[0],b.inputs[0])
    elif kind=='white':
        b=t.nodes.new('ShaderNodeBsdfDiffuse'); b.inputs[0].default_value=(1,1,1,1)
    else:
        b=t.nodes.new('ShaderNodeBsdfPrincipled'); b.inputs['IOR'].default_value=1.4
        b.inputs['Roughness'].default_value=.52
        if kind=='spec': b.inputs['Base Color'].default_value=(0,0,0,1)
        if kind in('sss','skin'):
            b.subsurface_method='RANDOM_WALK'; b.inputs['Subsurface Weight'].default_value=1
            b.inputs['Subsurface Radius'].default_value=(3.67,1.37,.68); b.inputs['Subsurface Scale'].default_value=0.001
            b.inputs['Base Color'].default_value=(.5,.5,.5,1)
            if kind=='sss': b.inputs['Specular IOR Level'].default_value=0
            if kind=='skin': t.links.new(img('Map-COL.jpg','sRGB').outputs[0],b.inputs['Base Color'])
    if nm and 'Normal' in b.inputs: t.links.new(nm.outputs[0],b.inputs['Normal'])
    t.links.new(b.outputs[0],out.inputs[0]); return m
def save(name):
    import OpenImageIO as oiio, numpy as np
    # Blender 5 writes one EXR part per pass: read them all and stack the channels
    inp=oiio.ImageInput.open(f'{OUT}/{name}.exr'); A=[]; ch=[]; i=0
    while inp.seek_subimage(i,0):
        sp=inp.spec(); pre=sp.getattribute('name') or ''; A.append(np.asarray(inp.read_image(i,0,0,sp.nchannels,oiio.FLOAT)).reshape(sp.height,sp.width,-1)); ch+=[pre+'.'+c for c in sp.channelnames]; i+=1
    inp.close(); a=np.concatenate(A,-1); print(name,a.shape,ch)
    def pick(tag,k): return a[...,[next(i for i,c in enumerate(ch) if tag in c and c.endswith(x)) for x in k]]
    pick('Combined',['.R','.G','.B']).astype('f4').tofile(f'{OUT}/{name}.f32')
    if name.startswith('geo'):
        pick('Position',['.X','.Y','.Z']).astype('f4').tofile(f'{OUT}/{name}_pos.f32'); pick('Normal',['.X','.Y','.Z']).astype('f4').tofile(f'{OUT}/{name}_nor.f32')
        pick('Combined',['.A']).astype('f4').tofile(f'{OUT}/{name}_a.f32')
    os.remove(f'{OUT}/{name}.exr')
def go(name,m,spp):
    o.data.materials.clear(); o.data.materials.append(m); sc.cycles.samples=spp
    sc.render.filepath=f'{OUT}/{name}.exr'; bpy.ops.render.render(write_still=True); save(name)
L={'side':(-.35,.08,-.42),'front':(.15,.18,-.25),'below':(.05,-.3,-.35),'back':(.22,.1,-.85)}
go('geo',mat('albedo',False),32); go('geobump',mat('white',True),32)
# the same head in plain room light: a dim room, a big window on the left, a warm ceiling lamp
for n in w.node_tree.nodes:
    if n.type=='BACKGROUND': n.inputs[0].default_value=(.22,.21,.2,1)
lampd.energy=0; amb=[]
for loc,size,power,col in (((-1.1,.25,.1),.8,9,(.85,.95,1)),((.4,1.3,-.5),.5,4,(1,.82,.62))):
    a=bpy.data.lights.new('a','AREA'); a.size=size; a.energy=power; a.color=col; q=bpy.data.objects.new('a',a); sc.collection.objects.link(q); amb.append(q)
    q.location=loc; q.rotation_euler=(Vector((0,0,-.62))-Vector(loc)).to_track_quat('-Z','Y').to_euler()
go('amb_skin',mat('skin',True),384); go('amb_white',mat('white',False),128)
# lamps alone again
for q in amb: bpy.data.objects.remove(q)
for n in w.node_tree.nodes:
    if n.type=='BACKGROUND': n.inputs[0].default_value=(0,0,0,1)
lampd.energy=I*4*math.pi
ms={k:mat(k,True) for k in('white','spec','sss','skin')}
for ln,p in L.items():
    lamp.location=p
    for k in ms: go(f'{ln}_{k}',ms[k],256 if k in('sss','skin') else 96)
json.dump({'lights':L,'radius':.05,'I':I,'fov':32,'size':1000},open(OUT+'/meta.json','w'))
