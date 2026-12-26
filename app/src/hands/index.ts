import type { Hands } from '../types.ts';
import { HandTracker, type TrackedHand } from './tracker.ts';
export type { TrackedHand } from './tracker.ts';
export interface LiveHands extends Hands {
  /** The hands at that moment (ms). Pass the shown frame's own `seen.time`, so a held ball sticks to the hand in the picture. */
  update(t: number): TrackedHand[];
  tracker: HandTracker; ms: number;
  /** For checks: sees every raw result. */
  onRaw?: (r: { hands: any[]; t: number; aspect: number }) => void;
}
/** Hand finding in a worker; resolves when the model is ready. */
export async function createHands(): Promise<LiveHands> {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), tracker = new HandTracker();
  await new Promise<void>((ok, no) => { worker.onmessage = e => (e.data.ready ? ok() : no(new Error(e.data.error))); worker.onerror = e => no(new Error(e.message || 'the hand worker did not start')); });
  let video: HTMLVideoElement | null = null, fovY = 0.73, busy = false, run = 0, wait = 0, seen = false; // the light needs the chip more: every second picture with a hand in it, every fifth without
  const me: LiveHands = {
    tracker, ms: 0,
    start(v, f) {
      video = v; fovY = f; const mine = ++run; let lastT = -1;
      const go = (now: number, m: { captureTime?: number }) => {
        if (mine !== run || !video) return; video.requestVideoFrameCallback(go as any);
        if (busy || !video.videoWidth || --wait > 0) return; wait = seen ? 2 : 5; busy = true; const t = m.captureTime ?? now; if (t <= lastT) { busy = false; return; } lastT = t;
        const w = Math.min(960, video.videoWidth); createImageBitmap(video, { resizeWidth: w, resizeHeight: Math.round((w * video.videoHeight) / video.videoWidth), resizeQuality: 'medium' }).then(frame => worker.postMessage({ frame, t }, [frame]), () => (busy = false));
      };
      video.requestVideoFrameCallback(go as any);
    },
    update: t => tracker.at(t),
    stop() { run++; video = null; worker.terminate(); },
  };
  worker.onmessage = e => { if (!e.data.hands) return; busy = false; seen = e.data.hands.length > 0; me.ms = me.ms * 0.9 + e.data.ms * 0.1; me.onRaw?.(e.data); tracker.push(e.data.hands, { fovY, aspect: e.data.aspect }, e.data.t); };
  return me;
}
