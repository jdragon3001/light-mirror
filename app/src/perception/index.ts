// Live perception: camera frames in, understood frames out. The heavy looking happens in worker.ts and in the small local
// helper; here a frame's picture waits until its own understanding is back, so picture and geometry never drift apart.
import { Gpu } from '../../../engine/gpu.ts'; import type { Inputs, Perception, Seen } from '../types.ts';
import code from './live.wgsl?raw'; import type { Report, View } from './worker.ts'; import { EYES, INNER, OUTER, similarity } from './solve.ts';
export const FOV = 0.73, PORT = 5132;
export interface LivePerception extends Perception { /** Hand points in picture uv, so hands get their own part. */ setHands(h: { x: number; y: number }[][]): void; failed: string }
const LEVELS = 9;

export async function createPerception(device: GPUDevice): Promise<LivePerception> {
  const g = new Gpu(device, { live: code }), smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' }), worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const U = g.uniform(144, 'live'), mk = (v: number[]) => { const b = g.uniform(16); device.queue.writeBuffer(b, 0, new Float32Array(v)); return b; }, S0 = mk([4, 0, 0, 0]), steps = [16, 8, 4, 2, 1, 1].map(s => mk([s, s >= 8 ? 0.02 : 0.004, 0, 0]));
  let video: HTMLVideoElement | null = null, run = 0, W = 0, H = 0, sets: Set[] = [], cur = 0, flying = 0, id = 0, out: Seen | null = null, view: View = { x: 0, y: 0, w: 1, h: 1 }, net = { w: 512, h: 512 }, lastRoom = -1e9, rooms = 0, before: { px: Float64Array } | null = null, hands: { x: number; y: number }[][] = [], center = 0.5, moving = false, dropped = 0, shownT = 0;
  const pending = new Map<number, GPUTexture>(), spare: GPUTexture[] = [], ms: Record<string, number> = {}; const stat = (k: string, v: number) => (ms[k] = k in ms ? ms[k] * 0.92 + v * 0.08 : v);
  type Set = Inputs & { raw: GPUTexture; alpha: GPUTexture; geoT: GPUTexture };
  let T: Record<string, GPUTexture> = {}, pyr: { a: GPUTexture; b: GPUTexture }[] = [], ink: OffscreenCanvasRenderingContext2D, ink2: OffscreenCanvasRenderingContext2D;
  const me: LivePerception = { progress: 0.02, label: 'Learning to see you', failed: '', start, latest: () => out, stats: () => ({ ...ms, dropped }), setHands: h => (hands = h), stop() { run++; video = null; worker.terminate(); } };
  const ready = new Promise<void>((ok, no) => { worker.onerror = e => no(new Error(e.message || 'the seeing worker did not start'));
    worker.onmessage = ({ data: m }) => { if (m.kind === 'load') { me.label = m.label; me.progress = m.progress * 0.9; } else if (m.kind === 'ready') { net = m.nets[0]; me.label = 'Looking for you'; me.progress = 0.95; ok(); } else if (m.kind === 'failed') { me.failed = m.error; no(new Error(m.error)); } else if (m.kind === 'seen') seen(m); else if (m.kind === 'room') room(m); else if (m.kind === 'lost') { flying--; dropped++; const t = pending.get(m.id); pending.delete(m.id); if (t) spare.push(t); } }; });
  worker.postMessage({ kind: 'boot', port: PORT, fovY: FOV });

  function start(v: HTMLVideoElement) { video = v; const mine = ++run, go = (_: number, m: { captureTime?: number; mediaTime: number }) => { if (mine !== run || !video) return; video.requestVideoFrameCallback(go as any); grab(m.captureTime ?? performance.now()); }; v.requestVideoFrameCallback(go as any); }
  function size(w: number, h: number) {
    for (const s of sets) for (const t of new Set(Object.values(s))) t.destroy(); for (const t of [...pending.values(), ...spare, ...Object.values(T), ...pyr.flatMap(p => [p.a, p.b])]) t.destroy(); pending.clear(); spare.length = 0; pyr = []; out = null; before = null; flying = 0; W = w; H = h;
    const gs = Math.min(1, 960 / W), gw = Math.round(W * gs), gh = Math.round(H * gs), rs = Math.min(1, 1280 / W), rw = Math.round(W * rs), rh = Math.round(H * rs);
    T = { roomA: g.tex(rw, rh), roomB: g.tex(rw, rh), roomGeo: g.tex(320, Math.round((320 * h) / w)), net: g.tex(net.w, net.h), matte: device.createTexture({ size: [net.w, net.h], format: 'r16float', usage: 6 }), fit: g.tex(net.w / 2, net.h / 2), geoA: g.tex(gw, gh), geoB: g.tex(gw, gh), steady: g.tex(gw, gh) };
    for (let i = 0, a = rw, b = rh; i < LEVELS && Math.min(a, b) >= 2; i++, a = Math.ceil(a / 2), b = Math.ceil(b / 2)) pyr.push({ a: g.tex(a, b), b: g.tex(a, b) });
    sets = [0, 1, 2].map(() => { const geoT = g.tex(gw, gh); return { raw: null as any, color: g.tex(W, H), depth: null as any, normal: geoT, geoT, alpha: g.tex(W, H, 'r32float'), parts0: g.tex(gw, gh, 'rgba8unorm'), parts1: g.tex(gw, gh, 'rgba8unorm'), roomColor: g.tex(rw, rh), roomGeo: T.roomGeo } as Set; }); for (const s of sets) s.depth = g.tex(gw, gh, 'r32float');
    ink = new OffscreenCanvas(gw, gh).getContext('2d')!; ink2 = new OffscreenCanvas(gw >> 1, gh >> 1).getContext('2d')!; const cu = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT; T.ink = device.createTexture({ size: [gw, gh], format: 'rgba8unorm', usage: cu }); T.ink2 = device.createTexture({ size: [gw >> 1, gh >> 1], format: 'rgba8unorm', usage: cu });
    aim(0.5, true);
  }
  /** The square or wide view the shape network gets: full height where possible, following the person sideways. */
  function aim(x: number, now = false) { const a = W / H, na = net.w / net.h; if (na >= a) { const h = a / na; view = { x: 0, y: 0.5 - h / 2, w: 1, h }; return; } const w = na / a; if (now) center = x; else { if (Math.abs(x - center) > 0.06 * w) moving = true; if (Math.abs(x - center) < 0.01 * w) moving = false; if (moving) center += (x - center) * 0.15; } const c = Math.min(1 - w / 2, Math.max(w / 2, center)); view = { x: c - w / 2, y: 0, w, h: 1 }; }

  async function grab(t: number) {
    const v = video!; if (!v.videoWidth || flying >= 2) return; if (v.videoWidth !== W || v.videoHeight !== H) size(v.videoWidth, v.videoHeight); flying++; const mine = ++id, w0 = W;
    const tex = spare.pop() ?? device.createTexture({ label: 'frame', size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    try { const f = new VideoFrame(v); device.queue.copyExternalImageToTexture({ source: f }, { texture: tex }, [W, H]); const bitmap = await createImageBitmap(f); f.close(); if (w0 !== W) { bitmap.close(); return; } pending.set(mine, tex);
      const wantRoom = t - lastRoom > (rooms < 6 ? 700 : rooms < 20 ? 2500 : 8000); if (wantRoom) lastRoom = t; worker.postMessage({ kind: 'frame', id: mine, t, bitmap, view: { ...view }, wantRoom }, [bitmap]); } catch (e) { flying--; spare.push(tex); console.warn('camera frame', e); }
  }
  function room(m: { w: number; h: number; geo: Float16Array }) { rooms++; if (T.roomGeo.width === m.w && T.roomGeo.height === m.h) device.queue.writeTexture({ texture: T.roomGeo }, m.geo as any, { bytesPerRow: m.w * 8 }, [m.w, m.h]); }

  /** Lips, eyes and mouth are drawn from the face points; hands from the hand points. */
  function draw(px: Float64Array | null) {
    const w = ink.canvas.width, h = ink.canvas.height; ink.globalCompositeOperation = 'source-over'; ink.filter = 'none'; ink.fillStyle = '#000'; ink.fillRect(0, 0, w, h); ink2.globalCompositeOperation = 'source-over'; ink2.filter = 'none'; ink2.fillStyle = '#000'; ink2.fillRect(0, 0, w >> 1, h >> 1);
    if (px) { const P = (i: number) => [px[i * 2] * w, px[i * 2 + 1] * h], ring = (c: OffscreenCanvasRenderingContext2D, q: number[], col: string) => { c.beginPath(); q.forEach((i, k) => { const [x, y] = P(i); k ? c.lineTo(x, y) : c.moveTo(x, y); }); c.closePath(); c.fillStyle = col; c.fill(); }; const [ax, ay] = P(33), [bx, by] = P(263), e = Math.hypot(bx - ax, by - ay);
      ink.filter = `blur(${Math.max(0.4, e * 0.01).toFixed(2)}px)`; ink.globalCompositeOperation = 'lighter'; ring(ink, OUTER, '#f00'); const [, u] = P(13), [, d] = P(14); if (Math.abs(d - u) > 0.04 * e) ring(ink, INNER, '#00f'); for (const q of EYES) ring(ink, q, '#0f0');
      ink2.save(); ink2.scale(0.5, 0.5); ink2.translate((ax + bx) / 2, (ay + by) / 2); ink2.rotate(Math.atan2(by - ay, bx - ax)); ink2.filter = `blur(${(e * 0.05).toFixed(1)}px)`; ink2.fillStyle = '#0f0'; ink2.fillRect(-1.1 * e, -0.35 * e, 2.2 * e, 0.95 * e); ink2.restore(); }
    ink2.globalCompositeOperation = 'lighter'; ink2.filter = 'blur(2px)'; ink2.strokeStyle = ink2.fillStyle = '#f00'; ink2.lineCap = ink2.lineJoin = 'round'; for (const q of hands) { if (q.length < 21) continue; const p = q.map(v => [(v.x * w) / 2, (v.y * h) / 2]); ink2.lineWidth = Math.hypot(p[5][0] - p[17][0], p[5][1] - p[17][1]) * 0.6; for (const f of [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [0, 17, 18, 19, 20], [13, 17], [0, 9], [0, 13]]) { ink2.beginPath(); f.forEach((i, k) => (k ? ink2.lineTo(p[i][0], p[i][1]) : ink2.moveTo(p[i][0], p[i][1]))); ink2.stroke(); } }
    device.queue.copyExternalImageToTexture({ source: ink.canvas }, { texture: T.ink }, [w, h]); device.queue.copyExternalImageToTexture({ source: ink2.canvas }, { texture: T.ink2 }, [w >> 1, h >> 1]);
  }
  function put(t: GPUTexture, d: ArrayBufferView, per: number) { device.queue.writeTexture({ texture: t }, d as any, { bytesPerRow: t.width * per }, [t.width, t.height]); }
  function seen(m: Report) {
    flying--; const raw = pending.get(m.id); pending.delete(m.id); if (!raw) return; if (raw.width !== W || (out && m.id < out.id)) { spare.push(raw); return; } const t0 = performance.now();
    if (T.share?.width !== m.sw) { T.share?.destroy(); T.other?.destroy(); T.share = device.createTexture({ size: [m.sw, m.sh], format: 'rgba8unorm', usage: 6 }); T.other = device.createTexture({ size: [m.sw, m.sh], format: 'rgba8unorm', usage: 6 }); }
    put(T.net, m.geo, 8); put(T.matte, m.matte, 2); put(T.share, m.share, 4); put(T.other, m.other, 4); draw(m.px);
    const prev = sets[cur], s = sets[(cur = (cur + 1) % sets.length)], old = prev.raw && before ? prev.raw : null; if (s.raw) spare.push(s.raw); s.raw = raw;
    const mv = m.px && before && m.px.length === before.px.length ? similarity(m.px, before.px, W / H) : null; const u = new Float32Array(36), g0 = s.geoT; u.set([W, H, g0.width, g0.height, m.view.x, m.view.y, m.view.w, m.view.h, m.rot[0], m.rot[1], m.rot[2], m.dist, m.rot[3], m.rot[4], m.rot[5], m.steep, m.rot[6], m.rot[7], m.rot[8], m.mid]); u.set(mv ? mv.m : [1, 0, 0, 1], 20); u.set([mv?.o[0] ?? 0, mv?.o[1] ?? 0, out && old ? 1 : 0, m.person ? 1 : 0], 24); u.set([0.5 / Math.tan(FOV / 2), id, 0.02, m.person ? 1 : 0], 28);
    const e = device.createCommandEncoder(); device.queue.writeBuffer(U, 0, u); const go = (entry: string, b: Record<string, any>, t: GPUTexture, S = S0) => g.run(e, 'live', entry, { L: U, smp, S, ...b }, t);
    go('color', { a: raw, o16: s.color }, s.color); go('fit', { a: raw, b: T.matte, o16: T.fit }, T.fit); go('matte', { a: raw, b: T.fit, c: prev.alpha, d: old ?? raw, o32: s.alpha }, s.alpha);
    go('geo', { a: T.net, b: T.steady, o16: T.geoA }, T.geoA); e.copyTextureToTexture({ texture: T.geoA }, { texture: T.steady }, [T.geoA.width, T.geoA.height]);
    let a = T.steady, b = T.geoB, c = g0; for (const S of steps) { go('relax', { a: T.steady, b: a, o16: b }, b, S); [a, b, c] = [b, c, b]; } // ends in geoB or geoT
    if (a !== g0) e.copyTextureToTexture({ texture: a }, { texture: g0 }, [g0.width, g0.height]); go('split', { a: g0, o32: s.depth }, s.depth);
    go('parts', { a: T.share, b: T.ink, c: T.other, d: T.ink2, o8: s.parts0, p8: s.parts1 }, s.parts0);
    go('room', { a: s.color, b: s.alpha, c: T.roomA, o16: T.roomB }, T.roomB); [T.roomA, T.roomB] = [T.roomB, T.roomA]; go('seed', { a: T.roomA, o16: pyr[0].a }, pyr[0].a);
    for (let i = 1; i < pyr.length; i++) go('pull', { a: pyr[i - 1].a, o16: pyr[i].a }, pyr[i].a); let up = pyr[pyr.length - 1].a; for (let i = pyr.length - 2; i >= 0; i--) { const t = i ? pyr[i].b : s.roomColor; go('push', { a: pyr[i].a, b: up, o16: t }, t); up = t; }
    device.queue.submit([e.finish()]); before = m.px ? { px: m.px } : old || out ? { px: new Float64Array(0) } : null; if (m.px) { let x = 0; for (let i = 0; i < m.px.length; i += 2) x += m.px[i] / (m.px.length / 2); aim(x); }
    const now = performance.now(); for (const [k, v] of Object.entries(m.ms)) stat(k, v); stat('gpu upload', now - t0); if (shownT) stat('fps', 1000 / Math.max(1, now - shownT)); shownT = now; stat('delay', now - m.t);
    out = { id: m.id, time: m.t, width: W, height: H, fovY: FOV, inputs: { color: s.color, depth: s.depth, normal: s.normal, alpha: s.alpha, parts0: s.parts0, parts1: s.parts1, roomColor: s.roomColor, roomGeo: T.roomGeo }, face: m.pose ?? undefined, person: m.person, cpu: m.cpu }; me.label = ''; me.progress = 1;
  }
  (globalThis as any).perception = me; await ready; return me;
}
