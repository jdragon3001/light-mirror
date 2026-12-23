// Film quality: a recorded clip (or a folder of G-buffer frames) plus a lamp track -> video, with time to spend on every frame.
//   tsx tools/film.ts <clip | gbuf video folder> <out.mp4> [--track track.json] [--path orbit|pass|still] [--look orb|candle|...] [--room 0.4] [--frames N] [--super 1] [--split]
import fs from 'node:fs'; import path from 'node:path'; import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { device, loadG, sources, readback, LightEngine, FILM, ROOT, type Lamp } from './host.ts'; import { LOOKS } from '../app/src/lights.ts';
const [src, out, ...a] = process.argv.slice(2); const opt = (k: string, d = '') => { const i = a.indexOf('--' + k); return i < 0 ? d : a[i + 1]; };
let dir = src;
if (!fs.statSync(src).isDirectory()) { dir = path.join(path.dirname(path.resolve(out)), path.basename(out).replace(/\.\w+$/, '') + '_gbuf'); if (!fs.existsSync(path.join(dir, 'done'))) { console.log('Understanding the clip'); const r = spawnSync(path.join(ROOT, '../../plans/tools/heavy'), ['--kind', 'gpu', '--mem', '10', '--max-min', '60', '--', path.join(ROOT, '.venv/bin/python'), path.join(ROOT, 'tools/gbuffer.py'), src, dir, '--quality', 'film'], { stdio: 'inherit', cwd: ROOT }); if (r.status) process.exit(1); fs.writeFileSync(path.join(dir, 'done'), ''); } }
let frames = fs.readdirSync(dir).filter(f => /^f\d+$/.test(f)).sort(); if (!frames.length) frames = Array(+opt('frames', '150')).fill('.'); else if (opt('frames')) frames = frames.slice(0, +opt('frames'));
const info = fs.existsSync(path.join(dir, 'video.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'video.json'), 'utf8')) : {}; const fps = info.fps ?? 30;
const track = opt('track') ? JSON.parse(fs.readFileSync(opt('track'), 'utf8')) : null; const look = LOOKS.find(l => l.id === opt('look', 'orb'))!, room = +opt('room', String(look.room));
const d = await device(), src2 = sources(); let e: LightEngine | null = null, enc: ReturnType<typeof spawn> | null = null; let head = [0, 0, -0.65]; const cache = new Map<string, any>();
for (let i = 0; i < frames.length; i++) {
  const f = path.join(dir, frames[i]); let g = cache.get(f); if (!g) { for (const o of cache.values()) for (const t of Object.values(o.inputs) as GPUTexture[]) t.destroy(); cache.clear(); g = loadG(d, f); cache.set(f, g); }
  const t = i / fps; let lamps: Lamp[], dim = room;
  if (g.meta.face) head = head.map((v, k) => (i ? v + (g.meta.face.origin[k] - (k === 2 ? 0.07 : 0) - v) * 0.2 : g.meta.face.origin[k] - (k === 2 ? 0.07 : 0)));
  if (track) { let k = track.findIndex((x: any) => x.t > t); if (k < 1) k = k < 0 ? track.length - 1 : 1; const A = track[k - 1], B = track[k], u = Math.min(1, Math.max(0, (t - A.t) / (B.t - A.t || 1))); lamps = B.lamps.map((l: Lamp, j: number) => (A.lamps[j] ? { ...l, pos: l.pos.map((v, q) => A.lamps[j].pos[q] * (1 - u) + v * u), rgb: l.rgb.map((v, q) => A.lamps[j].rgb[q] * (1 - u) + v * u) } : l)) as Lamp[]; dim = A.room * (1 - u) + B.room * u; }
  else { const w = (i / frames.length) * Math.PI * 2 * +opt('turns', '1') + 0.4; const p = opt('path', 'orbit'); const at = p === 'still' ? [head[0] + 0.24, head[1] + 0.04, head[2] + 0.16] : p === 'pass' ? [head[0] + 0.34 * Math.cos(w), head[1] + 0.05, head[2] + 0.2] : [head[0] + 0.25 * Math.cos(w), head[1] + 0.03 + 0.04 * Math.sin(w * 1.7), head[2] + 0.02 + 0.24 * Math.sin(w)]; lamps = look.make(at as any, t, look.power * 2 ** +opt('bright', '0'), look.color ?? [1, 1, 1], head as any); }
  e ??= new LightEngine(d, src2, g.w, g.h, { ...FILM }); e.s.roomDim = dim; e.camera.s.dt = 1 / fps;
  const ce = d.createCommandEncoder(); e.render(ce, g.inputs, lamps, g.fovY, g.meta.face); d.queue.submit([ce.finish()]); let px = await readback(d, e.output); let W = g.w;
  if (a.includes('--split')) { const o = new Uint8Array(W * 2 * g.h * 4); for (let y = 0; y < g.h; y++) { o.set(g.color.data.subarray(y * W * 4, (y + 1) * W * 4), y * W * 8); o.set(px.subarray(y * W * 4, (y + 1) * W * 4), y * W * 8 + W * 4); } px = o; W *= 2; }
  enc ??= spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${g.h}`, '-r', String(fps), '-i', '-', '-c:v', 'libx264', '-crf', '12', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  if (!enc.stdin!.write(px)) await new Promise(r => enc!.stdin!.once('drain', r)); if (i % 15 === 0) console.log(`frame ${i + 1} of ${frames.length}`);
}
enc!.stdin!.end(); await new Promise(r => enc!.on('close', r)); d.destroy(); console.log(out);
