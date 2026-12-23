// Understands camera frames away from the page's own thread. Three helpers look at the same frame side by side:
//  - face mesh and body parts: MediaPipe, here in the browser
//  - person shape (normals, depth, matte): a large network on the Neural Engine, through the small local helper
//  - the room (MoGe-2): the same helper, now and then
import { FaceLandmarker, FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import loader from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url'; import wasm from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import faceModel from '../../../data/models/lite/face_landmarker.task?url'; import partsModel from '../../../data/models/lite/selfie_multiclass_256x256.tflite?url';
import { Euro, extend, fill, pushBack, lookAt, median, mogeDepth, steepness, type V3 } from './solve.ts';
const me = self as any; let copies = 0; me.import = (u: string) => import(/* @vite-ignore */ `${u}${u.includes('?') ? '&' : '?'}copy=${copies++}`); // each tool needs its own fresh copy of the loader
 const fetch0 = me.fetch.bind(me); me.fetch = (u: any, o: any) => (/^https?:\/\/(?!127\.0\.0\.1|localhost)/.test(String(u?.url ?? u)) ? Promise.resolve(new Response('')) : fetch0(u, o)); // usage reports stay at home
interface Net { w: number; h: number; outs: number[][] }
export interface View { x: number; y: number; w: number; h: number } // in picture uv; may reach past the picture
let face: FaceLandmarker, seg: ImageSegmenter, ws: WebSocket | null = null, nets: Net[] = [], last = 0, focal = 1.31; const waiting = new Map<number, (b: ArrayBuffer | null) => void>(); let serial = 1;
const say = (label: string, progress: number) => me.postMessage({ kind: 'load', label, progress });
async function boot(port: number, fovY: number) {
  focal = 0.5 / Math.tan(fovY / 2); const files = { wasmLoaderPath: loader, wasmBinaryPath: wasm } as Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>; say('Learning to see your face', 0.1);
  const either = async <T,>(f: (d: 'GPU' | 'CPU') => Promise<T>) => { try { return await f('GPU'); } catch (e) { console.warn('on the processor instead', e); return f('CPU'); } };
  face = await either(delegate => FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: faceModel, delegate }, canvas: new OffscreenCanvas(1, 1), runningMode: 'VIDEO', numFaces: 1, outputFacialTransformationMatrixes: true, minFaceDetectionConfidence: 0.4, minFacePresenceConfidence: 0.4, minTrackingConfidence: 0.4 })); say('Learning skin, hair and clothes', 0.35);
  seg = await either(delegate => ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetPath: partsModel, delegate }, canvas: new OffscreenCanvas(1, 1), runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false })); say('Waking the shape network', 0.6);
  await connect(port); say('', 1); me.postMessage({ kind: 'ready', nets });
}
/** Keeps trying: the helper needs a while to load its networks the first time, and may be restarted under us. */
async function connect(port: number, patience = 180000) { const until = performance.now() + patience; for (;;) { if (await open(port)) return; if (performance.now() > until) throw new Error('The seeing helper is not running. Open the mirror with start.command.'); await new Promise(r => setTimeout(r, 700)); } }
function open(port: number) { return new Promise<boolean>(ok => { const s = new WebSocket(`ws://127.0.0.1:${port}`); s.binaryType = 'arraybuffer';
  s.onmessage = e => { if (typeof e.data === 'string') { nets = JSON.parse(e.data); ws = s; ok(true); } else { const id = new Uint32Array(e.data, 0, 1)[0]; waiting.get(id)?.(e.data); waiting.delete(id); } };
  s.onclose = () => { if (ws === s) { ws = null; for (const f of waiting.values()) f(null); waiting.clear(); connect(port, 1e9); } ok(false); }; }); }
function ask(net: number, rgb: Uint8Array): Promise<ArrayBuffer | null> { if (!ws || ws.readyState !== 1) return Promise.resolve(null); const id = serial++; const b = new Uint8Array(8 + rgb.length); new Uint32Array(b.buffer, 0, 2).set([id, net]); b.set(rgb, 8); return new Promise(ok => { waiting.set(id, ok); ws!.send(b); }); }

const canvases = new Map<string, OffscreenCanvasRenderingContext2D>();
/** Draws one view of the frame; rows past the picture repeat its edge. */
function look(name: string, f: ImageBitmap, v: View, w: number, h: number) {
  let c = canvases.get(name); if (!c || c.canvas.width !== w || c.canvas.height !== h) { c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!; c.imageSmoothingQuality = 'medium'; canvases.set(name, c); }
  const W = f.width, H = f.height, x0 = Math.max(0, v.x), y0 = Math.max(0, v.y), x1 = Math.min(1, v.x + v.w), y1 = Math.min(1, v.y + v.h); const X = ((x0 - v.x) / v.w) * w, Y = ((y0 - v.y) / v.h) * h, XX = ((x1 - v.x) / v.w) * w, YY = ((y1 - v.y) / v.h) * h;
  c.drawImage(f, x0 * W, y0 * H, (x1 - x0) * W, (y1 - y0) * H, X, Y, XX - X, YY - Y); if (Y > 0.5) c.drawImage(f, x0 * W, 0, (x1 - x0) * W, 1, X, 0, XX - X, Math.ceil(Y)); if (YY < h - 0.5) c.drawImage(f, x0 * W, H - 1, (x1 - x0) * W, 1, X, Math.floor(YY), XX - X, h - Math.floor(YY)); return c;
}
function bytes(c: OffscreenCanvasRenderingContext2D, bgr: boolean) { const { width: w, height: h } = c.canvas, p = c.getImageData(0, 0, w, h).data, o = new Uint8Array(w * h * 3), r = bgr ? 2 : 0, b = 2 - r; for (let i = 0, j = 0; i < p.length; i += 4, j += 3) { o[j] = p[i + r]; o[j + 1] = p[i + 1]; o[j + 2] = p[i + b]; } return o; }

me.onmessage = async (e: MessageEvent) => { const m = e.data; if (m.kind === 'boot') return boot(m.port, m.fovY).catch(err => me.postMessage({ kind: 'failed', error: String(err?.message ?? err) })); if (m.kind === 'frame') frame(m).catch(err => { console.warn('frame', err); me.postMessage({ kind: 'lost', id: m.id }); }); };
const roomView = (f: ImageBitmap): View => { const n = nets[1], a = (f.width / f.height) * (n.h / n.w); return a > 1 ? { x: 0, y: 0.5 - a / 2, w: 1, h: a } : { x: 0.5 - 0.5 / a, y: 0, w: 1 / a, h: 1 }; };

/** One understood frame, everything the picture card needs. */
export interface Report {
  kind: 'seen'; id: number; t: number; view: View; person: boolean; w: number; h: number; geo: Uint16Array; matte: Uint16Array; sw: number; sh: number; share: Uint8Array; other: Uint8Array;
  rot: number[]; dist: number; steep: number; mid: number; px: Float64Array | null; pose: { irises: V3[]; gaze: V3; origin: V3; ipd: number; x: V3; y: V3 } | null;
  cpu: { w: number; h: number; depth: Float32Array; roomDepth: Float32Array; roomKnown: Uint8Array; alpha: Uint8Array }; ms: Record<string, number>;
}
const pointsF = new Euro(1.5, 0.6), turnF = new Euro(1.2, 0.5), farF = new Euro(0.6, 0.6); let steep = 0, dist = 0.65; const CW = 160;
async function frame({ id, t, bitmap, view, wantRoom }: { id: number; t: number; bitmap: ImageBitmap; view: View; wantRoom: boolean }) {
  const t0 = performance.now(), n = nets[0], aspect = bitmap.width / bitmap.height; if (!n) { bitmap.close(); return me.postMessage({ kind: 'lost', id }); }
  const c = look('person', bitmap, view, n.w, n.h); const shape = ask(0, bytes(c, true)); const room = wantRoom && nets[1] ? ask(1, bytes(look('room', bitmap, roomView(bitmap), nets[1].w, nets[1].h), false)) : null; const t1 = performance.now();
  last = Math.max(last + 1, Math.round(t)); const r = face.detectForVideo(bitmap, last), lm = r.faceLandmarks[0]; const t2 = performance.now();
  const s = seg.segmentForVideo(c.canvas, last), k = s.confidenceMasks!, sw = k[0].width, sh = k[0].height, share = new Uint8Array(sw * sh * 4), other = new Uint8Array(sw * sh * 4);
  for (let q = 1; q < 6; q++) { const a = k[q].getAsFloat32Array(); if (q < 5) for (let i = 0; i < a.length; i++) share[i * 4 + q - 1] = a[i] * 255; else for (let i = 0; i < a.length; i++) other[i * 4] = a[i] * 255; } s.close(); const t3 = performance.now(); bitmap.close();
  const b = await shape; if (!b) return me.postMessage({ kind: 'lost', id }); const t4 = performance.now(), N = n.w * n.h, D = new Float16Array(b, 8, N), nor = new Float16Array(b, 8 + 2 * N, 3 * N), M = new Float16Array(b, 8 + 8 * N, N);

  // Where the network's camera points, and how steep its depth is.
  const F = focal, ax = aspect, cx = (view.x + view.w / 2 - 0.5) * ax, cy = -(view.y + view.h / 2 - 0.5), rot = lookAt(cx / F, cy / F), fpx = (F * Math.hypot(cx / F, cy / F, 1) * n.h) / view.h; let on = 0; for (let i = 0; i < N; i += 97) if (M[i] > 0.9) on++; const person = on * 97 > N * 0.015;
  const st = person ? steepness(nor, D, M, n.w, n.h, fpx) : null; if (st) steep = steep ? steep + (st.k - steep) * 0.08 : st.k; const mid = st?.mid ?? 0;
  const cell = (u: number, v: number) => { const x = Math.min(n.w - 1, Math.max(0, ((u - view.x) / view.w) * n.w | 0)), y = Math.min(n.h - 1, Math.max(0, ((v - view.y) / view.h) * n.h | 0)); return y * n.w + x; }; const rel = (u: number, v: number) => Math.max(0.25, 1 + steep * (D[cell(u, v)] - mid));
  const ray = (u: number, v: number, z: number): V3 => [((u - 0.5) * ax * z) / F, (-(v - 0.5) * z) / F, -z];

  // Face points, distance from the eyes (their spacing is 63 mm, an iris 11.7 mm), pose and gaze.
  let px: Float64Array | null = null, pose: Report['pose'] = null; const ts = t / 1000;
  if (lm && st) {
    const flat = new Float64Array(lm.length * 2); lm.forEach((p, i) => { flat[i * 2] = p.x; flat[i * 2 + 1] = p.y; }); px = Float64Array.from(pointsF.to(flat, ts)); const P = (i: number) => [px![i * 2], px![i * 2 + 1]] as const, at = (i: number, z = 1) => { const [u, v] = P(i); return ray(u, v, z * rel(u, v)); };
    const gap = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); const est: number[] = [Math.log(0.063 / gap(at(468), at(473)))]; for (const q of [468, 473]) { const [u, v] = P(q); const wide = Math.max(Math.hypot((P(q + 1)[0] - P(q + 3)[0]) * ax, P(q + 1)[1] - P(q + 3)[1]), Math.hypot((P(q + 2)[0] - P(q + 4)[0]) * ax, P(q + 2)[1] - P(q + 4)[1])); est.push(Math.log((0.0117 * F) / wide / rel(u, v))); }
    const eyeRel = (rel(...P(468)) + rel(...P(473))) / 2, far = Math.min(4, Math.max(0.18, Math.exp(0.6 * est[0] + 0.2 * est[1] + 0.2 * est[2]) * eyeRel)); dist = farF.to([far], ts)[0] / eyeRel;
    const m = r.facialTransformationMatrixes[0].data, T = turnF.to([m[0], m[1], m[2], m[4], m[5], m[6]], ts), unit = (v: number[]): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }; const X = unit([T[0], T[1], T[2]]); const d = X[0] * T[3] + X[1] * T[4] + X[2] * T[5]; const Y = unit([T[3] - d * X[0], T[4] - d * X[1], T[5] - d * X[2]]), Z: V3 = [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]];
    const ir = [at(468, dist), at(473, dist)], g = [0, 0, 0]; ir.forEach((p, i) => { const [a, e] = i ? [362, 263] : [33, 133], A = at(a, dist), B = at(e, dist), o = p.map((v, q) => v - (A[q] + B[q]) / 2), dx = Math.min(0.6, Math.max(-0.6, (o[0] * X[0] + o[1] * X[1] + o[2] * X[2]) / 0.0115)), dy = Math.min(0.45, Math.max(-0.45, (o[0] * Y[0] + o[1] * Y[1] + o[2] * Y[2] - 0.0008) / 0.0115)); for (let q = 0; q < 3; q++) g[q] += X[q] * dx + Y[q] * dy + Z[q]; });
    pose = { irises: ir, gaze: unit(g), origin: ir[0].map((v, q) => (v + ir[1][q]) / 2) as V3, ipd: gap(ir[0], ir[1]), x: X, y: Y };
  } else { pointsF.reset(); turnF.reset(); }

  const CH = Math.round(CW / aspect), cpu = { w: CW, h: CH, depth: new Float32Array(CW * CH), roomDepth: new Float32Array(CW * CH), roomKnown: new Uint8Array(CW * CH), alpha: new Uint8Array(CW * CH) };
  for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const i = y * CW + x, u = (x + 0.5) / CW, v = (y + 0.5) / CH, inside = u > view.x && u < view.x + view.w; let z = 2, seen = 0; if (roomOut) { const j = Math.min(RH - 1, (v * RH) | 0) * RW + Math.min(RW - 1, (u * RW) | 0); z = roomOut.geo[j * 4 + 3]; seen = roomOut.known[j]; } const a = inside && person ? Math.min(1, Math.max(0, M[cell(u, v)])) : 0; cpu.roomDepth[i] = z; cpu.roomKnown[i] = seen; cpu.alpha[i] = a * 255; cpu.depth[i] = a > 0.5 ? dist * rel(u, v) : z; }
  const raw = new Uint16Array(b, 8), geo = new Uint16Array(N * 4); for (let i = 0, j = 0; i < N; i++, j += 4) { geo[j] = raw[N + i]; geo[j + 1] = raw[2 * N + i]; geo[j + 2] = raw[3 * N + i]; geo[j + 3] = raw[i]; } const matte = raw.slice(4 * N, 5 * N), t5 = performance.now();
  const out: Report = { kind: 'seen', id, t, view, person, w: n.w, h: n.h, geo, matte, sw, sh, share, other, rot, dist, steep, mid, px, pose, cpu, ms: { read: t1 - t0, face: t2 - t1, parts: t3 - t2, wait: t4 - t3, shape: new Float32Array(b, 4, 1)[0], solve: t5 - t4, all: t5 - t0 } }; const cover = (u: number, v: number) => (u > view.x && u < view.x + view.w ? M[cell(u, v)] : 0), ourZ = person && pose ? (u: number, v: number) => dist * rel(u, v) : null;
  me.postMessage(out, [geo.buffer, matte.buffer, share.buffer, other.buffer]); const rb = await room; if (rb) roomStep(rb, aspect, cover, ourZ);
}

// ---- The room: many looks at a still scene, put on one scale, holes filled with what lies round them.
const RW = 320; let RH = 180, sum: Float32Array | null = null, seen: Float32Array, roomOut: { geo: Float32Array; known: Uint8Array } | null = null; const scales: number[] = [];
function roomStep(b: ArrayBuffer, aspect: number, cover: (u: number, v: number) => number, ourZ: ((u: number, v: number) => number) | null) {
  const h = nets[1].outs[0][1], w = nets[1].outs[0][2], N = h * w, raw = new Float16Array(b, 8), Nn = raw.subarray(N * 3, N * 6), K = raw.subarray(N * 6, N * 7), metric = raw[N * 7] || 1; RH = Math.round(RW / aspect); if (!sum || sum.length !== RW * RH * 4) { sum = new Float32Array(RW * RH * 4); seen = new Float32Array(RW * RH); }
  const a = (aspect * h) / w, rows = Math.min(h, h / Math.max(a, 1)), top = Math.round((h - rows) / 2), s = mogeDepth(raw, w, h, focal * rows, top, top + rows), now = new Float32Array(RW * RH * 4), ok = new Uint8Array(RW * RH), mine: number[] = [], same: number[] = [];
  for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) { const i = y * RW + x, U = (x + 0.5) / RW, V = (y + 0.5) / RH, u = Math.min(w - 1, (U * w) | 0), v = Math.min(h - 1, (top + V * rows) | 0), j = v * w + u, z = (raw[j * 3 + 2] + s) * metric; if (z < 0.05 || !(K[j] > 0.4)) continue;
    const m = Math.max(cover(U, V), cover(U - 0.02, V), cover(U + 0.02, V), cover(U, V - 0.03), cover(U, V + 0.03)); if (ourZ && cover(U, V) > 0.95 && (i & 7) === 0) mine.push(ourZ(U, V) / z); if (m > 0.03) continue; now.set([Nn[j * 3], -Nn[j * 3 + 1], -Nn[j * 3 + 2], 1 / z], i * 4); ok[i] = 1; if (seen[i] > 0 && (i & 3) === 0) same.push(sum[i * 4 + 3] * z); }
  const align = same.length > 100 ? median(same) : 1; if (mine.length > 50) { scales.push(median(mine) * align); if (scales.length > 15) scales.shift(); } const scale = scales.length ? median([...scales]) : 1;
  for (let i = 0; i < RW * RH; i++) if (ok[i]) { seen[i] = Math.min(12, seen[i] + 1); const k = 1 / seen[i]; for (let c = 0; c < 4; c++) sum[i * 4 + c] += (now[i * 4 + c] * (c === 3 ? align : 1) - sum[i * 4 + c]) * k; }
  const known = Float32Array.from(seen, v => (v > 0 ? 1 : 0)), full = fill(sum, known, RW, RH, 4); extend(full, sum, known, RW, RH, RW * 0.035); const geo = new Float32Array(full.length), deep = new Float32Array(RW * RH), need = new Float32Array(RW * RH);
  for (let i = 0; i < RW * RH; i++) { const x = full[i * 4], y = full[i * 4 + 1], z = full[i * 4 + 2], l = Math.hypot(x, y, z) || 1; geo[i * 4] = x / l; geo[i * 4 + 1] = y / l; geo[i * 4 + 2] = z / l; deep[i] = scale / Math.max(full[i * 4 + 3], 0.02); const U = ((i % RW) + 0.5) / RW, V = (((i / RW) | 0) + 0.5) / RH; if (ourZ && cover(U, V) > 0.5) need[i] = ourZ(U, V) + 0.03; }
  pushBack(deep, need, RW, RH); for (let i = 0; i < RW * RH; i++) geo[i * 4 + 3] = deep[i];
  roomOut = { geo, known: Uint8Array.from(known) }; const half = Float16Array.from(geo); me.postMessage({ kind: 'room', w: RW, h: RH, geo: half }, [half.buffer]);
}
