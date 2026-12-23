// The noise meter off the main thread, so measuring never drops a frame.
import { NoiseMeter } from './camera.ts';
const meter = new NoiseMeter();
onmessage = (e: MessageEvent<[number, Uint8Array]>) => { const l = meter.push(...e.data); if (l) (postMessage as any)(l); };
