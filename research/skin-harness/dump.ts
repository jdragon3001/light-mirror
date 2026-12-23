// Writes every stage of a relit picture to disk, so losses and flicker can be split by place, stage and lamp without rendering again (read by detail.py and flicker.py).
// tsx research/skin-harness/dump.ts still <out> <gbuf dir>... [--synth] | clip <out> <video gbuf dir> [frames] [runs]
import fs from 'node:fs'; import path from 'node:path'; // LM_ROOT, or a file out/diag/USE_BASE, times another copy of the engine (out/diag/base), so before and after can be compared while the tree changes.
const root = path.resolve(process.env.LM_ROOT ?? (fs.existsSync('out/diag/USE_BASE') ? 'out/diag/base' : '.')); const { device, loadG, sources, readback, upload, toLinear, LightEngine, FILM } = await import(root + '/tools/host.ts') as typeof import('../../tools/host.ts'); type LightEngine = InstanceType<typeof LightEngine>; const { grainTile } = await import(root + '/engine/camera.ts') as typeof import('../../engine/camera.ts'); const { kelvin } = await import(root + '/app/src/lights.ts') as typeof import('../../app/src/lights.ts'); console.log('engine from', root);
const [mode, out, ...rest] = process.argv.slice(2), dirs = rest.filter(a => !a.startsWith('--')), synth = rest.includes('--synth'); fs.mkdirSync(out, { recursive: true });
const d = await device(), src = sources(), cheap = { ...FILM, rays: 16, steps: 80 }; // shadows are smooth, so fewer rays do not change fine detail
const T = (e: any, n: string): GPUTexture => (n.startsWith('cam.') ? e.camera.t[n.slice(4)] : e.t[n]);
const save = async (e: any, names: string[], pre: string) => { for (const n of names) { const t = T(e, n); fs.writeFileSync(`${pre}.${n}.${t.width}x${t.height}.${t.format === 'rgba8unorm' ? 'u8' : t.format === 'rgba32float' ? 'f32' : 'f16'}`, await readback(d, t)); } };
if (mode === 'still') {
  const LAMPS = [[0.25, 0.05, 0.15], [-0.25, 0.05, 0.15], [0, 0.05, 0.3]];
  for (const dir of dirs) {
    const g = loadG(d, dir), o = g.meta.face.origin, name = path.basename(dir), t0 = performance.now();
    const shot = async (tag: string, inputs: any, k: number, tweak: (e: LightEngine) => void, names: string[]) => { const e = new LightEngine(d, src, g.w, g.h, { ...cheap, roomDim: 0.35 }); tweak(e); const [x, y, z] = LAMPS[k];
      for (let i = 0; i < 2; i++) { const q = d.createCommandEncoder(); e.render(q, inputs, [{ pos: [o[0] + x, o[1] + y, Math.min(-0.12, o[2] + z)], radius: 0.035, rgb: kelvin(3500).map(v => v * 0.35) as any }], g.fovY, g.meta.face); d.queue.submit([q.finish()]); }
      await save(e, names, `${out}/${name}.${tag}.L${k}`); const hist = await readback(d, T(e, 'cam.histA')); await d.queue.onSubmittedWorkDone(); for (const t of Object.values((e as any).t) as GPUTexture[]) t.destroy(); e.camera!.destroy(); return new Float16Array(hist.buffer); };
    const all = ['cam.scene', 'cam.clean', 'cam.histA', 'cam.gain', 'cam.expoA', 'base', 'albP', 'irrP', 'lamp', 'mul', 'out', 'fit'], few = ['lamp', 'albP', 'out', 'cam.expoA'];
    fs.writeFileSync(`${out}/${name}.color.${g.w}x${g.h}.u8`, g.color.data); let hist!: Float16Array; const none = (e: LightEngine) => { e.camera!.profile = { ...e.camera!.profile, sigma: e.camera!.profile.sigma.map(() => [0, 0, 0]) }; };
    for (let k = 0; k < 3; k++) hist = await shot('full', g.inputs, k, () => {}, k ? ['lamp', 'irrP', 'out', 'cam.expoA'] : all);
    for (let k = 0; k < 3; k++) await shot('spec', g.inputs, k, e => { e.s.debug = 2; }, ['lamp']);
    await shot('nobloom', g.inputs, 0, e => { e.s.bloom = 0; }, few); await shot('norelief', g.inputs, 0, e => { e.s.detail = 0; }, few); await shot('nograin', g.inputs, 0, e => { e.camera!.s.grain = 0; }, few); await shot('noclean', g.inputs, 0, none, few);
    if (synth && g.color.w === g.w) { // a picture whose real detail is known: this one cleaned, plus fine marks of known strength, with and without known camera grain
      const n = g.w * g.h, prof = new LightEngine(d, src, 128, 128, cheap).camera!.profile, G = grainTile(prof.psd[1], 991), R = grainTile([0, 1, 2].map(() => Float32Array.from({ length: 1024 }, (_, i) => { const x = Math.min(i % 32, 32 - (i % 32)) / 32, y = Math.min(i >> 5, 32 - (i >> 5)) / 32, f = Math.hypot(x, y); return Math.exp(-((f - 0.22) ** 2) / 0.008); })), 5);
      for (const [tag, marks, grain] of [['s_marks', 1, 0], ['s_marks_grain', 1, 1], ['s_grain', 0, 1]] as const) { const px = new Uint8Array(n * 4);
        for (let i = 0; i < n; i++) { const Y = hist[i * 4], b = hist[i * 4 + 1], r = hist[i * 4 + 2], ti = (((i / g.w) | 0) % 256) * 256 + ((i % g.w) % 256), m = 1 + marks * 0.04 * R[ti * 4]; const bin = Math.max(0, Math.min(16, Y * 16)), s = prof.sigma[Math.round(bin)].map((v, c) => (grain * v * G[ti * 4 + c]) / 0.7); const rgb = [Y + 1.402 * r, Y - 0.344136 * b - 0.714136 * r, Y + 1.772 * b], gr = [s[0] + 1.402 * s[2], s[0] - 0.344136 * s[1] - 0.714136 * s[2], s[0] + 1.772 * s[1]];
          for (let c = 0; c < 3; c++) px[i * 4 + c] = Math.max(0, Math.min(255, Math.round(255 * ((((Math.max(0, rgb[c]) + 0.055) / 1.055) * m ** (1 / 2.4)) * 1.055 - 0.055 + gr[c])))); px[i * 4 + 3] = 255; }
        fs.writeFileSync(`${out}/${name}.${tag}.color.${g.w}x${g.h}.u8`, px); const inp = { ...g.inputs, color: upload(d, g.w, g.h, 'rgba16float', toLinear(px)) }; for (let k = 0; k < 2; k++) await shot(tag, inp, k, () => {}, ['lamp', 'albP', 'cam.histA', 'out', 'cam.expoA']); }
    }
    console.log(name, ((performance.now() - t0) / 1000).toFixed(0), 's');
  }
} else {
  // clip: three runs: as filmed; picture held (only shape moves); shape held (only the picture moves)
  const dir = dirs[0], fr = fs.readdirSync(dir).filter(f => /^f\d+$/.test(f)).sort().slice(0, +(dirs[1] ?? 40)); const names = ['cam.scene', 'cam.clean', 'albP', 'irrP', 'dirP', 'visP', 'lamp', 'geoB', ...(root.endsWith('base') ? [] : ['geoS']), 'thru', 'detN', 'out'], R = 24, rows: any[] = [];
  for (const run of (dirs[2] ?? 'all,shape,picture').split(',')) { let e: any, first: any, lamp: any; const t0 = performance.now();
    for (const f of fr) { const g = loadG(d, path.join(dir, f)); first ??= g; const F = g.meta.face, F0 = first.meta.face; e ??= new LightEngine(d, src, g.w, g.h, { ...FILM }); e.camera.s.dt = 1 / 30;
      const inputs: any = run === 'shape' ? { ...g.inputs, color: first.inputs.color } : run === 'picture' ? { ...first.inputs, color: g.inputs.color } : g.inputs, face = run === 'picture' ? F0 : F;
      lamp ??= { pos: [F.origin[0] + 0.2, F.origin[1] + 0.05, F.origin[2] + 0.2], radius: 0.035, rgb: kelvin(3500).map(v => v * 0.5) };
      const q = d.createCommandEncoder(); e.render(q, inputs, [lamp], g.fovY, face); d.queue.submit([q.finish()]); const f0 = (0.5 * g.h) / Math.tan(g.fovY / 2), row: any = { run, f, face };
      const at = [0.035, -0.035].map(x => { const p = [0, 1, 2].map(j => face.origin[j] + face.x[j] * x + face.y[j] * -0.035); return [Math.round(g.w / 2 + (p[0] * f0) / -p[2]), Math.round(g.h / 2 - (p[1] * f0) / -p[2]), (0.009 * f0) / -p[2]]; }); row.at = at;
      for (const n of names) { const t = T(e, n), raw = await readback(d, t), a = t.format === 'rgba8unorm' ? raw : new Float16Array(raw.buffer); row[n] = at.map(([cx, cy, r]) => { const s = [0, 0, 0, 0]; let c = 0; r = Math.round(r); for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) { const i = (Math.floor(y * t.height / g.h) * t.width + Math.floor(x * t.width / g.w)) * 4; for (let k = 0; k < 4; k++) s[k] += a[i + k]; c++; } return s.map(v => v / c); }); }
      row.fit = [...new Float16Array((await readback(d, T(e, 'fit'))).buffer)].slice(0, 52); row.expo = [...new Float32Array((await readback(d, T(e, 'cam.expoA'))).buffer)]; const lv = new Float16Array((await readback(d, T(e, 'lev'))).buffer); row.lev = at.map(([x, y]) => { const i = (Math.floor((y / g.h) * 72) * 128 + Math.floor((x / g.w) * 128)) * 4; return [...lv.slice(i, i + 4)]; }); rows.push(row);
      if (g !== first) for (const t of Object.values(g.inputs) as GPUTexture[]) t.destroy(); }
    for (const t of Object.values(e.t) as GPUTexture[]) t.destroy(); e.camera.destroy(); console.log(run, ((performance.now() - t0) / 1000).toFixed(0), 's'); fs.writeFileSync(`${out}/clip.json`, JSON.stringify(rows)); }
}
d.destroy(); process.exit(0);
