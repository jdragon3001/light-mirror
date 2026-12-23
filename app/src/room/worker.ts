// Fitting the room takes 0.1 to 0.2 s, so it happens off the page's own thread.
import { RoomModel } from './index.ts';
const model = new RoomModel(), me = self as any;
me.onmessage = (e: MessageEvent) => { const m = e.data; me.postMessage('name' in m ? model.correct(m.name, m.to) : model.add(m.depth, m.known, m.w, m.h, m.fovY)); };
