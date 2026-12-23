"""Render one subject's truth set. BLENDER_USER_RESOURCES=out/bl/user blender -b --python tools/blender/render.py -- <subject> <what,...> [spp] [scale%] [outdir]
what: preview | truth | ambient | lamps | lamps:0,3,7 | room | clip:0-60"""
import sys, os, json, math; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *; import lib, people, time
A = sys.argv[sys.argv.index('--') + 1:]; name, what = A[0], A[1].split('+'); spp = int(A[2]) if len(A) > 2 else 64; pct = int(A[3]) if len(A) > 3 else 100
out = os.path.join(ROOT, 'data', 'truth', name) if len(A) < 5 else os.path.abspath(A[4]); os.makedirs(out + '/raw', exist_ok=True); t0 = time.time()
s = reset(); s.render.resolution_percentage = pct; ROOM_ONLY = name.startswith('room'); cam = camera(1.12, -16.0) if ROOM_ONLY else camera(); R, amb = room(desk_y1=.95 if ROOM_ONLY else .52); room_objs = set(bpy.data.objects); S = people.SUBJECTS[name]() if not ROOM_ONLY else None; L = lamp(); bpy.context.view_layer.update(); print('BUILD', round(time.time() - t0, 1), 's')
if S: S['all'] = [o for o in bpy.data.objects if o not in room_objs and o != L]; S['eye_films'] = [o for o in S['all'] if o.name.startswith('eye_film')]; S['eyeballs'] = [o for o in S['all'] if o.name.startswith('eye_in')]
def lights(a, l):
    for o in amb: o.hide_render = not a
    L.hide_render = not l
def go(f, **k): t = time.time(); still(out + '/' + f, k.pop('spp', spp), **k); print('DONE', f, round(time.time() - t, 1), 's', flush=True)
C = S['centre'] if S else Vector((0, .62, 1.12)); P = lamp_positions(C)
json.dump(dict(formula='radiance = lamp_XX.exr * rgb_intensity(W/sr); E = I * max(dot(n,l),0) / d^2; diffuse radiance = albedo/pi * E', radius=LAMP_R, intensity=[1, 1, 1], lamps=[dict(file='lamp_%02d.exr' % i, pos=to_cam(p), radius=LAMP_R, rgb=[1, 1, 1], azimuth=a_, elevation=e_, distance=r_) for i, (p, a_, e_, r_) in enumerate(P)]), open(out + '/lamps.json', 'w'), indent=1)
def layers(path):
    import OpenImageIO as oi
    i = oi.ImageInput.open(path); d = {}; m = 0
    while i.seek_subimage(m, 0):  # Blender 5.3 writes one EXR part per pass
        sp = i.spec(); n = sp.channelnames; a = np.asarray(i.read_image(m, 0, 0, len(n), 'float'), np.float32).reshape(sp.height, sp.width, -1); m += 1
        for k, c in enumerate(n): q = c.split('.'); d.setdefault(q[-2], {})[q[-1]] = a[..., k]
    i.close()
    return d
def vec(d, k): c = d[k]; return np.stack([c[x] for x in (('X', 'Y', 'Z') if 'X' in c else ('R', 'G', 'B'))], -1)
def val(d, k): return next(iter(d[k].values()))
def dump(n, a, t='<f4'): np.ascontiguousarray(a).astype(t).tofile(out + '/' + n)
if 'truth' in what:
    # point = one ray through each pixel centre (exact depth/normal/ids, no edge averaging); cover = antialiased coverage and albedo
    lights(False, False); passes(True); mb = s.cycles.max_bounces; s.cycles.max_bounces = 0; f0 = s.cycles.filter_width; films = S['films'] if S else []; body = [o for o in bpy.data.objects if S and o in S['all']]
    def pt(f, n): s.cycles.filter_width = .01 if n == 1 else f0; go('raw/' + f, spp=n, multilayer=True, denoise=False, adaptive=0, depth='32'); return layers(out + '/raw/' + f)
    Rw = np.array(cam.matrix_world.inverted().to_3x3()); cn = lambda a: (lambda q: q / np.maximum(np.linalg.norm(q, axis=-1, keepdims=True), 1e-9))(a @ Rw.T).astype(np.float32)
    for o in (S['fuzz'] + S['lenses'] + films if S else []): o.hide_render = True
    a = pt('point.exr', 1); c = pt('cover.exr', 96)
    if films:  # the wet eye surface, not the iris under it, is what mirrors the lamp
        solid = plain('film_solid', (.5, .5, .5)); tag = [(o, o.data.materials[0]) for o in S['eye_films']]
        for o, m in tag: o.data.materials[0] = solid; o.hide_render = False
        e = pt('eye.exr', 1); [o.data.materials.__setitem__(0, m) for o, m in tag]; [setattr(o, 'hide_render', True) for o, m in tag]
    cov = np.stack([val(c, 'part_%d' % i) for i in range(1, 9)], -1); alpha = np.clip(cov.sum(-1), 0, 1); part = np.where(alpha >= .5, cov.argmax(-1) + 1, 0); N_ = cn(vec(a, 'nsmooth')); Z = val(a, 'Depth').copy(); Nf = cn(vec(a, 'Normal'))
    if films: k = part == 3; N_[k] = cn(vec(e, 'nsmooth'))[k]; Z[k] = val(e, 'Depth')[k]; Nf[k] = N_[k]
    if S:
        for o in body: o.hide_render = True
        b = pt('room.exr', 1); bc = pt('room_cover.exr', 32); dump('bg_depth.f32', val(b, 'Depth')); dump('bg_normal.f32', cn(vec(b, 'nsmooth'))); dump('bg_albedo.f32', vec(bc, 'albedo'))
    else: dump('bg_depth.f32', Z); dump('bg_normal.f32', N_); dump('bg_albedo.f32', vec(c, 'albedo'))
    dump('depth.f32', Z); dump('normal.f32', N_); dump('normal_fine.f32', Nf); dump('alpha.f32', alpha); dump('parts.u8', part, 'u1'); dump('coverage.f32', cov); dump('albedo.f32', vec(c, 'albedo'))
    h, w = Z.shape; json.dump(dict(width=w, height=h, fovY=float(cam.data.angle_y), maps={k: [w, h] for k in ('depth', 'normal', 'normal_fine', 'alpha', 'parts', 'albedo', 'coverage')}, source='Blender %s Cycles, tools/blender/render.py, subject %s' % (bpy.app.version_string, name),
        camera_world=[list(r) for r in cam.matrix_world], eyes=[to_cam(o.matrix_world.translation) for o in (S['eyeballs'] if S else [])], head_centre=to_cam(C),
        planes={k: dict(point=to_cam(p), normal=to_cam_dir(n)) for k, p, n in (('desk', (0, 0, R['desk_z']), (0, 0, 1)), ('floor', (0, 0, 0), (0, 0, 1)), ('wall_back', (0, R['y1'], 0), (0, -1, 0)), ('wall_left', (R['x0'], 0, 0), (1, 0, 0)), ('wall_right', (R['x1'], 0, 0), (-1, 0, 0)), ('ceiling', (0, 0, R['z1']), (0, 0, -1)))},
        desk_corners=[to_cam((x, y, R['desk_z'])) for x in R['desk_x'] for y in R['desk_y']], units='metres, camera space +x right +y up +z to viewer'), open(out + '/meta.json', 'w'), indent=1)
    for o in (S['all'] if S else []): o.hide_render = False
    passes(False); s.cycles.max_bounces = mb; s.cycles.filter_width = f0
if 'preview' in what:
    lights(True, False); go('raw/p_ambient.exr')
    lights(False, True)
    for i in (2, 6, 17): L.location = P[i][0]; go('raw/p_%02d.exr' % i)
if 'ambient' in what: lights(True, False); go('ambient.exr'); [__import__('shutil').copy(out + '/ambient.exr', out + '/bg_ambient.exr') for _ in [0] if not S]
if 'room' in what and S:
    for o in S['all']: o.hide_render = True
    lights(True, False); go('bg_ambient.exr')
    for o in S['all']: o.hide_render = False
for w in what:
    if w.startswith('lamps'):
        ids = [int(x) for x in w[6:].split(',')] if ':' in w else range(24); lights(False, True)
        for i in ids: L.location = P[i][0]; go('lamp_%02d.exr' % i)
for w in what:
    if not w.startswith('clip'): continue
    # gentle head motion: everything above the neck turns about the neck, blended out towards the shoulders; the lamp goes round slowly
    from mathutils import Matrix
    frames = [int(x) for x in w[5:].split(',')] if ',' in w else range(*((int(x) for x in w[5:].split('-')) if ':' in w else (0, 60))); a0 = frames[0]; pivot = np.array(C) + np.array([0, .03, -.13]); T = []
    for o in S['all']:
        if o.name.startswith(('garment', 'body_cloth')) or o.type not in ('MESH', 'CURVES'): continue
        d = o.data.vertices if o.type == 'MESH' else None; n = len(d) if d else len(o.data.points); a = np.empty(n * 3, np.float32); M = np.array(o.matrix_world, np.float32)
        d.foreach_get('co', a) if d else o.data.attributes['position'].data.foreach_get('vector', a); T.append((o, a.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3], np.linalg.inv(M), M.copy()))
        if o.name.startswith('eye_'): T[-1] = (o, None, None, M.copy()); continue  # rigid: turn the object, so the iris pattern turns with it
        if o.type == 'MESH':  # pores and oil stay on the skin: patterns read the resting shape
            at_ = o.data.attributes.new('rest', 'FLOAT_VECTOR', 'POINT'); at_.data.foreach_set('vector', a)
            for m in o.data.materials:
                for t_ in ([n_ for n_ in m.node_tree.nodes if n_.type == 'TEX_COORD'] if m else []):
                    q_ = m.node_tree.nodes.new('ShaderNodeAttribute'); q_.attribute_name = 'rest'
                    for lk in list(t_.outputs['Object'].links): m.node_tree.links.new(q_.outputs['Vector'], lk.to_socket)
    J = []
    for f in frames:
        t = f / 60 * 2 * math.pi; yaw, nod, roll = math.radians(9) * math.sin(t), math.radians(4) * math.sin(2 * t + .6), math.radians(2.5) * math.sin(t + 1.1); shift = np.array([.012 * math.sin(t), 0, .003 * math.sin(2 * t)])
        TR = Matrix.Translation(Vector(pivot + shift)) @ (Matrix.Rotation(yaw, 4, 'Z') @ Matrix.Rotation(nod, 4, 'X') @ Matrix.Rotation(roll, 4, 'Y')) @ Matrix.Translation(-Vector(pivot))
        for o, P0, Mi, M in T:
            if P0 is None: o.matrix_world = TR @ Matrix([list(map(float, r)) for r in M]); continue
            z = np.clip((P0[:, 2] - pivot[2] + .03) / .09, 0, 1); k = (z * z * (3 - 2 * z))[:, None]; q = P0 - pivot
            R3 = np.array(Matrix.Rotation(yaw, 3, 'Z') @ Matrix.Rotation(nod, 3, 'X') @ Matrix.Rotation(roll, 3, 'Y')); X = P0 + k * (q @ R3.T + shift - q); X = (X @ Mi[:3, :3].T + Mi[:3, 3]).astype(np.float32).ravel()
            o.data.vertices.foreach_set('co', X) if o.type == 'MESH' else o.data.attributes['position'].data.foreach_set('vector', X); o.data.update_tag()
        la = 2 * math.pi * f / 60; lp_ = Vector(C) + Vector((.36 * math.sin(la), -.36 * math.cos(la), .10 * math.sin(la * 2))); L.location = lp_; bpy.context.view_layer.update(); s.cycles.seed = 0  # one seed: a still wall must not flicker
        J.append(dict(frame=f, pos=to_cam(lp_), radius=LAMP_R, rgb=[1, 1, 1])); json.dump(J, open(out + '/clip_lamps_%d.json' % a0, 'w'))
        lights(True, False); go('clip/ambient_%03d.exr' % f); lights(False, True); go('clip/lamp_%03d.exr' % f)
        lights(False, False); passes(True); mb = s.cycles.max_bounces; s.cycles.max_bounces = 0; f0 = s.cycles.filter_width; s.cycles.filter_width = .01; hid = S['fuzz'] + S['lenses'] + S['films']
        for o in hid: o.hide_render = True
        go('raw/clip.exr', spp=1, multilayer=True, denoise=False, adaptive=0, depth='32'); d = layers(out + '/raw/clip.exr'); Rw = np.array(cam.matrix_world.inverted().to_3x3()); nn = vec(d, 'nsmooth') @ Rw.T; nn /= np.maximum(np.linalg.norm(nn, axis=-1, keepdims=True), 1e-9); cv = np.stack([val(d, 'part_%d' % i) for i in range(1, 9)], -1)
        dump('clip/depth_%03d.f32' % f, val(d, 'Depth')); dump('clip/normal_%03d.f32' % f, nn); dump('clip/parts_%03d.u8' % f, np.where(cv.max(-1) > .5, cv.argmax(-1) + 1, 0), 'u1')
        for o in hid: o.hide_render = False
        passes(False); s.cycles.max_bounces = mb; s.cycles.filter_width = f0
print('TOTAL', round(time.time() - t0, 1))
