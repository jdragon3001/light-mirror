import { LightEngine, LIVE, type Lamp } from '../../engine/engine.ts'; import { MirrorEngine } from '../../engine/mirror.ts';
import { SHADERS } from './shaders.ts'; import { LOOKS, kelvin, vary } from './lights.ts'; import { buildUI, type UI } from './ui.ts'; import { Screen } from './view/screen.ts'; import { Orbit } from './view/orbit.ts';
import type { BallKind, HandState, Hands, Perception, Seen, V3, World } from './types.ts';
const q = new URLSearchParams(location.search), canvas = document.querySelector('canvas')!;
const START: UI = { look: 'orb', bright: 0, warm: 0.12, room: 0.4, muted: false, space: false, compare: false };
const ui: UI = { ...START }; const orbit = new Orbit();
let world: World | null = null, hands: Hands | null = null, sound: any = null, handStates: HandState[] = [];
let orb: V3 = [0.26, 0.05, -0.5], goal: V3 = [...orb], auto = true, autoT = 0, head: V3 = [0, 0, -0.65], held: 'orb' | number | null = null, seen: Seen | null = null, holdZ = 0.5, front = false, mouse: PointerEvent | null = null, colorTouched = false;
const w = window as any; w.mirror = { ui, cam: () => structuredClone(orbit.now), state: () => ({ orb, goal, auto, head, held, frames, fps, seen: seen?.id, hands: handStates.length, lamps }), stats: () => eyes2?.stats() }; let eyes2: Perception | null = null;
vary(Math.random()); let drawn: any[] = [], lamps: Lamp[] = [], frames = 0, fps = 0;
/** Colour slider: candle orange -> white -> blue sky -> violet -> pink. */
function hue(x: number): V3 { if (x < 0.55) return kelvin(1700 + (x / 0.55) ** 2 * 4800); const s: V3[] = [kelvin(6500), [0.45, 0.85, 2.4], [1.3, 0.25, 3.6], [2.9, 0.25, 1.1]]; const k = ((x - 0.55) / 0.45) * 3, i = Math.min(2, Math.floor(k)), f = k - i; return s[i].map((v, j) => v * (1 - f) + s[i + 1][j] * f) as V3; }

const act = { on(k: string, v?: any) {
  if (k === 'look') { vary(Math.random()); ui.look = v; const l = LOOKS.find(l => l.id === v)!; ui.room = l.room; colorTouched = false; }
  else if (k === 'change' && v === 'warm') colorTouched = true;
  else if (k === 'ball') { if (world) { const s = Math.random() * 0.1 - 0.05; world.spawn(v as BallKind, [head[0] + (Math.random() < 0.5 ? -1 : 1) * 0.24 + s, head[1] + 0.12, Math.min(-0.35, head[2] + 0.12)]); } else view.note('The room is still being measured'); }
  else if (k === 'clear') world?.clear(); else if (k === 'space') { ui.space = !ui.space; } else if (k === 'mute') { ui.muted = !ui.muted; sound?.setMuted(ui.muted); }
  else if (k === 'reset') { Object.assign(ui, START, { space: ui.space, muted: ui.muted }); auto = true; front = false; colorTouched = false; world?.clear(); orbit.reset(); } else if (k === 'film') recordFilm(); else if (k === 'stop') stopCamera('The camera is off.', 'Start the camera'); else if (k === 'say') say(v);
  else if (k === 'angle') { orbit.auto = false; orbit.angle(v[0], v[1]); } else if (k === 'turn') orbit.auto = !orbit.auto;
  view.sync();
} };
const view = buildUI(document.getElementById('ui')!, ui, act);

let eyes!: Perception, halted = false, off = false; const video = document.createElement('video'), running = (on: boolean) => document.body.classList.toggle('cam', on);
/** Turns the camera itself off, so its light goes out, and leaves the start screen. A reload stays off too, until the click. */
function stopCamera(text: string, button: string) {
  off = halted = true; eyes?.stop(); hands?.stop(); (w.camera as MediaStream | undefined)?.getTracks().forEach(t => t.stop()); video.srcObject = null; w.camera = undefined; running(false); sound?.setMuted(true); sessionStorage.setItem('off', JSON.stringify([text, button])); startScreen();
}
function startScreen() { document.body.classList.add('off'); const [text, button] = JSON.parse(sessionStorage.getItem('off')!); view.gate(text, -1, [[button, () => { sessionStorage.removeItem('off'); location.reload(); }]]); }

async function boot() {
  if (!q.has('gbuf') && sessionStorage.getItem('off')) return startScreen();
  view.gate('Warming up', 0.05);
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return view.gate('This needs a browser with WebGPU. Open it in Chrome.', -1);
  const L = adapter.limits, feats = ['float32-filterable', 'timestamp-query', 'shader-f16'].filter(f => adapter.features.has(f)) as GPUFeatureName[];
  const device = await adapter.requestDevice({ requiredFeatures: feats, requiredLimits: { maxStorageTexturesPerShaderStage: Math.min(8, L.maxStorageTexturesPerShaderStage), maxSampledTexturesPerShaderStage: Math.min(24, L.maxSampledTexturesPerShaderStage), maxBufferSize: L.maxBufferSize, maxStorageBufferBindingSize: L.maxStorageBufferBindingSize, maxStorageBuffersPerShaderStage: Math.min(10, L.maxStorageBuffersPerShaderStage) } });
  let gone = false; device.lost.then(i => { if (!gone && i.reason !== 'destroyed') { gone = true; if (off) return; if (q.has('gbuf')) view.gate('The graphics chip restarted. One moment.', 0.5); else stopCamera('The graphics chip restarted. Click to start again.', 'Start again'); setTimeout(() => location.reload(), 1500); } }); device.onuncapturederror = e => console.error('GPU', e.error.message);
  const screen = new Screen(device, canvas, SHADERS); video.muted = true; video.playsInline = true;
  if (q.has('gbuf')) eyes = await (await import('./gbufSource.ts')).gbufSource(device, `/data/gbuf/${q.get('gbuf')}`);
  else {
    const P = await import('./perception/instant.ts'); const loading = P.createPerception(device); let cam = false;
    const tick = setInterval(async () => { const p = await Promise.race([loading, null]); if (!cam || halted) return; if (!p) view.gate('Learning to see you', 0.3); }, 400);
    try { const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 }, facingMode: 'user' }, audio: false }); if (off) { clearInterval(tick); return s.getTracks().forEach(t => t.stop()); } /* switched off while the camera was still opening */ video.srcObject = s; w.camera = s; running(true); s.getVideoTracks()[0].onended = () => { halted = true; running(false); view.gate('The camera went away. Plug it back in or free it in the other app.', -1, [['Try again', () => location.reload()]]); }; await video.play(); cam = true; }
    catch (e: any) { clearInterval(tick); if (off) return; const why = e?.name === 'NotAllowedError' ? 'The mirror needs your camera. Allow it from the icon in the address bar. The picture never leaves this Mac.' : e?.name === 'NotReadableError' ? 'Another app is using the camera. Close it, then try again.' : 'No camera found. Plug one in, or look around with the sample.'; return view.gate(why, -1, [['Try again', () => location.reload()], ['Use the sample', () => (location.search = '?gbuf=sample')]]); }
    eyes = eyes2 = w.perception = await loading; clearInterval(tick); if (off) return eyes.stop(); eyes.start(video); (eyes as any).onhalt = (again: () => void) => { halted = true; running(false); view.gate('The camera stopped. Click to start it again.', -1, [['Start the camera', () => { halted = false; running(true); view.gate('Starting the camera', 0.5); frames = 0; again(); }]]); };
    import('./hands/index.ts').then(async m => { hands = await m.createHands(); if (off) return hands.stop(); hands.start(video, 0.73); }).catch(e => console.warn('hands', e));
  }
  import('./physics/index.ts').then(async m => { world = await m.createWorld(); world.on('hit', e => sound?.hit(e)); world.on('break', e => sound?.break(e)); if (seen) world.setRoom(seen); }).catch(e => console.warn('physics', e));
  import('./sound/index.ts').then(m => { sound = m.createSound(); addEventListener('pointerdown', () => sound.resume(), { once: true }); }).catch(e => console.warn('sound', e));

  let engine: LightEngine | MirrorEngine | null = null, bodyId = -1, lastRoom = 0, last = performance.now(), shown = 0, busy = 0, slow = 0; const times: number[] = [];
  const frame = (now: number) => {
    if (off) return; requestAnimationFrame(frame); const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const s = eyes.latest(); if (!s) { if (!halted) view.gate(eyes.label || 'Learning to see you', 0.1 + 0.85 * eyes.progress); return; }
    if (busy > 2) return; // let the graphics chip catch up rather than queue delay
    seen = s; if (!engine || engine.w !== s.width || engine.h !== s.height) engine = s.inputs.live ? new MirrorEngine(device, SHADERS, s.width, s.height, (eyes as any).triangles) : new LightEngine(device, SHADERS, s.width, s.height, { ...LIVE });
    if (engine instanceof MirrorEngine) { s.inputs.roomColor = engine.roomColor; s.inputs.alpha = engine.alpha; }
    if (s.face) head = head.map((v, i) => v + ((s.face!.origin[i] - (i === 2 ? 0.07 : 0)) - v) * Math.min(1, dt * 6)) as V3;
    if (world && now - lastRoom > 1500) { lastRoom = now; world.setRoom(s); }
    if (world && s.id !== bodyId) { bodyId = s.id; world.setBody(s); }
    handStates = hands?.update(s.time || now) ?? []; if ('setHands' in eyes) (eyes as any).setHands(handStates); move(dt); world?.step(dt, handStates);
    const o = world?.orb(); if (o?.held && held !== 'orb') { goal = inRoom([...o.pos]); orb = [...goal]; auto = false; }
    const l = LOOKS.find(l => l.id === ui.look)!, t = now / 1000, hid = s.face ? Math.max(0, Math.min(1, (head[2] - orb[2]) / 0.12)) * Math.max(0, Math.min(1, 1.6 - Math.hypot((orb[0] - head[0]) / 0.17, (orb[1] - head[1]) / 0.21))) : 0; // the head hides it: a camera opens up, so the halo and the wall come up
    lamps = l.make(orb, t, l.power * (1 + 3 * hid) * 2 ** ui.bright, colorTouched || !l.color ? hue(ui.warm) : l.color, head);
    for (const f of world?.orbs() ?? []) if (lamps.length < 4) lamps.push({ pos: f.pos, radius: f.radius, rgb: f.rgb });
    engine.s.roomDim += ((ui.compare ? 1 : ui.room) - engine.s.roomDim) * Math.min(1, dt * 5); const enc = device.createCommandEncoder(), props = [...(world?.props() ?? []), ...(l.body?.(lamps, t) ?? [])];
    drawn = props; engine.render(enc, { ...s.inputs, id: s.id }, ui.compare ? [] : lamps, s.fovY, s.face, ui.compare ? [] : props); shown = Math.min(1, shown + dt * 1.2);
    if (ui.space) screen.room(enc, orbit, dt, s, engine.output, s.inputs.roomColor, engine.tex('geoP'), engine.tex('geoR'), engine.tex('dirR'), engine.tex('albR'), engine.s.roomDim, [...lamps.map(l => ({ pos: l.pos, r: l.radius, c: l.rgb.map(v => Math.min(1, 0.4 + v)) as V3 })), ...props.map(p => ({ pos: p.pos, r: p.radius, c: p.color }))], world?.planes().map(p => p.polygon) ?? []);
    else screen.mirror(enc, engine.output, shown);
    const t0 = performance.now(); busy++; device.queue.submit([enc.finish()]); device.queue.onSubmittedWorkDone().then(() => { busy--; const ms = performance.now() - t0; slow = slow * 0.95 + ms * 0.05; });
    if (!frames && !halted) view.gate('', 1); frames++; times.push(now); while (times[0] < now - 1000) times.shift(); fps = times.length;
    if (q.has('stats')) view.stats(`${fps} fps  gpu ${slow.toFixed(1)} ms\n` + Object.entries(eyes.stats()).map(([k, v]) => `${k} ${v.toFixed(1)}`).join('  '));
  };
  requestAnimationFrame(frame);
}
/** The light stops just before the wall or the cupboard behind it, on the same spot in the picture; inside the wall it would go out. */
function inRoom(p: V3): V3 {
  const c = seen?.cpu, z = -p[2]; if (!c || z < 0.2) return p; const f = (0.5 * c.h) / Math.tan(seen!.fovY / 2), x = c.w / 2 + (p[0] / z) * f, y = c.h / 2 - (p[1] / z) * f, R = Math.ceil((0.05 / z) * f); let wall = Infinity;
  for (let j = -R; j <= R; j += Math.max(1, R >> 1)) for (let i = -R; i <= R; i += Math.max(1, R >> 1)) { const d = c.roomDepth[Math.min(c.h - 1, Math.max(0, Math.round(y + j))) * c.w + Math.min(c.w - 1, Math.max(0, Math.round(x + i)))]; if (d > 0.1) wall = Math.min(wall, d); }
  const far = Math.max(0.2, wall - 0.06); return z <= far ? p : p.map(v => (v * far) / z) as V3;
}
/** Until he takes the light, it wanders slowly round his head and behind it, to show what it can do. */
function move(dt: number) {
  if (auto && held === null) { autoT += dt; const a = autoT * 0.42 + 0.5; goal = [head[0] + 0.25 * Math.cos(a), head[1] + 0.03 + 0.06 * Math.sin(autoT * 0.31), head[2] + 0.02 + 0.24 * Math.sin(a)]; }
  goal = inRoom(goal); const k = 1 - Math.exp(-dt * (held === 'orb' ? 18 : 5)); orb = orb.map((v, i) => v + (goal[i] - v) * k) as V3; if (!world?.orb().held) world?.setOrb(orb);
}
/** Carried across the head the light goes behind it, unless he has brought it nearer than his face with the wheel. */
function carry(e: PointerEvent): V3 {
  if (front || !seen?.face) return ray(e, holdZ); const z = -head[2], p = ray(e, z), d = Math.hypot((p[0] - head[0]) / 0.17, (p[1] - head[1]) / 0.21), k = Math.min(1, Math.max(0, (1.25 - d) / 0.5)); return ray(e, holdZ + Math.max(0, z + 0.15 - holdZ) * k * k * (3 - 2 * k));
}
const ray = (e: PointerEvent, z: number): V3 => { const [x, y] = viewPic(e); const s = seen!, f = (0.5 * s.height) / Math.tan(s.fovY / 2); return [((x - 0.5) * s.width * z) / f, (-(y - 0.5) * s.height * z) / f, -z]; };
const viewPic = (e: PointerEvent): [number, number] => { const s = seen!, a = innerWidth / innerHeight, b = s.width / s.height, sx = a > b ? 1 : a / b, sy = a > b ? b / a : 1; return [1 - ((e.clientX / innerWidth - 0.5) * sx + 0.5), (e.clientY / innerHeight - 0.5) * sy + 0.5]; };
let px = 0, py = 0;
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => { if (!seen) return; canvas.setPointerCapture(e.pointerId); canvas.classList.add('held'); px = e.clientX; py = e.clientY; if (ui.space) return;
  const [x, y] = viewPic(e), f = (0.5 * seen.height) / Math.tan(seen.fovY / 2); let best = 60 / innerHeight, id: typeof held = null; (world?.props() ?? []).forEach((p: any) => { if (p.id === undefined) return; const d = Math.hypot((p.pos[0] * f) / -p.pos[2] / seen!.width + 0.5 - x, ((-p.pos[1] * f) / -p.pos[2] / seen!.height + 0.5 - y) * (seen!.height / seen!.width)); if (d < Math.max(best, (p.radius * f) / -p.pos[2] / seen!.width)) { best = d; id = p.id; holdZ = -p.pos[2]; } });
  if (id !== null) { held = id; world!.drag(id, ray(e, holdZ)); } else { held = 'orb'; mouse = e; auto = false; holdZ = Math.max(0.2, Math.min(-orb[2], front ? 9 : -head[2] - 0.1)); goal = carry(e); } });
canvas.addEventListener('pointermove', e => { const dx = e.clientX - px, dy = e.clientY - py; px = e.clientX; py = e.clientY; if (!e.buttons || !seen) return; if (ui.space) { if (e.buttons & 2 || e.shiftKey) orbit.pan(dx, dy, innerHeight); else orbit.drag(dx, dy); return; } if (held === 'orb') { mouse = e; goal = carry(e); } else if (held !== null) world?.drag(held, ray(e, holdZ)); });
const up = () => { canvas.classList.remove('held'); if (ui.space) orbit.release(); else if (held !== null && held !== 'orb') world?.drag(held, null); held = null; };
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
canvas.addEventListener('wheel', e => { e.preventDefault(); if (ui.space) return orbit.zoom(e.deltaY * (e.ctrlKey ? 4 : 1)); auto = false; const was = held === 'orb' ? holdZ : -goal[2], z = Math.min(2.2, Math.max(0.18, was * Math.exp(e.deltaY * 0.0012))), k = z / -goal[2]; front = z < -head[2] - 0.08 && (front || e.deltaY < 0);
  if (held === 'orb' && mouse) { holdZ = z; goal = carry(mouse); } else { goal = inRoom([goal[0] * k, goal[1] * k, -z]); holdZ = -goal[2]; } }, { passive: false });
canvas.addEventListener('dblclick', () => { if (ui.space) orbit.focus([-orb[0], orb[1], orb[2]]); else { auto = true; view.note('The light wanders on its own again'); } });
addEventListener('keydown', e => { if ((e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'range') return; if (e.metaKey || e.ctrlKey) return; const k = e.key.toLowerCase(), ball = 'qweyui'.indexOf(k);
  if (+k >= 1 && +k <= LOOKS.length) act.on('look', LOOKS[+k - 1].id); else if (k.length === 1 && ball >= 0 && !e.repeat) act.on('ball', ['rubber', 'steel', 'pingpong', 'water', 'glass', 'filament'][ball]); else if (k === 'b') ui.compare = true; else if (k === 'v') act.on('space'); else if (k === 'x') act.on('clear'); else if (k === 'm') act.on('mute'); else if (k === 'r') act.on('reset'); else if (k === 'f') orbit.frame(); else if (k === 'o') orbit.auto = !orbit.auto; else if (k === '?') document.querySelector<HTMLElement>('[data-a=keys]')!.click(); else if (k === 'enter' && document.activeElement === document.body) act.on('film'); });
addEventListener('keyup', e => { if (e.key.toLowerCase() === 'b') ui.compare = false; });

/** A sentence goes to the local Claude, which answers with settings only. */
async function say(text: string) {
  view.said('Setting the light…');
  try { const r = await fetch('/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, now: { look: ui.look, bright: ui.bright, warm: ui.warm, room: ui.room } }) }); const a = await r.json(); if (!r.ok) throw new Error(a.error);
    if (a.look && LOOKS.some(l => l.id === a.look)) act.on('look', a.look); for (const k of ['bright', 'warm', 'room'] as const) if (typeof a[k] === 'number') { ui[k] = a[k]; if (k === 'warm') colorTouched = true; }
    if (Array.isArray(a.at) && a.at.length === 3) { auto = false; goal = [head[0] + a.at[0], head[1] + a.at[1], Math.min(-0.15, head[2] + a.at[2])]; } if (a.ball) act.on('ball', a.ball); view.sync(); view.said(a.reply ?? ''); setTimeout(() => view.said(''), 6000);
  } catch (e: any) { view.said(e.message || 'That did not work. The lamps below still do.'); }
}
/** Ten seconds of raw camera and the lamp's path, handed to the slow, best-quality renderer. */
let recording = false;
async function recordFilm() {
  const v = document.querySelector('video') as HTMLVideoElement | null, stream = (w.camera ?? v?.srcObject) as MediaStream | undefined; if (recording) return; if (!stream) return view.note('Film needs the camera');
  recording = true; const track: any[] = [], t0 = performance.now(), rec = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 40e6 }), parts: Blob[] = []; rec.ondataavailable = e => parts.push(e.data); rec.start();
  const timer = setInterval(() => { const t = (performance.now() - t0) / 1000; track.push({ t, lamps: structuredClone(lamps), room: ui.room, props: structuredClone(drawn) }); view.note(`Recording, ${Math.max(0, 10 - t).toFixed(0)}`, 400); if (t >= 10) { clearInterval(timer); rec.stop(); } }, 1000 / 30);
  rec.onstop = async () => { recording = false; view.note('Rendering the film. This takes a few minutes; carry on playing.', 6000); const f = new FormData(); f.set('clip', new Blob(parts)); f.set('track', JSON.stringify(track)); try { const r = await (await fetch('/api/film', { method: 'POST', body: f })).json(); const poll = setInterval(async () => { const s = await (await fetch(`/api/film/${r.id}`)).json(); if (s.done || s.error) clearInterval(poll); if (s.done) view.note(`Film ready: ${s.path}`, 12000); if (s.error) view.note(s.error, 8000); }, 3000); } catch { view.note('The film could not start. Is the app opened with start.command?', 6000); } };
}
boot().catch(e => { console.error(e); if (off) return; halted = true; (w.camera as MediaStream | undefined)?.getTracks().forEach(t => t.stop()); running(false); view.gate('Something broke while starting. Reload to try again.', -1, [['Reload', () => location.reload()]]); });
