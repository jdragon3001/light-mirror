"""What does an exact relight score in C10 when the photo itself had hard one-sided light, as on `bald`? Blender pictures only, no engine: photo = weak room light + one hard lamp;
new picture = that photo's light dimmed to 35% + another lamp, both exact. Detail of the old light (its shadow edges, its shading of pores) rightly fades; the check counts it as lost.
.venv/bin/python research/skin-harness/old_light_truth.py woman_brown emily_fair man_deep_beard"""
import sys, io, contextlib, numpy as np
argv = sys.argv[1:]; sys.argv = sys.argv[:1]
sys.path[:0] = ['tools', 'research/skin-harness']; from glare_truth import Truth, score, curve, W3, tiles, rel
from scipy.ndimage import uniform_filter
for name in argv:
    t = Truth(name); al = t.map('alpha'); skin = al > .98; amb = np.asarray(t.ambient if not callable(t.ambient) else t.ambient(), np.float32)[..., :3]; amb = amb * .25 / np.median((amb @ W3)[skin]); N = len(t.lamps['lamps']); X = []
    for i in range(N): x = np.asarray(t.lamp(i), np.float32)[..., :3]; X.append(np.minimum(x * .25 / max(np.percentile((x @ W3)[skin], 75), 1e-6), 50.))
    res = {'even': [], 'hard': []}; calm, edge = [], []
    for j in range(-1, N):
        old = amb if j < 0 else .12 * amb + X[j]
        for i in range(N):
            if i == j: continue
            out = curve(.35 * old + .65 * X[i]); r, ok = score(curve(old), out, al)
            if ok.sum() < 20: continue
            res['even' if j < 0 else 'hard'].append(r)
            if j >= 0: # split by how much the old light itself changes inside the tile
                l = np.log(uniform_filter((old @ W3) / np.maximum(amb @ W3, 1e-3), 5) + 1e-3); s = tiles(l).std(1); m = np.median(s[ok])
                for lst, q in ((calm, ok & (s <= m)), (edge, ok & (s > m))):
                    v, _ = score(curve(old), out, al, q); lst.append(v)
    f = lambda a: f'{np.nanmedian(a):.1f}% (a quarter below {np.nanpercentile(a, 25):.1f}, a quarter above {np.nanpercentile(a, 75):.1f}; {len(a)} lamp pairs)' if len(a) else 'no usable tiles'
    print(f"{name}: an exact relight 'loses': photo in even light {f(res['even'])}; photo in hard side light {f(res['hard'])}; in that, tiles where the old light is calm {f(calm)}, where it changes {f(edge)}", flush=True)
