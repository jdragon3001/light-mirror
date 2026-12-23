// Lamp light alone, before the camera, for many lamp places: tsx tools/lampdump.ts <gbuf folder> <jobs.json> <out folder>   jobs: { dim, lamps: [{ id, pos, radius, rgb }] }
import fs from 'node:fs'; import path from 'node:path'; import { device, loadG, sources, readback, LightEngine, FILM } from './host.ts';
const [dir, jobs, out] = process.argv.slice(2); const J = JSON.parse(fs.readFileSync(jobs, 'utf8')); fs.mkdirSync(out, { recursive: true });
const d = await device(), g = loadG(d, dir), e = new LightEngine(d, sources(), g.w, g.h, { ...FILM }); e.s.roomDim = J.dim ?? 1;
for (const l of J.lamps) { e.resetHistory(); for (let i = 0; i < 4; i++) { const q = d.createCommandEncoder(); e.render(q, g.inputs, [{ pos: l.pos, radius: l.radius, rgb: l.rgb }], g.fovY, g.meta.face); d.queue.submit([q.finish()]); }
  fs.writeFileSync(path.join(out, `lamp_${l.id}.f16`), await readback(d, e.tex('lamp'))); fs.writeFileSync(path.join(out, `mul_${l.id}.f16`), await readback(d, e.tex('mul'))); }
d.destroy();
