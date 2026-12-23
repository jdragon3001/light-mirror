// Presses every control as a person would and proves each one changes what it should. node tools/check_controls.mjs [url] [camera]
// With 'camera' only the camera rules run. The camera is Chrome's own fake one, never the real webcam; the shape networks are left out.
import { chromium } from 'playwright-core'; import fs from 'node:fs';
const url = process.argv[2] ?? 'http://localhost:5131/?gbuf=synth';
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } }); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
const rows = []; const ok = (n, v, d = '') => { rows.push([n, !!v, d]); console.log(`${v ? 'pass' : 'FAIL'}  ${n}  ${d}`); };
if (process.argv[3] !== 'camera') try {
  await p.goto(url); await p.waitForFunction(() => window.mirror?.state().frames > 10, null, { timeout: 40000 });
  const st = () => p.evaluate(() => ({ ...window.mirror.state(), ui: { ...window.mirror.ui }, cam: window.mirror.cam() })), wait = ms => p.waitForTimeout(ms), far = (a, c) => Math.hypot(...a.map((v, i) => v - c[i]));
  let a = await st(); await p.mouse.move(400, 300); await p.mouse.down(); await p.mouse.move(420, 300, { steps: 3 }); await p.mouse.move(300, 250, { steps: 5 }); await wait(900); let c = await st(); await p.mouse.up(); ok('drag moves the light', far(a.orb, c.orb) > 0.03 && !c.auto, far(a.orb, c.orb).toFixed(2) + ' m');
  a = await st(); await p.mouse.wheel(0, 300); await wait(700); c = await st(); ok('scroll changes the distance', Math.abs(a.goal[2] - c.goal[2]) > 0.02); for (let i = 0; i < 12; i++) await p.mouse.wheel(0, -400); await wait(500); a = await st(); await p.mouse.wheel(0, 300); await wait(500); c = await st(); ok('scroll stops at the wall and comes straight back', a.goal[2] > -2.1 && c.goal[2] - a.goal[2] > 0.1, `${-a.goal[2].toFixed(2)} m, back at ${-c.goal[2].toFixed(2)} m`);
  const n = await p.locator('[data-look]').count(); for (let i = 0; i < n; i++) { const l = p.locator('[data-look]').nth(i); await p.mouse.move(600 + i, 400); await l.click(); await wait(120); const id = await l.getAttribute('data-look'); c = await st(); ok('lamp ' + id, c.ui.look === id && c.lamps.length > 0); }
  for (const s of ['bright', 'warm', 'room']) { await p.locator('#' + s).fill(s === 'bright' ? '1' : '0.9'); c = await st(); ok('slider ' + s, Math.abs(c.ui[s] - (s === 'bright' ? 1 : 0.9)) < 0.02); }
  await p.keyboard.press('v'); await wait(500); c = await st(); ok('V opens the room view', c.ui.space);
  const move = async (name, f, test) => { const x = await st(); await f(); let y, good = false; for (let i = 0; i < 30 && !good; i++) { await wait(250); y = await st(); good = test(x.cam, y.cam); } ok('room: ' + name, good); }; // a busy Mac draws few frames, so give the glide up to 7 s
  const drag = async button => { await p.mouse.move(640, 360); await p.mouse.down({ button }); await p.mouse.move(760, 400, { steps: 6 }); await p.mouse.up({ button }); };
  await move('drag orbits', () => drag('left'), (x, y) => Math.abs(x.yaw - y.yaw) > 0.2 && Math.abs(x.pitch - y.pitch) > 0.05);
  await move('scroll zooms', () => p.mouse.wheel(0, 250), (x, y) => Math.abs(x.dist - y.dist) > 0.1);
  await move('right-drag pans', () => drag('right'), (x, y) => far(x.at, y.at) > 0.03);
  await move('double-click focuses', () => p.mouse.dblclick(640, 360), (x, y) => y.dist < 0.75 && far(x.at, y.at) > 0.01);
  await move('F frames', () => p.keyboard.press('f'), (x, y) => Math.abs(y.dist - 2.2) < 0.1);
  for (let i = 0; i < 4; i++) { const v = (await p.locator('[data-angle]').nth(i).getAttribute('data-angle')).split(',').map(Number); await move('angle ' + i, async () => { await p.mouse.move(600 + i, 300); /* a hand on the mouse wakes the faded buttons */ await p.locator('[data-angle]').nth(i).click(); }, (x, y) => Math.abs(y.yaw - v[0]) < 0.05 && Math.abs(y.pitch - v[1]) < 0.05); }
  await move('O orbits by itself', () => p.keyboard.press('o'), (x, y) => y.yaw - x.yaw > 0.05);
  await move('R resets the view', () => p.keyboard.press('r'), (x, y) => Math.abs(y.dist - 1.55) < 0.05 && Math.abs(y.yaw - 0.62) < 0.05);
  c = await st(); ok('R resets the lamp', c.ui.look === 'orb' && c.ui.bright === 0 && c.auto); if (c.ui.space) await p.keyboard.press('v');
  await p.keyboard.press('m'); c = await st(); ok('M mutes', c.ui.muted); await p.keyboard.down('b'); await wait(60); c = await st(); ok('B compares', c.ui.compare); await p.keyboard.up('b'); c = await st(); ok('B lets go', !c.ui.compare);
  await p.keyboard.press('?'); ok('? shows the keys', await p.locator('#keys.on').count()); ok('no console errors', !errs.length, [...new Set(errs)].slice(0, 4).join(' | '));
} catch (e) { ok('run finished', false, e.message); }
await p.close(); await camera().catch(e => ok('camera rules finished', false, e.message)); await b.close();
process.exit(rows.every(r => r[1]) ? 0 : 1);

/** The camera may be opened again by the page only while the person has it on. `die()` freezes the feed while its track still says "live". */
async function camera() {
  const STOPPED = 'The camera stopped. Click to start it again.', gate = q => q.evaluate(() => document.querySelector('#gate').classList.contains('off') ? '' : document.querySelector('#gate p').textContent), calls = q => q.evaluate(() => window.cam.calls);
  const open = async () => {
    const c = await b.newContext({ viewport: { width: 1280, height: 720 }, permissions: ['camera'] }), q = await c.newPage();
    await q.route(/perception\/worker\.ts|assets\/worker-/, r => r.fulfill({ contentType: 'text/javascript', headers: { 'Cross-Origin-Embedder-Policy': 'credentialless', 'Cross-Origin-Resource-Policy': 'same-origin' }, body: "onmessage = e => { if (e.data.kind === 'boot') postMessage({ kind: 'ready', nets: [{ w: 512, h: 512 }] }); };" }));
    await q.addInitScript(() => { const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); const cam = (window.cam = { calls: 0, born: true, now: null, on: () => cam.now?.track.readyState === 'live' });
      navigator.mediaDevices.getUserMedia = async o => { cam.calls++; const s = await real(o), v = document.createElement('video'); v.muted = true; v.srcObject = s; await v.play(); const k = document.createElement('canvas'); k.width = 640; k.height = 360; const x = k.getContext('2d'), me = { alive: cam.born }; let n = 0; const draw = () => { x.drawImage(v, 0, 0, 640, 360); x.fillRect(n++ % 640, 0, 9, 9); }; draw(); setInterval(() => me.alive && draw(), 33);
        cam.real = s; const out = k.captureStream(30); me.track = out.getVideoTracks()[0]; me.stream = out; const stop = me.track.stop.bind(me.track); me.track.stop = () => { stop(); s.getTracks().forEach(t => t.stop()); }; cam.now = me; return out; };
      window.trackStates = () => [cam.now.track, ...cam.real.getTracks()].map(t => t.readyState); addEventListener('pagehide', () => cam.now && sessionStorage.setItem('trackStates', JSON.stringify(window.trackStates())));
      const ask = GPUAdapter.prototype.requestDevice; GPUAdapter.prototype.requestDevice = async function (o) { const d = await ask.call(this, o); Object.defineProperty(d, 'lost', { value: new Promise(r => { window.loseChip = () => r({ reason: 'unknown', message: 'test' }); }) }); return d; }; });
    await q.goto(url.split('?')[0]); await q.waitForFunction(() => window.perception?.stats().asked > 0, null, { timeout: 60000 }); return q; };
  const until = (q, f, a) => q.waitForFunction(f, a, { timeout: 60000 }).then(() => true, () => false), asks = q => until(q, t => !document.querySelector('#gate').classList.contains('off') && document.querySelector('#gate p').textContent === t, STOPPED), die = (q, all = false) => q.evaluate(all => { window.cam.now.alive = false; if (all) window.cam.born = false; }, all);
  const hide = (q, h) => q.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, h);

  let q = await open(); await die(q); ok('camera: a dead feed is opened again', await until(q, () => window.cam.calls === 2 && window.perception.stats().reopened === 1) && await q.evaluate(() => window.cam.on()));
  await die(q, true); ok('camera: gives up and asks', await asks(q), await gate(q)); const n = await calls(q); await q.waitForTimeout(6000); ok('camera: three tries at most, then off', n === 4 && await calls(q) === 4 && !await q.evaluate(() => window.cam.on()), `${n - 1} tries`);
  await q.evaluate(() => (window.cam.born = true)); await q.getByText('Start the camera').click(); ok('camera: a click starts it', await until(q, () => window.cam.calls === 5 && window.cam.on() && document.querySelector('#gate p').textContent !== 'The camera stopped. Click to start it again.')); await q.waitForTimeout(5000); ok('camera: stays on after the click', await calls(q) === 5); await q.context().close();

  // A busy Mac can stall the feed and earn a rightful reopening before the page is hidden, so count from the moment of hiding.
  q = await open(); await hide(q, true); const h0 = await calls(q); await die(q); await q.waitForTimeout(6000); let h1 = await calls(q); ok('camera: not opened while the page is hidden', h1 === h0, `opened ${h0} before hiding, ${h1} after`); await hide(q, false); const asked = await asks(q); h1 = await calls(q); ok('camera: asks after the page was hidden, and is off', asked && h1 === h0 && !await q.evaluate(() => window.cam.on()), `opened ${h1}`); await q.context().close();
  q = await open(); await q.context().clearPermissions(); await q.evaluate(() => { navigator.permissions.query = async () => ({ state: 'denied' }); }); await die(q); ok('camera: not opened without permission', await asks(q) && await calls(q) === 1); await q.context().close();
  q = await open(); await q.evaluate(() => { window.cam.now.alive = false; window.cam.now.track.dispatchEvent(new Event('ended')); }); await q.waitForTimeout(8000); ok('camera: not opened after it was unplugged', await calls(q) === 1 && /went away/.test(await gate(q)), await gate(q)); await q.context().close();
  q = await open(); await q.evaluate(() => window.perception.stop()); await die(q); await q.waitForTimeout(8000); ok('camera: not opened after stop', await calls(q) === 1); await q.context().close();
  q = await open(); await die(q); await q.goto(url.split('?')[0] + '?gbuf=synth'); await q.waitForTimeout(8000); ok('camera: never touched with the sample', await calls(q) === 0); await q.context().close();

  const ended = a => a.length === 2 && a.every(x => x === 'ended'), off = q => q.evaluate(() => ({ text: document.querySelector('#gate p').textContent, up: !document.querySelector('#gate').classList.contains('off'), buttons: [...document.querySelectorAll('button')].filter(b => b.checkVisibility()).map(b => b.textContent), stop: getComputedStyle(document.querySelector('#stop')).display !== 'none' }));
  q = await open(); await q.waitForTimeout(5000); const seen = await q.evaluate(() => { const b = document.querySelector('#stop'), r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b && getComputedStyle(b).opacity === '1'; }); ok('stop: the button is in plain sight, also when the controls have faded', seen); fs.mkdirSync('out/checks', { recursive: true }); await q.screenshot({ path: 'out/checks/stop_on.png' });
  await q.locator('#stop').click(); let t = await q.evaluate(() => window.trackStates()), o = await off(q); ok('stop: every camera track has ended', ended(t), t.join(', ')); ok('stop: back on the start screen', o.up && o.text === 'The camera is off.' && o.buttons.length === 1 && !o.stop && await q.evaluate(() => !window.camera), o.text); await q.waitForTimeout(1500); await q.screenshot({ path: 'out/checks/stop_off.png' });
  const c0 = await calls(q); await q.waitForTimeout(6000); { const c1 = await calls(q), s1 = await q.evaluate(() => window.trackStates()); ok('stop: stays off', c1 === c0 && s1.length >= 2 && s1.every(x => x === 'ended'), `opened ${c0} times up to the click, ${c1} after; ${s1.join(', ')}`); } /* a busy Mac can stall the feed and earn a rightful reopening before the click */ await q.reload(); await q.waitForTimeout(3000); ok('stop: a reload stays off too', await calls(q) === 0 && (await off(q)).text === 'The camera is off.');
  await q.getByRole('button', { name: 'Start the camera' }).click(); ok('stop: a click starts it again', await until(q, () => window.cam?.calls === 1 && window.cam.on() && document.body.classList.contains('cam'))); await q.context().close();

  q = await open(); await q.evaluate(() => { window.before = true; window.loseChip(); }); await until(q, () => !window.before && document.querySelector('#gate button')); await q.waitForTimeout(3000); t = JSON.parse(await q.evaluate(() => sessionStorage.getItem('trackStates')) ?? '[]'); o = await off(q);
  ok('chip restart: every camera track has ended', ended(t), t.join(', ')); ok('chip restart: comes back with the camera off and one button', await calls(q) === 0 && o.up && o.text === 'The graphics chip restarted. Click to start again.' && o.buttons.length === 1, `${o.text} [${o.buttons}]`);
  await q.locator('#gate button').click(); ok('chip restart: a click starts it again', await until(q, () => window.cam?.calls === 1 && window.cam.on())); await q.context().close();
}
