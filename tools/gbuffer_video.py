"""Clip -> one G-buffer folder per frame, steady over time. Called by gbuffer.py.

Pass 1 looks at every frame. The lens angle and the head's size are one number for the whole clip. Matte, normals, depth
shape and parts are averaged along the motion of the picture (optical flow, both directions), and only where the
picture agrees, so noise goes and movement stays. The room is one still picture: the median of the frames in
which each spot was not covered by the person."""
import os, json, glob, numpy as np, cv2
import gbuffer as G

def frames(src, n):
    if os.path.isdir(src): fs = sorted(glob.glob(src + '/*.png') + glob.glob(src + '/*.jpg')); return [cv2.imread(f)[..., ::-1].copy() for f in (fs[:n] if n else fs)], 30.
    c = cv2.VideoCapture(src); fps = c.get(cv2.CAP_PROP_FPS) or 30.; out = []
    while not n or len(out) < n:
        ok, f = c.read()
        if not ok: break
        out.append(f[..., ::-1].copy())
    return out, float(np.clip(fps, 5, 60))
def carry(a, fl):
    H, W = fl.shape[:2]; y, x = np.mgrid[0:H, 0:W].astype('f4'); mx, my = x + fl[..., 0], y + fl[..., 1]
    if a.ndim == 2: return cv2.remap(a, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return np.concatenate([cv2.remap(a[..., i:i + 4], mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).reshape(H, W, -1) for i in range(0, a.shape[-1], 4)], -1)
def smooth(v, s): # gaussian over frames, ends held
    v = np.asarray(v, float); r = int(3 * s); k = np.exp(-.5 * (np.arange(-r, r + 1) / s) ** 2); k /= k.sum(); p = np.concatenate([np.repeat(v[:1], r, 0), v, np.repeat(v[-1:], r, 0)]); return np.stack([(p[i:i + 2 * r + 1] * k.reshape(-1, *[1] * (v.ndim - 1))).sum(0) for i in range(len(v))])
def run(src, out, fov=None, limit=0):
    rgb, fps = frames(src, limit); n = len(rgb); H, W = rgb[0].shape[:2]; os.makedirs(out, exist_ok=True); tmp = os.path.join(out, 'work'); os.makedirs(tmp, exist_ok=True)
    # one lens for the clip
    if fov is None: fm = np.median([G.moge(rgb[i])[2] for i in np.linspace(0, n - 1, min(5, n)).astype(int)]); f = np.exp(.5 * np.log(np.clip(fm, .9 * H, 2.4 * H)) + .5 * np.log(H / 2 / np.tan(G.PRIOR_FOV / 2))); fov = float(2 * np.arctan(H / 2 / f))
    # steady view windows, so the models see the head the same way in every frame
    faces = [G.find_face(im) for im in rgb]; known = [i for i, q in enumerate(faces) if q]
    lock = None
    if known:
        t = np.arange(n); L = np.stack([faces[i]['px'] for i in known]); box = np.stack([L[..., 0].mean(1), L[..., 1].mean(1), np.ptp(L[..., 1], axis=1)], 1); lock = smooth(np.stack([np.interp(t, known, box[:, k]) for k in range(3)], 1), 6); lock[:, 2] = np.median(lock[:, 2])
        ls = np.stack([np.interp(t, known, L.reshape(len(known), -1)[:, k]) for k in range(L[0].size)], 1); ls = smooth(ls, .8).reshape(n, *L.shape[1:]); R = np.stack([faces[i]['R'] for i in known]); Rs = smooth(np.stack([np.interp(t, known, R.reshape(len(known), 9)[:, k]) for k in range(9)], 1), 1.2).reshape(n, 3, 3)
        faces = [dict(px=ls[i], R=(lambda u, _, v: u @ v)(*np.linalg.svd(Rs[i]))) for i in range(n)]
    say = lambda *a: print(*a, flush=True); states = []
    for i, im in enumerate(rgb):
        s = G.understand(im, fov, face=faces[i], lock=None if lock is None else lock[i], room=i % max(1, n // 12) == 0 or i == n - 1); z, scale = G.person_depth(s); s['scale_seen'] = scale
        np.savez(f'{tmp}/{i:04d}.npz', A=(s['A'] * 65535).astype('u2'), N=s['N'].astype('f2'), Z=z.astype('f4'), P=(G.find_parts(im, s['A'], faces[i], s['cams'], z * scale) * 255).astype('u1')); states.append({k: s[k] for k in ('f', 'zr', 'nr', 'note', 'scale_seen')})
        if i % 10 == 0: say(f'seen {i + 1} of {n}', s['note'])
    load = lambda i: (lambda q: (q['A'].astype('f4') / 65535, q['N'].astype('f4'), q['Z'], q['P'].astype('f4') / 255))(np.load(f'{tmp}/{i:04d}.npz'))
    # room: median over the clip, person taken out
    r = [i for i in range(n) if states[i]['zr'] is not None]; rel = [states[i]['scale_seen'] for i in r]; room_scale = float(np.median(rel)); cover = np.stack([cv2.dilate((load(i)[0] > .02).astype('u1'), np.ones((int(W * .012) | 1,) * 2)) for i in r]) > 0
    zr = np.stack([states[i]['zr'] for i in r]); zr = np.stack([z / np.median((z / zr[0])[~(c | cover[0])]) for z, c in zip(zr, cover)]); med = lambda a: np.nan_to_num(np.nanmedian(np.where((cover[..., None] if a.ndim == 4 else cover), np.nan, a), 0))
    Zr, Nr, Cr = med(zr.astype('f4')), med(np.stack([states[i]['nr'] for i in r]).astype('f4')), med(np.stack([rgb[i] for i in r]).astype('f4')); always = cover.all(0)
    Zr[always] = zr[0][always]; Nr[always] = states[r[0]]['nr'][always]; Nr /= np.linalg.norm(Nr, axis=-1, keepdims=True) + 1e-6; Cr[always] = rgb[r[0]][always]; np.savez(tmp + '/room.npz', Zr=Zr, Nr=Nr, Cr=Cr, always=always)
    grey = [cv2.cvtColor(im, cv2.COLOR_RGB2GRAY) for im in rgb]; dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM); cache = {}
    sizes = [s['scale_seen'] * np.median(load(i)[2][load(i)[0] > .9]) if (load(i)[0] > .9).sum() > 500 else np.nan for i, s in enumerate(states)] if known else None
    if known: sizes = np.array(sizes); ok = np.isfinite(sizes); sizes = smooth(np.interp(np.arange(n), np.arange(n)[ok], sizes[ok]), 5)
    gs = min(1., 1280 / W); gw, gh = round(W * gs), round(H * gs); room = G.room_layers(Cr, Zr * room_scale, Nr, always, H / 2 / np.tan(fov / 2) * gs, gw, gh)
    for i, im in enumerate(rgb):
        for k in range(max(0, i - 2), min(n, i + 3)): cache.setdefault(k, None); cache[k] = cache[k] or load(k)
        for k in [k for k in cache if k < i - 2]: del cache[k]
        A, N, Z, P = cache[i]; z0 = np.median(Z[A > .9]) if (A > .9).sum() > 500 else 1.; acc = [A.copy(), N.copy(), np.log(Z / z0), P.copy()]; tot = np.ones((H, W), 'f4')
        for k in cache:
            if k == i or abs(k - i) > 2: continue
            fl = dis.calc(grey[i], grey[k], None); g2 = carry(im * 0 + rgb[k], fl).astype('f4'); err = cv2.GaussianBlur(abs(g2 - im).mean(-1), (0, 0), 2); w = np.exp(-(err / 7) ** 2) * (.8 if abs(k - i) == 1 else .45); A2, N2, Z2, P2 = cache[k]; zk = np.median(Z2[A2 > .9]) if (A2 > .9).sum() > 500 else 1.
            for q, v in zip(acc, (A2, N2, np.log(Z2 / zk), P2)): q += carry(v, fl) * (w if v.ndim == 2 else w[..., None])
            tot += w
        A, N, Z, P = acc[0] / tot, acc[1] / tot[..., None], np.exp(acc[2] / tot), acc[3] / tot[..., None]; N /= np.linalg.norm(N, axis=-1, keepdims=True) + 1e-6
        s = dict(rgb=im, face=faces[i], zr=Zr * room_scale, nr=Nr, f=states[i]['f'], fov=fov, A=np.clip(A, 0, 1), N=N, note=states[i]['note'], Zp=Z * (sizes[i] if sizes is not None else z0), parts=P, room=room)
        G.write(G.assemble(s), os.path.join(out, f'f{i:04d}'), sheet=i % 10 == 0)
        if i % 10 == 0: say(f'written {i + 1} of {n}')
    json.dump(dict(fps=fps, frames=n, width=W, height=H, fovY=fov), open(os.path.join(out, 'video.json'), 'w'))
    for f in glob.glob(tmp + '/*.npz'): os.remove(f)
    os.rmdir(tmp)
