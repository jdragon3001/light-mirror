// Takes one picture per recorded webcam clip from the real live page, for the blind test on Live. The clip plays as the camera; the real webcam is never used.
//   node tools/live_stills.mjs <out folder> [url] [first clip] [how many]
import { chromium } from 'playwright-core'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const [out, url = 'http://localhost:5130/', first = '0', many = '99'] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
const clips = fs.readdirSync('data/stock/clips').filter(f => f.endsWith('.mkv')).sort().map((f, i) => [f, i]).slice(+first, +first + +many), key = ['2', '3', '1'], at = [[0.24, 0.3], [0.74, 0.62], [0.12, 0.2], [0.8, 0.28], [0.3, 0.66]];
for (const [f, i] of clips) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cam-')), cam = path.join(tmp, 'c.mjpeg'); execFileSync('nice', ['ffmpeg', '-v', 'error', '-threads', '2', '-t', '6', '-i', 'data/stock/clips/' + f, '-an', '-r', '30', '-vf', 'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720', '-c:v', 'mjpeg', '-q:v', '2', '-pix_fmt', 'yuvj420p', cam]);
  const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + cam] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 720 }, permissions: ['camera'] }); await p.goto(url); await p.waitForFunction(() => window.mirror?.state().frames > 30 && window.mirror.state().seen > 60, null, { timeout: 120000 }); await p.keyboard.press(key[i % 3]);
    const o = await p.evaluate(() => { const s = window.mirror.state(); return s.orb; }); void o; const [x, y] = at[i % at.length]; await p.mouse.move(640, 60); // take the lamp where it hangs and carry it to its place
    const spot = await p.evaluate(() => { const s = window.mirror.state(), f = 360 / Math.tan(0.35); return [640 - (s.orb[0] / -s.orb[2]) * f, 360 - (s.orb[1] / -s.orb[2]) * f]; }); await p.mouse.move(...spot); await p.mouse.down(); await p.mouse.move(1280 * x, 720 * y, { steps: 12 }); await p.mouse.up();
    await p.addStyleTag({ content: 'body > *:not(#view), #ui, .fade, #note, #angles { visibility: hidden !important } #view { visibility: visible !important }' }); await p.waitForTimeout(2500); await p.screenshot({ path: path.join(out, `l${String(i).padStart(2, '0')}.png`) });
    console.log(f, JSON.stringify(await p.evaluate(() => { const s = window.mirror.state(); return { orb: s.orb.map(v => +v.toFixed(2)), fps: Math.round(s.fps) }; })));
  } catch (e) { console.log('FAIL', f, e.message.split('\n')[0]); } finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
}
