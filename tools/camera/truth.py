"""The judge: what this camera's noise really is, measured apart from the engine's own meter. Y, Cb, Cr (BT.601) in 0..1 code values.
truth(frames) finds still pixels over time, then gives noise strength per brightness, grain size and frame-to-frame likeness."""
import numpy as np, subprocess, cv2; cv2.setNumThreads(2)
M = np.array([[.299, .587, .114], [-.168736, -.331264, .5], [.5, -.418688, -.081312]])
def read(path, n=60, skip=0):
    w, h = [int(x) for x in subprocess.run(['ffprobe', '-v', 'quiet', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path], capture_output=True, text=True).stdout.strip().split(',')[:2]]
    b = subprocess.run(['ffmpeg', '-v', 'quiet', '-i', path, '-vf', f'select=gte(n\\,{skip})', '-fps_mode', 'passthrough', '-frames:v', str(n), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
    return np.frombuffer(b, np.uint8).reshape(-1, h, w, 3)
def ycc(f): return (f.astype(np.float32) / 255) @ M.T.astype(np.float32)
def still(Y):
    """Pixels whose smoothed brightness never moves more than noise would, in flat parts of the picture."""
    s = np.stack([cv2.boxFilter(y, -1, (15, 15)) for y in Y]); s -= s.mean((1, 2), keepdims=True)
    rng = s.std(0); m = np.median(Y, 0); g = cv2.GaussianBlur(m, (0, 0), 2.0); gr = np.hypot(cv2.Sobel(g, -1, 1, 0) / 8, cv2.Sobel(g, -1, 0, 1) / 8)
    ok = (rng < max(0.0035, np.percentile(rng, 25))) & (gr < 0.004)
    return cv2.erode(ok.astype(np.uint8), np.ones((9, 9))).astype(bool)
def acf(D, mask, lags=9):
    """Likeness of neighbours at 0..lags-1 pixels, across and down, from still pixels only."""
    out = []
    for ax in (1, 0):
        r = []
        for k in range(lags):
            a = D[:, :, :-k or None] if ax else D[:, :-k or None]; b = D[:, :, k:] if ax else D[:, k:]
            q = (mask[:, :-k or None] & mask[:, k:]) if ax else (mask[:-k or None] & mask[k:]); r.append((a * b)[:, q].mean())
        out.append(np.array(r) / r[0])
    return np.array(out)
def size(a): return 1 + 2 * np.clip(a[:, 1:], 0, 1).sum(1).mean()  # grain size in pixels: how many neighbours move together
def blocks(v, k=16):
    h, w = v.shape[-2] // k * k, v.shape[-1] // k * k; return v[..., :h, :w].reshape(*v.shape[:-2], h // k, k, w // k, k)
def unseen(mask, strip=128):  # the strips the engine's meter never looked at
    return mask & ((np.arange(mask.shape[1]) // strip) % 2 == 1)
def lowcut(d):  # drop flicker and exposure drift, keep grain and blotches
    return np.stack([x - cv2.blur(x, (65, 65)) for x in d])
def measure(F, mask=None, bins=16, far=6, least=3000):
    """far: frame distance at which noise has forgotten itself. F: frames x h x w x 3, uint8."""
    V = ycc(F); mask = still(V[..., 0]) if mask is None else mask; lev = V[..., 0].mean(0); out = {'mask': mask, 'bins': {}, 'level': lev}
    d1 = lowcut(V[1:, ..., 0] - V[:-1, ..., 0]); df = [lowcut(V[far:, ..., c] - V[:-far, ..., c]) for c in range(3)]
    for i in range(bins):
        m = mask & (np.floor(lev * bins) == i)
        if m.sum() < least: continue
        vf = np.array([(x[:, m] ** 2).mean() for x in df])
        out['bins'][i] = dict(n=int(m.sum()), v=float(lev[m].mean()), sigma=np.sqrt(vf / 2), rho=float(1 - (d1[:, m] ** 2).mean() / max(vf[0], 1e-12)), acf=np.stack([acf(x, m) for x in df]))
    return out
def show(t, name=''):
    print(name, 'still share %.2f' % t['mask'].mean())
    for i, b in t['bins'].items(): print(f"  v {b['v']:.2f} n {b['n']:7d}  sigma/255 Y {b['sigma'][0]*255:.2f} Cb {b['sigma'][1]*255:.2f} Cr {b['sigma'][2]*255:.2f}  size Y {size(b['acf'][0]):.1f} Cb {size(b['acf'][1]):.1f} Cr {size(b['acf'][2]):.1f}  keeps {b['rho']:.2f}")
if __name__ == '__main__':
    import sys
    for p in sys.argv[1:]: show(measure(read(p, 24)), p); sys.stdout.flush()
