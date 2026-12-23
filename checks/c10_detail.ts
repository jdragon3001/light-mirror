// C10: pores, hair and weave stay as sharp after relighting. How much of the picture's own fine contrast survives, tile by tile.
// tsx checks/c10_detail.ts [gbuf folder]... [--sabotage]   (sabotage: the lit picture is softened by one pixel, so it must fail)
import fs from 'node:fs'; import path from 'node:path'; import { device, loadG, sources, readback, LightEngine, FILM, ROOT } from '../tools/host.ts'; import { kelvin } from '../app/src/lights.ts';
const bad = process.argv.includes('--sabotage'); let dirs = process.argv.slice(2).filter(a => !a.startsWith('--')); if (!dirs.length) dirs = fs.readdirSync(path.join(ROOT, 'data/gbuf')).filter(f => !['synth', 'sample'].includes(f)).map(f => path.join(ROOT, 'data/gbuf', f)).filter(f => fs.existsSync(path.join(f, 'meta.json')));
const lin = Float32Array.from({ length: 256 }, (_, i) => { const x = i / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
const lum = (b: Uint8Array, n: number) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = 0.2126 * lin[b[i * 4]] + 0.7152 * lin[b[i * 4 + 1]] + 0.0722 * lin[b[i * 4 + 2]] + 1e-4; return o; };
const box = (a: Float32Array, w: number, h: number, r: number) => { const t = new Float32Array(a.length), o = new Float32Array(a.length); for (let y = 0; y < h; y++) { let s = 0; for (let x = -r; x < w; x++) { s += a[y * w + Math.min(w - 1, x + r)] - (x > 0 ? a[y * w + Math.max(0, x - r - 1)] : 0); if (x === -r) s = a[y * w] * (r + 1); if (x < 0) continue; let q = 0, c = 0; for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < w) { q += a[y * w + xx]; c++; } } t[y * w + x] = q / c; } } for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let q = 0, c = 0; for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < h) { q += t[yy * w + x]; c++; } } o[y * w + x] = q / c; } return o; };
const d = await device(), src = sources(); let fails = 0;
for (const dir of dirs) {
  const g = loadG(d, dir), { w, h } = g, n = w * h, e = new LightEngine(d, src, w, h, { ...FILM }); e.s.roomDim = 0.35; const o = g.meta.face?.origin ?? [0, 0, -0.6];
  const af = fs.readFileSync(path.join(dir, 'alpha.f32')), alpha = new Float32Array(af.buffer.slice(af.byteOffset, af.byteOffset + af.byteLength)), [aw, ah] = g.meta.maps?.alpha ?? [w, h];
  const before = lum(g.color.data, n), bs = box(before, w, h, 2), slopes: number[] = [];
  for (const [x, y, z] of [[0.25, 0.05, 0.15], [-0.25, 0.05, 0.15], [0, 0.05, 0.3]]) {
    e.resetHistory(); for (let i = 0; i < 6; i++) { const q = d.createCommandEncoder(); e.render(q, g.inputs, [{ pos: [o[0] + x, o[1] + y, Math.min(-0.12, o[2] + z)], radius: 0.035, rgb: kelvin(3500).map(v => v * 0.35) as any }], g.fovY, g.meta.face); d.queue.submit([q.finish()]); }
    let after = lum(await readback(d, e.output), n); if (bad) after = box(after, w, h, 1); const as = box(after, w, h, 2), T = 24;
    for (let ty = 0; ty + T <= h; ty += T) for (let tx = 0; tx + T <= w; tx += T) { let xy = 0, xx = 0, yy = 0, ok = true, m = 0; for (let j = 0; j < T && ok; j++) for (let i = 0; i < T; i++) { const p = (ty + j) * w + tx + i, a = alpha[((ty + j) * ah / h | 0) * aw + ((tx + i) * aw / w | 0)]; if (a < 0.98 || as[p] > 0.6 || as[p] < 0.004 || bs[p] > 0.8 || bs[p] < 0.004) { ok = false; break; } const u = before[p] / bs[p] - 1, v = after[p] / as[p] - 1; xy += u * v; xx += u * u; yy += v * v; m++; }
      if (ok && Math.sqrt(xx / m) > 0.012 && xy / Math.sqrt(xx * yy) > 0.5) slopes.push(xy / xx); }
  }
  slopes.sort((a, b) => a - b); const mid = slopes[slopes.length >> 1] ?? 0, loss = 100 * (1 - mid), ok = slopes.length > 60 && loss < 3; if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${path.basename(dir)}: middle detail loss ${loss.toFixed(1)}% over ${slopes.length} tiles in 3 lamp places (limit 3%; the worst tenth lose ${(100 * (1 - (slopes[Math.floor(slopes.length * 0.1)] ?? 0))).toFixed(0)}%, the best tenth ${(100 * (1 - (slopes[Math.floor(slopes.length * 0.9)] ?? 0))).toFixed(0)}%)`);
}
d.destroy(); process.exit(fails || !dirs.length ? 1 : 0);
