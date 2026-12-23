"""Core ML against the PyTorch walk it was made from, plus load time.  check.py <name.mlpackage> [ne|gpu]"""
import sys, time, numpy as np, coremltools as ct
p = sys.argv[1]; cu = {'ne': ct.ComputeUnit.CPU_AND_NE, 'gpu': ct.ComputeUnit.CPU_AND_GPU}[sys.argv[2] if len(sys.argv) > 2 else 'ne']; r = np.load(p.replace('.mlpackage', '.ref.npz'))
t = time.time(); m = ct.models.MLModel(p, compute_units=cu); print(cu.name, 'load s', round(time.time() - t, 1), flush=True); ts = []
for _ in range(15): t = time.time(); q = m.predict({'image': r['x']}); ts.append((time.time() - t) * 1000)
print(cu.name, 'ms median', round(np.median(ts[3:]), 1), 'fastest', round(min(ts), 1))
for k in q: print(k, 'mean difference', round(float(abs(q[k] - r[k]).mean()), 5), 'mean size', round(float(abs(r[k]).mean()), 3), 'finite', bool(np.isfinite(q[k]).all()))
