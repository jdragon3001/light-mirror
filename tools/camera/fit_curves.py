"""How well does our 3-number curve (contrast, knee, white) describe measured cameras? Run: python tools/camera/fit_curves.py data/camera/curves/dorfCurves.zip"""
import sys, zipfile, numpy as np
from scipy.optimize import least_squares
PIV = 0.2140411
enc = lambda y: np.where(y <= 0.0031308, y*12.92, 1.055*np.maximum(y, 1e-9)**(1/2.4)-0.055)
def fwd(L, c, k, W):
    y = PIV*(np.maximum(L, 0)/PIV)**c; T = (W-k)/(1-k); t = np.maximum(y-k, 0)/(1-k)
    return enc(np.clip(np.where(y > k, k+(1-k)*t*(1+t/T**2)/(1+t), y), 0, 1))
def curves(path):
    L = [l.strip() for l in zipfile.ZipFile(path).read('dorfCurves.txt').decode('latin1').splitlines()]
    return {L[i]: (np.array(L[i+3].split(), float), np.array(L[i+5].split(), float)) for i in range(0, len(L)-5, 6)}
def fit(I, B, fixed=None):
    # exposure is free: only the shape of the curve is ours to know
    f = (lambda p: fwd(I*np.exp(p[0]), *fixed)-B) if fixed else (lambda p: fwd(I*np.exp(p[0]), p[1], p[2], 1+p[3])-B)
    r = least_squares(f, [0.2] if fixed else [0.2, 1.1, 0.5, 0.8], bounds=([-3], [3]) if fixed else ([-3, .5, .2, .02], [3, 2.2, .95, 6]))
    return r.x, np.sqrt(np.mean(r.fun**2))*255
if __name__ == '__main__':
    C = curves(sys.argv[1]); dig = [n for n in C if n.startswith(('dscs', 'optura', 'Sony', 'FP2900'))]; P = []
    for n in dig:
        p, e = fit(*C[n]); P.append(p); print(f'{n:18s} contrast {p[1]:.2f} knee {p[2]:.2f} white {1+p[3]:.2f}  rms {e:.2f}/255')
    m = np.median(P, 0); print('median', np.round([m[1], m[2], 1+m[3]], 2))
    for lab, fx in [('sRGB', (1, .95, 1.0501)), ('median', (m[1], m[2], 1+m[3]))]:
        print(lab, 'fixed, exposure free: median rms', np.round(np.median([fit(*C[n], fx)[1] for n in dig]), 2), 'worst', np.round(max(fit(*C[n], fx)[1] for n in dig), 2))
