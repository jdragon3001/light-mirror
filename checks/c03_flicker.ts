// C3: on a still person the lamp light on the cheek changes less than 1% from one frame to the next.
// tsx checks/c03_flicker.ts <video gbuf folder>... [--sabotage]   Uses real clips measured frame by frame, so jitter in the measured shape counts.
// The person's own small movement and the camera's own noise are kept out by comparing the lit and unlit picture of the same frame.
import fs from 'node:fs'; import path from 'node:path'; import { device, loadG, sources, readback, LightEngine, FILM, ROOT } from '../tools/host.ts'; import { kelvin } from '../app/src/lights.ts';
const bad = process.argv.includes('--sabotage'), base = path.join(ROOT, 'data/gbuf'); let dirs = process.argv.slice(2).filter(a => !a.startsWith('--')); if (!dirs.length && fs.existsSync(base)) dirs = fs.readdirSync(base).map(f => path.join(base, f)).filter(f => fs.existsSync(path.join(f, 'video.json')));
const d = await device(), src = sources(); let fails = 0;
for (const dir of dirs) {
  const fr = fs.readdirSync(dir).filter(f => /^f\d+$/.test(f)).sort().slice(0, 60); let e: LightEngine | null = null, lamp: any = null; const s: number[][] = [[], []];
  for (const [i, f] of fr.entries()) { const g = loadG(d, path.join(dir, f)), F = g.meta.face; if (!F) continue; e ??= new LightEngine(d, src, g.w, g.h, { ...FILM }); e.camera.s.dt = 1 / 30;
    lamp ??= { pos: [F.origin[0] + 0.2, F.origin[1] + 0.05, F.origin[2] + 0.2], radius: 0.035, rgb: kelvin(3500).map(v => v * 0.5) }; const l = bad ? { ...lamp, rgb: lamp.rgb.map((v: number) => v * (1 + 0.04 * (i % 2))) } : lamp;
    const q = d.createCommandEncoder(); e.render(q, g.inputs, [l], g.fovY, F); d.queue.submit([q.finish()]); const px = new Float16Array((await readback(d, e.tex('lamp'))).buffer), f0 = (0.5 * g.h) / Math.tan(g.fovY / 2);
    [0.035, -0.035].forEach((x, k) => { const p = [0, 1, 2].map(j => F.origin[j] + F.x[j] * x + F.y[j] * -0.035), cx = Math.round(g.w / 2 + (p[0] * f0) / -p[2]), cy = Math.round(g.h / 2 - (p[1] * f0) / -p[2]), r = Math.round((0.009 * f0) / -p[2]); let t = 0, n = 0; for (let y = cy - r; y <= cy + r; y++) for (let x2 = cx - r; x2 <= cx + r; x2++) { const o = (y * g.w + x2) * 4; if (o >= 0 && o < px.length) { t += 0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2]; n++; } } s[k].push(t / n); });
    for (const t of Object.values(g.inputs) as GPUTexture[]) t.destroy?.(); }
  // Slow change is the person moving; flicker is what is left after a straight line through the frames on either side.
  const c = s.map(a => { const v = a.slice(4); let w = 0, m = 0; for (let i = 1; i + 1 < v.length; i++) { w += (v[i] - (v[i - 1] + v[i + 1]) / 2) ** 2; m += v[i]; } return { f: (100 * Math.sqrt(w / (v.length - 2) / 1.5) * Math.SQRT2) / (m / (v.length - 2)), m: m / (v.length - 2) }; }); const lit = c.filter(x => x.m > 0.02), worst = Math.max(...lit.map(x => x.f)), ok = lit.length > 0 && worst < 1; if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${path.basename(dir)}: cheek light changes ${worst.toFixed(2)}% between frames over ${fr.length} frames (limit 1%)`);
}
if (!dirs.length) console.log('FAIL no measured clip in data/gbuf yet'); d.destroy(); process.exit(fails || !dirs.length ? 1 : 0);
