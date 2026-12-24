"""C1 and C2 against exact Blender light. For 24 lamp places per person: is our picture nearer the truth than leaving the photo alone
and than plain depth shading (LPIPS, and light error on the face), is the bright side of the face right, does the nose shadow fall the right way?
python checks/c01_c02_truth.py [subject...] [--measured] [--sabotage]
--measured: shape comes from tools/gbuffer.py on the picture alone, as in real use. --sabotage: our lamps are mirrored left to right, so it must fail.
The photos are plain sRGB of exact light, so the engine is told that they carry no camera curve. The lines "old input" show the scores without that; they do not count."""
import json, os, subprocess, sys, numpy as np, cv2
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..')); sys.path.insert(0, R + '/tools'); from truth import Truth, srgb, film
a = sys.argv[1:]; meas, bad = '--measured' in a, '--sabotage' in a; T = R + '/data/truth'
subs = [x for x in a if x[0] != '-'] or sorted(x for x in os.listdir(T) if not x.startswith('room') and os.path.exists(f'{T}/{x}/lamp_23.exr') and os.path.exists(f'{T}/{x}/ambient.exr') and os.path.exists(f'{T}/{x}/meta.json'))
import torch, lpips; net = lpips.LPIPS(net='alex', model_path=R + '/data/models/lpips/alex.pth', verbose=False); ten = lambda x: torch.from_numpy(np.ascontiguousarray(x)).permute(2, 0, 1)[None].float() * 2 - 1; DIM = .25; allok = bool(subs)
f16 = lambda p, h, w: np.fromfile(p, np.float16).reshape(h, w, 4).astype(np.float32)[..., :3]
for s, old in [(s, o) for s in subs for o in (False, True)]:
    t = Truth(s); h, w = t.h, t.w; am = t.ambient(); al = t.map('alpha'); face = np.isin(t.map('parts'), (1, 4)) & (al > .98); g = .3 / np.percentile(am.mean(-1)[al > .9], 80); lin = np.clip(am * g, 0, 1)
    cv2.imwrite(t.dir + '/color.png', (srgb(lin) * 255 + .5).astype(np.uint8)[..., ::-1])
    if os.path.exists(t.dir + '/bg_ambient.exr'): from truth import exr; cv2.imwrite(t.dir + '/bg_color.png', (srgb(np.clip(exr(t.dir + '/bg_ambient.exr') * g, 0, 1)) * 255 + .5).astype(np.uint8)[..., ::-1])
    shape = t.dir
    if meas:
        shape = f'{R}/data/gbuf/truth_{s}'
        if not os.path.exists(shape + '/meta.json'): subprocess.run([R + '/.venv/bin/python', R + '/tools/gbuffer.py', t.dir + '/color.png', shape], check=True, cwd=R)
    else: # Single strands and lashes are finer than a pixel, so their exact depth and direction are pixel noise. Give the engine the hair's surface instead, as any shape network would.
        shape = f'{R}/out/checks/{s}/shape'; os.makedirs(shape, exist_ok=True)
        for f in os.listdir(t.dir):
            if not f.startswith(('lamp_', 'raw')) and f not in ('depth.f32', 'normal.f32') and not os.path.exists(f'{shape}/{f}'): os.symlink(f'{t.dir}/{f}', f'{shape}/{f}')
        hr = cv2.dilate((t.map('parts') == 2).astype(np.uint8), np.ones((5, 5))) > 0; al0 = (t.map('alpha') > .5).astype(np.float32); z = t.map('depth').astype(np.float32); nn = t.map('normal').astype(np.float32); sg = 3.5; W = cv2.GaussianBlur(al0, (0, 0), sg) + 1e-4
        z2 = cv2.GaussianBlur(cv2.medianBlur(z, 5) * al0, (0, 0), sg) / W; n2 = cv2.GaussianBlur(nn * al0[..., None], (0, 0), sg) / W[..., None]; n2 /= np.linalg.norm(n2, axis=-1, keepdims=True) + 1e-6
        np.where(hr & (al0 > 0), z2, z).astype(np.float32).tofile(shape + '/depth.f32'); np.where((hr & (al0 > 0))[..., None], n2, nn).astype(np.float32).tofile(shape + '/normal.f32')
    L = t.lamps['lamps']; tl = [t.lamp(i) for i in range(24)]; k = [.45 / max(np.percentile(x.mean(-1)[al > .9], 90), 1e-6) for x in tl]; k = [min(x, 40 * min(k)) for x in k]
    out = f"{R}/out/checks/{s}{'_m' if meas else ''}{'_old' if old else ''}"; os.makedirs(out, exist_ok=True); json.dump(dict(dim=DIM, curve='camera' if old else 'none', parts=[0, 2, 12], lamps=[dict(id=i, pos=[-l['pos'][0], *l['pos'][1:]] if bad else l['pos'], radius=l['radius'], rgb=[float(k[i])] * 3) for i, l in enumerate(L)]), open(out + '/jobs.json', 'w'))
    subprocess.run(['npx', 'tsx', 'tools/lampdump.ts', shape, out + '/jobs.json', out], check=True, cwd=R)
    pos = t.position(); P = np.gradient(pos, axis=(0, 1)); nd = np.cross(P[0], P[1]); nd /= np.linalg.norm(nd, axis=-1, keepdims=True) + 1e-9; nd *= np.sign((nd * -pos).sum(-1, keepdims=True)); rows = []; side = shadow = shn = 0; miss = []; like = []; wrong = []
    fy, fx = np.nonzero(face); cx = fx.mean(); xs = (np.arange(w) - cx)[None] * face; ys = (np.arange(h) - fy.mean())[:, None] * face
    for i, l in enumerate(L):
        real = DIM * lin + k[i] * tl[i]; o = lin * f16(f'{out}/mul_{i}.f16', h, w) + f16(f'{out}/lamp_{i}.f16', h, w)
        v = np.array(l['pos'], np.float32) - pos; r2 = (v * v).sum(-1); lam = lin * (np.maximum((v * nd).sum(-1), 0) / r2 ** 1.5)[..., None]; q = (k[i] * tl[i])[al > .9]; m = lam[al > .9]; lam = lam * (q * m).sum() / max((m * m).sum(), 1e-9)
        near = np.linalg.norm(pos - np.array(l['pos']), axis=-1) < .07; keep = ~near[..., None]; F = [film(x * keep) for x in (real, o, DIM * lin, DIM * lin + lam)]
        with torch.no_grad(): lp = [float(net(ten(F[0]), ten(x))) for x in F[1:]]
        e = [float(np.abs(x - F[0])[face].mean()) for x in F[1:]]; rows.append(lp + e)
        A, B = (k[i] * tl[i]).mean(-1), (o - DIM * lin).mean(-1); ca = np.array([(A * xs).sum(), (A * ys).sum()]) / max(A[face].sum(), 1e-6); cb = np.array([(B * xs).sum(), (B * ys).sum()]) / max(B[face].sum(), 1e-6); hw = np.ptp(fx) / 2
        good = bool(np.linalg.norm(ca - cb) < .18 * hw or (np.dot(ca, cb) > .9 * np.linalg.norm(ca) * np.linalg.norm(cb))); side += good; wrong += [] if good else [f"{i}(az {l['azimuth']} el {l['elevation']})"]
        # Nose shadow: bare skin within 6 cm of the nose tip that faces the lamp yet stays dark. Red minus blue leaves out the white shine, which on dark skin outshines the skin itself.
        n = t.map('normal'); bare = face & ~(cv2.dilate((t.map('parts') != 1).astype(np.uint8), np.ones((5, 5))) > 0); eyes = np.array(t.meta['eyes']).mean(0); mid = bare & (np.abs(pos[..., 0] - eyes[0]) < .02) & (pos[..., 1] < eyes[1] - .015) & (pos[..., 1] > eyes[1] - .06)
        tip = np.unravel_index(np.argmin(np.where(mid, -cv2.GaussianBlur(pos[..., 2], (0, 0), 1.5), 9)), (h, w)); d3 = np.linalg.norm(pos - pos[tip], axis=-1); zone = bare & (d3 < .06) & ((v * n).sum(-1) / np.sqrt(r2) > .25); un = lambda q: q / np.maximum((np.maximum((v * n).sum(-1), 0) / r2 ** 1.5) * k[i], 1e-6)
        def direc(q, least): # darkness against the brightest bare skin there, squared so that deep shadow counts and slight shade does not
            if zone.sum() < 500: return None, None
            u = un(cv2.GaussianBlur(q[..., 0] - q[..., 2], (0, 0), 1)); u = u / max(np.percentile(u[zone], 85), 1e-6); D = np.clip(1 - u, 0, 1) ** 2 * zone; yy, xx = np.mgrid[:h, :w]
            return (None if D.sum() < least else np.array([(D * xx).sum() / D.sum() - tip[1], (D * yy).sum() / D.sum() - tip[0]])), np.clip(u, 0, 1.1)[zone]
        (da, ua), (db, ub) = direc(k[i] * tl[i], 95), direc(o - DIM * lin, 30)
        if da is not None: like += [float(np.corrcoef(ua, ub)[0, 1])]
        if da is not None: shn += 1; ang = 180. if db is None else float(np.degrees(np.arccos(np.clip(np.dot(da, db) / np.linalg.norm(da) / np.linalg.norm(db), -1, 1)))); shadow += ang < 35; miss += [f'{i}:{ang:.0f}'] if ang >= 35 else []
        if i in (2, 6, 12, 17): cv2.imwrite(f'{out}/pair_{i}.jpg', (np.hstack(F) * 255).astype(np.uint8)[..., ::-1])
    r = np.array(rows); m = r.mean(0); c1 = m[0] < m[1] and m[0] < m[2] and m[3] < m[4] and m[3] < m[5]; c2 = side >= 23 and shadow >= .92 * shn; allok &= bool(old or (c1 and c2)); s = s + ' (old input)' if old else s
    print(f"{'ok  ' if c1 else 'FAIL'} C1 {s}: LPIPS ours {m[0]:.3f}, untouched {m[1]:.3f}, plain shading {m[2]:.3f}; face error ours {m[3]:.3f}, untouched {m[4]:.3f}, plain {m[5]:.3f}; best of three on {int((r[:, 0] == r[:, :3].min(1)).sum())} of 24 lamps")
    print(f"{'ok  ' if c2 else 'FAIL'} C2 {s}: bright side right on {side:.0f} of 24{' (wrong: ' + ' '.join(wrong) + ')' if wrong else ''}, nose shadow right on {shadow:.0f} of {shn} lamps that cast one; pattern of light and shadow round the nose matches {np.mean(like) if like else 0:.2f} (1 = the same)" + (f" (lamp:degrees off {' '.join(miss)})" if miss else ''), flush=True)
if not subs: print('FAIL no finished truth subject in data/truth yet')
sys.exit(0 if allok else 1)
