// C8: at least 30 pictures a second with everything on, and no slowdown. node checks/c08_speed.mjs [minutes=1] [url] [cam.mjpeg]
import { chromium } from 'playwright-core'; import fs from 'node:fs'; import path from 'node:path';
const min = +(process.argv[2] ?? 1), url = process.argv[3] ?? 'http://localhost:5130/', cam = path.resolve(process.argv[4] ?? 'data/cam/1e961d9c30a8.mjpeg');
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${cam}`, '--enable-precise-memory-info'] });
const p = await b.newPage({ viewport: { width: 1440, height: 810 } }); const errs = new Set(); p.on('pageerror', e => errs.add(e.message)); p.on('console', m => m.type() === 'error' && errs.add(m.text())); let good = false;
try {
  await p.goto(url); await p.waitForFunction(() => window.mirror?.state().frames > 30, null, { timeout: 90000 }); await p.keyboard.press('3');
  const rows = []; const t0 = Date.now(); let k = 0;
  while (Date.now() - t0 < min * 60000) {
    await p.keyboard.press('qweyui'[k++ % 6]); if (k % 6 === 0) await p.keyboard.press('x');
    rows.push(await p.evaluate(() => new Promise(r => { const t = []; const f = n => { t.push(n); if (n - t[0] < 5000) requestAnimationFrame(f); else { const d = t.slice(1).map((v, i) => v - t[i]).sort((a, b) => a - b); r({ shown: window.mirror.state().fps, fps: 1000 * d.length / (t.at(-1) - t[0]), slow1: d[Math.floor(d.length * 0.99)], mb: performance.memory.usedJSHeapSize / 1e6 }); } }; requestAnimationFrame(f); })));
  }
  const mean = a => a.reduce((s, v) => s + v.fps, 0) / a.length, n = Math.max(1, Math.floor(rows.length / 4)), first = mean(rows.slice(0, n)), last = mean(rows.slice(-n)), low = Math.min(...rows.map(r => r.fps));
  good = low >= 30 && last > first * 0.92 && !errs.size; fs.mkdirSync('out/checks', { recursive: true }); fs.writeFileSync('out/checks/c08.json', JSON.stringify({ min, rows }));
  console.log(`${good ? 'ok  ' : 'FAIL'} ${min} min: mean ${mean(rows).toFixed(0)} pictures a second, slowest five seconds ${low.toFixed(0)} (limit 30), first quarter ${first.toFixed(0)}, last quarter ${last.toFixed(0)}, 99th percentile frame ${Math.max(...rows.map(r => r.slow1)).toFixed(0)} ms, memory ${rows[0].mb.toFixed(0)} -> ${rows.at(-1).mb.toFixed(0)} MB`);
} catch (e) { console.log('FAIL', e.message); } finally { await b.close(); } if (errs.size) console.log([...errs].slice(0, 5).join('\n')); process.exit(good ? 0 : 1);
