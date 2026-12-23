// One G-buffer, one lamp, several room levels, one load. tsx tools/camera/dims.ts <gbuf> <out prefix> <lamp x,y,z,r,strength> <dims> [white balance pull]
import { device, loadG, sources, readback, writeImage, LightEngine, FILM } from '../host.ts';
const [dir, out, l, dims = '1,0.6,0.3,0.1', wb] = process.argv.slice(2), d = await device(), g = loadG(d, dir), e = new LightEngine(d, sources(), g.w, g.h, { ...FILM }); if (wb) e.camera!.s.balance = +wb;
const [x, y, z, r, k] = l.split(',').map(Number);
for (const dim of [NaN, ...dims.split(',').map(Number)]) { const bare = Number.isNaN(dim); e.s.roomDim = bare ? 1 : dim; e.resetHistory(); const c = d.createCommandEncoder(); e.render(c, g.inputs, bare || !k ? [] : [{ pos: [x, y, z], radius: r, rgb: [k * 1.75, k, k * 0.42] }], g.fovY, g.meta.face); d.queue.submit([c.finish()]);
  const o = await readback(d, e.output); if (bare) { let m = 0; for (let i = 0; i < o.length; i++) m = Math.max(m, Math.abs(o[i] - g.color.data[i])); console.log(dir, 'no lamp, dim 1: worst step', m); } else { writeImage(`${out}_${dim}.png`, g.w, g.h, o); const f = new Float32Array((await readback(d, e.camera!.exposure)).buffer); console.log(dim, 'balance', [...f.slice(0, 3)].map(v => v.toFixed(3)).join(' '), 'stops', f[3].toFixed(2)); } }
d.destroy();
