"""C1 and C2 against exact Blender light. For 24 lamp places per person: is our picture nearer the truth than leaving the photo alone
and than plain depth shading (LPIPS, and light error on the face), is the bright side of the face right, does the nose shadow fall the right way?
python checks/c01_c02_truth.py [subject...] [--measured] [--sabotage]
--measured: shape comes from tools/gbuffer.py on the picture alone, as in real use. --sabotage: our lamps are mirrored left to right, so it must fail."""
import json, os, subprocess, sys, numpy as np, cv2
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..')); sys.path.insert(0, R + '/tools'); from truth import Truth, srgb, film
a = sys.argv[1:]; meas, bad = '--measured' in a, '--sabotage' in a; T = R + '/data/truth'
subs = [x for x in a if x[0] != '-'] or sorted(x for x in os.listdir(T) if not x.startswith('room') and os.path.exists(f'{T}/{x}/lamp_23.exr') and os.path.exists(f'{T}/{x}/ambient.exr') and os.path.exists(f'{T}/{x}/meta.json'))
import torch, lpips; net = lpips.LPIPS(net='alex', model_path=R + '/data/models/lpips/alex.pth', verbose=False); ten = lambda x: torch.from_numpy(np.ascontiguousarray(x)).permute(2, 0, 1)[None].float() * 2 - 1; DIM = .25; allok = bool(subs)
f16 = lambda p, h, w: np.fromfile(p, np.float16).reshape(h, w, 4).astype(np.float32)[..., :3]
for s in subs:
    t = Truth(s); h, w = t.h, t.w; am = t.ambient(); al = t.map('alpha'); face = np.isin(t.map('parts'), (1, 4)) & (al > .98); g = .3 / np.percentile(am.mean(-1)[al > .9], 80); lin = np.clip(am * g, 0, 1)
    cv2.imwrite(t.dir + '/color.png', (srgb(lin) * 255 + .5).astype(np.uint8)[..., ::-1])
    if os.path.exists(t.dir + '/bg_ambient.exr'): from truth import exr; cv2.imwrite(t.dir + '/bg_color.png', (srgb(np.clip(exr(t.dir + '/bg_ambient.exr') * g, 0, 1)) * 255 + .5).astype(np.uint8)[..., ::-1])
    shape = t.dir
    if meas:
        shape = f'{R}/data/gbuf/truth_{s}'
        if not os.path.exists(shape + '/meta.json'): subprocess.run([R + '/.venv/bin/python', R + '/tools/gbuffer.py', t.dir + '/color.png', shape], check=True, cwd=R)
    L = t.lamps['lamps']; tl = [t.lamp(i) for i in range(24)]; k = [.45 / max(np.percentile(x.mean(-1)[al > .9], 90), 1e-6) for x in tl]; k = [min(x, 40 * min(k)) for x in k]
    out = f"{R}/out/checks/{s}{'_m' if meas else ''}"; os.makedirs(out, exist_ok=True); json.dump(dict(dim=DIM, lamps=[dict(id=i, pos=[-l['pos'][0], *l['pos'][1:]] if bad else l['pos'], radius=l['radius'], rgb=[float(k[i])] * 3) for i, l in enumerate(L)]), open(out + '/jobs.json', 'w'))
    subprocess.run(['npx', 'tsx', 'tools/lampdump.ts', shape, out + '/jobs.json', out], check=True, cwd=R)
    pos = t.position(); P = np.gradient(pos, axis=(0, 1)); nd = np.cross(P[0], P[1]); nd /= np.linalg.norm(nd, axis=-1, keepdims=True) + 1e-9; nd *= np.sign((nd * -pos).sum(-1, keepdims=True)); rows = []; side = shadow = shn = 0
    fy, fx = np.nonzero(face); cx = fx.mean(); xs = (np.arange(w) - cx)[None] * face; ys = (np.arange(h) - fy.mean())[:, None] * face
    for i, l in enumerate(L):
        real = DIM * lin + k[i] * tl[i]; o = lin * f16(f'{out}/mul_{i}.f16', h, w) + f16(f'{out}/lamp_{i}.f16', h, w)
        v = np.array(l['pos'], np.float32) - pos; r2 = (v * v).sum(-1); lam = lin * (np.maximum((v * nd).sum(-1), 0) / r2 ** 1.5)[..., None]; q = (k[i] * tl[i])[al > .9]; m = lam[al > .9]; lam = lam * (q * m).sum() / max((m * m).sum(), 1e-9)
        near = np.linalg.norm(pos - np.array(l['pos']), axis=-1) < .07; keep = ~near[..., None]; F = [film(x * keep) for x in (real, o, DIM * lin, DIM * lin + lam)]
        with torch.no_grad(): lp = [float(net(ten(F[0]), ten(x))) for x in F[1:]]
        e = [float(np.abs(x - F[0])[face].mean()) for x in F[1:]]; rows.append(lp + e)
        A, B = (k[i] * tl[i]).mean(-1), (o - DIM * lin).mean(-1); ca = np.array([(A * xs).sum(), (A * ys).sum()]) / max(A[face].sum(), 1e-6); cb = np.array([(B * xs).sum(), (B * ys).sum()]) / max(B[face].sum(), 1e-6); hw = np.ptp(fx) / 2
        side += float(np.linalg.norm(ca - cb) < .18 * hw or (np.dot(ca, cb) > .9 * np.linalg.norm(ca) * np.linalg.norm(cb)))
        # Nose shadow: where the lamp is blocked within 6 cm of the nose tip; compare the direction from the tip to its middle.
        n = t.map('normal'); un = lambda q, N: q / np.maximum((np.maximum((v * N).sum(-1), 0) / r2 ** 1.5) * k[i], 1e-6); tip = np.unravel_index(np.argmin(np.where(face, -pos[..., 2], 9)), (h, w)); d3 = np.linalg.norm(pos - pos[tip], axis=-1); zone = face & (d3 < .06) & ((v * n).sum(-1) / np.sqrt(r2) > .25)
        def direc(q):
            u = un(q, n); lit = np.percentile(u[zone], 85) if zone.sum() > 200 else 0; sh = zone & (u < .4 * lit); return None if sh.sum() < 120 else np.array([np.nonzero(sh)[1].mean() - tip[1], np.nonzero(sh)[0].mean() - tip[0]])
        da, db = direc(A), direc(B)
        if da is not None: shn += 1; shadow += float(db is not None and np.dot(da, db) > np.cos(np.radians(35)) * np.linalg.norm(da) * np.linalg.norm(db))
        if i in (2, 6, 12, 17): cv2.imwrite(f'{out}/pair_{i}.jpg', (np.hstack(F) * 255).astype(np.uint8)[..., ::-1])
    r = np.array(rows); m = r.mean(0); c1 = m[0] < m[1] and m[0] < m[2] and m[3] < m[4] and m[3] < m[5]; c2 = side >= 23 and shadow >= .92 * shn; allok &= bool(c1 and c2)
    print(f"{'ok  ' if c1 else 'FAIL'} C1 {s}: LPIPS ours {m[0]:.3f}, untouched {m[1]:.3f}, plain shading {m[2]:.3f}; face error ours {m[3]:.3f}, untouched {m[4]:.3f}, plain {m[5]:.3f}; best of three on {int((r[:, 0] == r[:, :3].min(1)).sum())} of 24 lamps")
    print(f"{'ok  ' if c2 else 'FAIL'} C2 {s}: bright side right on {side:.0f} of 24, nose shadow right on {shadow:.0f} of {shn} lamps that cast one", flush=True)
if not subs: print('FAIL no finished truth subject in data/truth yet')
sys.exit(0 if allok else 1)
