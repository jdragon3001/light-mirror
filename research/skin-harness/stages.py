"""Where fine detail is lost: the tile rule of checks/c10_detail.ts applied after every step.  .venv/bin/python research/skin-harness/stages.py <dump folder> <person>... (dumps: stages.ts)"""
import sys, glob, json, numpy as np
from scipy.ndimage import uniform_filter as box, zoom
D, who = sys.argv[1], sys.argv[2:]; T = 24
srgb = lambda c: np.where(c <= .04045, c / 12.92, ((np.maximum(c, 0) + .055) / 1.055) ** 2.4); lum = lambda a: a[..., :3] @ np.array([.2126, .7152, .0722], np.float32)
def rd(pat):
    f = glob.glob(f'{D}/{pat}.*x*.*')[0]; w, h = map(int, f.split('.')[-2].split('x')); t = {'u8': np.uint8, 'f16': np.float16, 'f32': np.float32}[f.split('.')[-1]]; return np.fromfile(f, t).reshape(h, w, 4).astype(np.float32)
for w in who:
    pic = lum(srgb(rd(f'{w}.color') / 255)) + 1e-4; H, W = pic.shape; m = json.load(open(f'data/gbuf/{w}/meta.json')); aw, ah = m.get('maps', {}).get('alpha', [W, H]); al = np.fromfile(f'data/gbuf/{w}/alpha.f32', np.float32).reshape(ah, aw)
    fit = lambda a: a if a.shape[:2] == (H, W) else a[(np.arange(H) * a.shape[0] // H)][:, (np.arange(W) * a.shape[1] // W)]
    al = fit(al); pw, ph = m.get('maps', {}).get('parts', [W, H]); parts = fit(np.fromfile(f'data/gbuf/{w}/parts.u8', np.uint8).reshape(ph, pw)); ho = rd(f'{w}.full.cam.histA'); r = np.stack([ho[..., 0] + 1.402 * ho[..., 2], ho[..., 0] - .344136 * ho[..., 1] - .714136 * ho[..., 2], ho[..., 0] + 1.772 * ho[..., 1]], -1)
    S = {'cleaned picture': lum(srgb(r)), 'shine off (base)': lum(rd(f'{w}.full.base')), 'skin colour': lum(rd(f'{w}.full.albP')), 'lamp, no shine': lum(rd(f'{w}.noshine.lamp')), 'lamp, all': lum(rd(f'{w}.full.lamp')), 'output, no glare': lum(srgb(rd(f'{w}.noglare.out') / 255)), 'output, no grain': lum(srgb(rd(f'{w}.nograin.out') / 255)), 'output, no shine': lum(srgb(rd(f'{w}.noshine.out') / 255)), 'output': lum(srgb(rd(f'{w}.full.out') / 255))}
    g = fit(rd(f'{w}.full.guide')); edge = g[..., 0] / np.maximum(g[..., 2], 1e-4); bp = box(pic, 5); u = pic / bp - 1; rows = {k: [] for k in S}; meta = []; out = S['output'] + 1e-4; bo = box(out, 5)
    rel = {k: (v + 1e-4) / box(v + 1e-4, 5) - 1 for k, v in S.items()}
    for y in range(0, H - T + 1, T):
        for x in range(0, W - T + 1, T):
            q = np.s_[y:y + T, x:x + T]
            if (al[q] < .98).any() or (bo[q] > .6).any() or (bo[q] < .004).any() or (bp[q] > .8).any() or (bp[q] < .004).any(): continue
            a = u[q].ravel(); xx = (a * a).sum(); v = rel['output'][q].ravel()
            if np.sqrt(xx / T / T) <= .012 or (a * v).sum() / np.sqrt(xx * (v * v).sum()) <= .5: continue
            p = np.bincount(parts[q].ravel(), minlength=9); meta.append((['room', 'skin', 'hair', 'eye', 'lips', 'cloth', 'glasses', 'mouth', 'hand'][p.argmax()], edge[q].mean(), np.sqrt(xx / T / T), x, y, pic[q].mean()))
            for k in S: rows[k].append((a * rel[k][q].ravel()).sum() / xx)
    R = {k: np.array(v) for k, v in rows.items()}; part = np.array([z[0] for z in meta]); ed = np.array([z[1] for z in meta]); st = np.array([z[2] for z in meta]); L = lambda r: f'{100 * (1 - np.median(r)):6.1f}' if len(r) > 5 else '     -'
    G = {'all': part != '', **{p: part == p for p in ('skin', 'hair', 'cloth', 'glasses')}, 'skin, calm light': (part == 'skin') & (ed < .4), 'skin, light edge': (part == 'skin') & (ed >= .4), 'skin, faint': (part == 'skin') & (st < np.median(st)), 'skin, strong': (part == 'skin') & (st >= np.median(st))}
    print(f'\n{w}: detail lost %, middle tile'); print(' ' * 20 + ''.join(f'{k[:15]:>17s}' for k in G)); print(' ' * 20 + ''.join(f'{int(v.sum()):17d}' for v in G.values()))
    for k in S: print(f'{k:20s}' + ''.join(f'{L(R[k][v]):>17s}' for v in G.values()))
