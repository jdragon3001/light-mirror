// Plays a made-up webcam clip of the sample man to the live page in hidden Chrome and asks: is he found, is he lit, does it keep up?
//   node tools/check_live.mjs [url] [clip.mjpeg]      Needs ffmpeg. The real webcam is never opened.
import { chromium } from 'playwright-core'; import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const url = process.argv[2] ?? 'http://localhost:5130/', cam = process.argv[3] ?? 'out/cam/sample.mjpeg'; let bad = 0; const ok = (n, v, d = '') => { if (!v) bad++; console.log(`${v ? 'pass' : 'FAIL'}  ${n}  ${d}`); };
if (!fs.existsSync(cam)) { fs.mkdirSync('out/cam', { recursive: true }); execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-i', 'samples/gbuf/sample/color.png', '-t', '4', '-vf', "scale=1408:792,crop=1280:720:x='64+40*sin(PI*t/2)':y='36+12*sin(PI*t)',fps=30", '-c:v', 'mjpeg', '-q:v', '3', '-pix_fmt', 'yuvj420p', cam]); }
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + fs.realpathSync(cam)] });
try {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, permissions: ['camera'] }), errs = []; p.on('pageerror', e => errs.push(e.message)); await p.goto(url);
  ok('the camera starts and its pictures are shown', await p.waitForFunction(() => window.mirror?.state().seen > 60, null, { timeout: 60000 }).then(() => true, () => false));
  const s = await p.evaluate(() => { const o = window.perception.latest(); return { person: o.person, face: !!o.face, fps: window.mirror.state().fps, delay: window.perception.stats().delay }; });
  ok('the person and the face are found', s.person && s.face, `${Math.round(s.fps)} frames a second, ${Math.round(s.delay)} ms behind the camera`);
  // The lamp must brighten the picture: hold B to compare with the plain camera.
  const light = () => p.locator('#view').screenshot().then(x => p.evaluate(async u => { const i = await createImageBitmap(await (await fetch(u)).blob()), c = new OffscreenCanvas(64, 36).getContext('2d'); c.drawImage(i, 0, 0, 64, 36); const d = c.getImageData(0, 0, 64, 36).data; let n = 0; for (let k = 0; k < d.length; k += 4) n += d[k] + d[k + 1] + d[k + 2]; return n / d.length; }, 'data:image/png;base64,' + x.toString('base64')));
  const lit = await light(); await p.keyboard.down('b'); await p.waitForTimeout(300); const plain = await light(); await p.keyboard.up('b'); ok('the mirror differs from the plain camera', Math.abs(lit - plain) > 2, `${lit.toFixed(0)} against ${plain.toFixed(0)}`);
  ok('no page errors', !errs.length, errs[0]);
} catch (e) { ok('run finished', false, e.message.split('\n')[0]); } finally { await b.close(); }
process.exit(bad ? 1 : 0);
