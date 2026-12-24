// Node host for the light engine (Dawn): loads G-buffer folders, renders, writes pictures.
import { create, globals } from 'webgpu';
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync, spawnSync } from 'node:child_process';
import { PIXELS } from '../engine/camera.ts'; import { stretchFor, stretched, type Stretch } from '../engine/wall.ts'; import { LightEngine, FILM, type Inputs, type Lamp, type Prop, type Settings } from '../engine/engine.ts';
import type { Sources } from '../engine/gpu.ts';
Object.assign(globalThis, globals);
export const ROOT = path.resolve(import.meta.dirname, '..');
const gpu = create([]);

export function sources(): Sources {
  const out: Sources = {}; const dir = path.join(ROOT, 'engine');
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.wgsl')) out[f.slice(0, -5)] = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const [real, stub] of [['material', 'material_stub'], ['prep', 'prep_stub'], ['sss', 'sss_stub'], ['camera', 'camera_stub']]) if ((process.env.LM_STUBS ?? '').split(',').includes(real) || !(real in out)) out[real] = out[stub] ?? out[real];
  return out;
}
export async function device() {
  const a = (await gpu.requestAdapter({ powerPreference: 'high-performance' }))!;
  const d = await a.requestDevice({ requiredFeatures: ['float32-filterable', 'timestamp-query'] as GPUFeatureName[],
    requiredLimits: { maxStorageTexturesPerShaderStage: 8, maxSampledTexturesPerShaderStage: 32, maxBufferSize: 1 << 30, maxStorageBufferBindingSize: 1 << 30 } });
  // macOS resets the graphics chip for everyone when one piece of work holds it too long, so each pass is handed over as a piece of its own.
  const make = d.createCommandEncoder.bind(d), send = d.queue.submit.bind(d.queue), parts = new WeakMap<object, GPUCommandBuffer[]>();
  d.createCommandEncoder = ((o?: GPUCommandEncoderDescriptor) => { const all = [make(o)]; let used = false; return new Proxy({}, { get: (_, k: string) => (...v: any[]) => {
    if (k === 'finish') { const b = all.map(c => c.finish()), key = {}; parts.set(key, b); return key; }
    if (/^begin/.test(k)) { if (used) all.push(make(o)); used = true; } return (all[all.length - 1] as any)[k](...v); } }); }) as any;
  d.queue.submit = ((l: Iterable<object>) => { for (const x of l) for (const b of parts.get(x) ?? [x as GPUCommandBuffer]) send([b]); }) as any;
  d.onuncapturederror = (e: any) => { console.error('GPU:', e.error.message); process.exitCode = 1; };
  return d;
}
/** Any picture file -> raw RGBA 8-bit through ffmpeg. */
export function readImage(file: string): { w: number; h: number; data: Uint8Array } {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim().split(',').map(Number);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 30 });
  return { w, h, data: new Uint8Array(r.stdout) };
}
export function writeImage(file: string, w: number, h: number, rgba: Uint8Array) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', '-', '-frames:v', '1', ...(file.endsWith('.jpg') ? ['-q:v', '2'] : []), file], { input: rgba, maxBuffer: 1 << 30 });
  if (r.status) throw new Error(r.stderr.toString());
}
const lin = new Float32Array(256).map((_, i) => { const x = i / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
export function toLinear(rgba: Uint8Array) { const o = new Float16Array(rgba.length); for (let i = 0; i < rgba.length; i += 4) { o[i] = lin[rgba[i]]; o[i + 1] = lin[rgba[i + 1]]; o[i + 2] = lin[rgba[i + 2]]; o[i + 3] = 1; } return o; }
export function upload(d: GPUDevice, w: number, h: number, format: GPUTextureFormat, data: ArrayBufferView) {
  const t = d.createTexture({ size: [w, h], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  d.queue.writeTexture({ texture: t }, new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), { bytesPerRow: data.byteLength / h }, [w, h]); return t;
}
export async function readback(d: GPUDevice, t: GPUTexture): Promise<Uint8Array> {
  const bpp = t.format === 'rgba16float' ? 8 : t.format === 'rgba32float' ? 16 : 4; const row = Math.ceil((t.width * bpp) / 256) * 256;
  const b = d.createBuffer({ size: row * t.height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); const e = d.createCommandEncoder();
  e.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: row }, [t.width, t.height]); d.queue.submit([e.finish()]);
  await b.mapAsync(GPUMapMode.READ); const m = new Uint8Array(b.getMappedRange()); const o = new Uint8Array(t.width * t.height * bpp);
  for (let y = 0; y < t.height; y++) o.set(m.subarray(y * row, y * row + t.width * bpp), y * t.width * bpp); b.unmap(); b.destroy(); return o;
}
const f32 = (f: string) => { const b = fs.readFileSync(f); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
export interface Loaded { inputs: Inputs; w: number; h: number; fovY: number; meta: any; color: { w: number; h: number; data: Uint8Array } }
/** How far the room behind this person must be moved back (engine/wall.ts). In a clip one answer for all frames, from the one with the head furthest away, so the wall stands still. */
const stretches = new Map<string, Stretch>();
export function roomStretch(dir: string): Stretch {
  const clip = /^f\d+$/.test(path.basename(dir)), at = clip ? path.dirname(dir) : dir, was = stretches.get(at); if (was) return was; let far = dir, m: any = null;
  for (const d of clip ? fs.readdirSync(at).filter(f => /^f\d+$/.test(f)).map(f => path.join(at, f)) : [dir]) { const p = path.join(d, 'meta.json'); if (!fs.existsSync(p) || !fs.existsSync(path.join(d, 'bg_depth.f32'))) continue; const q = JSON.parse(fs.readFileSync(p, 'utf8')); if (q.face?.origin && (!m || q.face.origin[2] < m.face.origin[2])) { m = q; far = d; } }
  const [w, h] = m?.maps?.bg_depth ?? [m?.width, m?.height], s = m ? stretchFor(f32(path.join(far, 'bg_depth.f32')), w, h, m.face.origin, 0.5 / Math.tan(m.fovY / 2)) : { k: 1, eye: 0, wall: 1 }; stretches.set(at, s); return s;
}
/** Reads one G-buffer folder (docs/ARCHITECTURE.md) onto the GPU. */
export function loadG(d: GPUDevice, dir: string): Loaded {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')); const color = readImage(path.join(dir, 'color.png')); const { w, h } = color;
  const has = (f: string) => fs.existsSync(path.join(dir, f)); const size = (n: string): [number, number] => meta.maps?.[n] ?? [w, h];
  const rgb4 = (a: Float32Array, k: number) => { const n = a.length / k; const o = new Float16Array(n * 4); for (let i = 0; i < n; i++) { for (let c = 0; c < k; c++) o[i * 4 + c] = a[i * k + c]; } return o; };
  const depthA = f32(path.join(dir, 'depth.f32')), [dw, dh] = size('depth'); const [nw, nh] = size('normal'); const [aw, ah] = size('alpha'); const [pw, ph] = size('parts');
  const parts = fs.readFileSync(path.join(dir, 'parts.u8')); const p0 = new Uint8Array(parts.length * 4), p1 = new Uint8Array(parts.length * 4);
  if (has('parts_soft.u8')) { const q = fs.readFileSync(path.join(dir, 'parts_soft.u8')); for (let i = 0; i < parts.length; i++) for (let k = 0; k < 4; k++) { p0[i * 4 + k] = q[i * 8 + k]; p1[i * 4 + k] = q[i * 8 + 4 + k]; } }
  else parts.forEach((p, i) => { if (p >= 1 && p <= 4) p0[i * 4 + p - 1] = 255; else if (p >= 5 && p <= 8) p1[i * 4 + p - 5] = 255; });
  const roomC = has('bg_color.png') ? readImage(path.join(dir, 'bg_color.png')) : color;
  let bd = dw, bh = dh, bz = depthA; if (has('bg_depth.f32')) { bz = f32(path.join(dir, 'bg_depth.f32')); [bd, bh] = size('bg_depth'); bz = stretched(bz, roomStretch(dir)); }
  const [bnw, bnh] = size('bg_normal'); const bn = has('bg_normal.f32') ? f32(path.join(dir, 'bg_normal.f32')) : null; const rg = new Float16Array(bd * bh * 4);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bd; x++) {
    const i = y * bd + x; let n = [0, 0, 1];
    if (bn) { const j = (Math.min(bnh - 1, Math.floor((y + 0.5) * bnh / bh)) * bnw + Math.min(bnw - 1, Math.floor((x + 0.5) * bnw / bd))) * 3; n = [bn[j], bn[j + 1], bn[j + 2]]; }
    rg.set([n[0], n[1], n[2], bz[i]], i * 4);
  }
  const seen = upload(d, w, h, 'rgba16float', toLinear(color.data)); PIXELS.set(seen, color);
  return { w, h, fovY: meta.fovY, meta, color, inputs: {
    color: seen, depth: upload(d, dw, dh, 'r32float', depthA), normal: upload(d, nw, nh, 'rgba16float', rgb4(f32(path.join(dir, 'normal.f32')), 3)),
    alpha: upload(d, aw, ah, 'r32float', f32(path.join(dir, 'alpha.f32'))), parts0: upload(d, pw, ph, 'rgba8unorm', p0), parts1: upload(d, pw, ph, 'rgba8unorm', p1),
    roomColor: upload(d, roomC.w, roomC.h, 'rgba16float', toLinear(roomC.data)), roomGeo: upload(d, bd, bh, 'rgba16float', rg) } };
}
export { LightEngine, FILM }; export type { Lamp, Prop, Settings };
