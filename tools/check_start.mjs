// Opens the mirror the way he does: start.command from a clean stop, then the sample, every control and reset, and the live mirror on a
// recorded clip as the camera. node tools/check_start.mjs [cam.mjpeg]. Ports 5130 and 5132 must be free. It leaves the server running (out/server.pid).
// `open` is replaced for this run, because his own Chrome would switch on the real camera.
import { spawn, spawnSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { chromium } from 'playwright-core';
const cam = path.resolve(process.argv[2] ?? 'data/cam/1e961d9c30a8.mjpeg'), rows = [], ok = (n, v, d = '') => { rows.push(!!v); console.log(`${v ? 'pass' : 'FAIL'}  ${n}  ${d}`); }, up = u => fetch(u).then(r => r.ok, () => false), rest = ms => new Promise(r => setTimeout(r, ms));
if (await up('http://localhost:5130')) { console.log('FAIL  something still runs on 5130: stop it first'); process.exit(1); }
const shim = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-')), said = path.join(shim, 'opened'); fs.writeFileSync(path.join(shim, 'open'), `#!/bin/zsh\necho "$@" >> ${said}\n`, { mode: 0o755 });
const log = fs.openSync('out/start.log', 'w'), t0 = Date.now(), s = spawn('./start.command', [], { env: { ...process.env, PATH: `${shim}:${process.env.PATH}` }, stdio: ['ignore', log, log], detached: true }); s.unref();
while (!(await up('http://localhost:5130')) && Date.now() - t0 < 120000) await rest(500); ok('start.command: the server answers', await up('http://localhost:5130'), `after ${((Date.now() - t0) / 1000).toFixed(0)} s`); fs.writeFileSync('out/server.pid', String(s.pid)); await rest(2000);
ok('start.command: opens Chrome on the mirror', fs.existsSync(said) && /Google Chrome http:\/\/localhost:5130/.test(fs.readFileSync(said, 'utf8')));
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + cam] });
try {
  const c = await b.newContext({ viewport: { width: 1280, height: 720 }, permissions: ['camera'] }), p = await c.newPage(), errs = new Set(); p.on('pageerror', e => errs.add(e.message)); p.on('console', m => m.type() === 'error' && !/^INFO:/.test(m.text()) && errs.add(m.text())); fs.mkdirSync('out/checks', { recursive: true });
  await p.goto('http://localhost:5130/'); const lit = await p.waitForFunction(() => window.mirror?.state().frames > 30 && window.mirror.state().seen > 30, null, { timeout: 120000 }).then(() => true, () => false); ok('live: the recorded person is lit', lit, await p.evaluate(() => JSON.stringify(window.perception?.stats() ?? {}).slice(0, 220))); await rest(1500); await p.screenshot({ path: 'out/checks/start_live.png' });
  await p.locator('#stop').click(); const states = await p.evaluate(() => document.querySelector('#gate p').textContent + (window.camera ? ' camera still held' : '')); ok('live: Stop camera', states === 'The camera is off.', states); await p.getByRole('button', { name: 'Start the camera' }).click();
  ok('live: starts again after the click', await p.waitForFunction(() => window.mirror?.state().seen > 5, null, { timeout: 120000 }).then(() => true, () => false)); ok('live: no console errors', !errs.size, [...errs].slice(0, 4).join(' | '));
} catch (e) { ok('live run finished', false, e.message); } finally { await b.close(); }
ok('sample: every control, reset and the camera rules', spawnSync('node', ['tools/check_controls.mjs', 'http://localhost:5130/?gbuf=sample'], { stdio: 'inherit' }).status === 0);
process.exit(rows.every(Boolean) ? 0 : 1);
