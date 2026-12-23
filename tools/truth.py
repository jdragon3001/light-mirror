"""Loader for data/truth/<subject> (Blender Cycles ground truth). Formula and units: research/truth.md.
  t = Truth('emily_fair'); lin = t.relit(t.ambient(), {6: 0.8}); t.map('normal'); t.lamps
CLI: python tools/truth.py view <exr>... -o out.png [-e EV] | sheet <subject>... -o out.png"""
import json, os, sys, numpy as np
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'data', 'truth'))
def exr(p):
    """float32 HxWx3 linear Rec.709 (alpha dropped)."""
    import OpenEXR
    with OpenEXR.File(p) as f:
        c = f.channels(); k = next((k for k in ('RGB', 'RGBA') if k in c), None)
        a = c[k].pixels if k else np.stack([c[x].pixels for x in 'RGB'], -1)
    return np.asarray(a, np.float32)[..., :3]
def srgb(x): x = np.clip(x, 0, 1); return np.where(x <= .0031308, x * 12.92, 1.055 * np.maximum(x, 1e-9) ** (1 / 2.4) - .055)
def film(x): return srgb(1 - np.exp(-np.maximum(x, 0) * 1.25))  # soft shoulder, for looking only
class Truth:
    def __init__(s, name, root=ROOT): s.dir = os.path.join(root, name); s.meta = json.load(open(s.dir + '/meta.json')); s.lamps = json.load(open(s.dir + '/lamps.json')); s.w, s.h = s.meta['width'], s.meta['height']
    def ambient(s): return exr(s.dir + '/ambient.exr')
    def lamp(s, i): return exr(s.dir + '/lamp_%02d.exr' % i)  # radiance for radiant intensity 1 W/sr per channel
    def relit(s, ambient=None, lamps={}, dim=1.0):
        """dim*ambient + sum rgb_i*lamp_i, the exact answer (light adds). lamps: {index: scalar or rgb, in W/sr}."""
        x = 0 if ambient is None else ambient * dim
        for i, k in lamps.items(): x = x + s.lamp(i) * np.asarray(k, np.float32)
        return x
    def map(s, n):
        p = f'{s.dir}/{n}'
        if n == 'parts': return np.fromfile(p + '.u8', np.uint8).reshape(s.h, s.w)
        a = np.fromfile(p + '.f32', '<f4'); return a.reshape(s.h, s.w, -1).squeeze()
    def rays(s):
        f = .5 * s.h / np.tan(s.meta['fovY'] / 2); y, x = np.mgrid[:s.h, :s.w]; return np.stack([(x + .5 - s.w / 2) / f, -(y + .5 - s.h / 2) / f, -np.ones((s.h, s.w))], -1).astype(np.float32)
    def position(s, d='depth'): return s.rays() * s.map(d)[..., None]
    def irradiance(s, i, n='normal', d='depth'):
        """Unshadowed irradiance W/m2 from lamp i at 1 W/sr, sphere wholly above the horizon."""
        v = np.array(s.lamps['lamps'][i]['pos'], np.float32) - s.position(d); r2 = (v * v).sum(-1); return np.maximum((v * s.map(n)).sum(-1), 0) / r2 ** 1.5
def main():
    from PIL import Image; a = sys.argv[2:]; o = a[a.index('-o') + 1]; ev = float(a[a.index('-e') + 1]) if '-e' in a else None; names = a[:min(a.index(x) for x in ('-o', '-e') if x in a)]; ims = []
    if sys.argv[1] == 'view':
        for p in names: x = exr(p); g = 2. ** ev if ev is not None else .45 / max(np.percentile(x.mean(-1), 92), 1e-6); print(os.path.basename(p), x.shape, 'gain', round(g, 2)); ims.append(film(x * g))
        c = 1 if len(ims) == 1 else 2 if len(ims) <= 4 else 4
    else:
        for n in names:
            t = Truth(n); am = t.ambient(); g = .35 / np.percentile(am.mean(-1), 85); L = {i: t.lamp(i) for i in (0, 2, 9, 6, 12, 19, 22)}; k = .55 / np.percentile(L[2].mean(-1)[t.map('alpha') > .9], 80)
            ims += [film(am * g)] + [film(am * g * .12 + L[i] * k) for i in (0, 2, 9, 6, 12, 19)] + [t.map('normal') * .5 + .5]
        ims = [np.asarray(Image.fromarray((x * 255).astype(np.uint8)).resize((640, 360), 1)) / 255 for x in ims]; c = 4
    h, w = ims[0].shape[:2]; r = -(-len(ims) // c); S = np.zeros((r * h, c * w, 3))
    for i, x in enumerate(ims): S[i // c * h:(i // c + 1) * h, i % c * w:(i % c + 1) * w] = x
    Image.fromarray((np.clip(S, 0, 1) * 255).astype(np.uint8)).save(o)
if __name__ == '__main__': main()
