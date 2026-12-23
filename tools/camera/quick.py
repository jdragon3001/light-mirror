"""Fast look at one run.ts output: unseen strips, own noise against ours. python tools/camera/quick.py out/c11/a.rgb"""
import sys, json, numpy as np
sys.path.insert(0, 'tools/camera'); from truth import *
f = sys.argv[1]; j = json.load(open(f+'.json')); L = lambda p: np.fromfile(p, np.uint8).reshape(-1, j['h'], j['w'], 3)
s = L(f+'.src'); m = unseen(still(ycc(s)[..., 0])); show(measure(s, m, least=1500), 'camera'); show(measure(L(f), m, least=1500), 'ours')
print('meter', [[round(v*255, 2) for v in r] for r in j['sigma']], j['rho'])
