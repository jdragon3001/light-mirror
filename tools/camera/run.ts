// Runs the camera model alone on a real clip with a made-up change of light. tsx tools/camera/run.ts <clip> <out.rgb> <mode> [learn frames] [out frames]
// modes: clean (shows the noise-free copy), same (no change), lamp (light that grows across the picture), dim (room at 40%), cover (a flat grey thing hides the room, left to right darker to brighter)
// The noise meter only ever sees every other 128-pixel strip and the learning frames; judging happens on later frames, in the strips it never saw.
import fs from 'node:fs'; import { spawn, execFileSync } from 'node:child_process';
import { device, sources, upload, readback, toLinear } from '../host.ts'; import { Gpu } from '../../engine/gpu.ts'; import { Camera } from '../../engine/camera.ts';
const [clip, out, mode, nl = '38', no = '24'] = process.argv.slice(2); const learn = +nl, keep = +no;
const crop = process.env.CROP; // w:h:x:y, a small window for a quick try
const [w, h] = crop ? crop.split(':').map(Number) : execFileSync('ffprobe', ['-v', 'quiet', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', clip]).toString().trim().split(',').map(Number);
const d = await device(), src = sources();
src.testlight = `@group(0) @binding(0) var clean: texture_2d<f32>; @group(0) @binding(1) var outL: texture_storage_2d<rgba16float, write>; @group(0) @binding(2) var outM: texture_storage_2d<rgba16float, write>; @group(0) @binding(3) var<uniform> m: vec4f;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) { let s = textureDimensions(outL); if (any(id.xy >= s)) { return; } let c = textureLoad(clean, id.xy, 0).rgb; let u = (vec2f(id.xy) + 0.5) / vec2f(s); var l = vec3f(0); var k = 1.0;
 if (m.x == 1.0) { l = c * 3.0 * (0.5 + 0.5 * sin(u.y * 9.0)) * vec3f(1.15, 1.0, 0.8); } if (m.x == 2.0) { k = 0.4; } if (m.x == 4.0) { k = 0.0; l = c; } if (m.x == 3.0) { k = 0.0; l = vec3f(pow(fract(u.x * 2.0), 2.2)); }
 textureStore(outL, id.xy, vec4f(l, 1)); textureStore(outM, id.xy, vec4f(vec3f(k), 1)); }`;
const g = new Gpu(d, src), cam = new Camera(g, w, h); cam.s.exposure = 0; cam.s.balance = 0; cam.s.dt = 1 / 30; cam.strips = 128; cam.move(); cam.bloom = 0; if (mode === 'clean') cam.s.grain = 0;
const M = g.uniform(16), F = g.uniform(1024); d.queue.writeBuffer(M, 0, new Float32Array([{ same: 0, lamp: 1, dim: 2, cover: 3, clean: 4 }[mode]!, 0, 0, 0]));
const lamp = g.tex(w, h), mul = g.tex(w, h), o = g.tex(w, h, 'rgba8unorm'), black = g.tex(4, 4);
const ff = spawn('ffmpeg', ['-v', 'quiet', '-i', clip, ...(crop ? ['-vf', 'crop=' + crop] : []), '-fps_mode', 'passthrough', '-frames:v', String(learn + keep), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']); const fd = fs.openSync(out, 'w'), fo = fs.openSync(out + '.src', 'w');
let n = 0, buf: Buffer[] = [], got = 0, worst = 0; const size = w * h * 4, cpu: number[] = [];
const rgb = (a: Uint8Array) => { const r = Buffer.alloc((a.length / 4) * 3); for (let i = 0, j = 0; i < a.length; i += 4) { r[j++] = a[i]; r[j++] = a[i + 1]; r[j++] = a[i + 2]; } return r; };
async function step(px: Uint8Array) {
  if (n === learn) { await cam.measured(); fs.writeFileSync(out + '.json', JSON.stringify({ w, h, sigma: cam.profile.sigma, rho: cam.profile.rho, sessions: cam.sessions, measured: cam.profile.measured })); (cam as any).look = () => {}; }
  const color = upload(d, w, h, 'rgba16float', toLinear(px)), e = d.createCommandEncoder(); const t0 = performance.now(); const I = cam.begin(e, { color, roomColor: color } as any); cpu.push(performance.now() - t0);
  g.run(e, 'testlight', 'main', { clean: I.clean!, outL: lamp, outM: mul, m: M }, lamp); cam.finish(e, { F, lamp, mul, glow: black, small: black, out: o }); d.queue.submit([e.finish()]);
  if (n >= learn || mode === 'same') { const r = await readback(d, o); if (mode === 'same') for (let i = 0; i < r.length; i++) worst = Math.max(worst, Math.abs(r[i] - px[i])); if (n >= learn) { fs.writeSync(fd, rgb(r)); fs.writeSync(fo, rgb(px)); } } else { await d.queue.onSubmittedWorkDone(); await new Promise(r => setTimeout(r)); }
  color.destroy(); n++;
}
for await (const c of ff.stdout) { buf.push(c); got += c.length; while (got >= size) { const all = Buffer.concat(buf); await step(new Uint8Array(all.buffer, all.byteOffset, size).slice()); const rest = all.subarray(size); buf = [rest]; got = rest.length; } }
console.log(JSON.stringify({ clip: clip.split('/').pop(), mode, frames: n, ...(mode === 'same' ? { worstStep: worst } : {}), meterMs: Math.max(...cpu.slice(5)).toFixed(1) })); d.destroy();
