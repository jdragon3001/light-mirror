// Many still pictures in one go, one GPU start-up for all of them (a separate tools/film.ts call each spends most of its time starting).
//   tsx tools/stills.ts <list.txt> <outdir> [--first N] [--last N]     each line: <gbuf folder under data/gbuf> <look> <right,up,forward of the head> <room 0..1> [name] [power, 1 = the look's own]
import fs from 'node:fs'; import path from 'node:path';
import { device, loadG, sources, readback, writeImage, LightEngine, FILM, ROOT } from './host.ts'; import { LOOKS, vary } from '../app/src/lights.ts';
const [list, out, ...a] = process.argv.slice(2), opt = (k: string, d: number) => { const i = a.indexOf('--' + k); return i < 0 ? d : +a[i + 1]; };
const rows = fs.readFileSync(list, 'utf8').split('\n').map(l => l.trim()).filter(l => l && l[0] !== '#').map((l, i) => ({ i: i + 1, p: l.split(/\s+/) })).filter(r => r.i >= opt('first', 1) && r.i <= opt('last', 1e9)).sort((x, y) => x.p[0].localeCompare(y.p[0]) || x.i - y.i);
const d = await device(), src = sources(); let e: LightEngine | null = null, size = '', g: ReturnType<typeof loadG> | null = null, was = '';
for (const { i, p: [who, lookId, at, room, name, power = '1'] } of rows) {
  if (who !== was) { if (g) for (const t of Object.values(g.inputs) as GPUTexture[]) t.destroy(); g = loadG(d, path.join(ROOT, 'data/gbuf', who)); was = who; }
  const G = g!, o = G.meta.face?.origin ?? [0, 0, -0.65], head = [o[0], o[1], o[2] - 0.07], look = LOOKS.find(l => l.id === lookId); if (!look) throw new Error(`no look called ${lookId}`);
  if (!e || size !== `${G.w}x${G.h}`) { e = new LightEngine(d, src, G.w, G.h, { ...FILM }); size = `${G.w}x${G.h}`; }
  e.resetHistory(); e.s.roomDim = +room;
  vary(i * 0.137); const lamps = look.make(at.split(',').map((v, k) => head[k] + +v) as any, i * 0.37, look.power * +power, look.color ?? [1, 1, 1], head as any), props = look.body ? look.body(lamps, i * 0.37) : [];
  const c = d.createCommandEncoder(); e.render(c, G.inputs, lamps, G.fovY, G.meta.face, props as any); d.queue.submit([c.finish()]);
  const f = path.join(out, `${name ?? String(i).padStart(2, '0')}.png`); writeImage(f, G.w, G.h, await readback(d, e.output)); console.log(f);
}
d.destroy(); fs.writeFileSync(path.join(out, `done_${opt('first', 1)}`), new Date().toISOString() + '\n');
