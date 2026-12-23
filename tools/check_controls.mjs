// Presses every control as a person would and proves each one changes what it should. node tools/check_controls.mjs [url]
import { chromium } from 'playwright-core';
const url = process.argv[2] ?? 'http://localhost:5131/?gbuf=synth';
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-unsafe-webgpu'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } }); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
const rows = []; const ok = (n, v, d = '') => { rows.push([n, !!v, d]); console.log(`${v ? 'pass' : 'FAIL'}  ${n}  ${d}`); };
try {
  await p.goto(url); await p.waitForFunction(() => window.mirror?.state().frames > 10, null, { timeout: 40000 });
  const st = () => p.evaluate(() => ({ ...window.mirror.state(), ui: { ...window.mirror.ui }, cam: window.mirror.cam() })), wait = ms => p.waitForTimeout(ms), far = (a, c) => Math.hypot(...a.map((v, i) => v - c[i]));
  let a = await st(); await p.mouse.move(400, 300); await p.mouse.down(); await p.mouse.move(420, 300, { steps: 3 }); await p.mouse.move(300, 250, { steps: 5 }); await wait(900); let c = await st(); await p.mouse.up(); ok('drag moves the light', far(a.orb, c.orb) > 0.03 && !c.auto, far(a.orb, c.orb).toFixed(2) + ' m');
  a = await st(); await p.mouse.wheel(0, 300); await wait(700); c = await st(); ok('scroll changes the distance', Math.abs(a.goal[2] - c.goal[2]) > 0.02);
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
  for (let i = 0; i < 4; i++) { const v = (await p.locator('[data-angle]').nth(i).getAttribute('data-angle')).split(',').map(Number); await move('angle ' + i, () => p.locator('[data-angle]').nth(i).click(), (x, y) => Math.abs(y.yaw - v[0]) < 0.05 && Math.abs(y.pitch - v[1]) < 0.05); }
  await move('O orbits by itself', () => p.keyboard.press('o'), (x, y) => y.yaw - x.yaw > 0.05);
  await move('R resets the view', () => p.keyboard.press('r'), (x, y) => Math.abs(y.dist - 1.55) < 0.05 && Math.abs(y.yaw - 0.62) < 0.05);
  c = await st(); ok('R resets the lamp', c.ui.look === 'orb' && c.ui.bright === 0 && c.auto); if (c.ui.space) await p.keyboard.press('v');
  await p.keyboard.press('m'); c = await st(); ok('M mutes', c.ui.muted); await p.keyboard.down('b'); await wait(60); c = await st(); ok('B compares', c.ui.compare); await p.keyboard.up('b'); c = await st(); ok('B lets go', !c.ui.compare);
  await p.keyboard.press('?'); ok('? shows the keys', await p.locator('#keys.on').count()); ok('no console errors', !errs.length, [...new Set(errs)].slice(0, 4).join(' | '));
} catch (e) { ok('run finished', false, e.message); } finally { await b.close(); }
process.exit(rows.every(r => r[1]) ? 0 : 1);
