// Live perception that never lets the light and the picture drift apart: a camera picture is shown only when the face points and the
// outline found in that very picture are ready, some 15 ms later. Nothing is carried over from an older picture.
import type { Perception, Seen, V3 } from '../types.ts'; import type { FaceSight, PartsSight } from './sight.ts'; import { keepCamera, type Keeper } from './camera.ts'; import { Euro } from './solve.ts';
export const FOV = 0.73;
export interface FaceMesh { uv: Float64Array; /** metres from the camera */ far: Float64Array; scale: number }
export interface Live { mesh: FaceMesh | null; parts: PartsSight | null; wall: number; head: { c: V3; x: V3; y: V3; z: V3 } | null; far: number }
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }, dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export async function createPerception(device: GPUDevice): Promise<Perception & { triangles: number[][]; onhalt?: (again: () => void) => void }> {
  let edges: number[][] = []; const boot = (what: string, got: (m: any) => void) => new Promise<Worker>((ok, no) => { const w = new Worker(new URL('./sight.ts', import.meta.url), { type: 'module' }); w.onerror = e => no(new Error(e.message || `the ${what} worker did not start`)); w.onmessage = ({ data: m }) => { if (m.ready) { if (m.mesh) edges = m.mesh; ok(w); } else if (m.id === undefined) no(new Error(m.failed)); else got(m); }; w.postMessage({ boot: what }); });
  interface Shot { id: number; t: number; f: VideoFrame; face?: FaceSight; parts?: PartsSight; asked: number } let video: HTMLVideoElement | null = null, keeper: Keeper | null = null, now: Shot | null = null, next: Shot | null = null, id = 0, run = 0, out: Seen | null = null, pics: GPUTexture[] = [], cur = 0, shown = 0, skipped = 0; const ms: Record<string, number> = {}, stat = (k: string, v: number) => (ms[k] = k in ms ? ms[k] * 0.95 + v * 0.05 : v);
  const farF = new Euro(0.8, 0.8), turnF = new Euro(3, 2), wallF = new Euro(0.1, 0);
  const got = (kind: 'face' | 'parts') => (m: any) => { if (!now || m.id !== now.id) return; (now as any)[kind] = m; if (now.face && now.parts) publish(); };
  const workers = Promise.all([boot('face', got('face')), boot('parts', got('parts'))]);
  const me: any = { progress: 0.3, label: 'Learning to see you', triangles: [], start, latest: () => out, stats: () => ({ ...ms, shown, skipped, asked: id, reopened: keeper?.reopened ?? 0 }), stop() { run++; keeper?.stop(); for (const s of [now, next]) s?.f.close(); now = next = null; video = null; workers.then(w => w.forEach(x => x.terminate())); } };
  const [faceW, partsW] = await workers; me.triangles = edges.reduce((a, _, i) => (i % 3 ? a : [...a, [edges[i][0], edges[i + 1][0], edges[i + 2][0]]]), [] as number[][]); me.progress = 0.95; me.label = 'Looking for you';

  function start(v: HTMLVideoElement) {
    video = v; const mine = ++run; let turn = 0; keeper?.stop(); const listen = () => { const my = ++turn, go = () => { if (mine !== run || my !== turn || !video) return; keeper!.heard(); v.requestVideoFrameCallback(go); grab(); }; v.requestVideoFrameCallback(go); };
    keeper = keepCamera(v, listen, again => me.onhalt?.(again)); listen();
  }
  function grab() { const v = video!; if (!v.videoWidth) return; let f: VideoFrame; try { f = new VideoFrame(v); } catch { return; } const s: Shot = { id: ++id, t: performance.now(), f, asked: 0 }; if (now && performance.now() - now.asked > 3000) { now.f.close(); now = null; } if (now) { if (next) { next.f.close(); skipped++; } next = s; } else ask(s); }
  function ask(s: Shot) { now = s; s.asked = performance.now(); const w = Math.min(640, s.f.displayWidth), size = { resizeWidth: w, resizeHeight: Math.round((w * s.f.displayHeight) / s.f.displayWidth) }; for (const x of [faceW, partsW]) createImageBitmap(s.f, size).then(b => x.postMessage({ id: s.id, t: s.t, bitmap: b }, [b]), () => { if (now === s) { s.f.close(); now = null; } }); }
  function publish() {
    const s = now!, f = s.f, W = f.displayWidth, H = f.displayHeight; if (pics[0]?.width !== W || pics[0]?.height !== H) { pics.forEach(p => p.destroy()); pics = [0, 1, 2].map(() => device.createTexture({ label: 'picture', size: [W, H], format: 'rgba8unorm-srgb', usage: 4 | 2 | 16 })); }
    const pic = pics[(cur = (cur + 1) % 3)]; try { device.queue.copyExternalImageToTexture({ source: f }, { texture: pic }, [W, H]); } catch (e) { console.warn('picture', e); } f.close(); now = null; if (next) { const n = next; next = null; ask(n); }
    const F = 0.5 / Math.tan(FOV / 2), a = W / H, px = s.face!.points, z = s.face!.z, t = s.t / 1000; let mesh: FaceMesh | null = null, head: Live['head'] = null, face: Seen['face'], far = out?.inputs.live?.far ?? 0.65;
    if (px && z) { // everything in picture heights first; the eyes stand 63 mm apart, which gives the scale
      const q = (i: number): V3 => [(px[i * 2] - 0.5) * a, 0.5 - px[i * 2 + 1], -z[i] * a], eyes = Math.hypot(...sub(q(468), q(473))), scale = 0.063 / Math.max(eyes, 1e-3); far = farF.to([Math.min(3, Math.max(0.2, F * scale))], t)[0]; const k = far / F, mid = (z[468] + z[473]) / 2;
      const d = Float64Array.from(z, v => far + (v - mid) * a * k), at = (i: number): V3 => [((px[i * 2] - 0.5) * a * d[i]) / F, ((0.5 - px[i * 2 + 1]) * d[i]) / F, -d[i]]; mesh = { uv: px, far: d, scale: k };
      const T = turnF.to([...unit(sub(at(454), at(234))), ...unit(sub(at(10), at(152)))], t), X = unit([T[0], T[1], T[2]]), y0: V3 = [T[3], T[4], T[5]], Y = unit(sub(y0, X.map(v => v * dot(y0, X)) as V3)), Z = cross(X, Y), ir = [at(468), at(473)], o = ir[0].map((v, i) => (v + ir[1][i]) / 2) as V3;
      head = { c: o.map((v, i) => v - Z[i] * 0.088 + Y[i] * 0.004) as V3, x: X, y: Y, z: Z }; face = { irises: ir, gaze: Z, origin: o, ipd: 0.063, x: X, y: Y } as any;
    }
    const wall = wallF.to([far + 0.95], t)[0], P = s.parts!, CW = 160, CH = Math.round(CW / a), cpu = { w: CW, h: CH, depth: new Float32Array(CW * CH), roomDepth: new Float32Array(CW * CH).fill(wall), roomKnown: new Uint8Array(CW * CH).fill(1), alpha: new Uint8Array(CW * CH) }; let person = 0;
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const j = (((y + 0.5) / CH) * P.h | 0) * P.w + (((x + 0.5) / CW) * P.w | 0), i = y * CW + x, v = Math.min(255, P.share[j * 4] + P.share[j * 4 + 1] + P.share[j * 4 + 3]); cpu.alpha[i] = v; cpu.depth[i] = v > 127 ? far : wall; person += v > 127 ? 1 : 0; }
    shown++; stat('face', s.face!.ms); stat('parts', s.parts!.ms); stat('delay', performance.now() - s.t);
    out = { id: s.id, time: s.t, width: W, height: H, fovY: FOV, inputs: { color: pic, live: { mesh, parts: P, wall, head, far } } as any, face, person: person > 0.01 * CW * CH, cpu }; me.label = ''; me.progress = 1;
  }
  return me;
}
