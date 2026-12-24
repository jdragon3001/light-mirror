// Lamp light alone, before the camera, for many lamp places: tsx tools/lampdump.ts <gbuf folder> <jobs.json> <out folder>   jobs: { dim, fill, curve, lamps: [{ id, pos, radius, rgb }] }
import fs from 'node:fs'; import path from 'node:path'; import { device, loadG, sources, readback, LightEngine, FILM } from './host.ts';
const [dir, jobs, out] = process.argv.slice(2); const J = JSON.parse(fs.readFileSync(jobs, 'utf8')); fs.mkdirSync(out, { recursive: true });
const d = await device(), g = loadG(d, dir), e = new LightEngine(d, sources(), g.w, g.h, { ...FILM }); e.s.roomDim = J.dim ?? 1; e.s.roomFill = J.fill ?? e.s.roomFill;
if (J.curve === 'none') e.camera!.s.curve = { contrast: 1, knee: 0.4, white: 1 }; // the photo is plain sRGB of exact light: there is no camera curve to undo
for (const l of J.lamps) { e.resetHistory(); for (let i = 0; i < 4; i++) { const q = d.createCommandEncoder(); e.render(q, g.inputs, [{ pos: l.pos, radius: l.radius, rgb: l.rgb, shape: 'none' }], g.fovY, g.meta.face); d.queue.submit([q.finish()]); }
  fs.writeFileSync(path.join(out, `lamp_${l.id}.f16`), await readback(d, e.tex('lamp'))); fs.writeFileSync(path.join(out, `mul_${l.id}.f16`), await readback(d, e.tex('mul'))); }
// Parts of the light, for finding out which one is off: jobs.parts = [lamp numbers]
fs.writeFileSync(path.join(out, 'albP.f16'), await readback(d, e.tex('albP'))); fs.writeFileSync(path.join(out, 'albR.f16'), await readback(d, e.tex('albR')));
for (const n of J.parts ?? []) for (const [k, dbg] of [['irr', 1], ['spec', 2]] as const) { const l = J.lamps[n]; e.s.debug = dbg; e.resetHistory(); for (let i = 0; i < 4; i++) { const q = d.createCommandEncoder(); e.render(q, g.inputs, [{ pos: l.pos, radius: l.radius, rgb: l.rgb, shape: 'none' }], g.fovY, g.meta.face); d.queue.submit([q.finish()]); } fs.writeFileSync(path.join(out, `${k}_${n}.f16`), await readback(d, e.tex('lamp'))); }
d.destroy();
