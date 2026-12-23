"""Where our lamp light differs from the exact light: ours / truth per part of the picture and per colour, from the last run of checks/c01_c02_truth.py.   truth_ratio.py <subject> [_m]"""
import json, os, sys, numpy as np
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..')); sys.path.insert(0, R + '/tools'); from truth import Truth
s = sys.argv[1]; sfx = sys.argv[2] if len(sys.argv) > 2 else ''; t = Truth(s); h, w = t.h, t.w; J = json.load(open(f'{R}/out/checks/{s}{sfx}/jobs.json'))['lamps']; al = t.map('alpha'); pa = t.map('parts')
P = {'skin': (pa == 1) & (al > .98), 'hair': (pa == 2) & (al > .98), 'cloth': np.isin(pa, (5, 6, 7)) & (al > .98), 'room': al < .02}
print('part ids', np.unique(pa, return_counts=True)); alb = t.map('albedo')
print('true albedo', {k: np.round(np.median(alb[m], 0), 3).tolist() for k, m in P.items() if m.sum()})
for i, l in enumerate(J):
    f = f'{R}/out/checks/{s}{sfx}/lamp_{i}.f16'; o = np.fromfile(f, np.float16).reshape(h, w, 4)[..., :3].astype(np.float32); x = t.lamp(i) * l['rgb'][0]; row = []
    for k, m in P.items():
        q = m & (x.mean(-1) > .15 * np.percentile(x.mean(-1)[m], 90)) if m.sum() else m
        row.append(f"{k} " + '/'.join(f'{v:.2f}' for v in (np.median(o[q] / np.maximum(x[q], 1e-6), 0) if q.sum() else [0, 0, 0])))
    print(i, 'az', t.lamps['lamps'][i]['azimuth'], 'el', t.lamps['lamps'][i]['elevation'], ' | '.join(row))
a = np.fromfile(f'{R}/out/checks/{s}{sfx}/albP.f16', np.float16).reshape(h, w, 4)[..., :3].astype(np.float32); ar = np.fromfile(f'{R}/out/checks/{s}{sfx}/albR.f16', np.float16).reshape(h, w, 4)[..., :3].astype(np.float32)
print('our albedo', {k: np.round(np.median((ar if k == 'room' else a)[m], 0), 3).tolist() for k, m in P.items() if m.sum()})
for n in (0, 2, 12):
    for k in ('irr', 'spec'):
        x = np.fromfile(f'{R}/out/checks/{s}{sfx}/{k}_{n}.f16', np.float16).reshape(h, w, 4)[..., :3].astype(np.float32); print(n, k, {q: np.round(np.median(x[m], 0), 3).tolist() for q, m in P.items() if m.sum()})
