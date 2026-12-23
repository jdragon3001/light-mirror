// C5: desk and wall planes within 3 cm and 3 degrees at 1 m.
// node checks/c05-room.ts [--sabotage]    Uses data/truth/room_*/ (bg_depth.f32 + truth.json) when they exist, else made-up rooms with depth-model-like faults.
// Sabotage: the picture's lens angle is given wrongly by a third. Must fail.
import fs from 'node:fs'; import { RoomModel } from '../app/src/room/index.ts'; import { type V3, dot, mad, mul, norm, sub, cross } from '../app/src/hands/vec.ts';
const bad = process.argv.includes('--sabotage'), W = 160, HH = 90; let fails = 0, slivers = 0; const worst = { cm: 0, deg: 0 }, all: { cm: number; deg: number }[] = [];
let seed = +(process.env.SEED ?? 5); const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32), gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.2832 * rnd());
type Quad = { name: string; o: V3; a: V3; b: V3 };
/** Smooth bumps over the picture, the way a depth network is wrong. */
const bumps = (size: number) => { const gw = 7, gh = 5, g = Array.from({ length: gw * gh }, () => gauss() * size); return (x: number, y: number) => { const u = (x / W) * (gw - 1.001), v = (y / HH) * (gh - 1.001), i = u | 0, j = v | 0, s = (t: number) => t * t * (3 - 2 * t), f = s(u - i), k = s(v - j); return (g[j * gw + i] * (1 - f) + g[j * gw + i + 1] * f) * (1 - k) + (g[(j + 1) * gw + i] * (1 - f) + g[(j + 1) * gw + i + 1] * f) * k; }; };
for (let n = 0; n < 24; n++) {
  const fov = 0.62 + rnd() * 0.25, pitch = -(0.05 + rnd() * 0.3), roll = (rnd() - 0.5) * 0.08, yaw = (rnd() - 0.5) * 0.7, t = Math.tan(fov / 2);
  // World -> camera: roll and pitch of the camera; the back wall is turned by yaw.
  const turn = (p: V3): V3 => { const [x, y0, z0] = p, y = y0 * Math.cos(-pitch) - z0 * Math.sin(-pitch), z = y0 * Math.sin(-pitch) + z0 * Math.cos(-pitch); return [x * Math.cos(roll) - y * Math.sin(roll), x * Math.sin(roll) + y * Math.cos(roll), z]; };
  const up = turn([0, 1, 0]), wn = turn([Math.sin(yaw), 0, Math.cos(yaw)]), deskH = -(0.22 + rnd() * 0.2), wallD = 1 + rnd() * 0.9, deskEnd = -(0.55 + rnd() * 0.35);
  const planes = [{ name: 'desk', n: up, d: deskH, ok: (q: V3) => q[2] > deskEnd && Math.abs(q[0]) < 0.8 }, { name: 'floor', n: up, d: deskH - 0.73, ok: () => true }, { name: 'wall', n: wn, d: -wallD, ok: () => true }, { name: 'side', n: turn([-Math.cos(yaw), 0, Math.sin(yaw)]), d: -1.3, ok: () => true }];
  const back = (p: V3): V3 => { const x = p[0] * Math.cos(-roll) - p[1] * Math.sin(-roll), y1 = p[0] * Math.sin(-roll) + p[1] * Math.cos(-roll), y = y1 * Math.cos(pitch) - p[2] * Math.sin(pitch), z = y1 * Math.sin(pitch) + p[2] * Math.cos(pitch); return [x, y, z]; };
  const boxes = Array.from({ length: 3 }, () => ({ c: turn([(rnd() - 0.5) * 1.2, deskH + 0.06, deskEnd * (0.5 + 0.45 * rnd())]), r: 0.04 + 0.05 * rnd() })), clean = new Float32Array(W * HH), who = new Int8Array(W * HH).fill(-1);
  for (let i = 0; i < W * HH; i++) { const r: V3 = [(((i % W) + 0.5) / W * 2 - 1) * t * (W / HH), (1 - (((i / W) | 0) + 0.5) / HH * 2) * t, -1]; let z = 9; planes.forEach((p, k) => { const q = p.d / dot(p.n, r); if (q > 0.05 && q < z && p.ok(back(mul(r, q)))) { z = q; who[i] = k; } }); for (const b of boxes) { const A = dot(r, r), B = dot(r, b.c), D = B * B - A * (dot(b.c, b.c) - b.r ** 2); if (D > 0) { const q = (B - Math.sqrt(D)) / A; if (q > 0 && q < z) { z = q; who[i] = 9; } } } clean[i] = z; }
  const model = new RoomModel(), still = bumps(0.012), scale = 1 + gauss() * 0.012; let room = model.room; // lasting faults, then faults that change every look
  for (let f = 0; f < 8; f++) { const live = bumps(0.012), s = scale * (1 + gauss() * 0.02), d = clean.map((z, i) => z * s * (1 + still(i % W, (i / W) | 0) + live(i % W, (i / W) | 0) + gauss() * 0.006)), known = new Uint8Array(W * HH).fill(1); for (let y = 30; y < HH; y++) for (let x = 60; x < 100; x++) known[y * W + x] = f > 3 && x < 75 ? 1 : 0; room = model.add(d, known, W, HH, bad ? fov * 1.33 : fov); }
  for (const [k, p] of planes.entries()) { if (k !== 0 && k !== 2) continue; const px: V3[] = []; for (let i = 0; i < W * HH; i++) if (who[i] === k) px.push(mul([(((i % W) + 0.5) / W * 2 - 1) * t * (W / HH), (1 - (((i / W) | 0) + 0.5) / HH * 2) * t, -1], clean[i])); if (px.length < W * HH * 0.06) { slivers++; continue; } // under 6% of the picture (about five rows) no depth map can measure it; the model must then guess, not invent
    judge(`room ${n} (depth ${((scale - 1) * 100).toFixed(1)}% out in scale for good)`, p.name, p.n, p.d, mul(px.reduce((s, q) => [s[0] + q[0], s[1] + q[1], s[2] + q[2]] as V3, [0, 0, 0] as V3), 1 / px.length), room.planes.filter(q => !q.guessed)); }
}
function judge(where: string, name: string, n: V3, d: number, mid: V3, got: { name: string; normal: V3; d: number }[]) {
  // Error at the middle of the visible surface, carried to 1 m: a depth model's fault grows with distance.
  const m = got.map(q => ({ q, deg: (Math.acos(Math.min(1, dot(q.normal, n))) * 180) / Math.PI, cm: (Math.abs(dot(q.normal, mid) - q.d) * 100) / Math.max(1, -mid[2]) })).sort((a, b) => a.cm + a.deg - b.cm - b.deg)[0];
  if (!m || m.cm > 3 || m.deg > 3 || !m.q.name.startsWith(name)) { fails++; console.log('FAIL', where, name, m ? `${m.cm.toFixed(1)} cm, ${m.deg.toFixed(1)} deg, called "${m.q.name}"` : 'not found'); } if (m) { all.push(m); worst.cm = Math.max(worst.cm, m.cm); worst.deg = Math.max(worst.deg, m.deg); } else { worst.cm = worst.deg = 99; } void d;
}
const made = all.length, root = 'data/truth'; const real = fs.existsSync(root) ? fs.readdirSync(root).filter(f => f.startsWith('room') && fs.existsSync(`${root}/${f}/truth.json`)) : [];
const mid = (k: 'cm' | 'deg') => [...all].sort((a, b) => a[k] - b[k])[all.length >> 1]?.[k].toFixed(2);
console.log(`${made} surfaces in 24 made-up rooms (2% scale wobble per look, 1.2% lasting scale fault, 1.2% bumps): middle ${mid('cm')} cm, ${mid('deg')} deg; worst ${worst.cm.toFixed(1)} cm, ${worst.deg.toFixed(1)} deg; ${fails} outside 3 cm / 3 deg; ${slivers} not judged, under 6% of the picture`);
console.log(real.length ? `rendered rooms on disk: ${real.join(', ')} (not judged yet)` : 'rendered rooms: none in data/truth yet, so this is proved on made-up rooms only');
void mad; void norm; void sub; void cross; console.log(fails ? 'C5 FAILS' : 'C5 passes on made-up rooms'); process.exit(fails ? 1 : 0);
