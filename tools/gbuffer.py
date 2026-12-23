"""Picture -> G-buffer folder (docs/ARCHITECTURE.md).

  .venv/bin/python tools/gbuffer.py <image|video|folder of images> <outdir> [--quality film] [--fov deg] [--frames N]

Still: files go straight into <outdir>. Video: <outdir>/f0000/... plus video.json {"fps"}.
Models: DAViD multi-task ViT-L (person depth, normals, soft matte), MoGe-2 S (room depth and normals),
MediaPipe face mesh, hand mesh and selfie multiclass (parts).
Inside this file: OpenCV axes (x right, y down, z forward). Written files: x right, y up, z to the viewer.
"""
import sys, os, json, argparse, functools, time
import numpy as np, cv2
from scipy.optimize import least_squares
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); M = lambda p: os.path.join(ROOT, 'data', p)
PRIOR_FOV = 0.73  # usual webcam, radians top to bottom at 16:9
IRIS_MM, IPD_MM = 11.7, 63.0
OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
EYES = [[33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246], [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466]]
IRIS = [(468, [469, 470, 471, 472]), (473, [474, 475, 476, 477])]

# ---------------------------------------------------------------- models
@functools.cache
def net(path, **dims):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from onnx_mps import OnnxMPS
    return OnnxMPS(M(path), dims)
@functools.cache
def mp_task(kind):
    import mediapipe as mp
    from mediapipe.tasks.python import vision as v, BaseOptions as B
    if kind == 'face': return v.FaceLandmarker.create_from_options(v.FaceLandmarkerOptions(base_options=B(model_asset_path=M('models/lite/face_landmarker.task')), output_facial_transformation_matrixes=True, num_faces=2, min_face_detection_confidence=0.3, min_face_presence_confidence=0.3))
    if kind == 'hand': return v.HandLandmarker.create_from_options(v.HandLandmarkerOptions(base_options=B(model_asset_path=M('hand_landmarker.task')), num_hands=2))
    return v.ImageSegmenter.create_from_options(v.ImageSegmenterOptions(base_options=B(model_asset_path=M('models/lite/selfie_multiclass_256x256.tflite')), output_confidence_masks=True, output_category_mask=False))
def mp_image(rgb):
    import mediapipe as mp
    return mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))

# ---------------------------------------------------------------- virtual cameras
class Cam:
    """Looks at one part of the picture through its own ideal pinhole: no off-centre stretching."""
    def __init__(s, f, W, H, cx, cy, half, n, m=None):
        m = m or n; s.K = np.array([[f, 0, W / 2], [0, f, H / 2], [0, 0, 1.]]); s.size = (n, m); s.WH = (W, H)
        r = np.array([(cx - W / 2) / f, (cy - H / 2) / f, 1.]); d = r / np.linalg.norm(r)
        v = np.cross([0, 0, 1.], d); c = d[2]; V = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
        s.R = np.eye(3) + V + V @ V / (1 + c)            # virtual -> main
        s.f = f * np.linalg.norm(r) * (n / 2) / half     # half: half width of the wanted region in main pixels
        s.Kv = np.array([[s.f, 0, n / 2], [0, s.f, m / 2], [0, 0, 1.]])
        s.H = s.Kv @ s.R.T @ np.linalg.inv(s.K)          # main pixel -> virtual pixel (pixel edges at integers)
    def _h(s): T = np.array([[1, 0, .5], [0, 1, .5], [0, 0, 1.]]); return np.linalg.inv(T) @ s.H @ T
    def grab(s, img):
        k = s.f / s.K[0, 0]
        if k < 0.7: img = cv2.GaussianBlur(img, (0, 0), 0.45 / k)
        return cv2.warpPerspective(img, s._h(), s.size, flags=cv2.INTER_CUBIC if k > 1 else cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    def back(s, a, border=0, flags=cv2.INTER_CUBIC): return cv2.warpPerspective(a, np.linalg.inv(s._h()), s.WH, flags=flags, borderMode=cv2.BORDER_CONSTANT, borderValue=border)
    def feather(s, edge=.12):
        n, m = s.size; x = np.minimum(np.arange(n) + .5, n - np.arange(n) - .5) / n; y = np.minimum(np.arange(m) + .5, m - np.arange(m) - .5) / m
        return s.back(np.clip(np.minimum.outer(y, x) / edge, 0, 1).astype('f4'), flags=cv2.INTER_LINEAR)
    def zscale(s, W, H):
        """Depth along the virtual axis per unit of main depth, for every main pixel."""
        x = (np.arange(W) + .5 - W / 2) / s.K[0, 0]; y = (np.arange(H) + .5 - H / 2) / s.K[0, 0]; ax = s.R[:, 2]
        return (ax[0] * x[None] + ax[1] * y[:, None] + ax[2]).astype('f4')

def david(rgb, cam):
    x = np.clip(cam.grab(rgb), 0, 255).astype('f4') / 255
    d, n, a = net('models/david/multi-task-model-vitl16_384.onnx', batch_size=1)(x[..., ::-1].transpose(2, 0, 1)[None].copy())
    return d[0].astype('f4'), n[0].transpose(1, 2, 0).astype('f4') * np.array([1, -1, -1], 'f4'), np.clip(a[0, 0], 0, 1).astype('f4')

# ---------------------------------------------------------------- room and lens
def moge(rgb, fov=None):
    """MoGe-2 on the whole picture: metric depth, normals, focal length (pixels)."""
    H, W = rgb.shape[:2]; nw, nh = 560, 420; k = min(nw / W, nh / H); w, h = round(W * k), round(H * k); px, py = (nw - w) // 2, (nh - h) // 2
    x = cv2.copyMakeBorder(cv2.resize(rgb, (w, h), interpolation=cv2.INTER_AREA), py, nh - py - h, px, nw - px - w, cv2.BORDER_REPLICATE)
    P, N, Q, S = net('models/lite/moge2s_fp16.onnx')(x.astype('f4').transpose(2, 0, 1)[None] / 255)
    P, N, Q = P[0].astype('f8'), N[0], Q[0]; oh, ow = P.shape[:2]; g = ow / nw
    v, u = np.mgrid[0:oh, 0:ow]; u = (u + .5 - ow / 2) / g / k; v = (v + .5 - oh / 2) / g / k   # main pixels from the centre
    inside = (abs(v) < H / 2 - 4) & (abs(u) < W / 2 - 4); s = np.zeros_like(inside); s[::6, ::6] = 1; s &= inside & (Q > .5)
    X, Y, Z, U, V = P[..., 0][s], P[..., 1][s], P[..., 2][s], u[s], v[s]
    fixed = None if fov is None else H / 2 / np.tan(fov / 2)
    def res(p): f = fixed or np.exp(p[1]); z = np.maximum(Z + p[0], .02); return np.concatenate([X * f / z - U, Y * f / z - V]) / W
    r = least_squares(res, [.5, np.log(H * 1.3)], loss='soft_l1', f_scale=.02); f = fixed or float(np.exp(r.x[1]))
    x0, y0 = round(px * g), round(py * g); x1, y1 = round((px + w) * g), round((py + h) * g); full = lambda a: cv2.resize(a[y0:y1, x0:x1].astype('f4'), (W, H), interpolation=cv2.INTER_LINEAR)
    n = full(N); return np.maximum(full(P[..., 2] + r.x[0]), .02) * float(S[0]), n / (np.linalg.norm(n, axis=-1, keepdims=True) + 1e-6), f

# ---------------------------------------------------------------- face, hands, parts
def find_face(rgb):
    H, W = rgb.shape[:2]
    for img in (rgb, cv2.convertScaleAbs(rgb, alpha=2.2, beta=10)):   # second try: dim rooms
        r = mp_task('face').detect(mp_image(img))
        if r.face_landmarks:
            i = int(np.argmax([np.ptp([p.x for p in l]) for l in r.face_landmarks])); l = np.array([[p.x * W, p.y * H, p.z * W] for p in r.face_landmarks[i]])
            return dict(px=l, R=np.array(r.facial_transformation_matrixes[i])[:3, :3])
def poly(shape, pts, soft=0):
    m = np.zeros(shape, np.uint8); cv2.fillPoly(m, [np.round(np.asarray(pts)[:, :2] * 16 - 8).astype(np.int32)], 255, cv2.LINE_AA, 4); m = m.astype('f4') / 255
    return cv2.GaussianBlur(m, (0, 0), soft) if soft else m
def multiclass(rgb, cam):
    r = mp_task('seg').segment(mp_image(np.clip(cam.grab(rgb), 0, 255).astype('u1'))); c = np.stack([m.numpy_view().squeeze() for m in r.confidence_masks], -1).astype('f4')
    c = cv2.resize(c, cam.size); return np.concatenate([cam.back(c[..., :3], flags=cv2.INTER_LINEAR), cam.back(c[..., 3:], flags=cv2.INTER_LINEAR)], -1)
BONES = [(1, 2, .24), (2, 3, .22), (3, 4, .21)] + [(a, a + 1, .19) for f in (5, 9, 13, 17) for a in (f, f + 1, f + 2)] + [(0, 1, .32), (1, 5, .26), (0, 5, .3), (0, 9, .3), (0, 13, .3), (0, 17, .3), (5, 9, .24), (9, 13, .24), (13, 17, .24)]
def hand_mask(q, depth, H, W):
    """How much each pixel belongs to this hand: close to a bone, at a real finger's width, and not far behind that bone (a cheek behind a thumb)."""
    s = max(np.linalg.norm(q[5] - q[17]), .72 * np.linalg.norm(q[0] - q[9])); out = np.zeros((H, W), 'f4'); x0, y0 = np.maximum((q.min(0) - s * .5).astype(int), 0); x1, y1 = np.minimum((q.max(0) + s * .5).astype(int), (W, H))
    if x1 <= x0 or y1 <= y0: return out
    yy, xx = np.mgrid[y0:y1, x0:x1].astype('f4'); best = np.zeros(xx.shape, 'f4')
    for a, b, r in BONES:
        d = q[b] - q[a]; t = np.clip(((xx - q[a][0]) * d[0] + (yy - q[a][1]) * d[1]) / max(d @ d, 1e-3), 0, 1); px, py = q[a][0] + t * d[0], q[a][1] + t * d[1]; m = np.clip((r + .05 - np.hypot(xx - px, yy - py) / s) / .06, 0, 1)
        if depth is not None: m = m * np.clip((.055 - (depth[y0:y1, x0:x1] - depth[np.clip(py, 0, H - 1).astype(int), np.clip(px, 0, W - 1).astype(int)])) / .025, 0, 1)
        best = np.maximum(best, m)
    out[y0:y1, x0:x1] = best; return out
def find_parts(rgb, alpha, face, cams, depth=None):
    H, W = alpha.shape; C = None
    for cam in cams:
        c = multiclass(rgb, cam); w = cam.feather()[..., None]; C = c if C is None else C * (1 - w) + c * w
    g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype('f4') / 255; r = max(4, W // 160); box = lambda a: cv2.blur(a, (2 * r + 1, 2 * r + 1)); mg, vg = box(g), box(g * g) - box(g) ** 2
    for i in range(6): a = (box(g * C[..., i]) - mg * box(C[..., i])) / (vg + 4e-4); C[..., i] = np.clip(box(a) * g + box(C[..., i] - a * mg), 0, 1)   # edges follow the picture
    C = C[..., 1:] ** 1.5; C /= C.sum(-1, keepdims=True) + 1e-4; hair, body, fskin, cloth, other = np.moveaxis(C, -1, 0)
    P = np.zeros((H, W, 8), 'f4'); P[..., 0] = body + fskin; P[..., 1] = hair; P[..., 4] = cloth
    near = np.zeros((H, W), 'f4')
    if face is not None:
        l = face['px']; ey = (l[33] + l[263]) / 2; e = np.linalg.norm(l[33, :2] - l[263, :2]); ax = l[263, :2] - l[33, :2]; ax /= np.linalg.norm(ax); yy, xx = np.mgrid[0:H, 0:W].astype('f4'); dx, dy = xx - ey[0], yy - ey[1]
        a, b = dx * ax[0] + dy * ax[1], -dx * ax[1] + dy * ax[0]; near = np.clip(3 - 2 * np.maximum(abs(a) / (.95 * e), abs(b - .08 * e) / (.38 * e)), 0, 1)
    P[..., 5] = other * near; P[..., 4] += other * (1 - near)
    if face is not None:
        lip = poly((H, W), l[OUTER], e * .012); mouth = poly((H, W), l[INNER], e * .008) if np.linalg.norm(l[13] - l[14]) > .04 * e else np.zeros((H, W), 'f4'); lip = np.clip(lip - mouth, 0, 1)
        eye = np.maximum(poly((H, W), l[EYES[0]], e * .008), poly((H, W), l[EYES[1]], e * .008))
        for k, m in ((3, lip), (6, mouth), (2, eye)): P *= 1 - m[..., None]; P[..., k] += m
    for h in mp_task('hand').detect(mp_image(rgb)).hand_landmarks: m = hand_mask(np.array([[p.x * W, p.y * H] for p in h], 'f4'), depth, H, W); P[..., 7] += P[..., 0] * m; P[..., 0] *= 1 - m
    return P / np.maximum(P.sum(-1, keepdims=True), 1)

# ---------------------------------------------------------------- depth that agrees with the normals
def grid_solve(kx, ky, gx, gy, pin, goal, x, steps=700, tol=2e-7):
    """Finds the map x whose steps between neighbours are gx, gy (trusted by kx, ky) and that stays near goal (trusted by pin).
    Conjugate gradients on the Mac's GPU. kx, gx: H x (W-1); ky, gy: (H-1) x W; the rest H x W."""
    import torch
    kx, ky, gx, gy, pin, goal, x = (torch.from_numpy(np.ascontiguousarray(a, 'f4')).to('mps') for a in (kx, ky, gx, gy, pin, goal, x)); pad = torch.nn.functional.pad
    def turn(ax, ay): return pad(ax, (1, 0)) - pad(ax, (0, 1)) + pad(ay, (0, 0, 1, 0)) - pad(ay, (0, 0, 0, 1))
    def A(v): return turn(kx * (v[:, 1:] - v[:, :-1]), ky * (v[1:] - v[:-1])) + pin * v
    d = pad(kx, (1, 0)) + pad(kx, (0, 1)) + pad(ky, (0, 0, 1, 0)) + pad(ky, (0, 0, 0, 1)) + pin; d = torch.where(d > 1e-9, 1 / d.clamp_min(1e-9), 0 * d)
    r = turn(kx * gx, ky * gy) + pin * goal - A(x); z = d * r; p = z; rz = (r * z).sum(); first = None
    for i in range(steps):
        q = A(p); a = rz / (p * q).sum().clamp_min(1e-20); x = x + a * p; r = r - a * q; z = d * r; n = (r * z).sum(); p = z + n / rz.clamp_min(1e-20) * p; rz = n
        if i % 50 == 0:
            now = float(n); first = first or now
            if now < tol * first or now < 1e-12: break
    return x.cpu().numpy()
def integrate(z0, n, w, f, pull):
    """Depth whose slopes are the normals', staying near z0 over long distances. Works in log depth, where a
    perspective surface obeys  d(log z)/du = -nx/(f n.r),  and leaves true steps (chin over neck) alone."""
    H, W = z0.shape; x = (np.arange(W) + .5 - W / 2) / f; y = (np.arange(H) + .5 - H / 2) / f; on = w > .5
    if on.sum() < 100: return z0
    nr = np.minimum(n[..., 0] * x[None] + n[..., 1] * y[:, None] + n[..., 2], -.12); gu, gv = -n[..., 0] / nr / f, -n[..., 1] / nr / f; L0 = np.log(z0)
    def trust(both, g, d0, facing): return np.where(both, np.clip(facing, .05, 1) / (1 + ((d0 - g) / .012) ** 4) + 1e-5, 0)
    gx, gy = (gu[:, :-1] + gu[:, 1:]) / 2, (gv[:-1] + gv[1:]) / 2; dx, dy = L0[:, 1:] - L0[:, :-1], L0[1:] - L0[:-1]
    c = grid_solve(trust(on[:, :-1] & on[:, 1:], gx, dx, -nr[:, 1:]), trust(on[:-1] & on[1:], gy, dy, -nr[1:]), gx - dx, gy - dy, on * pull, 0 * L0, 0 * L0)   # solve for the small correction: single precision is enough
    return np.where(on, np.exp(L0 + c), z0).astype('f4')
def spread(a, w, it=60):
    """Fill where w is 0 with a smooth continuation (1/depth of a plane stays a plane)."""
    a = a.astype('f4'); a = a[..., None] if a.ndim == 2 else a; pa, pw = [a * w[..., None]], [w.astype('f4')]
    while min(pw[-1].shape) > 4: q = cv2.pyrDown(pw[-1]); pa.append(cv2.pyrDown(pa[-1]).reshape(*q.shape, -1)); pw.append(q)
    u = pa[-1] / np.maximum(pw[-1][..., None], 1e-4)
    for A, Q in zip(pa[-2::-1], pw[-2::-1]):
        u = cv2.resize(u, Q.shape[::-1], interpolation=cv2.INTER_LINEAR).reshape(*Q.shape, -1); known = (Q > .999)[..., None]; v = np.where(known, A / np.maximum(Q[..., None], 1e-4), u)
        for _ in range(it): v = np.where(known, v, cv2.blur(v, (3, 3), borderType=cv2.BORDER_REPLICATE).reshape(v.shape))
        u = v
    return u.squeeze()

def behind(zr, nr, hole, f):
    """Room depth and normals with the person taken out. Beside the outline each surface goes on in its own plane
    (a chair stays a chair); deep inside it melts into a smooth fill."""
    H, W = zr.shape; free = (1 - hole).astype('f4'); iz = 1 / zr; far = spread(iz, free); fn = spread(nr, free); fn /= np.linalg.norm(fn, axis=-1, keepdims=True) + 1e-6
    if not hole.any() or hole.all(): return zr, nr
    dist, lab = cv2.distanceTransformWithLabels(hole, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL); ys, xs = np.nonzero(hole == 0); at = np.zeros(lab.max() + 1, np.int64); at[lab[ys, xs]] = ys * W + xs; src = at[lab]
    sm = cv2.blur(np.concatenate([nr * free[..., None], (iz * free)[..., None]], -1), (7, 7)) / np.maximum(cv2.blur(free, (7, 7)), 1e-3)[..., None]; n = sm[..., :3].reshape(-1, 3)[src]; n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-6
    x = ((np.arange(W) + .5 - W / 2) / f)[None]; y = ((np.arange(H) + .5 - H / 2) / f)[:, None]; r = np.stack(np.broadcast_arrays(x, y, 1.), -1); go = (n * r).sum(-1) / np.minimum((n * r.reshape(-1, 3)[src]).sum(-1), -.05)
    ext = sm[..., 3].reshape(-1)[src] * np.clip(go, .75, 1.33); k = np.exp(-dist / (W * .035)); soft = lambda a, q: a * k[..., None] * 1. + q * (1 - k[..., None])
    iz2 = np.where(hole > 0, ext * k + far * (1 - k), iz); n2 = np.where(hole[..., None] > 0, soft(n, fn), nr); n2 /= np.linalg.norm(n2, axis=-1, keepdims=True) + 1e-6; z = 1 / np.maximum(iz2, 1e-3)
    return z, n2
def push_back(z, person, Zp):
    """Never nearer than the person at the outline: a surface that would be moves back as a whole, with what it is joined to."""
    if person.sum() < 200: return z
    H, W = z.shape; q = 4; w, h = W // q, H // q; lo = lambda a: cv2.resize(a.astype('f4'), (w, h), interpolation=cv2.INTER_NEAREST); pin = lo(cv2.dilate(person.astype('u1'), np.ones((9, 9)))) > 0; edge = spread(lo(Zp * person), lo(person), 10)
    lz = np.log(lo(z)); need = np.where(pin, np.maximum(np.log(edge + .03) - lz, 0), 0)
    if need.max() > 0:
        k = lambda d: np.exp(-(d / .03) ** 2) + 1e-5; push = grid_solve(k(lz[:, 1:] - lz[:, :-1]), k(lz[1:] - lz[:-1]), 0 * lz[:, 1:], 0 * lz[1:], np.where(pin, 10., 2e-4), need, need, 500)
        z = z * np.exp(cv2.resize(np.maximum(push, 0), (W, H), interpolation=cv2.INTER_LINEAR))
    return np.where(person, np.maximum(z, Zp + .03), z)

# ---------------------------------------------------------------- one frame
def understand(rgb, fov=None, face=None, lock=None, room=True):
    """One look at one picture. face, lock (steady view window) and fov may be given, as the clip mode does."""
    H, W = rgb.shape[:2]; t = [time.time()]; note = {}; tick = lambda k: (note.__setitem__(k, round(time.time() - t[0], 2)), t.__setitem__(0, time.time()))
    face = face or find_face(rgb); tick('face'); zr = nr = None
    if room: zr, nr, fm = moge(rgb, fov); note['fov_moge'] = round(float(np.degrees(2 * np.arctan(H / 2 / fm))), 1)
    f = H / 2 / np.tan(fov / 2) if fov else float(np.exp(.5 * np.log(np.clip(fm, .9 * H, 2.4 * H)) + .5 * np.log(H / 2 / np.tan(PRIOR_FOV / 2)))); fov = 2 * np.arctan(H / 2 / f); tick('moge')
    if face is not None: l = face['px']; cx, cy = l[:, 0].mean(), l[:, 1].mean(); size = np.ptp(l[:, 1])
    else: cx, cy, size = W / 2, H / 2, H / 3
    if lock is not None: cx, cy, size = lock
    cams = [Cam(f, W, H, np.clip(cx, H * .55, W - H * .55) if W > 1.1 * H else W / 2, H / 2, .55 * H, 512)]
    if face is not None and size < .6 * H: cams.append(Cam(f, W, H, cx, cy - .12 * size, size * 1.05, 512))
    if W > 1.2 * H: cams.insert(0, Cam(f, W, H, W / 2, H / 2, W / 2, 512))   # shoulders and hands that reach past the body view
    A = np.zeros((H, W), 'f4'); N = np.zeros((H, W, 3), 'f4'); geo = []
    for i, cam in enumerate(cams):
        d, n, a = david(rgb, cam); w = cam.feather() if i else np.ones((H, W), 'f4'); al = np.clip(cam.back(a), 0, 1); nn = cam.back(n) @ cam.R.T.astype('f4'); nn /= np.linalg.norm(nn, axis=-1, keepdims=True) + 1e-6
        A = A * (1 - w) + np.where(w < 1, np.maximum(al, A), al) * w; N = N * (1 - w[..., None]) + nn * w[..., None]; geo.append((cam.back(d), w, al, cam.zscale(W, H)))
    tick('david')
    N /= np.linalg.norm(N, axis=-1, keepdims=True) + 1e-6; A = np.clip((A - .02) / .96, 0, 1)
    return dict(rgb=rgb, face=face, zr=zr, nr=nr, f=f, fov=fov, A=A, N=N, geo=geo, cams=cams, note=note)

def person_depth(s):
    """Smooth person depth, and the factor that turns it (and the room depth) into metres."""
    H, W = s['A'].shape; f, A, N, face = s['f'], s['A'], s['N'], s['face']
    core = cv2.erode((A > .9).astype('u1'), np.ones((5, 5))) > 0
    # Person depth: DAViD gives shape without metres. Its steepness is set so that its slopes match the normals,
    # its distance by the eyes further down. The head view leads, wider views join on to it.
    x = ((np.arange(W) + .5 - W / 2) / f)[None]; y = ((np.arange(H) + .5 - H / 2) / f)[:, None]; near = np.median(s['zr'][core]) if s['zr'] is not None and core.sum() > 500 else 1.
    nr = N[..., 0] * x + N[..., 1] * y + N[..., 2]; gu, gv = -N[..., 0] / np.minimum(nr, -.1) / f, -N[..., 1] / np.minimum(nr, -.1) / f; Zp = None
    for i, (d, w, al, zs) in reversed(list(enumerate(s['geo']))):
        m = core & (w > .9) & (nr < -.35)
        if m.sum() < 500: continue
        ds = cv2.GaussianBlur(d, (0, 0), 1.5); du, dv = np.gradient(ds, axis=1)[m], np.gradient(ds, axis=0)[m]; q = np.concatenate([du, dv]); g = np.concatenate([gu[m], gv[m]]); on = np.ones(len(q), bool); mid = np.median(d[m]); k = .3
        for _ in range(6): z = np.tile(1 + k * (d[m] - mid), 2); t = g * z; k = float(np.clip((q[on] * t[on]).sum() / max((q[on] ** 2).sum(), 1e-12), .02, 5)); e = abs(k * q - t); on = e < 3 * np.median(e) + 1e-6
        zi = np.maximum(1 + k * (d - mid), .2); s['note'][f'steep{i}'] = round(k, 3)
        if Zp is None: Zp, W0 = zi, w
        else:
            o = core & (W0 > .9); r = np.median((Zp / zi)[o]) if o.sum() > 500 else 1.; Zp = Zp * W0 + zi * r * (1 - W0); W0 = np.maximum(W0, w)
    Z = Zp * near / np.median(Zp[core]) if Zp is not None else s['zr'].copy() if s['zr'] is not None else np.ones((H, W), 'f4')
    scale = 1.0
    if face is not None:
        l = face['px']; P = lambda i: np.array([(l[i, 0] - W / 2) / f, (l[i, 1] - H / 2) / f, 1.]) * Z[int(np.clip(l[i, 1], 0, H - 1)), int(np.clip(l[i, 0], 0, W - 1))]
        est = [np.log(IPD_MM / 1000 / np.linalg.norm(P(468) - P(473)))]
        for c, ring in IRIS:
            r = l[ring]; px = max(np.linalg.norm(r[0, :2] - r[2, :2]), np.linalg.norm(r[1, :2] - r[3, :2])); est.append(np.log(IRIS_MM / 1000 * f / px / P(c)[2]))
        scale = float(np.exp(.6 * est[0] + .2 * est[1] + .2 * est[2])); s['note']['scale'] = [round(float(np.exp(e)), 3) for e in est]
    return Z, scale

def room_layers(rgb, zr, nr, covered, f, gw, gh):
    """The empty room: depth, normals, colour, with everything under `covered` made up from what lies round it."""
    H, W = covered.shape; small = lambda a: a if gw == W else cv2.resize(a, (gw, gh), interpolation=cv2.INTER_AREA); c1 = covered.astype('u1'); zg, ng = small(zr), small(nr)
    hole = cv2.dilate(cv2.resize(c1, (gw, gh), interpolation=cv2.INTER_NEAREST), np.ones((int(gw * .014) | 1,) * 2))
    # loose hair above the head shows up as a spike hanging in the room: near the outline, anything thin and much nearer than round about is not room
    if covered.any() and hole.mean() < .9:
        q = 4; lo = cv2.resize(1 / zg, (gw // q, gh // q), interpolation=cv2.INTER_AREA); calm = cv2.morphologyEx(lo, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(gw * .05 / q) | 1,) * 2)); near = cv2.dilate(cv2.resize(hole, (gw // q, gh // q), interpolation=cv2.INTER_NEAREST), np.ones((int(gw * .08 / q) | 1,) * 2))
        spike = cv2.dilate(((lo > calm * 1.06) & (near > 0)).astype('u1'), np.ones((5, 5))); hole = np.maximum(hole, cv2.resize(spike, (gw, gh), interpolation=cv2.INTER_NEAREST))
    bz, bn = behind(zg, ng, hole, f); seen = rgb.astype('f4'); hc = cv2.dilate(c1, np.ones((int(W * .012) | 1,) * 2)); q = 4
    lowc = cv2.resize(seen, (W // q, H // q), interpolation=cv2.INTER_AREA); lowm = cv2.resize(hc, (W // q, H // q), interpolation=cv2.INTER_NEAREST) > 0
    fill = cv2.resize(spread(lowc, 1 - lowm.astype('f4')), (W, H), interpolation=cv2.INTER_CUBIC); k = cv2.GaussianBlur(cv2.dilate(hc, np.ones((5, 5))).astype('f4'), (0, 0), 2)[..., None]; return bz, bn, np.clip(seen * (1 - k) + fill * k, 0, 255).astype('u1')

def tidy(A, zr, rgb):
    """The matte's two gross errors, judged by the other network's depth, which knows nothing of who is the person: a hole
    inside the body at the body's own depth is body (a white collar), unless it shows the same colour as background close by
    (a loop of hair: that network is too coarse to see through it); a loose speck at the wall's depth is wall."""
    A = A.copy(); k = np.ones((9, 9), np.uint8); hc, hl, st, _ = cv2.connectedComponentsWithStats((A < .9).astype('u1')); H, W = A.shape
    for i in range(1, hc):
        x, y, w, h, n = st[i]
        if n < 30 or x == 0 or y == 0 or x + w == W or y + h == H: continue
        q = np.s_[max(0, y - 9):y + h + 9, max(0, x - 9):x + w + 9]; m = hl[q] == i; ring = (cv2.dilate(m.astype('u1'), k) > 0) & ~m; core = m & (A[q] < .5)
        cx, cy, R = x + w // 2, y + h // 2, int(max(w, h) / 2 + .05 * W); v = np.s_[max(0, cy - R):cy + R, max(0, cx - R):cx + R]; near = (A[v] < .1) & (hl[v] != i)
        if near.sum() > 60 and core.any() and abs(np.median(rgb[v][near], 0) - np.median(rgb[q][core], 0)).max() < 28: continue
        if ring.any() and np.median(zr[q][core if core.any() else m]) < 1.06 * np.median(zr[q][ring]): A[q][m] = 1
    pc, pl, st, _ = cv2.connectedComponentsWithStats((A > .1).astype('u1'))
    if pc > 2:
        big = 1 + st[1:, 4].argmax(); body = np.median(zr[pl == big])
        for i in range(1, pc):
            if i != big and st[i, 4] < .05 * st[big, 4] and np.median(zr[pl == i]) > 1.12 * body: A[(cv2.dilate((pl == i).astype('u1'), k) > 0) & (pl != big)] = 0
    return A

def assemble(s):
    H, W = s['A'].shape; f, A, N, face = s['f'], s['A'], s['N'], s['face']; t0 = time.time(); zr = s['zr']
    if 'Zp' in s: Z = s['Zp']
    else: A = s['A'] = tidy(A, zr, s['rgb']); Z, scale = person_depth(s); Z = Z * scale; zr = zr * scale
    Z = np.where(A > .3, Z, zr)
    gs = min(1., 1280 / W); gw, gh = round(W * gs), round(H * gs); small = lambda a: a if gs == 1 else cv2.resize(a, (gw, gh), interpolation=cv2.INTER_AREA)
    Zg, Ng, Ag, fg = small(Z), small(N), small(A), f * gs; Ng = Ng / (np.linalg.norm(Ng, axis=-1, keepdims=True) + 1e-6)
    Zg = integrate(Zg, Ng.astype('f8'), (Ag > .5).astype('f4'), fg, 2e-4); s['note']['integrate'] = round(time.time() - t0, 2)
    room = s.get('room') or room_layers(s['rgb'], zr, s['nr'], A > .02, fg, gw, gh); s['note']['room'] = round(time.time() - t0, 2)
    bz, bn, bc = push_back(room[0], Ag > .5, Zg), room[1], room[2]
    on = Ag > .5; depth = np.where(on, Zg, bz); normal = np.where(on[..., None], Ng, bn)
    parts = s['parts'] if 'parts' in s else find_parts(s['rgb'], A, face, s['cams'], Z)
    if gs < 1: parts = np.concatenate([cv2.resize(parts[..., :4], (gw, gh), interpolation=cv2.INTER_AREA), cv2.resize(parts[..., 4:], (gw, gh), interpolation=cv2.INTER_AREA)], -1)
    pose = None
    if face is not None:
        l = face['px']; sm = cv2.GaussianBlur(depth.astype('f4'), (0, 0), 1.2); R = face['R']; X, Y, Zf = (R[:, i] / np.linalg.norm(R[:, i]) for i in range(3))
        def at(p): u, v = p[0] * gs, p[1] * gs; z = float(sm[int(np.clip(v, 0, gh - 1)), int(np.clip(u, 0, gw - 1))]); return np.array([(u - gw / 2) / fg * z, -(v - gh / 2) / fg * z, -z])
        ir = [at(l[468]), at(l[473])]; gz = []
        for p, e in zip(ir, ([33, 133], [362, 263])): m = (at(l[e[0]]) + at(l[e[1]])) / 2; dx, dy = np.dot(p - m, X) / .0115, (np.dot(p - m, Y) - .0008) / .0115; gz.append(X * np.clip(dx, -.6, .6) + Y * np.clip(dy, -.45, .45) + Zf)
        g = gz[0] + gz[1]; g /= np.linalg.norm(g)
        pose = dict(irises=[p.tolist() for p in ir], gaze=g.tolist(), origin=((ir[0] + ir[1]) / 2).tolist(), ipd=float(np.linalg.norm(ir[0] - ir[1])), x=X.tolist(), y=Y.tolist())
    return dict(depth=depth, normal=normal, alpha=A, parts=parts, bz=bz, bn=bn, bc=bc, pose=pose, fov=s['fov'], rgb=s['rgb'], note=s['note'])

def write(o, out, sheet=True):
    os.makedirs(out, exist_ok=True); H, W = o['alpha'].shape; gh, gw = o['depth'].shape; flip = np.array([1, -1, -1], 'f4'); p = lambda n: os.path.join(out, n)
    cv2.imwrite(p('color.png'), o['rgb'][..., ::-1]); cv2.imwrite(p('bg_color.png'), o['bc'][..., ::-1])
    for n, a in dict(depth=o['depth'], normal=o['normal'] * flip, alpha=o['alpha'], bg_depth=o['bz'], bg_normal=o['bn'] * flip).items(): np.ascontiguousarray(a).astype('<f4').tofile(p(n + '.f32'))
    soft = np.round(o['parts'] * 255).astype('u1'); soft.tofile(p('parts_soft.u8')); hard = np.where(soft.max(-1) > 90, soft.argmax(-1) + 1, 0).astype('u1'); a = cv2.resize(o['alpha'], (gw, gh)); hard[a < .3] = 0; hard.tofile(p('parts.u8'))
    g = [gw, gh]; json.dump(dict(width=W, height=H, maps=dict(depth=g, normal=g, alpha=[W, H], parts=g, bg_depth=g, bg_normal=g), fovY=float(o['fov']), face=o['pose'], irises=o['pose'] and o['pose']['irises'], source='gbuffer.py: DAViD multi ViT-L + MoGe-2 S + MediaPipe', note=o['note']), open(p('meta.json'), 'w'), indent=1)
    if not sheet: return
    k = 640 / W; sz = (640, round(H * k)); v = lambda a: cv2.resize(a, sz, interpolation=cv2.INTER_AREA); norm = lambda n: ((n * flip * .5 + .5) * 255).clip(0, 255).astype('u1'); z = o['depth']; pers = a > .5
    lo, hi = np.percentile(z[pers], [1, 99]) if pers.sum() > 100 else (z.min(), z.max()); dz = lambda q: cv2.applyColorMap((255 - ((q - lo) / (hi - lo + 1e-6)).clip(0, 1) * 255).astype('u1'), cv2.COLORMAP_TURBO)[..., ::-1]
    pal = np.array([[0, 0, 0], [230, 170, 140], [120, 70, 30], [255, 255, 255], [230, 40, 80], [60, 110, 220], [255, 220, 0], [255, 0, 255], [90, 220, 120]], 'u1')
    lz = np.log(o['bz']); room = cv2.applyColorMap((255 - (lz - lz.min()) / (np.ptp(lz) + 1e-6) * 255).astype('u1'), cv2.COLORMAP_TURBO)[..., ::-1]
    # shading from the DEPTH alone, lamp up left: shows whether depth carries the normals' shape
    L = np.array([-.5, -.6, -.62]); L /= np.linalg.norm(L); F = gh / 2 / np.tan(o['fov'] / 2); X = (np.arange(gw) + .5 - gw / 2)[None]; Y = (np.arange(gh) + .5 - gh / 2)[:, None]; Pt = np.stack([X * z / F, Y * z / F, z], -1); dn = np.cross(np.gradient(Pt, axis=0), np.gradient(Pt, axis=1)); dn /= np.linalg.norm(dn, axis=-1, keepdims=True) + 1e-12
    shade = np.repeat((np.clip((dn * L).sum(-1), 0, 1) * 255).astype('u1')[..., None], 3, -1)
    rows = [[v(o['rgb']), v(norm(o['normal'])), v(dz(z))], [v(np.repeat((o['alpha'] * 255).astype('u1')[..., None], 3, -1)), v(pal[hard]), v(shade)], [v(o['bc']), v(norm(o['bn'])), v(room)]]
    cv2.imwrite(p('sheet.jpg'), np.vstack([np.hstack(r) for r in rows])[..., ::-1])

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('src'); ap.add_argument('out'); ap.add_argument('--quality', default='film'); ap.add_argument('--fov', type=float); ap.add_argument('--frames', type=int, default=0); a = ap.parse_args(); fov = np.radians(a.fov) if a.fov else None
    im = None if os.path.isdir(a.src) else cv2.imread(a.src)
    if im is not None: o = assemble(understand(im[..., ::-1].copy(), fov)); write(o, a.out); print(a.out, json.dumps(o['note'])); return
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import gbuffer_video; gbuffer_video.run(a.src, a.out, fov, a.frames)
if __name__ == '__main__': main()
