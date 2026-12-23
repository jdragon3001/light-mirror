// relight one G-buffer folder: tsx tools/relight.ts <gbuf dir> <out.png> --lamp x,y,z[,r[,intensity[,#rrggbb or kelvin]]] ... [--set key=value] [--dump tex]
import { device, loadG, sources, readback, writeImage, LightEngine, FILM, type Lamp } from './host.ts';
const [dir, out, ...rest] = process.argv.slice(2); const lamps: Lamp[] = []; const set: any = { ...FILM }; const dump: string[] = [];
export function kelvin(k: number): [number, number, number] { // black-body colour, linear, green = 1
  const t = k / 100; const r = t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332, g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.1 * (t - 60) ** -0.0755, b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5 * Math.log(t - 10) - 305;
  const l = [r, g, b].map(c => (Math.min(255, Math.max(0, c)) / 255) ** 2.2); return [l[0] / l[1], 1, l[2] / l[1]]; }
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--lamp') { const p = rest[++i].split(','); const [x, y, z, r = 0.04, I = 0.3] = p.map(Number); const c = p[5] ?? '3200';
    const rgb = c[0] === '#' ? [1, 3, 5].map(k => (parseInt(c.slice(k, k + 2), 16) / 255) ** 2.2) : kelvin(+c); lamps.push({ pos: [x, y, z], radius: r, rgb: rgb.map(v => v * I) as any }); }
  else if (rest[i] === '--set') { const [k, v] = rest[++i].split('='); set[k] = +v; } else if (rest[i] === '--dump') dump.push(rest[++i]);
}
const d = await device(); const g = loadG(d, dir); const e = new LightEngine(d, sources(), g.w, g.h, set);
const t0 = performance.now(); const enc = d.createCommandEncoder(); e.render(enc, g.inputs, lamps, g.fovY, g.meta.face); d.queue.submit([enc.finish()]); await d.queue.onSubmittedWorkDone();
writeImage(out, g.w, g.h, await readback(d, e.output)); console.log(out, `${(performance.now() - t0).toFixed(0)} ms`);
for (const n of dump) { const t = e.tex(n); const raw = await readback(d, t); const f = new Float16Array(raw.buffer); const o = new Uint8Array(t.width * t.height * 4); const sc = Number(process.env.DUMP_SCALE ?? 1);
  for (let i = 0; i < o.length; i++) o[i] = i % 4 === 3 ? 255 : Math.min(255, Math.max(0, (n === 'detN' ? f[i] * 0.5 + 0.5 : (f[i] * sc) ** 0.4545) * 255)); writeImage(out.replace(/(\.\w+)$/, `_${n}.png`), t.width, t.height, o); }
d.destroy();
