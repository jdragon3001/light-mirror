"""Subjects: two scans (Digital Emily 2, Lee Perry-Smith) and MakeHuman (MPFB2) people, with strand hair, eyes, clothes.
Each build returns {'eyes': world mid-eye point, 'films': [cornea/wet objects], 'lenses': [...], 'fuzz': [...]}.
The add-on lives in an isolated profile: run Blender with BLENDER_USER_RESOURCES=out/bl/user."""
import bpy, os, math, json, numpy as np, random
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
from lib import *
MH = os.path.join(SRC, 'mpfb'); CACHE = os.path.join(ROOT, 'data', 'truth', '_cache'); CL = MH + '/shirts01_cc0/x/clothes/'

# ---------- mesh helpers
def world_verts(o):
    a = np.empty(len(o.data.vertices) * 3); o.data.vertices.foreach_get('co', a); M = np.array(o.matrix_world); return a.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
def freeze(o, name=None):
    """Evaluated copy with modifiers and transform applied."""
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg); me.transform(o.matrix_world); n = link(bpy.data.objects.new(name or o.name + '_f', me)); return n
def xform(objs, M):
    for o in objs: o.data.transform(M); o.data.update()
def trim(o, keep):
    """Delete vertices where keep(world coords array) is False."""
    import bmesh
    k = keep(world_verts(o)); bm = bmesh.new(); bm.from_mesh(o.data); bm.verts.ensure_lookup_table(); bmesh.ops.delete(bm, geom=[v for v in bm.verts if not k[v.index]], context='VERTS'); bm.to_mesh(o.data); bm.free(); o.data.update()
def setmat(o, m): o.data.materials.clear(); o.data.materials.append(m)
def bvh(objs):
    V, F = [], []
    for o in objs:
        n = len(V); V += [tuple(v) for v in world_verts(o)]; F += [tuple(i + n for i in p.vertices) for p in o.data.polygons]
    return BVHTree.FromPolygons(V, F)
def surface_samples(o, n, weight=None, seed=0):
    """n random points on o: positions, smooth normals, uv. weight: per-vertex density array."""
    me = o.data; me.calc_loop_triangles(); T = np.empty(len(me.loop_triangles) * 3, int); me.loop_triangles.foreach_get('vertices', T); T = T.reshape(-1, 3)
    TL = np.empty(len(T) * 3, int); me.loop_triangles.foreach_get('loops', TL); TL = TL.reshape(-1, 3); V = world_verts(o)
    vn = np.empty(len(V) * 3); me.vertex_normals.foreach_get('vector', vn); vn = vn.reshape(-1, 3) @ np.linalg.inv(np.array(o.matrix_world)[:3, :3])
    uv = np.zeros((len(me.loops), 2))
    if me.uv_layers: a = np.empty(len(me.loops) * 2); me.uv_layers[0].data.foreach_get('uv', a); uv = a.reshape(-1, 2)
    A = np.linalg.norm(np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]]), axis=1) / 2; w = A * (weight[T].mean(1) if weight is not None else 1)
    r = np.random.default_rng(seed); t = r.choice(len(T), n, p=w / w.sum()); b = r.dirichlet((1, 1, 1), n)[:, :, None]
    N_ = (vn[T[t]] * b).sum(1); return (V[T[t]] * b).sum(1), N_ / np.linalg.norm(N_, axis=1, keepdims=True), (uv[TL[t]] * b).sum(1)
def tex_lookup(path, uv, flip=False):
    import OpenImageIO as oi
    a = oi.ImageBuf(path).get_pixels(oi.FLOAT)[..., :3]; h, w = a.shape[:2]; return a[np.clip(((1 - uv[:, 1]) * h).astype(int), 0, h - 1), np.clip((uv[:, 0] * w).astype(int), 0, w - 1)]
def push_out(pts, tree, gap=.0012, skip=1):
    """Keep strands outside the body: points nearer than gap (or inside) go to the surface + gap."""
    P = pts.reshape(-1, 3); k = pts.shape[1]
    for i in range(len(P)):
        if i % k < skip: continue
        h = tree.find_nearest(P[i], .05)
        if h[0] is None: continue
        d = (Vector(P[i]) - h[0]).dot(h[1])
        if d < gap: P[i] = h[0] + h[1] * gap
    return P.reshape(pts.shape)

# ---------- eyes
def revolve(name, prof, seg=72):
    pr = np.array(prof); a = np.linspace(0, 2 * np.pi, seg, endpoint=False); V = [(0, 0, pr[0][1])]; F = []
    for r, z in pr[1:-1]: V += [(r * math.cos(t), r * math.sin(t), z) for t in a]
    V.append((0, 0, pr[-1][1])); n = len(pr) - 2
    F += [(0, 1 + i, 1 + (i + 1) % seg) for i in range(seg)]
    for j in range(n - 1): F += [(1 + j * seg + i, 1 + (j + 1) * seg + i, 1 + (j + 1) * seg + (i + 1) % seg, 1 + j * seg + (i + 1) % seg) for i in range(seg)]
    e = len(V) - 1; F += [(1 + (n - 1) * seg + i, e, 1 + (n - 1) * seg + (i + 1) % seg) for i in range(seg)]
    me = bpy.data.meshes.new(name); me.from_pydata(V, [], F); me.update(); [setattr(p, 'use_smooth', True) for p in me.polygons]; return link(bpy.data.objects.new(name, me))
def film_mat():
    """Wet film (cornea, tears, thin lenses): Fresnel mirror over a clear layer; lets shadow rays through."""
    if 'film' in bpy.data.materials: return bpy.data.materials['film']
    m, nt, out = new_mat('film'); t = N(nt, 'BsdfTransparent'); g = N(nt, 'BsdfAnisotropic'); g.inputs['Roughness'].default_value = .035; f = N(nt, 'Fresnel'); f.inputs['IOR'].default_value = 1.38
    lp = N(nt, 'LightPath'); fac = math_(nt, 'MULTIPLY', f.outputs[0], math_(nt, 'SUBTRACT', 1.0, lp.outputs['Is Shadow Ray']))
    x = N(nt, 'MixShader'); nt.links.new(fac, x.inputs[0]); nt.links.new(t.outputs[0], x.inputs[1]); nt.links.new(g.outputs[0], x.inputs[2]); nt.links.new(x.outputs[0], out.inputs[0]); return m
def eye_mat(iris, ri, pupil=.0019):
    m, nt, out = new_mat('eye'); co = N(nt, 'TexCoord').outputs['Object']; s = N(nt, 'SeparateXYZ'); nt.links.new(co, s.inputs[0])
    x, y = s.outputs[0], s.outputs[1]; rho = math_(nt, 'SQRT', math_(nt, 'ADD', math_(nt, 'MULTIPLY', x, x), math_(nt, 'MULTIPLY', y, y))); ang = math_(nt, 'ARCTAN2', y, x)
    def ramp(v, a, b): n = N(nt, 'MapRange', interpolation_type='SMOOTHSTEP'); nt.links.new(v, n.inputs[0]); n.inputs[1].default_value = a; n.inputs[2].default_value = b; return n.outputs[0]
    cb = N(nt, 'CombineXYZ'); nt.links.new(math_(nt, 'COSINE', ang), cb.inputs[0]); nt.links.new(math_(nt, 'SINE', ang), cb.inputs[1]); nt.links.new(math_(nt, 'MULTIPLY', rho, 60.), cb.inputs[2])
    fib = N(nt, 'TexNoise'); fib.inputs['Scale'].default_value = 11; fib.inputs['Detail'].default_value = 5; nt.links.new(cb.outputs[0], fib.inputs['Vector']); f = ramp(fib.outputs[0], .3, .7)
    c = mix(nt, f, tuple(.45 * v for v in iris), tuple(min(1, 1.7 * v) for v in iris)); c = mix(nt, ramp(rho, ri * .78, ri), c, tuple(.25 * v for v in iris)); c = mix(nt, ramp(rho, pupil * .92, pupil * 1.06), (.002, .002, .002), c)
    v = N(nt, 'TexNoise'); v.inputs['Scale'].default_value = 420; v.inputs['Detail'].default_value = 6; v.inputs['Distortion'].default_value = 2.5; nt.links.new(co, v.inputs['Vector'])
    scl = mix(nt, math_(nt, 'MULTIPLY', ramp(v.outputs[0], .52, .72), ramp(rho, ri * 1.2, ri * 2.1)), (.60, .54, .50), (.50, .27, .22)); c = mix(nt, ramp(rho, ri * .94, ri * 1.07), c, scl)
    p = N(nt, 'BsdfPrincipled'); nt.links.new(c, p.inputs['Base Color']); p.inputs['Roughness'].default_value = .6; p.inputs['Specular IOR Level'].default_value = .1
    nt.links.new(math_(nt, 'MULTIPLY', ramp(rho, ri * .95, ri * 1.1), .5), p.inputs['Subsurface Weight']); p.inputs['Subsurface Scale'].default_value = .0012; p.inputs['Subsurface Radius'].default_value = (1, .5, .3)
    nt.links.new(p.outputs[0], out.inputs[0]); tag_aovs(m, 'eye', c); return m
def eyeball(c, r, target, iris=(.16, .075, .035), ri=.0059):
    c, target = Vector(c), Vector(target); ti = math.asin(ri / r); th = np.linspace(ti, math.pi, 40); zi = r * math.cos(ti)
    inner = revolve('eye_in', [(0, zi - .0004)] + [(ri * k, zi - .0004 + .0003 * k ** 3) for k in np.linspace(.08, .99, 14)] + [(r * math.sin(t), r * math.cos(t)) for t in th])
    ro, tc = r + .00012, ti * 1.22; h = lambda t: .0011 * max(0, 1 - (t / tc) ** 2) ** 1.5
    outer = revolve('eye_film', [((ro + h(t)) * math.sin(t), (ro + h(t)) * math.cos(t)) for t in np.concatenate([np.linspace(0, tc, 26), np.linspace(tc, math.pi, 34)[1:]])])
    R = (target - c).to_track_quat('Z', 'Y').to_matrix().to_4x4()
    for o in (inner, outer): o.matrix_world = Matrix.Translation(c) @ R
    setmat(inner, eye_mat(iris, ri)); setmat(outer, film_mat()); return inner, outer

# ---------- MakeHuman
def mpfb():
    if 'bl_ext.user_default.mpfb' not in bpy.context.preferences.addons: bpy.ops.preferences.addon_enable(module='bl_ext.user_default.mpfb')
    from bl_ext.user_default.mpfb.services.humanservice import HumanService
    from bl_ext.user_default.mpfb.services.targetservice import TargetService
    return HumanService, TargetService
def mh_human(macro, garment, targets={}, arm=38, gsub=1):
    """MakeHuman body + garment, arms lowered. Returns frozen (body incl. helper geometry, garment, {eye centres and radius})."""
    HS, TS = mpfb(); d = TS.get_default_macro_info_dict(); d.update({k: v for k, v in macro.items() if k != 'race'}); d['race'] = dict(asian=0, caucasian=0, african=0, **{}) | macro.get('race', dict(caucasian=1))
    h = HS.create_human(macro_detail_dict=d, mask_helpers=False); T = os.path.join(MH, 'addon/x/data/targets')
    for k, w in targets.items(): TS.load_target(h, os.path.join(T, k + '.target.gz'), weight=w, name=os.path.basename(k))
    TS.bake_targets(h)
    rig = HS.add_builtin_rig(h, 'default'); g = HS.add_mhclo_asset(os.path.join(CL, garment), h, asset_type='Clothes', subdiv_levels=0) if garment else None
    bpy.context.view_layer.objects.active = rig; bpy.context.view_layer.update()
    for s_, sg in (('L', 1), ('R', -1)):
        b = rig.pose.bones['upperarm01.' + s_]; b.rotation_mode = 'QUATERNION'; M = b.matrix.copy(); loc = M.to_translation()
        b.matrix = Matrix.Translation(loc) @ Matrix.Rotation(math.radians(sg * arm), 4, 'Y') @ Matrix.Translation(-loc) @ M; bpy.context.view_layer.update()
    for o in (h, g):
        if o:
            for m in list(o.modifiers):
                if m.type not in ('ARMATURE',): o.modifiers.remove(m)
    B = freeze(h, 'body'); G = freeze(g, 'garment') if g else None; V = world_verts(B); gi = {x.name: x.index for x in h.vertex_groups}
    def grp(n): return np.array([v.index for v in h.data.vertices if any(q.group == gi[n] and q.weight > .3 for q in v.groups)])
    info = {}
    for s_ in 'lr': e = V[grp(f'helper-{s_}-eye')]; info[s_] = ((e.min(0) + e.max(0)) / 2, (e.max(0) - e.min(0)).mean() / 2)
    info['groups'] = {k: grp(k) for k in ('body', 'scalp', 'lips', 'ears')}; bpy.data.objects.remove(h); bpy.data.objects.remove(g) if g else None; bpy.data.objects.remove(rig); return B, G, info
def dress(G, mat, thick=.0028):
    import bmesh
    bm = bmesh.new(); bm.from_mesh(G.data); bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=6); bm.to_mesh(G.data); bm.free()  # button slit
    for p in G.data.polygons: p.use_smooth = True
    setmat(G, mat); s = G.modifiers.new('sub', 'SUBSURF'); s.levels = s.render_levels = 2; t = G.modifiers.new('sol', 'SOLIDIFY'); t.thickness = thick; t.offset = 1
    tx = bpy.data.textures.new('fold', 'CLOUDS'); tx.noise_scale = .07; tx.noise_depth = 2; d = G.modifiers.new('fold', 'DISPLACE'); d.texture = tx; d.strength = .010; d.mid_level = .5; G.modifiers.move(2, 1)

# ---------- hair
def yuksel(kind, target, center, extent, allow, tree, seed=0, n=32000, key='', radius=5.5e-5, melanin=.8, red=.3, gap=.0015, drop=0.0, rough=.28):
    """Fit one of Cem Yuksel's hair models on a head: centre+half extents of the scalp, roots snapped to the surface, kept where allow(root uv/pos)."""
    f = os.path.join(CACHE, f'hair_{key or kind}.npy')
    if os.path.exists(f): P = np.load(f)
    else:
        b = open(os.path.join(SRC, 'hair_yuksel', kind, 'x', kind + '.hair'), 'rb').read(); m, p, fl, ds = (int(v) for v in np.frombuffer(b, '<u4', 4, 4)); o = 128
        if fl & 1: s = np.frombuffer(b, '<u2', m, o).astype(int); o += 2 * m
        else: s = np.full(m, ds)
        A = np.frombuffer(b, '<f4', 3 * p, o).reshape(-1, 3).astype(float); st = np.concatenate([[0], np.cumsum(s + 1)[:-1]]); K = 28 if s.max() > 28 else s.max() + 1
        idx = np.random.default_rng(seed).permutation(m)[:n]; u = np.linspace(0, 1, K); Q = np.empty((len(idx), K, 3))
        for j, i in enumerate(idx): x = u * s[i]; lo = np.minimum(x.astype(int), s[i] - 1); fr = (x - lo)[:, None]; Q[j] = A[st[i] + lo] * (1 - fr) + A[st[i] + lo + 1] * fr
        if kind != 'natural': Q = np.stack([Q[..., 1], -Q[..., 0], Q[..., 2]], -1)
        else: Q = Q * np.array([-1, -1, 1])
        R = Q[:, 0]; lo, hi = np.percentile(R, 1, 0), np.percentile(R, 99, 0); c = (lo + hi) / 2; c[2] = hi[2] - (hi[0] - lo[0]) * .62; e = np.array([(hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, hi[2] - c[2]])
        sc = np.array(extent) / e; print('hair scale m/unit', sc); Q = (Q - c) * np.array([sc[0], sc[1], sc[2]]) + np.array(center); keep = []; hb = bvh([target])
        for j in range(len(Q)):
            h = hb.find_nearest(Q[j, 0]); q = np.array(h[0]); Q[j] += (q - Q[j, 0]); keep.append(h[0])
        Q = Q[allow(np.array(keep), hb)]; P = push_out(Q, tree, gap); os.makedirs(CACHE, exist_ok=True); np.save(f, P.astype(np.float32))
    print(kind, 'strands', P.shape); return strands('hair', P, radius, hair_mat('hair_' + (key or kind), melanin, red, rough))
def grow(target, n, weight, length, direction, tree, seed=0, k=9, curl=0.0, curl_n=2.0, lift=.35, droop=.0, clump=.0, radius=4.2e-5, name='grown', mat=None, gap=.0004, allow=None, jitter=.25, tip=.35):
    """Short strands: roots by weight; direction(pos, normal) -> comb direction (world); lift = share of the normal."""
    r = np.random.default_rng(seed); p, nn, uv = surface_samples(target, n, weight, seed)
    if allow is not None: a = allow(p, nn, uv); p, nn, uv = p[a], nn[a], uv[a]
    n = len(p); D = direction(p, nn); D = D - (D * nn).sum(1, keepdims=True) * nn; D /= np.linalg.norm(D, axis=1, keepdims=True) + 1e-9; D = D + r.normal(0, jitter, D.shape)
    L = (length(p) if callable(length) else np.full(n, length)) * r.uniform(.6, 1.15, n); t = np.linspace(0, 1, k); Q = np.empty((n, k, 3)); Q[:, 0] = p - nn * .0004; step = L / (k - 1); d = nn * lift + D * (1 - lift); side = np.cross(nn, D); ph = r.uniform(0, 6.28, n)
    for i in range(1, k):
        d = d / (np.linalg.norm(d, axis=1, keepdims=True) + 1e-9); d = d + D * .22 * (1 - lift) + np.array([0, 0, -droop]); w = 0
        if curl: w = curl * (np.cos(ph + t[i] * 6.283 * curl_n)[:, None] * side + np.sin(ph + t[i] * 6.283 * curl_n)[:, None] * nn)
        dd = d + w; Q[:, i] = Q[:, i - 1] + dd / (np.linalg.norm(dd, axis=1, keepdims=True) + 1e-9) * step[:, None]
    return strands(name, push_out(Q, tree, gap), radius, mat, tip)
def fuzz(target, n, tree, weight=None, seed=5, col=.35, name='fuzz'):
    """Vellus hair on skin: 1-2 mm, very thin; what makes a rim-lit cheek glow."""
    m = hair_mat('fuzz', col, .4, .35, part='skin'); return grow(target, n, weight, .0016, lambda p, nn: np.tile([0., .3, -1.], (len(p), 1)), tree, seed, 4, lift=.45, radius=8e-6, name=name, mat=m, gap=.0001, jitter=.5)

EYE = Vector((0, .62, 1.115))
CAM = Vector((0, 0, 1.04))

# ---------- subjects
def emily(tone='fair', eye=EYE, hair='wWavy', garment='toigo_fisherman_sweater/toigo_fisherman_sweater.mhclo', cloth=('knitted_fleece', 5.0, (.33, .05, .045)), melanin=.72, red=.45, iris=(.085, .092, .06), key=None, glasses=False, warp=None):
    before = set(bpy.data.objects); bpy.ops.wm.obj_import(filepath=SRC + '/emily/obj/x/Emily_2_1.obj', use_split_objects=True, use_split_groups=True); O = {o.name: o for o in bpy.data.objects if o not in before}
    c = [Vector((-3.631, -2.45, 9.014)), Vector((2.363, -2.03, 9.288))]; mid = (c[0] + c[1]) / 2
    M = Matrix.Translation(eye) @ Matrix.Rotation(math.radians(-4.0), 4, 'Z') @ Matrix.Rotation(math.radians(2.6 - .8), 4, 'Y') @ Matrix.Diagonal((.01 * (warp or 1), .01, .01, 1)) @ Matrix.Translation(-mid)
    for o in O.values(): o.data.transform(o.matrix_world); o.matrix_world = Matrix(); o.data.transform(M); o.data.update()
    head = O['Emily_head']; [bpy.data.objects.remove(O[k]) for k in list(O) if k.startswith('Eye_Inner') or k.startswith('Eye_Outter')]; eyes = [eyeball(M @ q, .0163, CAM, iris, .0066) for q in c]
    alb = CACHE + '/emily_albedo.exr'; T = dict(fair=dict(), olive=dict(gamma=1.12, tint=(.80, .72, .62)), deep=dict(gamma=1.25, tint=(.40, .285, .215)))[tone]
    setmat(head, skin('skin_' + tone, alb, bump_img=CACHE + '/emily_pores.png', bump_mm=.55, pores=.6, lips=CACHE + '/emily_lips.png', rough=(.50, .30) if tone != 'deep' else (.44, .27), lobe=.25, radius=dict(fair=(1, .30, .16), olive=(.9, .27, .14), deep=(.75, .22, .11))[tone], **T)); subdiv(head, 2)
    setmat(O['Eye_Lashes'], hair_mat('lash', .97, .1, .3)); setmat(O['Eye_Plica'], film_mat())
    B, G, info = mh_human(dict(gender=0.0, age=.5, weight=.45, muscle=.5), garment); e = (info['l'][0] + info['r'][0]) / 2; xform([B, G], Matrix.Translation(Vector(eye) + Vector((0, .012, .0)) - Vector(e))); bpy.data.objects.remove(B); trim(G, lambda V: V[:, 2] > .60)
    dress(G, fabric('cloth', cloth[0], cloth[1], cloth[2])); bpy.context.view_layer.update(); gf = freeze(G); body = bvh([head, gf]); bpy.data.objects.remove(gf)
    V = world_verts(head); top = V[:, 2].max(); E = np.array(eye)
    def ok(p, hb):
        # the scan's own texture shows where hair grows
        _, _, q = surface_samples(head, 10, None, 0); me = head.data; me.calc_loop_triangles(); L = np.array([t.loops[:] for t in me.loop_triangles]); TV = np.array([t.vertices[:] for t in me.loop_triangles]); a = np.empty(len(me.loops) * 2); me.uv_layers[0].data.foreach_get('uv', a); a = a.reshape(-1, 2)
        t2 = BVHTree.FromPolygons([tuple(v) for v in V], [tuple(t) for t in TV]); uv = np.zeros((len(p), 2))
        for i, x in enumerate(p):
            h = t2.find_nearest(x); tri = TV[h[2]]; A, B_, C_ = V[tri]; w = np.linalg.lstsq(np.stack([A, B_, C_], 1), np.array(h[0]), rcond=None)[0]; uv[i] = w @ a[L[h[2]]]
        col = tex_lookup(alb, uv); lum = col @ [.2126, .7152, .0722]; return (lum < .11) & (p[:, 2] > E[2] - .10)
    x = V[(V[:, 2] > E[2] + .02)]; ex = (x.max(0) - x.min(0)) / 2; cen = (x.max(0) + x.min(0)) / 2; cen[2] = top - .115
    H = yuksel(hair, head, cen, (ex[0] * .97, ex[1] * .97, .115), ok, body, key=key or 'emily_' + hair, melanin=melanin, red=red)
    fz = fuzz(head, 45000, body, (V[:, 2] > E[2] - .16).astype(float) * (V[:, 1] < E[1] + .12), col=.25 if tone == 'fair' else .7)
    return dict(eyes=eye, films=[e_[1] for e_ in eyes] + [O['Eye_Plica']], lenses=[], fuzz=[fz], skin=[head], centre=Vector((0, eye[1] + .075, eye[2])))

def near(o, pts, r=.0006):
    """1 where a vertex of o sits on one of pts (vertex groups survive trimming this way)."""
    from mathutils.kdtree import KDTree
    k = KDTree(len(pts)); [k.insert(q, 0) for q in pts]; k.balance(); return np.array([1. if (k.find(v)[2] or 0) < r else 0. for v in world_verts(o)])
def glasses(eye, width=.140, back=.0):
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=PH + '/round_spectacles/round_spectacles.gltf'); o = next(x for x in bpy.data.objects if x not in before and x.type == 'MESH')
    o.data.transform(o.matrix_world); o.parent = None; o.matrix_world = Matrix(); bpy.context.view_layer.update()
    V = world_verts(o); k = width / (V[:, 0].max() - V[:, 0].min()); o.data.transform(Matrix.Translation(Vector(eye) + Vector((0, -.021 + back, -.002))) @ Matrix.Diagonal((k, k, k, 1)) @ Matrix.Translation((0, -V[:, 1].min(), -np.median(V[:, 2]))))
    o.data.materials[0] = plain('frame', (.02, .012, .008), .25); tag = o.data.materials[0].node_tree; a = tag.nodes.new('ShaderNodeOutputAOV'); a.aov_name = 'part_6'; a.inputs['Value'].default_value = 1; o.data.materials[1] = film_mat()
    bpy.context.view_layer.objects.active = o; bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.separate(type='MATERIAL'); bpy.ops.object.mode_set(mode='OBJECT')
    parts = [x for x in bpy.data.objects if x not in before and x.type == 'MESH']; return [x for x in parts if x.data.materials[x.data.polygons[0].material_index].name == 'film']
def brows(head, E, eyes, tree, mat, n=1500, seed=3):
    def w(p):
        d = np.zeros(len(p))
        for c in eyes:
            s = np.sign(c[0] - E[0]); u = (p[:, 0] - c[0]) * s; z = p[:, 2] - c[2] - (.0195 + .0035 * np.sin(np.clip((u + .018) / .046, 0, 1) * 2.6)); d += (u > -.018) * (u < .027) * np.clip(1.3 - np.abs(z) / (.0042 - .0022 * np.clip(u / .027, 0, 1)), 0, 1) * (p[:, 1] < E[1] + .04)
        return d
    V = world_verts(head); r = np.random.default_rng(seed); near_ = (np.abs(V[:, 2] - E[2] - .02) < .02) * (V[:, 1] < E[1] + .04) + 0.
    return grow(head, n * 14, near_, .0085, lambda p, nn: np.stack([np.sign(p[:, 0] - E[0]), 0 * p[:, 0], .35 + 0 * p[:, 0]], 1), tree, seed, 6, lift=.18, radius=3.6e-5, name='brow', mat=mat, gap=.0003, allow=lambda p, nn, uv: r.random(len(p)) < w(p), jitter=.18)
def beard(head, E, lip, tree, mat, n=26000, length=.012, seed=4, curl=.25, low=.115):
    L = np.array(lip); lo, hi, lc = L.min(0), L.max(0), L.mean(0); r = np.random.default_rng(seed)
    def ok(p, nn, uv):
        x, z = np.abs(p[:, 0] - E[0]), p[:, 2]; line = lc[2] - .004 + .062 * np.clip((x - .034) / .032, 0, 1) ** 1.3
        d = np.clip((line - z) / .010, 0, 1); d = np.maximum(d, (x < .031) * (z > hi[2] - .001) * (z < hi[2] + .0125 - .16 * x)); q = ((p[:, 0] - lc[0]) / (hi[0] - lc[0] + .002)) ** 2 + ((z - lc[2]) / (hi[2] - lc[2] + .0015)) ** 2
        return (r.random(len(p)) < d) & (q > 1) & (p[:, 1] < E[1] + .075) & (z > E[2] - low - .02 * (p[:, 1] > E[1] + .03)) & (nn[:, 2] < .75)
    V = world_verts(head); zone = ((V[:, 2] < E[2] - .0) & (V[:, 2] > E[2] - .16) & (V[:, 1] < E[1] + .09)) + 0.
    return grow(head, n * 2, zone, length, lambda p, nn: np.stack([(p[:, 0] - E[0]) * 3, -.05 + 0 * p[:, 0], -1 + 0 * p[:, 0]], 1), tree, seed, 8, curl=curl, curl_n=1.5, lift=.38, radius=5e-5, name='beard', mat=mat, gap=.0004, allow=ok)
def crop(p, nn, E): return np.stack([(p[:, 0] - E[0]) * 6, .7 + 0 * p[:, 0], -.25 - 1.2 * (p[:, 2] < E[2] + .055)], 1)

def mh(key, macro, garment, cloth, skin_png, hair, eye=EYE, iris=(.10, .045, .02), targets={}, beard_=None, spectacles=False, tint=(1, 1, 1), gamma=1.0, rough=(.50, .30), radius=(1, .3, .16), brow=(.95, .2), yaw=0.0):
    B, G, info = mh_human(macro, garment, targets); V = world_verts(B); g = info['groups']; pts = {k: V[g[k]] for k in g}; e = (info['l'][0] + info['r'][0]) / 2; ez = e[2]
    body = np.zeros(len(V), bool); body[g['body']] = True; trim(B, lambda V_: body & (V_[:, 2] > ez - .55)); M = Matrix.Translation(eye) @ Matrix.Rotation(math.radians(yaw), 4, 'Z') @ Matrix.Translation(-Vector(e)); xform([B, G], M); mv = lambda a: (np.asarray(a).reshape(-1, 3) @ np.array(M)[:3, :3].T + np.array(M)[:3, 3])
    sc, lp = near(B, mv(pts['scalp'])), near(B, mv(pts['lips'])); trim(G, lambda V_: V_[:, 2] > .58); dress(G, fabric('cloth_' + key, *cloth[:3])); bpy.context.view_layer.update(); gf = freeze(G); gt = bvh([gf]); inn = 0
    vn = np.empty(len(B.data.vertices) * 3); B.data.vertex_normals.foreach_get('vector', vn); vn = vn.reshape(-1, 3)
    for v in B.data.vertices:  # tuck the body under its clothes
        h = gt.find_nearest(v.co, .012)
        if h[0] is not None and v.co.z < eye[2] - .12: n = Vector(vn[v.index]); v.co -= n * .007
    B.data.update(); bpy.context.view_layer.update(); tree = bvh([B, gf]); bpy.data.objects.remove(gf); E = np.array(eye); eyes = [eyeball(mv(info[s_][0])[0], info[s_][1], CAM, iris) for s_ in 'lr']
    # lip mask as a vertex-painted attribute would need another shader path; the lips group gets its own material slot instead
    a = dict(bump_img=None, pores=1.0, tint=tint, gamma=gamma, radius=radius); setmat(B, skin('skin_' + key, skin_png, rough=rough, **a)); B.data.materials.append(skin('lips_' + key, skin_png, part='lips', rough=(rough[0] - .1, rough[1] - .06), **a))
    for p in B.data.polygons: p.material_index = int(all(lp[i] for i in p.vertices))
    bm = hair_mat('brow_' + key, brow[0], brow[1], .3); brows(B, E, [mv(info[s_][0])[0] for s_ in 'lr'], tree, bm); V = world_verts(B); face = ((V[:, 2] > E[2] - .15) & (V[:, 1] < E[1] + .11)) + 0.
    kind = hair[0]
    if kind == 'yuksel':
        S_ = V[sc > 0]; lo, hi = S_.min(0), S_.max(0); c = (lo + hi) / 2; c[2] = hi[2] - .115; from mathutils.kdtree import KDTree; kd = KDTree(len(V)); [kd.insert(v, i) for i, v in enumerate(V)]; kd.balance()
        yuksel(hair[1], B, c, ((hi[0] - lo[0]) / 2 * .97, (hi[1] - lo[1]) / 2 * .97, .115), lambda p, hb: np.array([sc[kd.find(q)[1]] > 0 for q in p]), tree, key=key, melanin=hair[2], red=hair[3])
    elif kind == 'afro': grow(B, hair[4], sc, hair[1], lambda p, nn: np.cross(nn, [0, 0, 1.]) + .01, tree, 7, 13, curl=1.3, curl_n=hair[1] * 160, lift=.8, radius=4.5e-5, name='hair', mat=hair_mat('hair_' + key, hair[2], hair[3], .35), jitter=.5)
    elif kind == 'crop': grow(B, hair[4], sc, lambda p: hair[1] * (.45 + .55 * np.clip((p[:, 2] - E[2] - .03) / .06, 0, 1)), lambda p, nn: crop(p, nn, E), tree, 7, 9, lift=.42, droop=.05, name='hair', mat=hair_mat('hair_' + key, hair[2], hair[3], .3), radius=5e-5)
    if beard_: beard(B, E, V[lp > 0], tree, hair_mat('beard_' + key, *beard_[1:3], .35), length=beard_[0], n=beard_[3])
    subdiv(B, 2); fz = fuzz(B, 45000, tree, face); lens = glasses(eye) if spectacles else []
    return dict(eyes=eye, films=[q[1] for q in eyes], lenses=lens, fuzz=[fz], skin=[B], centre=Vector((0, eye[1] + .08, eye[2])))

def lee(eye=EYE, tint=(1, 1, 1), gamma=1.0):
    """Eyes are closed in this scan."""
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=SRC + '/lee/LeePerrySmith.glb'); new = [o for o in bpy.data.objects if o not in before]; h = next(o for o in new if o.type == 'MESH'); h.data.transform(h.matrix_world); h.parent = None; h.matrix_world = Matrix(); [bpy.data.objects.remove(o) for o in new if o != h]
    for d in h.data.uv_layers[0].data: d.uv[1] = 1 - d.uv[1]
    V = world_verts(h); return h, V
P1 = MH + '/skins01_cc0/x/skins/'; P2 = MH + '/skins02_cc0/x/skins/'; SW = 'toigo_fisherman_sweater/toigo_fisherman_sweater.mhclo'; PO = 'namuhekam_male_polo_shirt/namuhekam_male_polo_shirt.mhclo'
SUBJECTS = {
    'emily_fair': lambda: emily(),
    'emily_deep': lambda: emily('deep', hair='wCurly', cloth=('rough_linen', 5.0, (.55, .42, .16)), melanin=.97, red=.15, iris=(.07, .03, .014), warp=1.03),
    'man_deep_beard': lambda: mh('man_deep_beard', dict(gender=1.0, age=.55, muscle=.62, weight=.5, race=dict(african=1)), PO, ('waffle_pique_cotton', 5.0, (.62, .62, .60)), P2 + 'mindfront_skin_male_african_middleage/skin_male_african_middleage.png', ('afro', .010, .98, .1, 60000), beard_=(.011, .98, .1, 30000), rough=(.44, .27), radius=(.75, .22, .11), iris=(.05, .022, .012)),
    'woman_glasses': lambda: mh('woman_glasses', dict(gender=0.0, age=.52, muscle=.5, weight=.5, race=dict(asian=1)), SW, ('jersey_melange', 5.0, (.05, .09, .17)), P1 + 'onlytheghosts_young_eurasian_female/young_eurasian_female_diffuse.png', ('yuksel', 'wStraight', .97, .12), spectacles=True),
    'old_man_grey': lambda: mh('old_man_grey', dict(gender=1.0, age=.88, muscle=.42, weight=.56, race=dict(caucasian=1)), SW, ('wool_boucle', 4.0, (.10, .12, .09)), P2 + 'onlytheghosts_old_eurasian_male/old_eurasian_male_diffuse.png', ('crop', .032, .12, .2, 42000), beard_=(.006, .10, .2, 14000), brow=(.3, .2), iris=(.10, .16, .22)),
    'woman_brown': lambda: mh('woman_brown', dict(gender=0.0, age=.55, muscle=.5, weight=.56, race=dict(caucasian=.6, african=.2, asian=.2)), SW, ('ribbed_corduroy', 4.0, (.04, .20, .19)), P1 + 'cutoff3d_indian_female_skin/indian_skin2e.png', ('yuksel', 'wWavy', .96, .2), gamma=1.15, tint=(.85, .78, .70), yaw=14, radius=(.85, .25, .13)),
}
