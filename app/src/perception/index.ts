// Live perception: camera frames in, understood frames out. The heavy looking happens in worker.ts and in the small local
// helper, a few times a second. Every camera picture is shown at once: the last finished shape is moved onto it by optical flow.
import { Gpu } from '../../../engine/gpu.ts'; import type { HandState, Inputs, Perception, Seen } from '../types.ts';
import code from './live.wgsl?raw'; import type { Report, View } from './worker.ts'; import { keepCamera, type Keeper } from './camera.ts'; import { EYES, INNER, OUTER, similarity } from './solve.ts';
export const FOV = 0.73, PORT = 5132;
export interface LivePerception extends Perception { /** The hands in the shown picture, so that they get their own part. Call it on every drawn frame. */ setHands(h: HandState[]): void; failed: string; /** The camera stopped and stays off until the person clicks; `again` starts it. */ onhalt?: (again: () => void) => void }
const LEVELS = 9;

export async function createPerception(device: GPUDevice): Promise<LivePerception> {
  const g = new Gpu(device, { live: code }), smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' }), worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const U = g.uniform(144, 'key'), V = g.uniform(144, 'shown'), J = g.uniform(688, 'hands'), mk = (v: number[]) => { const b = g.uniform(16); device.queue.writeBuffer(b, 0, new Float32Array(v)); return b; }, S0 = mk([4, 0, 0, 0]), SEEK = [mk([4, 1, 0, 0]), mk([4, 0, 0, 0]), mk([2, 1, 0, 0]), mk([1, 1, 0, 0])], steps = [16, 8, 4, 2, 1, 1].map(s => mk([s, s >= 8 ? 0.02 : 0.004, 0, 0]));
  let keeper: Keeper | null = null, video: HTMLVideoElement | null = null, run = 0, W = 0, H = 0, sets: Set[] = [], cur = 0, flying = 0, id = 0, out: Seen | null = null, view: View = { x: 0, y: 0, w: 1, h: 1 }, net = { w: 512, h: 512 }, before: { px: Float64Array } | null = null, key: Key | null = null, last: { raw: GPUTexture } | null = null, rooms = 0, moves = 0, shows = 0, gaps = 0, keyGaps = 0, keyT = 0, center = 0.5, zoom = 1, moving = false, dropped = 0, shownT = 0;
  const pending = new Map<number, GPUTexture>(), spare: GPUTexture[] = [], held = new Map<GPUTexture, number>(), hold = (t: GPUTexture) => (held.set(t, (held.get(t) ?? 0) + 1), t), drop = (t?: GPUTexture | null) => { if (!t) return; const n = held.get(t)! - 1; if (n > 0) held.set(t, n); else { held.delete(t); t.width === W && t.height === H ? spare.push(t) : t.destroy(); } }, ms: Record<string, number> = {}; const stat = (k: string, v: number) => (ms[k] = k in ms ? ms[k] * 0.92 + v * 0.08 : v);
  type Set = Inputs & { alpha: GPUTexture; geoT: GPUTexture };
  /** The last understood picture. Its geometry, parts and matte live in T. */ interface Key { raw: GPUTexture; m: Report; fresh: boolean }
  let T: Record<string, GPUTexture> = {}, pyr: { a: GPUTexture; b: GPUTexture }[] = [], levels: { key: GPUTexture; now: GPUTexture; f: GPUTexture; g: GPUTexture }[] = [], ink: OffscreenCanvasRenderingContext2D, ink2: OffscreenCanvasRenderingContext2D;
  const me: LivePerception = { progress: 0.02, label: 'Learning to see you', failed: '', start, latest: () => out, stats: () => ({ ...ms, dropped, asked: id, shown: shows, 'in flight': flying, restarts: keeper?.restarts ?? 0, reopened: keeper?.reopened ?? 0 }), setHands: h => { const o = new Float32Array(172), F = 0.5 / Math.tan(FOV / 2); let n = 0; for (const q of h) if (q.visible && q.joints.length === 21 && n < 2) { q.joints.forEach((p, i) => { o[(1 + n * 21 + i) * 4] = 0.5 + (p[0] * F * H) / (Math.max(0.05, -p[2]) * W); o[(1 + n * 21 + i) * 4 + 1] = 0.5 - (p[1] * F) / Math.max(0.05, -p[2]); }); n++; } o[0] = n; o[1] = W / Math.max(1, H); device.queue.writeBuffer(J, 0, o); }, stop() { run++; keeper?.stop(); video = null; worker.terminate(); } };
  const ready = new Promise<void>((ok, no) => { worker.onerror = e => no(new Error(e.message || 'the seeing worker did not start'));
    worker.onmessage = ({ data: m }) => { if (m.kind === 'load') { me.label = m.label; me.progress = m.progress * 0.9; } else if (m.kind === 'ready') { net = m.nets[0]; me.label = 'Looking for you'; me.progress = 0.95; ok(); } else if (m.kind === 'failed') { me.failed = m.error; no(new Error(m.error)); } else if (m.kind === 'seen') seen(m); else if (m.kind === 'room') room(m); else if (m.kind === 'lost') { flying--; dropped++; const t = pending.get(m.id); pending.delete(m.id); drop(t); } }; });
  worker.postMessage({ kind: 'boot', port: PORT, fovY: FOV });

  function start(v: HTMLVideoElement) {
    video = v; const mine = ++run; let turn = 0; keeper?.stop(); const listen = () => { const my = ++turn; const go = (_: number, m: { captureTime?: number }) => { if (mine !== run || my !== turn || !video) return; keeper!.heard(); v.requestVideoFrameCallback(go as any); grab(m.captureTime ?? performance.now()); }; v.requestVideoFrameCallback(go as any); };
    keeper = keepCamera(v, listen, again => me.onhalt?.(again)); listen();
  }
  function size(w: number, h: number) {
    for (const s of sets) for (const t of new Set(Object.values(s))) t.destroy(); for (const t of new Set([...held.keys(), ...spare, ...Object.values(T), ...pyr.flatMap(p => [p.a, p.b]), ...levels.flatMap(l => Object.values(l))])) t.destroy(); held.clear(); pending.clear(); spare.length = 0; levels = []; key = null; last = null; pyr = []; out = null; before = null; flying = 0; W = w; H = h;
    const gs = Math.min(1, 960 / W), gw = Math.round(W * gs), gh = Math.round(H * gs), rs = Math.min(1, 1280 / W), rw = Math.round(W * rs), rh = Math.round(H * rs);
    T = { roomA: g.tex(rw, rh), roomB: g.tex(rw, rh), roomGeo: g.tex(320, Math.round((320 * h) / w)), net: g.tex(net.w, net.h), matte: device.createTexture({ size: [net.w, net.h], format: 'r16float', usage: 6 }), fit: g.tex(net.w / 2, net.h / 2), geoA: g.tex(gw, gh), geoB: g.tex(gw, gh), steady: g.tex(gw, gh), geoK: g.tex(gw, gh), partsA: g.tex(gw, gh, 'rgba8unorm'), partsB: g.tex(gw, gh, 'rgba8unorm'), roomColor: g.tex(rw, rh), blank: g.tex(rw, rh), guess: g.tex(Math.round((144 * w) / h / 8), 18), tone: g.tex(16, 1) }; for (const d of [8, 4, 2, 1]) { const t = () => g.tex(Math.round((144 * w) / h / d), 144 / d); levels.push({ key: t(), now: t(), f: t(), g: t() }); }
    for (let i = 0, a = rw, b = rh; i < LEVELS && Math.min(a, b) >= 2; i++, a = Math.ceil(a / 2), b = Math.ceil(b / 2)) pyr.push({ a: g.tex(a, b), b: g.tex(a, b) });
    sets = [0, 1, 2].map(() => { const geoT = g.tex(gw, gh); return { color: g.tex(W, H), depth: null as any, normal: geoT, geoT, alpha: g.tex(W, H, 'r32float'), parts0: g.tex(gw, gh, 'rgba8unorm'), parts1: g.tex(gw, gh, 'rgba8unorm'), roomColor: T.roomColor, roomGeo: T.roomGeo } as Set; }); for (const s of sets) s.depth = g.tex(gw, gh, 'r32float');
    ink = new OffscreenCanvas(gw, gh).getContext('2d')!; ink2 = new OffscreenCanvas(gw >> 1, gh >> 1).getContext('2d')!; const cu = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT; T.ink = device.createTexture({ size: [gw, gh], format: 'rgba8unorm', usage: cu }); T.ink2 = device.createTexture({ size: [gw >> 1, gh >> 1], format: 'rgba8unorm', usage: cu });
    zoom = 1; aim(0.5, true);
  }
  /** The square or wide view the shape network gets: full height where possible, following the person sideways, and wider when the shoulders would be cut off. */
  function aim(x: number, now = false) { const a = W / H, na = net.w / net.h; if (na >= a) { const h = a / na; view = { x: 0, y: 0.5 - h / 2, w: 1, h }; return; } const w = (na / a) * zoom; if (now) center = x; else { if (Math.abs(x - center) > 0.06 * w) moving = true; if (Math.abs(x - center) < 0.01 * w) moving = false; if (moving) center += (x - center) * 0.15; } const c = Math.min(1 - w / 2, Math.max(w / 2, center)); view = { x: c - w / 2, y: 1 - zoom, w, h: zoom }; }
  /** How much of one column of the matte is person. */ const column = (m: Report, at: number) => { let n = 0; const x = Math.round(at * (m.w - 1)); for (let y = 0; y < m.h; y++) if (m.matte[y * m.w + x] >= 0x3800 && m.matte[y * m.w + x] < 0x7c00) n++; return n / m.h; }; // 0x3800: a half, as a 16-bit float
  /** Shoulders wider than the view end in a straight cut down the sleeve: widen until they fit, come back slowly when there is room again. */
  function widen(m: Report) { const most = Math.max(1, (W / H) * (net.h / net.w)), v = m.view, left = v.x > 0.002, right = v.x + v.w < 0.998; const cut = Math.max(left ? column(m, 0.04) : 0, right ? column(m, 0.96) : 0); if (cut > 0.004) zoom = Math.min(most, zoom * (1.03 + Math.min(0.09, 0.3 * cut))); else if (zoom > 1 && column(m, 0.12) < 0.004 && column(m, 0.88) < 0.004) zoom = Math.max(1, zoom * 0.99); }

  function grab(t: number) {
    const v = video!; if (!v.videoWidth) return; if (v.videoWidth !== W || v.videoHeight !== H) size(v.videoWidth, v.videoHeight); const w0 = W;
    const tex = hold(spare.pop() ?? device.createTexture({ label: 'frame', size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT }));
    let f: VideoFrame | null = null; try { f = new VideoFrame(v); const open = f; device.queue.copyExternalImageToTexture({ source: f }, { texture: tex }, [W, H]);
      if (key) show(tex, t);
      if (flying < 2) { const mine = ++id; flying++; hold(tex); pending.set(mine, tex); createImageBitmap(f).then(bitmap => { if (w0 !== W) { bitmap.close(); return; } worker.postMessage({ kind: 'frame', id: mine, t, bitmap, view: { ...view } }, [bitmap]); }, () => { if (w0 !== W) return; flying--; pending.delete(mine); drop(tex); }).finally(() => open.close()); f = null; }
    } catch (e) { console.warn('camera frame', e); } finally { f?.close(); if (w0 === W) drop(tex); }
  }
  function room(m: { w: number; h: number; geo: Float16Array }) { rooms++; if (T.roomGeo.width === m.w && T.roomGeo.height === m.h) device.queue.writeTexture({ texture: T.roomGeo }, m.geo as any, { bytesPerRow: m.w * 8 }, [m.w, m.h]); }

  /** Lips, eyes and mouth are drawn from the face points. */
  function draw(px: Float64Array | null) {
    const w = ink.canvas.width, h = ink.canvas.height; ink.globalCompositeOperation = 'source-over'; ink.filter = 'none'; ink.fillStyle = '#000'; ink.fillRect(0, 0, w, h); ink2.globalCompositeOperation = 'source-over'; ink2.filter = 'none'; ink2.fillStyle = '#000'; ink2.fillRect(0, 0, w >> 1, h >> 1);
    if (px) { const P = (i: number) => [px[i * 2] * w, px[i * 2 + 1] * h], ring = (c: OffscreenCanvasRenderingContext2D, q: number[], col: string) => { c.beginPath(); q.forEach((i, k) => { const [x, y] = P(i); k ? c.lineTo(x, y) : c.moveTo(x, y); }); c.closePath(); c.fillStyle = col; c.fill(); }; const [ax, ay] = P(33), [bx, by] = P(263), e = Math.hypot(bx - ax, by - ay);
      ink.filter = `blur(${Math.max(0.4, e * 0.01).toFixed(2)}px)`; ink.globalCompositeOperation = 'lighter'; ring(ink, OUTER, '#f00'); const [, u] = P(13), [, d] = P(14); if (Math.abs(d - u) > 0.04 * e) ring(ink, INNER, '#00f'); for (const q of EYES) ring(ink, q, '#0f0');
      ink2.save(); ink2.scale(0.5, 0.5); ink2.translate((ax + bx) / 2, (ay + by) / 2); ink2.rotate(Math.atan2(by - ay, bx - ax)); ink2.filter = `blur(${(e * 0.05).toFixed(1)}px)`; ink2.fillStyle = '#0f0'; ink2.fillRect(-1.1 * e, -0.35 * e, 2.2 * e, 0.95 * e); ink2.restore(); }
    device.queue.copyExternalImageToTexture({ source: ink.canvas }, { texture: T.ink }, [w, h]); device.queue.copyExternalImageToTexture({ source: ink2.canvas }, { texture: T.ink2 }, [w >> 1, h >> 1]);
  }
  function put(t: GPUTexture, d: ArrayBufferView, per: number) { device.queue.writeTexture({ texture: t }, d as any, { bytesPerRow: t.width * per }, [t.width, t.height]); }
  const go = (e: GPUCommandEncoder, u: GPUBuffer) => (entry: string, b: Record<string, any>, t: GPUTexture, S = S0) => g.run(e, 'live', entry, { L: u, smp, S, J, ...b }, t);
  const facts = (m: Report, mv: { m: number[]; o: number[] } | null, history: boolean) => { const u = new Float32Array(36); u.set([W, H, T.geoK.width, T.geoK.height, m.view.x, m.view.y, m.view.w, m.view.h, m.rot[0], m.rot[1], m.rot[2], m.dist, m.rot[3], m.rot[4], m.rot[5], m.steep, m.rot[6], m.rot[7], m.rot[8], m.mid]); u.set(mv ? mv.m : [1, 0, 0, 1], 20); u.set([mv?.o[0] ?? 0, mv?.o[1] ?? 0, history ? 1 : 0, m.person ? 1 : 0], 24); u.set([0.5 / Math.tan(FOV / 2), id, 0.02, m.person ? 1 : 0], 28); return u; };
  /** A picture has been understood: its shape becomes the one that is carried forward. */
  function seen(m: Report) {
    flying--; const raw = pending.get(m.id); pending.delete(m.id); if (!raw) return; if (raw.width !== W || (key && m.id < key.m.id)) { drop(raw); return; } const t0 = performance.now();
    if (T.share?.width !== m.sw) { T.share?.destroy(); T.other?.destroy(); T.share = device.createTexture({ size: [m.sw, m.sh], format: 'rgba8unorm', usage: 6 }); T.other = device.createTexture({ size: [m.sw, m.sh], format: 'rgba8unorm', usage: 6 }); }
    put(T.net, m.geo, 8); put(T.matte, m.matte, 2); put(T.share, m.share, 4); put(T.other, m.other, 4); draw(m.px); if (m.moved !== moves) { moves = m.moved; const e = device.createCommandEncoder(); e.copyTextureToTexture({ texture: T.blank }, { texture: T.roomA }, [T.roomA.width, T.roomA.height]); device.queue.submit([e.finish()]); }
    const mv = m.px && before && m.px.length === before.px.length ? similarity(m.px, before.px, W / H) : null; device.queue.writeBuffer(U, 0, facts(m, mv, !!key)); const e = device.createCommandEncoder(), run = go(e, U);
    run('geo', { a: T.net, b: T.steady, o16: T.geoA }, T.geoA); e.copyTextureToTexture({ texture: T.geoA }, { texture: T.steady }, [T.geoA.width, T.geoA.height]);
    let a = T.steady, b = T.geoB, c = T.geoK; for (const S of steps) { run('relax', { a: T.steady, b: a, o16: b }, b, S); [a, b, c] = [b, c, b]; } // ends in geoB or geoK
    if (a !== T.geoK) e.copyTextureToTexture({ texture: a }, { texture: T.geoK }, [a.width, a.height]);
    run('parts', { a: T.share, b: T.ink, c: T.other, d: T.ink2, o8: T.partsA, p8: T.partsB }, T.partsA); for (let i = 3; i >= 0; i--) run(i === 3 ? 'first' : 'small', { a: i === 3 ? raw : levels[i + 1].key, o16: levels[i].key }, levels[i].key);
    device.queue.submit([e.finish()]); drop(key?.raw); key = { raw, m, fresh: true }; before = m.px ? { px: m.px } : { px: new Float64Array(0) }; widen(m); if (m.px) { let x = 0; for (let i = 0; i < m.px.length; i += 2) x += m.px[i] / (m.px.length / 2); aim(x); }
    const now = performance.now(); for (const [k, v] of Object.entries(m.ms)) stat(k, v); stat('key upload', now - t0); if (keyT) ms['shapes/s'] = 1000 / (keyGaps = keyGaps ? keyGaps * 0.9 + (now - keyT) * 0.1 : now - keyT); keyT = now;
  }
  // The eyes ride on the same flow. It is read back small and arrives a picture or two later; far fresher than the shape itself.
  const slips: { b: GPUBuffer; free: boolean }[] = []; let eyes: { key: Key; at: number; uv: [number, number][] } | null = null;
  function readFlow(e: GPUCommandEncoder, t: GPUTexture, k: Key, at: number) {
    const irises = k.m.px && k.m.px.length >= 956 ? [468, 473].map(i => [k.m.px![i * 2], k.m.px![i * 2 + 1]] as [number, number]) : null, row = Math.ceil((t.width * 8) / 256) * 256, bytes = row * t.height; if (!irises) return null;
    let s = slips.find(s => s.free); if (s && s.b.size !== bytes) { s.b.destroy(); slips.splice(slips.indexOf(s), 1); s = undefined; } if (!s) { if (slips.length > 3) return null; slips.push((s = { b: device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), free: true })); } s.free = false; const w = t.width, h = t.height, mine = s;
    e.copyTextureToBuffer({ texture: t }, { buffer: s.b, bytesPerRow: row }, [w, h]);
    return () => mine.b.mapAsync(GPUMapMode.READ).then(() => { const f = new Float16Array(mine.b.getMappedRange()), flow = (u: number, v: number) => { const i = Math.min(h - 1, Math.max(0, (v * h) | 0)) * (row >> 1) + Math.min(w - 1, Math.max(0, (u * w) | 0)) * 4; return [f[i], f[i + 1]]; };
      const uv = irises.map(([x, y]) => { let u = x, v = y; for (let i = 0; i < 6; i++) { const [a, b] = flow(u, v); u = x - a; v = y - b; } return [u, v] as [number, number]; }); mine.b.unmap(); mine.free = true; if (key && k.m.id <= key.m.id && at > (eyes?.at ?? 0)) eyes = { key: k, at, uv }; }, () => { mine.free = false; });
  }
  /** The face where it is now: the understood one, shifted to where the flow last saw the eyes. */
  function faceNow(m: Report) { const p = m.pose; if (!p || !m.px || !eyes || eyes.at < m.t) return p ?? undefined; const F = 0.5 / Math.tan(FOV / 2), ax = W / H, d = [468, 473].map((q, i) => [eyes!.uv[i][0] - m.px![q * 2], eyes!.uv[i][1] - m.px![q * 2 + 1]]);
    const gap = Math.hypot((d[0][0] - d[1][0]) * ax, d[0][1] - d[1][1]), span = Math.hypot((m.px[936] - m.px[946]) * ax, m.px[937] - m.px[947]); if (gap > 0.35 * span) return p; // the two eyes disagree: do not trust it
    const irises = p.irises.map((q, i) => [q[0] - (d[i][0] * ax * q[2]) / F, q[1] + (d[i][1] * q[2]) / F, q[2]] as [number, number, number]); return { ...p, irises, origin: irises[0].map((v, i) => (v + irises[1][i]) / 2) as [number, number, number] }; }
  /** Puts the last shape onto the newest picture. */
  function show(raw: GPUTexture, t: number) {
    const k = key!, m = k.m, prev = sets[cur], s = sets[(cur = (cur + 1) % sets.length)]; device.queue.writeBuffer(V, 0, facts(m, null, !!last)); const e = device.createCommandEncoder(), run = go(e, V);
    for (let i = 3; i >= 0; i--) run(i === 3 ? 'first' : 'small', { a: i === 3 ? raw : levels[i + 1].now, o16: levels[i].now }, levels[i].now); run('tone', { a: levels[0].now, b: levels[0].key, o16: T.tone }, T.tone);
    let f = levels[3].g; for (let i = 0; i < 4; i++) { const l = levels[i], guess = i ? levels[i - 1].g : f, S = i ? SEEK[Math.min(3, i + 1)] : k.fresh ? SEEK[1] : SEEK[0]; run('flow', { a: l.now, b: l.key, c: i ? guess : T.guess, d: T.tone, o16: l.f }, l.f, S); run('calm', { a: l.now, c: l.f, o16: l.g }, l.g); if (!i) e.copyTextureToTexture({ texture: l.g }, { texture: T.guess }, [l.g.width, l.g.height]); f = l.g; }
    run('color', { a: raw, o16: s.color }, s.color); run('fit', { a: raw, b: T.matte, d: f, o16: T.fit }, T.fit); run('matte', { a: raw, b: T.fit, c: prev.alpha, d: last?.raw ?? raw, o32: s.alpha }, s.alpha);
    run('carry', { a: T.geoK, d: f, o16: s.geoT }, s.geoT); run('split', { a: s.geoT, o32: s.depth }, s.depth); run('carryParts', { a: T.partsA, b: T.partsB, c: s.geoT, d: f, o8: s.parts0, p8: s.parts1 }, s.parts0);
    if (k.fresh) { // the empty room changes slowly: only with each new shape
      run('room', { a: s.color, b: s.alpha, c: T.roomA, o16: T.roomB }, T.roomB); [T.roomA, T.roomB] = [T.roomB, T.roomA]; run('seed', { a: T.roomA, o16: pyr[0].a }, pyr[0].a);
      for (let i = 1; i < pyr.length; i++) run('pull', { a: pyr[i - 1].a, o16: pyr[i].a }, pyr[i].a); let up = pyr[pyr.length - 1].a; for (let i = pyr.length - 2; i >= 0; i--) { const o = i ? pyr[i].b : T.roomColor; run('push', { a: pyr[i].a, b: up, o16: o }, o); up = o; } }
    const read = readFlow(e, levels[2].g, k, t); device.queue.submit([e.finish()]); read?.(); k.fresh = false; drop(last?.raw); last = { raw: hold(raw) }; shows++;
    const now = performance.now(); if (shownT) ms.fps = 1000 / (gaps = gaps ? gaps * 0.95 + (now - shownT) * 0.05 : now - shownT); shownT = now; stat('delay', now - t); stat('shape age', t - m.t);
    out = { id: shows, time: t, width: W, height: H, fovY: FOV, inputs: { color: s.color, depth: s.depth, normal: s.normal, alpha: s.alpha, parts0: s.parts0, parts1: s.parts1, roomColor: T.roomColor, roomGeo: T.roomGeo }, face: faceNow(m), person: m.person, cpu: m.cpu }; me.label = ''; me.progress = 1;
  }
  (globalThis as any).perception = Object.assign(me, { device }); await ready; return me;
}
