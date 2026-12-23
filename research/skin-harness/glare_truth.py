"""Does an exact picture with a lamp in it 'lose' fine contrast in C10? The same tiles and slope as the check, on Blender pictures (no engine in it), with and without lens glare put on the true light.
.venv/bin/python research/skin-harness/glare_truth.py emily_fair woman_brown"""
import sys, numpy as np; sys.path[:0] = ['tools', 'research/skin-harness']
from truth import Truth; from scipy.ndimage import uniform_filter, zoom, gaussian_filter
W3 = np.array([.2126, .7152, .0722]); PIV, CON, KN, WH, T = .2140411, 1.35, .4, 2., 24
def curve(L): TT = (WH - KN) / (1 - KN); y = PIV * (np.maximum(L, 0) / PIV) ** CON; t = np.clip((y - KN) / (1 - KN), 0, TT); return np.where(y > KN, KN + (1 - KN) * t * (1 + t / TT ** 2) / (1 + t), y)
rel = lambda a: a / uniform_filter(a, 5, mode='nearest') - 1
def tiles(a): h, w = a.shape; return a[:h // T * T, :w // T * T].reshape(h // T, T, w // T, T).swapaxes(1, 2).reshape(-1, T * T)
def glare(L, share=.08): # a wide halo: 5 Gaussians, each twice as wide and a little weaker; light is only moved, never made
    h, w = L.shape[:2]; s = L[:h // 4 * 4, :w // 4 * 4].reshape(h // 4, 4, w // 4, 4, 3).mean((1, 3)); g = sum(np.stack([gaussian_filter(s[..., c], r / 4, mode='constant') for c in range(3)], -1) * .72 ** i for i, r in enumerate((8, 16, 32, 64, 128))) / sum(.72 ** i for i in range(5)); z = np.stack([zoom(g[..., c], (h / g.shape[0], w / g.shape[1]), order=1) for c in range(3)], -1); return z * share
def score(ref, out, al, pick=None):
    a, b = ref @ W3 + 1e-4, out @ W3 + 1e-4; U, V, bs, os_ = tiles(rel(a)), tiles(rel(b)), tiles(uniform_filter(a, 5)), tiles(uniform_filter(b, 5)); c = (U * V).sum(1) / np.sqrt((U ** 2).sum(1) * (V ** 2).sum(1) + 1e-20)
    ok = (tiles(al).min(1) >= .98) & (bs.max(1) < .8) & (bs.min(1) > .004) & (os_.max(1) < .6) & (os_.min(1) > .004) & (np.sqrt((U ** 2).mean(1)) > .012) & (c > .5) if pick is None else pick
    return 100 * (1 - np.median((U * V).sum(1)[ok] / (U ** 2).sum(1)[ok])) if ok.sum() > 5 else np.nan, ok
for name in sys.argv[1:]:
    t = Truth(name); al = t.map('alpha'); skin = al > .98; amb = np.asarray(t.ambient if not callable(t.ambient) else t.ambient(), np.float32)[..., :3]; amb = amb * .25 / np.median((amb @ W3)[skin]); before = curve(amb); print(f'== {name} {amb.shape}')
    for i, l in enumerate(t.lamps['lamps']):
        x = np.asarray(t.lamp(i), np.float32)[..., :3]; lit = (x @ W3)[skin]; m = np.median(lit)
        if m < .3 * np.percentile(lit, 90): continue # half the face in shadow: few tiles
        lamp = x * .25 * .65 / m; L = .35 * amb + lamp; orb = (x @ W3).max() / m; G = glare(np.minimum(lamp, 400.)); LG = .35 * amb + .92 * lamp + G; k = 1.0
        plain, ok = score(before, curve(k * L), al); g, okg = score(before, curve(k * LG), al)
        v = np.clip(uniform_filter((G @ W3), 5) / uniform_filter(LG @ W3 + 1e-4, 5), 0, .95); veiled = amb + (uniform_filter(amb @ W3, 5) * v / (1 - v))[..., None]; fair, okf = score(curve(veiled), curve(k * LG), al)
        soft, _ = score(curve(veiled), curve(k * (.35 * amb + G + .92 * np.stack([uniform_filter(lamp[..., c], 3) for c in range(3)], -1))), al)
        if ok.sum() > 20: print(f"lamp {i:2d} az {l.get('azimuth')} el {l.get('elevation')} n{ok.sum():4d}/{okf.sum()}: the exact picture 'loses' {plain:6.1f}% without glare, {g:6.1f}% with; same glare on both sides {fair:6.1f}% ; that, with the lamp light softened {soft:6.1f}% | glare share on the face {100 * np.median(v[skin]):.0f}%")
