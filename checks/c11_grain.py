"""C11: grain in newly lit places matches this camera's own at that brightness: strength, size and colour within 15%, new every frame.
Run from the project root: ../../plans/tools/heavy --kind cpu --mem 6 -- .venv/bin/python checks/c11_grain.py [clip ...]   (needs data/vcd2, see data/SOURCES.md)
The engine learns the noise from every other 128-pixel strip of the first 38 frames. This judge has its own measuring code (tools/camera/truth.py)
and looks only at the other strips of later frames: there it compares the output, at its new brightness, with the untouched camera at that same brightness."""
import sys, os, json, subprocess, glob, numpy as np
sys.path.insert(0, 'tools/camera'); from truth import measure, still, unseen, ycc, size
os.makedirs('out/c11', exist_ok=True); clips = sys.argv[1:] or sorted(c for c in glob.glob('data/vcd2/*.mkv') if os.path.getsize(c) > 4e7)
N, rows, fail = 24, [], 0
for clip in clips:
    name = os.path.basename(clip)[:12]; own = None; wide = '1920' in subprocess.run(['ffprobe', '-v', 'quiet', '-show_entries', 'stream=width', '-of', 'csv=p=0', clip], capture_output=True, text=True).stdout
    for mode in ('same', 'lamp', 'dim', 'cover'):
        f = f'out/c11/{name}_{mode}.rgb'
        if not (os.environ.get('REUSE') and os.path.exists(f)):
            r = subprocess.run(['npx', 'tsx', 'tools/camera/run.ts', clip, f, mode, '38', str(N)], capture_output=True, text=True, env=dict(os.environ, CROP='1280:720:320:200' if wide else '1280:720:0:0')); print(r.stdout.strip(), r.stderr.strip()[-600:], flush=True)
            if r.returncode: sys.exit('the engine failed on ' + clip)
        j = json.load(open(f + '.json')); w, h = j['w'], j['h']; load = lambda p: np.fromfile(p, np.uint8).reshape(-1, h, w, 3)
        out = load(f)
        if own is None:
            src = load(f + '.src'); same = int(np.abs(out.astype(np.int16) - src).max()); fail += same > 1; print(f'{name} untouched picture differs by at most {same} of 255', 'ok' if same <= 1 else 'FAIL')
            st = still(ycc(src)[..., 0]); mask = unseen(st); own = measure(src, mask); left = measure(src, st & ~mask)
            both = [i for i in own['bins'] if i in left['bins']]; self_ = [abs(np.log(own['bins'][i]['sigma'] / left['bins'][i]['sigma'])) for i in both]
            if both: print(f'{name} camera against itself, unseen strips to seen strips: strength differs by {100 * np.median(self_):.0f}% (middle)')
        else:
            got = measure(out, mask)
            for i, b in got['bins'].items():
                t = own['bins'].get(i)
                if not t: continue
                q = b['sigma'] / t['sigma']; col = (b['sigma'][1:].mean() / b['sigma'][0]) / (t['sigma'][1:].mean() / t['sigma'][0]); sz = size(b['acf'][0]) / size(t['acf'][0]); sc = size(b['acf'][1:].mean(0)) / size(t['acf'][1:].mean(0))
                rows.append((name, mode, b['v'], q[0], col, sz, sc, b['rho'], t['rho'], b['n'])); print(f"{name} {mode:5s} brightness {b['v']:.2f}: strength x{q[0]:.2f} ({b['sigma'][0]*255:.2f} for {t['sigma'][0]*255:.2f}) colour x{col:.2f} size x{sz:.2f} colour size x{sc:.2f} frame to frame {b['rho']:.2f} for {t['rho']:.2f}", flush=True)
        if mode != 'lamp' and not os.environ.get('KEEP'): os.remove(f)
        if mode != 'same' or not os.environ.get('KEEP'): os.path.exists(f + '.src') and mode != 'lamp' and os.remove(f + '.src')
A = np.array([r[3:7] for r in rows]); E = np.abs(np.log(A)); lim = np.log(1.15)
print('\nstrength, colour, size, colour size: middle error %', np.round(100 * (np.exp(np.median(E, 0)) - 1), 1).tolist(), '| share of places within 15%', np.round((E < lim).mean(0), 2).tolist())
for k, mode in [(k, m) for k in sorted({r[0] for r in rows}) for m in ('lamp', 'dim', 'cover')]:
    s = [r for r in rows if r[0] == k and r[1] == mode]
    if s: g = np.exp(np.average(np.log([r[3:7] for r in s]), axis=0, weights=[r[9] for r in s])); ok = bool((abs(np.log(g[:3])) < lim).all()) and max(r[7] for r in s) < 0.95; fail += not ok; print(k, mode, 'by area: strength x%.2f colour x%.2f size x%.2f colour size x%.2f' % tuple(g), 'ok' if ok else 'FAIL')
print('C11', 'PASS' if not fail else f'FAIL ({fail})'); sys.exit(fail > 0)
