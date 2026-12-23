// Test source: plays one saved G-buffer folder as if it were a camera. Used by checks and by the "no camera" demo.
import type { Perception, Seen } from './types.ts';
const lin = new Float32Array(256).map((_, i) => { const x = i / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
export async function gbufSource(device: GPUDevice, base: string): Promise<Perception> {
  const get = async (f: string) => { const r = await fetch(`${base}/${f}`); return r.ok && !(r.headers.get('content-type') ?? '').includes('text/html') ? r : null; };
  const meta = await (await get('meta.json'))!.json(); const f32 = async (f: string) => { const r = await get(f); return r ? new Float32Array(await r.arrayBuffer()) : null; };
  const up = (w: number, h: number, format: GPUTextureFormat, d: ArrayBufferView) => { const t = device.createTexture({ size: [w, h], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC }); device.queue.writeTexture({ texture: t }, d as any, { bytesPerRow: d.byteLength / h }, [w, h]); return t; };
  const pic = async (f: string) => { const r = await get(f); if (!r) return null; const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' }); const c = new OffscreenCanvas(b.width, b.height).getContext('2d')!; c.drawImage(b, 0, 0); const p = c.getImageData(0, 0, b.width, b.height).data; const o = new Float16Array(p.length); for (let i = 0; i < p.length; i += 4) { o[i] = lin[p[i]]; o[i + 1] = lin[p[i + 1]]; o[i + 2] = lin[p[i + 2]]; o[i + 3] = 1; } return { w: b.width, h: b.height, t: up(b.width, b.height, 'rgba16float', o) }; };
  const [color, bg, depth, normal, alpha, bd, bn, partsR, soft] = await Promise.all([pic('color.png'), pic('bg_color.png'), f32('depth.f32'), f32('normal.f32'), f32('alpha.f32'), f32('bg_depth.f32'), f32('bg_normal.f32'), get('parts.u8'), get('parts_soft.u8')]);
  const { w, h } = color!; const size = (n: string): [number, number] => meta.maps?.[n] ?? [w, h]; const four = (a: Float32Array) => { const o = new Float16Array((a.length / 3) * 4); for (let i = 0, j = 0; i < a.length; i += 3, j += 4) { o[j] = a[i]; o[j + 1] = a[i + 1]; o[j + 2] = a[i + 2]; } return o; };
  const n = size('parts')[0] * size('parts')[1]; const p0 = new Uint8Array(n * 4), p1 = new Uint8Array(n * 4);
  if (soft) { const s = new Uint8Array(await soft.arrayBuffer()); for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) { p0[i * 4 + k] = s[i * 8 + k]; p1[i * 4 + k] = s[i * 8 + 4 + k]; } }
  else new Uint8Array(await partsR!.arrayBuffer()).forEach((p, i) => { if (p >= 1 && p <= 4) p0[i * 4 + p - 1] = 255; else if (p >= 5 && p <= 8) p1[i * 4 + p - 5] = 255; });
  const [rw, rh] = bd ? size('bg_depth') : size('depth'), [nw, nh] = size('bg_normal'); const rd = bd ?? depth!; const rg = new Float16Array(rw * rh * 4);
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) { const i = y * rw + x, j = (Math.min(nh - 1, Math.floor(((y + 0.5) * nh) / rh)) * nw + Math.min(nw - 1, Math.floor(((x + 0.5) * nw) / rw))) * 3; rg.set(bn ? [bn[j], bn[j + 1], bn[j + 2], rd[i]] : [0, 0, 1, rd[i]], i * 4); }
  const cw = 160, ch = Math.round((160 * h) / w), [dw, dh] = size('depth'), [aw, ah] = size('alpha'); const pick = (a: Float32Array, sw: number, sh: number) => Float32Array.from({ length: cw * ch }, (_, i) => a[Math.floor((((i / cw) | 0) + 0.5) * sh / ch) * sw + Math.floor(((i % cw) + 0.5) * sw / cw)]);
  const seen: Seen = { id: 1, time: 0, width: w, height: h, fovY: meta.fovY, face: meta.face, person: true,
    inputs: { color: color!.t, roomColor: (bg ?? color!).t, depth: up(...size('depth'), 'r32float', depth!), normal: up(...size('normal'), 'rgba16float', four(normal!)), alpha: up(...size('alpha'), 'r32float', alpha!), parts0: up(...size('parts'), 'rgba8unorm', p0), parts1: up(...size('parts'), 'rgba8unorm', p1), roomGeo: up(rw, rh, 'rgba16float', rg) },
    cpu: { w: cw, h: ch, depth: pick(depth!, dw, dh), roomDepth: pick(rd, rw, rh), roomKnown: new Uint8Array(cw * ch).fill(1), alpha: Uint8Array.from(pick(alpha!, aw, ah), v => v * 255) } };
  return { start() {}, latest: () => seen, progress: 1, label: '', stats: () => ({}), stop() {} };
}
