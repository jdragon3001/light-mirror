// Finds hands away from the page's own thread, so the picture never waits for them.
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import loader from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url'; import wasm from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url'; import model from '../../../data/hand_landmarker.task?url';
const me = self as any; me.import = (u: string) => import(/* @vite-ignore */ u);
let lm: HandLandmarker | null = null, last = 0;
async function make(delegate: 'GPU' | 'CPU') { return HandLandmarker.createFromOptions({ wasmLoaderPath: loader, wasmBinaryPath: wasm } as Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>, { baseOptions: { modelAssetPath: model, delegate }, canvas: new OffscreenCanvas(1, 1), runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.4 }); }
make('GPU').catch(e => { console.warn('hands on the processor instead', e); return make('CPU'); }).then(l => { lm = l; me.postMessage({ ready: true }); }, e => me.postMessage({ error: String(e?.message ?? e) }));
me.onmessage = (e: MessageEvent) => {
  const { frame, t } = e.data as { frame: ImageBitmap; t: number }; const t0 = performance.now(); let hands: any[] = [];
  try { if (lm) { last = Math.max(last + 1, Math.round(t)); const r = lm.detectForVideo(frame, last); hands = r.landmarks.map((p, i) => ({ image: p.map(q => ({ x: q.x, y: q.y })), world: r.worldLandmarks[i].map(q => ({ x: q.x, y: q.y, z: q.z })), handedness: r.handedness[i]?.[0]?.categoryName, score: r.handedness[i]?.[0]?.score })); } }
  catch (err) { console.warn('hands frame', err); }
  me.postMessage({ hands, t, aspect: frame.width / frame.height, ms: performance.now() - t0 }); frame.close();
};
