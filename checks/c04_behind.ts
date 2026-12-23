// C4: an orb behind the person is hidden where it should be (97% of pixels) and lights a rim.
// tsx checks/c04_behind.ts <gbuf folder>... [--sabotage]  
// Hiding is judged with lens glow switched off, because a real lens also glows round a covered lamp and that is not the lamp showing through.
// The same count with glow on is printed beside it and is not judged. The rim, and open pixels showing the lamp, are judged with glow on.
// A 0.5% wide border is left out and counted.
// (sabotage: the orb is really in front, so it must fail)
import path from 'node:path'; import fs from 'node:fs'; import { device, loadG, sources, readback, LightEngine, FILM, ROOT } from '../tools/host.ts'; import { kelvin } from '../app/src/lights.ts';
const bad = process.argv.includes('--sabotage'); let dirs = process.argv.slice(2).filter(a => !a.startsWith('--')); if (!dirs.length) dirs = fs.readdirSync(path.join(ROOT, 'data/gbuf')).map(f => path.join(ROOT, 'data/gbuf', f)).filter(f => fs.existsSync(path.join(f, 'meta.json')));
const d = await device(), src = sources(); let fails = 0;
for (const dir of dirs) {
  const g = loadG(d, dir), { w, h } = g, f = (0.5 * h) / Math.tan(g.fovY / 2); const e = new LightEngine(d, src, w, h, { ...FILM }); e.s.roomDim = 0.35;
  const [aw, ah] = g.meta.maps?.alpha ?? [w, h], [dw, dh] = g.meta.maps?.depth ?? [w, h], read = (n: string) => { const b = fs.readFileSync(path.join(dir, n)); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
  const alpha = read('alpha.f32'), depth = read('depth.f32'), A = (x: number, y: number) => alpha[Math.min(ah - 1, ((y * ah) / h) | 0) * aw + Math.min(aw - 1, ((x * aw) / w) | 0)], Z = (x: number, y: number) => depth[Math.min(dh - 1, ((y * dh) / h) | 0) * dw + Math.min(dw - 1, ((x * dw) / w) | 0)];
  // Head: the top 22 cm of the person.
  let top = h, sx = 0, sn = 0, sz = 0; for (let y = 0; y < h && top === h; y++) { let n = 0; for (let x = 0; x < w; x += 2) n += A(x, y) > 0.9 ? 1 : 0; if (n > 12) top = y; }
  for (let y = top; y < Math.min(h, top + 0.12 * f); y += 4) for (let x = 0; x < w; x += 4) if (A(x, y) > 0.9) { sx += x; sz += Z(x, y); sn++; } const cx = sx / sn, cz = sz / sn, X = ((cx - w / 2) * cz) / f, Y = (-(top - h / 2) * cz) / f - 0.11;
  const where: Record<string, number> = {}; const m = Math.round(h / 180); let edge = 0, hid = 0, leak = 0, glow = 0, seen = 0, lost = 0, rim = 0, inner = 0, rn = 0, inn = 0; const back = bad ? -0.15 : 0.22;
  for (const [ox, oy] of [[0, 0], [0.05, 0.02], [-0.05, 0.02], [0.1, 0], [-0.1, 0], [0, 0.09]]) {
    const pz = cz + back, k = pz / cz, p = [(X + ox) * k, (Y + oy) * k, -pz] as [number, number, number], r = 0.04, c = kelvin(3000).map(v => v * 0.9) as [number, number, number];
    const run = async (lamps: any[]) => { let o!: Uint8Array; e.resetHistory(); for (let i = 0; i < 4; i++) { const q = d.createCommandEncoder(); e.render(q, g.inputs, lamps, g.fovY, g.meta.face); d.queue.submit([q.finish()]); } o = await readback(d, e.output); return o; };
    const orb = [{ pos: p, radius: r, rgb: c }], bloom = e.s.bloom; e.s.bloom = 0; const dry = await run(orb); e.s.bloom = bloom; const on = await run(orb), off = await run([]); const lum = (b: Uint8Array, i: number) => (0.2126 * b[i] + 0.7152 * b[i + 1] + 0.0722 * b[i + 2]) / 255;
    if (process.env.SHOW) (await import('../tools/host.ts')).writeImage(`out/c04_${ox}_${oy}.png`, w, h, on); const px = w / 2 + (p[0] * f) / pz, py = h / 2 - (p[1] * f) / pz, R = (r * f) / pz;
    for (let y = Math.max(0, Math.ceil(py - R * 0.9)); y < Math.min(h, py + R * 0.9); y++) for (let x = Math.max(0, Math.ceil(px - R * 0.9)); x < Math.min(w, px + R * 0.9); x++) { if ((x - px) ** 2 + (y - py) ** 2 > (R * 0.9) ** 2) continue; const a = A(x, y), l = lum(on, (y * w + x) * 4), was = lum(off, (y * w + x) * 4); if (a > 0.98) { if (A(x - m, y) < 0.98 || A(x + m, y) < 0.98 || A(x, Math.max(0, y - m)) < 0.98) { edge++; continue; } hid++; if (l > 0.8 && l - was > 0.25) glow++; const bare = lum(dry, (y * w + x) * 4); if (bare > 0.8 && bare - was > 0.25) { leak++; if (process.env.SHOW) where[Math.round((y - py) / R * 4)] = (where[Math.round((y - py) / R * 4)] ?? 0) + 1; } } else if (a < 0.02) { seen++; if (l < 0.75) lost++; } }
    const B = Math.round(0.006 * f / cz) + 1, deep = Math.round(0.035 * f / cz); for (let y = top + 4; y < Math.min(h - 2, top + (0.16 * f) / cz); y += 2) for (let x = B + 1; x < w - B - 1; x += 1) { if (A(x, y) < 0.98) continue; const i = (y * w + x) * 4, gain = lum(on, i) - lum(off, i); if (A(x - B, y) < 0.1 || A(x + B, y) < 0.1) { rim += gain; rn++; } else if (A(Math.max(0, x - deep), y) > 0.98 && A(Math.min(w - 1, x + deep), y) > 0.98) { inner += gain; inn++; } }
  }
  if (process.env.SHOW) console.log(where); const pc = 100 * (1 - leak / Math.max(1, hid)), rg = rim / rn, ig = inner / inn, ok = hid > 500 && pc >= 97 && rg > 0.02 && rg > 2 * Math.max(ig, 0.002); if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${path.basename(dir)}: ${pc.toFixed(1)}% of ${hid} covered pixels hide the orb, measured with lens glow off (limit 97; ${edge} edge pixels left out); with glow on, not judged, ${(100 * (1 - glow / Math.max(1, hid))).toFixed(1)}% stay dark, ${seen ? (100 * (1 - lost / seen)).toFixed(1) : '-'}% of ${seen} open pixels show it, rim gains ${rg.toFixed(3)}, face middle ${ig.toFixed(3)}`);
}
d.destroy(); process.exit(fails ? 1 : 0);
