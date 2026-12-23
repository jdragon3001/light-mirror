// One MediaPipe tool in a worker of its own, so that finding the face never waits for finding the parts, and neither holds up the shape.
import { FaceLandmarker, FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import loader from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url'; import wasm from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import faceModel from '../../../data/models/lite/face_landmarker.task?url'; import partsModel from '../../../data/models/lite/selfie_multiclass_256x256.tflite?url';
const me = self as any; let copies = 0; me.import = (u: string) => import(/* @vite-ignore */ `${u}${u.includes('?') ? '&' : '?'}copy=${copies++}`); // a retry needs a fresh copy of the loader
const fetch0 = me.fetch.bind(me); me.fetch = (u: any, o: any) => (/^https?:\/\/(?!127\.0\.0\.1|localhost)/.test(String(u?.url ?? u)) ? Promise.resolve(new Response('')) : fetch0(u, o)); // usage reports stay at home
export interface FaceSight { id: number; ms: number; points: Float64Array | null; matrix: number[] | null }
export interface PartsSight { id: number; ms: number; w: number; h: number; share: Uint8Array; other: Uint8Array }
let face: FaceLandmarker | null = null, seg: ImageSegmenter | null = null, last = 0;
async function boot(what: string) {
  const files = { wasmLoaderPath: loader, wasmBinaryPath: wasm } as Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>, base = (modelAssetPath: string, delegate: 'GPU' | 'CPU') => ({ baseOptions: { modelAssetPath, delegate }, canvas: new OffscreenCanvas(1, 1), runningMode: 'VIDEO' as const });
  const either = async <T,>(f: (d: 'GPU' | 'CPU') => Promise<T>) => { try { return await f('GPU'); } catch (e) { console.warn('on the processor instead', e); return f('CPU'); } };
  if (what === 'face') face = await either(d => FaceLandmarker.createFromOptions(files, { ...base(faceModel, d), numFaces: 1, outputFacialTransformationMatrixes: true, minFaceDetectionConfidence: 0.4, minFacePresenceConfidence: 0.4, minTrackingConfidence: 0.4 }));
  else seg = await either(d => ImageSegmenter.createFromOptions(files, { ...base(partsModel, d), outputConfidenceMasks: true, outputCategoryMask: false }));
}
me.onmessage = async ({ data: m }: MessageEvent) => {
  if (m.boot) return boot(m.boot).then(() => me.postMessage({ ready: true }), e => me.postMessage({ failed: String(e?.message ?? e) }));
  const t0 = performance.now(), f = m.bitmap as ImageBitmap; last = Math.max(last + 1, Math.round(m.t));
  try {
    if (face) { const r = face.detectForVideo(f, last), lm = r.faceLandmarks[0]; let points: Float64Array | null = null; if (lm) { points = new Float64Array(lm.length * 2); lm.forEach((p, i) => { points![i * 2] = p.x; points![i * 2 + 1] = p.y; }); } me.postMessage({ id: m.id, ms: performance.now() - t0, points, matrix: lm ? [...r.facialTransformationMatrixes[0].data] : null } satisfies FaceSight); }
    else if (seg) { const s = seg.segmentForVideo(f, last), k = s.confidenceMasks!, w = k[0].width, h = k[0].height, share = new Uint8Array(w * h * 4), other = new Uint8Array(w * h * 4);
      for (let q = 1; q < 6; q++) { const a = k[q].getAsFloat32Array(); if (q < 5) for (let i = 0; i < a.length; i++) share[i * 4 + q - 1] = a[i] * 255; else for (let i = 0; i < a.length; i++) other[i * 4] = a[i] * 255; } s.close(); me.postMessage({ id: m.id, ms: performance.now() - t0, w, h, share, other } satisfies PartsSight, [share.buffer, other.buffer]); }
  } catch (e) { me.postMessage({ id: m.id, failed: String(e) }); } finally { f.close(); }
};
