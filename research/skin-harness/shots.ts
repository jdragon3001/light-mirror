// Many views of one G-buffer in one process: tsx research/skin-harness/shots.ts <gbuf dir> <out prefix> <lamp name=x,y,z[,r,I,K]>... -- <view>...
// view: lit, spec, diff, irr, or the name of an engine texture (albP, detN, base, lev...).
import { device, loadG, sources, readback, writeImage, LightEngine, FILM } from '../../tools/host.ts'; import { kelvin } from '../../app/src/lights.ts';
const [dir, out, ...rest] = process.argv.slice(2); const cut = rest.indexOf('--'); const lamps = rest.slice(0, cut), views = rest.slice(cut + 1);
const d = await device(), g = loadG(d, dir), src = sources(); const e = new LightEngine(d, src, g.w, g.h, { ...FILM, roomDim: +(process.env.ROOM ?? 0.25) } as any);
const mode: any = { lit: 0, diff: 1, spec: 2, irr: 4 };
for (const L of lamps) { const [name, v] = L.split('='); const [x, y, z, r = 0.04, I = 0.3, K = 3200] = v.split(',').map(Number); const lamp: any = { pos: [x, y, z], radius: r, rgb: kelvin(K).map(c => c * I) };
  for (const view of views) { e.s.debug = mode[view] ?? 0; e.resetHistory(); const q = d.createCommandEncoder(); e.render(q, g.inputs, [lamp], g.fovY, g.meta.face, []); d.queue.submit([q.finish()]); await d.queue.onSubmittedWorkDone();
    if (view in mode) { writeImage(`${out}_${name}_${view}.png`, g.w, g.h, await readback(d, e.output)); continue; }
    const t = e.tex(view), f = new Float16Array((await readback(d, t)).buffer), o = new Uint8Array(t.width * t.height * 4);
    for (let i = 0; i < o.length; i++) o[i] = i % 4 === 3 ? 255 : Math.min(255, Math.max(0, (view === 'detN' ? f[i] * 0.5 + 0.5 : f[i] ** 0.4545) * 255)); writeImage(`${out}_${name}_${view}.png`, t.width, t.height, o); }
  console.log(name, 'done'); }
d.destroy();
