// One real live page, a recorded clip as the camera, lamp carried behind the head: node tools/live_behind.mjs <clip> <out.png>
import { chromium } from 'playwright-core'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const [clip, out] = process.argv.slice(2), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cam-')), cam = path.join(tmp, 'c.mjpeg');
execFileSync('nice', ['ffmpeg', '-v', 'error', '-threads', '2', '-t', '6', '-i', clip, '-an', '-r', '30', '-vf', 'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720', '-c:v', 'mjpeg', '-q:v', '2', '-pix_fmt', 'yuvj420p', cam]);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + cam] });
try {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, permissions: ['camera'] }); await p.goto('http://localhost:5130/'); await p.waitForFunction(() => window.mirror?.state().frames > 30 && window.mirror.state().seen > 60, null, { timeout: 120000 }); await p.keyboard.press('1');
  const spot = () => p.evaluate(() => { const s = window.mirror.state(), f = 360 / Math.tan(0.35); return [640 - (s.orb[0] / -s.orb[2]) * f, 360 - (s.orb[1] / -s.orb[2]) * f, s.orb[2]]; });
  const s = await spot(); await p.mouse.move(s[0], s[1]); await p.mouse.down(); await p.mouse.move(+(process.argv[4] ?? 760), +(process.argv[5] ?? 200), { steps: 12 });
  for (let i = 0; i < 80; i++) { await p.mouse.wheel(0, -60); await p.waitForTimeout(40); } let z = (await spot())[2]; const far = z; if (z > s[2]) { for (let i = 0; i < 160; i++) { await p.mouse.wheel(0, 60); await p.waitForTimeout(40); } z = (await spot())[2]; }
  await p.waitForTimeout(3000); await p.screenshot({ path: out }); console.log(JSON.stringify({ start: s, first: far, end: z, spot: await spot(), state: await p.evaluate(() => { const s = window.mirror.state(); return { fps: s.fps, keys: Object.keys(s) }; }) })); await p.mouse.up();
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
