"""Splits the loss of fine contrast (C10) by stage, part and lamp, from the files dump.ts wrote. .venv/bin/python research/skin-harness/detail.py out/diag bald redhair glasses"""
import sys, glob, os, numpy as np
from scipy.ndimage import uniform_filter
D, names = sys.argv[1], sys.argv[2:]; W3 = np.array([.2126, .7152, .0722]); LW = np.array([.299, .587, .114]); T = 24
def load(pre):
    f = glob.glob(f'{D}/{pre}.*x*.*'); f = [x for x in f if os.path.basename(x)[len(pre) + 1:].count('.') == 1]; w, h = map(int, f[0].split('.')[-2].split('x')); k = f[0].split('.')[-1]
    return np.fromfile(f[0], {'u8': np.uint8, 'f16': np.float16, 'f32': np.float32}[k]).reshape(h, w, 4).astype(np.float32)
dec = lambda e: np.where(e <= .04045, e / 12.92, ((np.maximum(e, 0) + .055) / 1.055) ** 2.4)
PIV, CON, KN, WH = .2140411, 1.35, .4, 2.
def undo(v):
    TT = (WH - KN) / (1 - KN); u = np.clip((v - KN) / (1 - KN), 0, 1); y = np.where(v > KN, KN + (1 - KN) * 2 * u / (1 - u + np.sqrt((1 - u) ** 2 + 4 * u / TT ** 2)), np.maximum(v, 0)); return PIV * (y / PIV) ** (1 / CON)
def curve(L): # light -> sRGB-linear picture value
    TT = (WH - KN) / (1 - KN); y = PIV * (np.maximum(L, 0) / PIV) ** CON; t = np.clip((y - KN) / (1 - KN), 0, TT); return np.where(y > KN, KN + (1 - KN) * t * (1 + t / TT ** 2) / (1 + t), y)
rel = lambda a: a / uniform_filter(a, 5, mode='nearest') - 1
def tiles(a): h, w = a.shape; return a[:h // T * T, :w // T * T].reshape(h // T, T, w // T, T).swapaxes(1, 2).reshape(-1, T * T)
def up(a, w, h): return a if a.shape[1] == w else a[np.minimum((np.arange(h) + .5) * a.shape[0] / h, a.shape[0] - 1).astype(int)][:, np.minimum((np.arange(w) + .5) * a.shape[1] / w, a.shape[1] - 1).astype(int)]
PART = ['room', 'skin', 'hair', 'eye', 'lips', 'cloth', 'glasses', 'teeth', 'hand']
med = lambda x: f'{100 * (1 - np.median(x)):6.1f}' if len(x) > 4 else '     -'
def slope(u, v): return (u * v).sum(1) / (u * u).sum(1)
for n in names:
    col = load(f'{n}.color')[..., :3] / 255; h, w = col.shape[:2]; pw, ph = (w, h) if w == 1280 else (1280, 720); al = np.fromfile(f'data/gbuf/{n}/alpha.f32', np.float32); al = al.reshape(h, w) if al.size == w * h else up(al.reshape(ph, pw), w, h)
    parts = tiles(up(np.fromfile(f'data/gbuf/{n}/parts.u8', np.uint8).reshape(ph, pw), w, h)); part = np.array([np.bincount(p, minlength=9).argmax() if (np.bincount(p, minlength=9).max() > .85 * T * T) else 99 for p in parts])
    def judge(tag, k, truth=None, colr=col):
        lb = dec(colr) @ W3 + 1e-4; o = dec(load(f'{n}.{tag}.L{k}.out')[..., :3] / 255) @ W3 + 1e-4; U, V = tiles(rel(lb)), tiles(rel(o)); bs, os_ = tiles(uniform_filter(lb, 5, mode='nearest')), tiles(uniform_filter(o, 5, mode='nearest'))
        c = (U * V).sum(1) / np.sqrt((U ** 2).sum(1) * (V ** 2).sum(1)); ok = (tiles(al).min(1) >= .98) & (bs.max(1) < .8) & (bs.min(1) > .004) & (os_.max(1) < .6) & (os_.min(1) > .004) & (np.sqrt((U ** 2).mean(1)) > .012) & (c > .5); return ok, U, V, o
    print(f'\n== {n} {w}x{h}: loss of fine contrast, % (middle tile), against the picture')
    scene = load(f'{n}.full.L0.cam.scene')[..., :3]; hist = load(f'{n}.full.L0.cam.histA')[..., :3]; clean = load(f'{n}.full.L0.cam.clean')[..., :3]; base = np.exp(load(f'{n}.full.L0.base')[..., 3]) - .004 + 1e-4; alb = load(f'{n}.full.L0.albP')[..., :3]; mul = load(f'{n}.full.L0.mul')[..., :3]
    rgb = lambda y: np.stack([y[..., 0] + 1.402 * y[..., 2], y[..., 0] - .344136 * y[..., 1] - .714136 * y[..., 2], y[..., 0] + 1.772 * y[..., 1]], -1)
    pic = dec(col) @ W3 + 1e-4; Uc = tiles(rel(dec(np.clip(rgb(hist), 0, 1)) @ W3 + 1e-4)); Us, Ucl, Ub, Ua = [tiles(rel(x)) for x in (scene @ W3 + 1e-4, clean @ W3 + 1e-4, base, alb @ W3 + 1e-4)]
    print('stage            : cleaner(pic) scene->cleanlight  ->base  ->albedo | out light(k(Lm+add)) lampdiff share spec/lamp | same through curve | real out(=check)')
    for k in range(3):
        ok, U, V, o = judge('full', k); lamp = load(f'{n}.full.L{k}.lamp')[..., :3]; spec = load(f'{n}.spec.L{k}.lamp')[..., :3]; ex = load(f'{n}.full.L{k}.cam.expoA')[0, 0]; K = ex[:3] * 2 ** ex[3]
        light = K * (scene * mul + lamp); ideal = K * (scene * mul + np.maximum(lamp - spec, 0) * ((scene @ W3 + 1e-4) / (alb @ W3 + 1e-4) * uniform_filter(alb @ W3 + 1e-4, 5) / uniform_filter(scene @ W3 + 1e-4, 5))[..., None] + spec)
        Ul, Uld = tiles(rel(light @ W3 + 1e-4)), tiles(rel(np.maximum(lamp - spec, 0) @ W3 + 1e-4)); Ucv = tiles(rel(curve(light) @ W3 + 1e-4)); Uid = tiles(rel(ideal @ W3 + 1e-4)); Uidc = tiles(rel(curve(ideal) @ W3 + 1e-4)); Uscl = tiles(rel(scene @ W3 + 1e-4)); Vl = tiles(rel(undo(dec(load(f'{n}.full.L{k}.out')[..., :3] / 255)) @ W3 + 1e-4))
        sh = tiles((lamp @ W3) / ((scene * mul + lamp) @ W3 + 1e-6)).mean(1); sp = tiles((spec @ W3) / (lamp @ W3 + 1e-6)).mean(1); lvl = tiles(o).mean(1)
        for pi in [None, 1, 2, 5]:
            m = ok & (part == pi) if pi else ok
            if m.sum() < 5: continue
            s = lambda a, b: med(slope(a[m], b[m]))
            print(f"L{k} {PART[pi] if pi else 'all':6s} n{m.sum():4d}: cleaner {s(U, Uc)} albedo {s(Uscl, Ua)} (base {s(Uscl, Ub)}, cleanlight {s(Uscl, Ucl)}) | lamp diffuse {s(Uscl, Uld)} light {s(Uscl, Ul)} perfect-albedo light {s(Uscl, Uid)} | curve(light) {s(U, Ucv)} curve(perfect) {s(U, Uidc)} | CHECK {s(U, V)}  in light {s(Uscl, Vl)} | lamp share {np.median(sh[m]):.2f} shine/lamp {np.median(sp[m]):.2f} level {np.median(lvl[m]):.2f} rms {100 * np.median(np.sqrt((U[m] ** 2).mean(1))):.1f}%")
    ok, U, V, o = judge('full', 0)
    print('switches, L0:', *[f"{t} {med(np.concatenate([slope(x[1][x[0]], x[2][x[0]]) for x in [judge(t, 0)]]))}" for t in ('full', 'nobloom', 'norelief', 'nograin', 'noclean')])
    if glob.glob(f'{D}/{n}.s_marks.color*'):
        tru = load(f'{n}.s_marks.color')[..., :3] / 255; gr = load(f'{n}.s_grain.color')[..., :3] / 255; Ut = tiles(rel(dec(tru) @ W3 + 1e-4))
        for t in ('s_marks', 's_marks_grain'):
            c = load(f'{n}.{t}.color')[..., :3] / 255
            for k in range(2): ok, U, V, o = judge(t, k, colr=c); print(f'made-up picture {t} L{k} n{ok.sum()}: the check says {med(slope(U[ok], V[ok]))}; against the known marks {med(slope(Ut[ok], V[ok]))} (picture itself {med(slope(Ut[ok], U[ok]))})')
    # Marks alone: they are paint of known strength, laid on without regard to the face, so old shadows cannot count as lost detail. 0 = all of the paint came through the relighting.
    if glob.glob(f'{D}/{n}.s_marks.color*'):
        plain = dec(np.clip(rgb(load(f'{n}.full.L0.cam.histA')[..., :3]), 0, 1)) @ W3 + 1e-4; Um = tiles(rel(dec(load(f'{n}.s_marks.color')[..., :3] / 255) @ W3 + 1e-4) - rel(plain))
        for t in ('s_marks', 's_marks_grain'):
            for k in range(2):
                ok, U, V, o = judge(t, k, colr=load(f'{n}.{t}.color')[..., :3] / 255); A = tiles(rel(load(f'{n}.{t}.L{k}.albP')[..., :3] @ W3 + 1e-4)); m = ok & (part == 1); base_ = (U[m] * Um[m]).sum() / (Um[m] ** 2).sum()
                q = lambda X: 100 * (1 - (X[m] * Um[m]).sum() / (Um[m] ** 2).sum() / base_); print(f'marks alone {t} L{k} skin n{m.sum()}: lost in the output {q(V):.1f}%, in albedo (1/1.35 expected from the camera curve) {q(A * 1.35):.1f}%')
