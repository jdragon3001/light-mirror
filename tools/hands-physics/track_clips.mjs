// Runs the app's real hand finder (worker, model, tracker) on clips in Chrome and saves what it saw.
// ../../plans/tools/heavy --kind gpu --mem 3 -- node tools/hands-physics/track_clips.mjs c01_u3_1 [seconds]
import { chromium } from '../../node_modules/playwright-core/index.mjs'; import fs from 'node:fs';
const [clips, secs = '12'] = process.argv.slice(2); const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--autoplay-policy=no-user-gesture-required'] });
try { for (const c of clips.split(',')) {
  const p = await b.newPage(); p.on('console', m => ['error', 'warning'].includes(m.type()) && console.log('  page:', m.text().slice(0, 200))); await p.route('**/hands-blank', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' })); await p.goto('http://localhost:5131/hands-blank');
  const out = await p.evaluate(async ({ c, secs }) => {
    const v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(await (await fetch(`/data/hand-gestures/${c}.mp4`)).blob()); document.body.append(v); await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('clip did not load')); });
    const { createHands } = await import('/src/hands/index.ts'); const t0 = performance.now(), h = await createHands(), load = performance.now() - t0, raw = [], states = []; h.onRaw = r => raw.push(r); h.start(v, 0.73); await v.play(); const s0 = performance.now(); let go = true;
    const loop = () => { const n = performance.now(); states.push({ t: n, h: h.update(n).map(x => ({ side: x.side, grab: x.grab, v: x.velocity, pinch: x.pinch, fist: x.fist, closed: x.closed, n: x.thrown?.n ?? 0, conf: x.confidence })) }); if (go) setTimeout(loop, 16); }; loop();
    await new Promise(r => setTimeout(r, Math.min(secs, v.duration) * 1000)); go = false; const ms = h.ms; h.stop(); return { load, ms, w: v.videoWidth, h: v.videoHeight, secs: (performance.now() - s0) / 1000, raw, states };
  }, { c, secs: +secs });
  fs.mkdirSync('data/hand-tracks', { recursive: true }); fs.writeFileSync(`data/hand-tracks/${c}.json`, JSON.stringify(out));
  const seen = out.raw.filter(r => r.hands.length).length; console.log(`${c}: ${out.w}x${out.h}, model ready ${out.load.toFixed(0)} ms, ${(out.raw.length / out.secs).toFixed(1)} looks/s, ${out.ms.toFixed(1)} ms each, hand seen in ${seen}/${out.raw.length}`); await p.close();
} } finally { await b.close(); }
