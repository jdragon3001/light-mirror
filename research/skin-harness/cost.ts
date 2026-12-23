// Live cost of one engine frame: tsx research/skin-harness/cost.ts [gbuf dir]  (run it through heavy --kind bench)
import { device, loadG, sources } from '../../tools/host.ts'; import { LightEngine, LIVE } from '../../engine/engine.ts';
const d = await device(), g = loadG(d, process.argv[2] ?? 'data/gbuf/bald'), e = new LightEngine(d, sources(), g.w, g.h, { ...LIVE, roomDim: 0.35 } as any);
const t: number[] = []; for (let i = 0; i < 160; i++) { const q = d.createCommandEncoder(); e.render(q, g.inputs, [{ pos: [-0.3 + i * 0.002, 0.1, -0.35], radius: 0.04, rgb: [0.4, 0.3, 0.2] }], g.fovY, g.meta.face, []); const a = performance.now(); d.queue.submit([q.finish()]); await d.queue.onSubmittedWorkDone(); t.push(performance.now() - a); }
t.splice(0, 40); t.sort((a, b) => a - b); console.log(g.w, g.h, 'ms per frame: fastest tenth', t[12].toFixed(2), 'middle', t[60].toFixed(2)); d.destroy();
