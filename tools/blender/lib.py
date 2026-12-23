"""Shared Blender (5.x) scene code for the truth renders. World: metres, Z up, camera at the origin of x/y looking +Y.
Camera space (docs/ARCHITECTURE.md): x right, y up, z towards the viewer = inverse camera matrix (Blender's own camera axes)."""
import bpy, math, os, json, sys, random
import numpy as np
from mathutils import Vector, Matrix, Euler
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(ROOT, 'data', 'src'); PH = os.path.join(SRC, 'polyhaven')
W, H, FOVY = 1280, 720, 42.0
PARTS = {'skin': 1, 'hair': 2, 'eye': 3, 'lips': 4, 'cloth': 5, 'glasses': 6, 'mouth': 7, 'hand': 8}
LAMP_R = 0.04

# ---------- nodes
def new_mat(name):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); return m, nt, out
def N(nt, kind, **kw):
    n = nt.nodes.new('ShaderNode' + kind)
    for k, v in kw.items():
        if hasattr(n, k): setattr(n, k, v)
        else: n.inputs[k.replace('_', ' ')].default_value = v
    return n
def img(path, colour=True):
    """One datablock per file AND colour space: sharing one made a skin map used as relief turn its own colour pale."""
    cs = ('Linear Rec.709' if path.endswith('.exr') else 'sRGB') if colour else 'Non-Color'; key = path + '|' + cs
    for i in bpy.data.images:
        if i.get('key') == key: return i
    i = bpy.data.images.load(path, check_existing=False); i['key'] = key; i.colorspace_settings.name = cs; return i
def tex(nt, path, colour=True, vec=None, box=False):
    t = N(nt, 'TexImage'); t.image = img(path, colour)
    if box: t.projection = 'BOX'; t.projection_blend = 0.25
    if vec: nt.links.new(vec, t.inputs['Vector'])
    return t
def math_(nt, op, a, b=0.0):
    n = N(nt, 'Math', operation=op)
    for i, v in enumerate((a, b)):
        if hasattr(v, 'links') or hasattr(v, 'is_output'): nt.links.new(v, n.inputs[i])
        else: n.inputs[i].default_value = v
    return n.outputs[0]
def mix(nt, fac, a, b, blend='MIX'):
    n = N(nt, 'Mix', data_type='RGBA', blend_type=blend)
    for s, v in ((n.inputs[0], fac), (n.inputs[6], a), (n.inputs[7], b)):
        if hasattr(v, 'is_output'): nt.links.new(v, s)
        else: s.default_value = v if not isinstance(v, tuple) or len(v) == 4 else (*v, 1)
    return n.outputs[2]

def tag_aovs(mat, part=None, albedo=None, mask=None, part2=None, lens=False):
    """Write truth AOVs on a material: part coverage, albedo, smooth (un-bumped) world normal.
    mask/part2: where mask=1 the surface belongs to part2 instead of part."""
    nt = mat.node_tree
    def aov(name, val=None, col=None):
        n = nt.nodes.new('ShaderNodeOutputAOV'); n.aov_name = name
        for v, s in ((val, n.inputs['Value']), (col, n.inputs['Color'])):
            if v is None: continue
            if hasattr(v, 'is_output'): nt.links.new(v, s)
            else: s.default_value = v
    if any(n.type == 'OUTPUT_AOV' for n in nt.nodes): return
    if part:
        if mask is not None:
            aov('part_%d' % PARTS[part2], mask); aov('part_%d' % PARTS[part], math_(nt, 'SUBTRACT', 1.0, mask))
        else: aov('part_%d' % PARTS[part], 1.0)
    if lens: aov('lens', 1.0)
    g = nt.nodes.new('ShaderNodeNewGeometry'); aov('nsmooth', col=g.outputs['Normal'])
    if albedo is None:
        p = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if p: s = p.inputs['Base Color']; albedo = s.links[0].from_socket if s.is_linked else tuple(s.default_value)
    if albedo is not None: aov('albedo', col=albedo)

def fabric(name, texset, scale=6.0, tint=None, sheen=0.3, rough=None, bump=0.9, sat=1.0, part='cloth'):
    m, nt, out = new_mat(name); d = os.path.join(PH, texset)
    f = lambda k: next((os.path.join(d, x) for x in sorted(os.listdir(d)) if x.startswith(k)), None)
    co = N(nt, 'TexCoord'); mp = N(nt, 'Mapping'); mp.inputs['Scale'].default_value = (scale,) * 3
    nt.links.new(co.outputs['Object'], mp.inputs[0]); v = mp.outputs[0]
    col = tex(nt, f('diff'), True, v, True).outputs[0]
    if tint is not None:
        bw = N(nt, 'RGBToBW'); nt.links.new(col, bw.inputs[0])
        mean = MEAN(f('diff')); k = N(nt, 'Vector' + 'Math', operation='SCALE'); k.inputs[0].default_value = tint
        nt.links.new(math_(nt, 'DIVIDE', bw.outputs[0], mean), k.inputs['Scale']); col = k.outputs[0]
    p = N(nt, 'BsdfPrincipled'); nt.links.new(col, p.inputs['Base Color'])
    if f('rough'): nt.links.new(tex(nt, f('rough'), False, v, True).outputs[0], p.inputs['Roughness'])
    if rough is not None:
        for l in list(p.inputs['Roughness'].links): nt.links.remove(l)
        p.inputs['Roughness'].default_value = rough
    p.inputs['Sheen Weight'].default_value = sheen; p.inputs['Sheen Roughness'].default_value = 0.5; p.inputs['Specular IOR Level'].default_value = 0.3
    if f('disp') and bump:
        b = N(nt, 'Bump'); b.inputs['Strength'].default_value = bump; b.inputs['Distance'].default_value = 0.004
        nt.links.new(tex(nt, f('disp'), False, v, True).outputs[0], b.inputs['Height']); nt.links.new(b.outputs[0], p.inputs['Normal'])
    nt.links.new(p.outputs[0], out.inputs[0]); tag_aovs(m, part, col); return m

def MEAN(path):
    im = img(path, True); s = im.copy(); s.scale(64, 64); a = np.empty(64 * 64 * 4, np.float32); s.pixels.foreach_get(a); bpy.data.images.remove(s)
    a = a.reshape(-1, 4)[:, :3]; a = np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)
    return float((a @ [.2126, .7152, .0722]).mean())

def plain(name, color, rough=0.5, metal=0.0, spec=0.5, emit=None):
    m, nt, out = new_mat(name); p = N(nt, 'BsdfPrincipled')
    p.inputs['Base Color'].default_value = (*color, 1); p.inputs['Roughness'].default_value = rough; p.inputs['Metallic'].default_value = metal; p.inputs['Specular IOR Level'].default_value = spec
    if emit: p.inputs['Emission Color'].default_value = (*emit[0], 1); p.inputs['Emission Strength'].default_value = emit[1]
    nt.links.new(p.outputs[0], out.inputs[0]); tag_aovs(m); return m

SKIN_GROUPS = 0
def skin(name, color, *, part='skin', scale=1.0, sss=0.9, radius=(1.0, .30, .16), rough=(0.52, 0.30), lobe=0.22, spec=0.5, bump_img=None,
         bump_mm=0.5, pores=1.0, uv=None, tint=(1, 1, 1), gamma=1.0, lips=None, spec_img=None, melanin=0.0):
    """Two specular lobes (broad sheen + tighter oil), random-walk SSS (skin), scan bump + procedural pores.
    color: image path or RGB. lips: greyscale mask path (UV) -> part 4 and glossier."""
    m, nt, out = new_mat(name); u = N(nt, 'UVMap') if uv is None else N(nt, 'UVMap', uv_map=uv); uvo = u.outputs[0]
    if isinstance(color, str): c = tex(nt, color, True, uvo).outputs[0]
    else: r = N(nt, 'RGB'); r.outputs[0].default_value = (*color, 1); c = r.outputs[0]
    if gamma != 1.0:
        g = N(nt, 'Gamma'); nt.links.new(c, g.inputs[0]); g.inputs[1].default_value = gamma; c = g.outputs[0]
    if tuple(tint) != (1, 1, 1): c = mix(nt, 1.0, c, tuple(tint), 'MULTIPLY')
    co = N(nt, 'TexCoord').outputs['Object']
    # slow blood/oil variation so lamp light does not sit on a perfectly even surface
    big = N(nt, 'TexNoise'); big.inputs['Scale'].default_value = 28; big.inputs['Detail'].default_value = 4; nt.links.new(co, big.inputs['Vector'])
    pores_n = N(nt, 'TexVoronoi', feature='SMOOTH_F1'); pores_n.inputs['Scale'].default_value = 900; nt.links.new(co, pores_n.inputs['Vector'])
    fine = N(nt, 'TexNoise'); fine.inputs['Scale'].default_value = 420; fine.inputs['Detail'].default_value = 6; fine.inputs['Roughness'].default_value = .62; nt.links.new(co, fine.inputs['Vector'])
    h = math_(nt, 'ADD', math_(nt, 'MULTIPLY', pores_n.outputs[0], .5 * pores), math_(nt, 'MULTIPLY', fine.outputs[0], 1.0 * pores))
    b = N(nt, 'Bump'); b.inputs['Strength'].default_value = 1.0; b.inputs['Distance'].default_value = 0.00012; nt.links.new(h, b.inputs['Height'])
    if bump_img:
        b2 = N(nt, 'Bump'); b2.inputs['Strength'].default_value = 1.0; b2.inputs['Distance'].default_value = bump_mm / 1000
        nt.links.new(tex(nt, bump_img, False, uvo).outputs[0], b2.inputs['Height']); nt.links.new(b2.outputs[0], b.inputs['Normal'])
    lipm = tex(nt, lips, False, uvo).outputs[0] if lips else None
    sh = []
    for i, r0 in enumerate(rough):
        p = N(nt, 'BsdfPrincipled', subsurface_method='RANDOM_WALK_SKIN'); nt.links.new(c, p.inputs['Base Color'])
        p.inputs['Subsurface Weight'].default_value = sss; p.inputs['Subsurface Radius'].default_value = radius; p.inputs['Subsurface Scale'].default_value = 0.0032 * scale
        p.inputs['IOR'].default_value = 1.4; p.inputs['Specular IOR Level'].default_value = spec
        r = math_(nt, 'ADD', r0 - .07, math_(nt, 'MULTIPLY', big.outputs[0], .14))
        if spec_img: r = math_(nt, 'SUBTRACT', r, math_(nt, 'MULTIPLY', tex(nt, spec_img, False, uvo).outputs[0], .15))
        if lipm: r = math_(nt, 'SUBTRACT', r, math_(nt, 'MULTIPLY', lipm, .12))
        nt.links.new(r, p.inputs['Roughness']); nt.links.new(b.outputs[0], p.inputs['Normal']); sh.append(p)
    ms = N(nt, 'MixShader'); ms.inputs[0].default_value = lobe
    nt.links.new(sh[0].outputs[0], ms.inputs[1]); nt.links.new(sh[1].outputs[0], ms.inputs[2]); nt.links.new(ms.outputs[0], out.inputs[0])
    tag_aovs(m, part, c, mask=lipm, part2='lips' if lips else None); return m

def hair_mat(name, melanin=.8, red=.3, rough=.3, tint=(1, 1, 1), part='hair'):
    m, nt, out = new_mat(name); p = nt.nodes.new('ShaderNodeBsdfHairPrincipled'); p.model = 'CHIANG'; p.parametrization = 'MELANIN'
    for k, v in (('Melanin', melanin), ('Melanin Redness', red), ('Roughness', rough), ('Radial Roughness', rough + .15), ('Coat', 0.0), ('Random Color', .25), ('Random Roughness', .2)):
        if k in p.inputs: p.inputs[k].default_value = v
    # visible colour of a melanin fibre (Chiang 2016 absorption, single fibre), used only for the albedo truth map
    q = -math.log(max(1 - melanin, 1e-4)); eu, ph = q * (1 - red), q * red
    sig = [eu * a + ph * b_ for a, b_ in zip((.506, .841, 1.653), (.343, .733, 1.924))]; bn = rough + .15
    k = 5.969 - .215 * bn + 2.532 * bn ** 2 - 10.73 * bn ** 3 + 5.574 * bn ** 4 + .245 * bn ** 5
    alb = tuple(math.exp(-math.sqrt(s) * k) for s in sig) + (1,)
    nt.links.new(p.outputs[0], out.inputs[0]); tag_aovs(m, part, alb); return m

# ---------- geometry
def link(o): bpy.context.scene.collection.objects.link(o); return o
def box(name, lo, hi, mat):
    lo, hi = Vector(lo), Vector(hi)
    v = [(x, y, z) for z in (lo.z, hi.z) for y in (lo.y, hi.y) for x in (lo.x, hi.x)]
    f = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
    me = bpy.data.meshes.new(name); me.from_pydata(v, [], f); me.materials.append(mat); me.update(); return link(bpy.data.objects.new(name, me))
def plane(name, c, u, v, mat):
    c, u, v = Vector(c), Vector(u), Vector(v); me = bpy.data.meshes.new(name)
    me.from_pydata([c - u - v, c + u - v, c + u + v, c - u + v], [], [(0, 1, 2, 3)]); me.materials.append(mat); me.update()
    uvl = me.uv_layers.new(); [setattr(uvl.data[i], 'uv', p) for i, p in enumerate(((0, 0), (1, 0), (1, 1), (0, 1)))]
    return link(bpy.data.objects.new(name, me))
def ph_model(name, loc, rotz=0.0, scale=1.0, only=None, drop=()):
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=os.path.join(PH, name, name + '.gltf')); new = [o for o in bpy.data.objects if o not in before]
    root = link(bpy.data.objects.new(name + '_root', None))
    for o in new:
        if (only and not any(k in o.name for k in only)) or any(k in o.name for k in drop): bpy.data.objects.remove(o); continue
        if o.parent is None: o.parent = root
        for m in (o.data.materials if o.type == 'MESH' else ()): m and tag_aovs(m)
    root.location = loc; root.rotation_euler = (0, 0, rotz); root.scale = (scale,) * 3; return root
def subdiv(o, n=1):
    m = o.modifiers.new('sub', 'SUBSURF'); m.levels = n; m.render_levels = n; m.subdivision_type = 'CATMULL_CLARK'
    for p in o.data.polygons: p.use_smooth = True
def strands(name, pts, radius, mat, tip=.35):
    """pts: (n strands, k points, 3) float array in world space -> render curves."""
    n, k, _ = pts.shape; cu = bpy.data.hair_curves.new(name); cu.add_curves([k] * n)
    cu.points.foreach_set('position', pts.astype(np.float32).ravel()) if hasattr(cu.points[0], 'position') else cu.attributes['position'].data.foreach_set('vector', pts.astype(np.float32).ravel())
    t = np.linspace(0, 1, k); r = radius * (1 - (1 - tip) * t ** 3); r = np.tile(r, (n, 1)) * np.random.default_rng(1).uniform(.75, 1.2, (n, 1))
    a = cu.attributes.get('radius') or cu.attributes.new('radius', 'FLOAT', 'POINT'); a.data.foreach_set('value', r.astype(np.float32).ravel())
    cu.materials.append(mat); return link(bpy.data.objects.new(name, cu))

# ---------- scene
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene
    s.render.engine = 'CYCLES'; pr = bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type = 'METAL'; pr.get_devices()
    for d in pr.devices: d.use = d.type == 'METAL'
    s.cycles.device = 'GPU'; s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = W, H, 100
    s.render.use_persistent_data = True; s.cycles.use_auto_tile = False
    s.cycles.max_bounces = 10; s.cycles.diffuse_bounces = 5; s.cycles.glossy_bounces = 5; s.cycles.transmission_bounces = 8; s.cycles.transparent_max_bounces = 24
    s.cycles.caustics_reflective = False; s.cycles.caustics_refractive = False; s.cycles.sample_clamp_indirect = 8.0; s.cycles.blur_glossy = .5
    s.cycles.use_light_tree = True; s.cycles.pixel_filter_type = 'BLACKMAN_HARRIS'; s.cycles.filter_width = 1.5
    s.cycles_curves.shape = 'RIBBONS'; s.cycles_curves.subdivisions = 3
    w = bpy.data.worlds.new('w'); s.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[1].default_value = 0.0
    return s

def camera(z=1.04, pitch=3.0, fovy=FOVY):
    c = bpy.data.cameras.new('cam'); c.sensor_fit = 'VERTICAL'; c.angle = math.radians(fovy); c.clip_start = .02; c.clip_end = 30
    o = link(bpy.data.objects.new('cam', c)); o.location = (0, 0, z); o.rotation_euler = (math.radians(90 + pitch), 0, 0); bpy.context.scene.camera = o; bpy.context.view_layer.update(); return o
def to_cam(p): return [round(float(x), 6) for x in bpy.context.scene.camera.matrix_world.inverted() @ Vector(p)]
def to_cam_dir(d): return [round(float(x), 6) for x in bpy.context.scene.camera.matrix_world.inverted().to_3x3() @ Vector(d)]

ROOM = dict(x0=-1.9, x1=2.1, y0=-.75, y1=2.25, z1=2.55, desk_z=.74, desk_y=(-.6, .52), desk_x=(-.85, .85))
def room(seed=0, wall_y=2.25, wall_tint=(.62, .60, .56), desk_y1=.52, window='left', amb=1.0, props=True):
    rng = random.Random(seed); R = dict(ROOM, y1=wall_y, desk_y=(-.6, desk_y1)); x0, x1, y0, y1, z1 = R['x0'], R['x1'], R['y0'], R['y1'], R['z1']; amb_lights = []
    wall = fabric('wall', 'painted_plaster_wall', .6, wall_tint, 0, bump=.25, part=None); floor = fabric('floor', 'laminate_floor_02', .7, None, 0, bump=.2, part=None)
    deskm = fabric('desk', 'wood_table_001', 1.1, None, 0, bump=.15, part=None); white = plain('white', (.75, .74, .72), .6)
    box('floor', (x0, y0, -.05), (x1, y1, 0), floor); box('ceiling', (x0, y0, z1), (x1, y1, z1 + .05), white); box('wall_back', (x0, y1, 0), (x1, y1 + .05, z1), wall)
    box('wall_left', (x0 - .05, y0, 0), (x0, y1, z1), wall); box('wall_right', (x1, y0, 0), (x1 + .05, y1, z1), wall); box('wall_front', (x0, y0 - .05, 0), (x1, y0, z1), wall)
    box('skirt', (x0, y1 - .015, 0), (x1, y1, .09), white)
    d = box('desk', (R['desk_x'][0], R['desk_y'][0], R['desk_z'] - .03), (R['desk_x'][1], R['desk_y'][1], R['desk_z']), deskm)
    for x in (-.78, .74): box('desk_leg', (x, -.55, 0), (x + .04, R['desk_y'][1] - .06, R['desk_z'] - .03), plain('leg', (.03, .03, .03), .4))
    # laptop under the camera, its screen is part of the ambient light
    dark = plain('laptop', (.25, .25, .26), .35, .9)
    zc = bpy.context.scene.camera.location.z
    if props:
        k = box('laptop_base', (-.155, .03, R['desk_z']), (.155, .25, R['desk_z'] + .014), dark)
    def area(name, loc, rot, sx, sy, watt, col):
        l = bpy.data.lights.new(name, 'AREA'); l.shape = 'RECTANGLE'; l.size, l.size_y = sx, sy; l.energy = watt * amb; l.color = col
        o = link(bpy.data.objects.new(name, l)); o.location = loc; o.rotation_euler = rot; o.visible_camera = False; amb_lights.append(o); return o
    s = -1 if window == 'left' else 1
    area('window', ((x0 + .02) if s < 0 else (x1 - .02), .1, 1.5), (0, math.radians(-90 if s < 0 else 90), 0), 1.25, 1.1, 26, (.78, .89, 1.0))
    area('ceiling', (.2, .6, z1 - .03), (0, 0, 0), .5, .5, 14, (1.0, .80, .58))
    area('screen', (0, -.02, zc - .11), (math.radians(90), 0, 0), .29, .18, .35, (.80, .90, 1.0))
    if props:
        ph_model('steel_frame_shelves_01', (-.95, y1 - .27, 0), 0, .1)
        zs = [0.0]; books = lambda x, z, r=0, sc=1.0: ph_model('book_encyclopedia_set_01', (x, y1 - .25, z), r, sc)
        ph_model('hanging_picture_frame_01', (.42, y1 - .002, 1.52)); ph_model('mid_century_lounge_chair', (1.35, y1 - .75, 0), math.radians(-28))
        R['shelf'] = True
    return R, amb_lights

def lamp():
    """Uniform sphere emitter. Radiant intensity 1 W/sr per channel == 4*pi W total in Cycles. See lamps.json."""
    l = bpy.data.lights.new('lamp', 'POINT'); l.energy = 4 * math.pi; l.shadow_soft_size = LAMP_R; l.color = (1, 1, 1)
    if hasattr(l, 'use_soft_falloff'): l.use_soft_falloff = False
    o = link(bpy.data.objects.new('lamp', l)); o.visible_camera = False; return o
def lamp_positions(c):
    """24 world positions around head centre c. azimuth 0 = towards the camera, + = image right; elevation + = up."""
    P = [(a, 0, .36) for a in range(0, 360, 30)] + [(a, 42, .38) for a in (0, 60, 130, 230, 300)] + [(a, -38, .36) for a in (-75, -35, 0, 35, 75)] + [(0, 88, .34), (50, 5, .20)]
    out = []
    for a, e, r in P:
        a_, e_ = math.radians(a), math.radians(e); out.append((Vector(c) + r * Vector((math.sin(a_) * math.cos(e_), -math.cos(a_) * math.cos(e_), math.sin(e_))), a, e, r))
    return out

# ---------- rendering
def still(path, spp, multilayer=False, denoise=True, adaptive=.01, depth='16'):
    s = bpy.context.scene; im = s.render.image_settings
    if hasattr(im, 'media_type'): im.media_type = 'MULTI_LAYER_IMAGE' if multilayer else 'IMAGE'
    im.file_format = 'OPEN_EXR_MULTILAYER' if multilayer else 'OPEN_EXR'; im.color_depth = depth; im.exr_codec = 'ZIP'; im.color_mode = 'RGBA' if multilayer else 'RGB'
    s.cycles.samples = spp; s.cycles.use_adaptive_sampling = adaptive > 0; s.cycles.adaptive_threshold = adaptive or .01; s.cycles.adaptive_min_samples = min(spp, 48)
    s.cycles.use_denoising = denoise; s.cycles.denoiser = 'OPENIMAGEDENOISE'; s.cycles.denoising_input_passes = 'RGB_ALBEDO_NORMAL'; s.cycles.denoising_prefilter = 'ACCURATE'; s.cycles.denoising_quality = 'HIGH'
    if hasattr(s.cycles, 'denoising_use_gpu'): s.cycles.denoising_use_gpu = True
    s.render.filepath = path; os.makedirs(os.path.dirname(path), exist_ok=True); bpy.ops.render.render(write_still=True)
def passes(on):
    s = bpy.context.scene; v = bpy.context.view_layer; v.use_pass_z = on; v.use_pass_normal = on; v.use_pass_position = on; v.use_pass_object_index = on
    if on and not len(v.aovs):
        for n, t in [('part_%d' % i, 'VALUE') for i in PARTS.values()] + [('lens', 'VALUE'), ('albedo', 'COLOR'), ('nsmooth', 'COLOR')]:
            a = v.aovs.add(); a.name = n; a.type = t
