// C7: 90 of 100 scripted grabs and throws work and go where the hand was going.
// node checks/c07-throw.ts [--sabotage] [--why]   Sabotage: the plain way, speed between the last two looks once the hand is seen open. Must fail.
// The hand is a moving 21-point model seen by a 30 fps camera, with the shake measured on real clips (tools/hands-physics/noise.ts), people of different hand size, late and lost looks. It runs through the app's own tracker and world.
import { HandTracker, HandTrack } from '../app/src/hands/tracker.ts'; import type { RawHand } from '../app/src/hands/pose.ts'; import { type V3, add, clamp, dot, len, mad, mul, norm, project, smoothstep, sub } from '../app/src/hands/vec.ts'; import { createWorld } from '../app/src/physics/index.ts'; import type { BallKind } from '../app/src/types.ts';
if (process.argv.includes('--sabotage')) HandTrack.prototype.velocityAt = function () { const [a, b] = this.raw.slice(-2); return { v: mul(sub(b.p, a.p), 1 / (b.t - a.t)), spin: [0, 0, 0] }; };
let seed = +(process.env.SEED ?? 11); const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32), gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.2832 * rnd()), span = (a: number, b: number) => a + (b - a) * rnd();
const cam = { fovY: 0.73, aspect: 16 / 9 };
/** Right hand, palm to the camera, metres: x to the thumb side, y up the fingers, z out of the palm. */
function shape(k: number, style: 'pinch' | 'fist'): V3[] {
  const J: V3[] = [[0, 0, 0]], mcp: V3[] = [[0.028, 0.088, 0], [0.007, 0.092, 0], [-0.013, 0.086, 0], [-0.031, 0.077, 0]], L = [[0.04, 0.024, 0.021], [0.044, 0.028, 0.022], [0.04, 0.027, 0.022], [0.031, 0.02, 0.02]];
  const finger = (f: number, c: number) => { let p = mcp[f], a = 0.12; const o = [p]; L[f].forEach((l, i) => { a += c * [1.35, 1.6, 0.9][i]; p = [p[0], p[1] + l * Math.cos(a), p[2] + l * Math.sin(a)]; o.push(p); }); return o; };
  const curls = style === 'fist' ? [k, k, k, k] : [0.42 * k, 0.4 * k, 0.35 * k, 0.3 * k], F = curls.map((c, f) => finger(f, c)), tip = F[0][3], open: V3 = [0.095, 0.075, 0.015], shut: V3 = style === 'fist' ? [0.012, 0.075, 0.045] : [tip[0] + 0.008, tip[1] - 0.012, tip[2] + 0.006], T = add(mul(open, 1 - k), mul(shut, k)), a: V3 = [0.03, 0.02, 0.008], b: V3 = [0.058, 0.045, 0.014];
  J.push(a, add(mul(b, 1 - 0.3 * k), mul(T, 0.3 * k)), add(mul(b, 0.45), mul(T, 0.55)), T); for (const f of F) J.push(...f); return J;
}
const kinds: BallKind[] = ['rubber', 'steel', 'pingpong', 'water', 'glass', 'filament'], why: Record<string, number> = {}; let good = 0; const angs: number[] = [], rat: number[] = [];
for (let n = 0; n < 100; n++) {
  const kind = kinds[n % 6], style = rnd() < 0.5 ? 'pinch' : 'fist', size = span(0.92, 1.08), w = await createWorld(), T = new HandTracker(), ballAt: V3 = [span(-0.2, 0.2), span(-0.08, 0.12), -span(0.42, 0.75)];
  w.useRoom({ up: [0, 1, 0], planes: [], rest: null, version: 1 }); const id = w.spawn(kind, ballAt);
  const grip0 = (() => { const s = shape(1, style); return style === 'pinch' ? mul(add(s[4], s[8]), 0.5) : mul([5, 9, 13, 17, 10, 14, 12, 16].reduce((a, i) => add(a, s[i]), [0, 0, 0] as V3), 1 / 8); })();
  const tilt = span(-0.5, 0.5), turn = (p: V3): V3 => [p[0] * Math.cos(tilt) - p[1] * Math.sin(tilt), p[0] * Math.sin(tilt) + p[1] * Math.cos(tilt), p[2]], root0 = add(sub(ballAt, turn(mul(grip0, size))), [gauss() * 0.012, gauss() * 0.012, gauss() * 0.04]);
  const speed = span(0.9, 3.8), a = span(-0.35, Math.PI + 0.35), dir = norm([Math.cos(a), Math.sin(a), gauss() * 0.3]), tClose = 0.45, shut = span(0.08, 0.16), tSwing = 0.95, swing = span(0.16, 0.26), tOpen = tSwing + swing, open = span(0.05, 0.1), after = span(0.08, 0.16);
  const root = (t: number): V3 => { if (t < tClose) return mad(root0, [0.6, -0.5, 0.3], 0.35 * (1 - smoothstep(0, tClose, t))); const s = clamp(t - tSwing, 0, swing), acc = speed / swing; let m = 0.5 * acc * s * s; const e = clamp(t - tOpen, 0, after); m += speed * (e - e * e / (2 * after)); return mad(root0, dir, m); }; // speeds up evenly, opens at full speed, then brakes
  const closed = (t: number) => clamp((t - tClose) / shut, 0, 1) * (1 - clamp((t - tOpen) / open, 0, 1));
  let next = 0, slow: V3 = [0, 0, 0], heldAt = NaN, freeAt = NaN, out: V3 | null = null; const pending: { at: number; r: RawHand[]; t: number }[] = []; w.on('grab', e => { if (Number.isNaN(heldAt)) heldAt = now; void e; }); let now = 0; w.on('throw', () => { if (Number.isNaN(freeAt)) { freeAt = now; out = w.ball(id)?.vel ?? null; } });
  for (; now < tOpen + 0.45; now += 1 / 60) {
    if (now >= next) { next += 1 / 30; const v = len(sub(root(now + 0.005), root(now - 0.005))) / 0.01, blur = v > 2.2 ? 0.2 : 0.03; slow = slow.map(x => x * 0.8 + gauss() * 0.6) as V3;
      if (rnd() > blur) { const S = shape(closed(now), style).map(p => turn(mul(p, size))), P = S.map(p => add(p, root(now))), px = 0.0014 * (1 + v * 0.6) / 0.5, world = S.map(p => ({ x: p[0] / size + gauss() * 0.002 + slow[0] * 0.001, y: -(p[1] / size + gauss() * 0.002), z: -(p[2] / size * (1 + slow[2] * 0.05) + gauss() * 0.004) }));
        pending.push({ at: now + 0.035, t: now * 1000, r: [{ image: P.map(p => { const [x, y] = project(cam, p); return { x: x + (gauss() * px) / (2 * 0.382 * cam.aspect), y: y + (gauss() * px + slow[1] * px * 0.4) / (2 * 0.382) }; }), world, handedness: 'Right', score: 0.95 }] }); } }
    while (pending[0]?.at <= now) { const q = pending.shift()!; T.push(q.r, cam, q.t); }
    if (heldAt !== heldAt) w.shove(id, ballAt, [0, 0, 0]); w.step(1 / 60, T.at(now * 1000));
  }
  const held = heldAt > tClose - 0.05 && heldAt < tClose + shut + 0.2, late = freeAt - tOpen, v = out as V3 | null, d2 = v ? Math.abs(Math.atan2(v[0] * dir[1] - v[1] * dir[0], v[0] * dir[0] + v[1] * dir[1])) * 57.3 : 180, d3 = v ? Math.acos(clamp(dot(norm(v), dir), -1, 1)) * 57.3 : 180, r = v ? len(v) / speed : 0;
  const fault = !held ? 'not taken' : !(late > -0.03) ? 'dropped early' : late > 0.2 ? 'let go late' : d2 > 15 ? 'wrong way in the picture' : d3 > 25 ? 'wrong way in depth' : r < 0.7 || r > 1.4 ? (r < 1 ? 'too slow' : 'too fast') : ''; if (held && v) { angs.push(d2); rat.push(r); }
  if (fault) { why[fault] = (why[fault] ?? 0) + 1; if (process.argv.includes('--why')) console.log(n, kind, style, `v ${speed.toFixed(1)}`, fault, `held ${(heldAt - tClose).toFixed(2)} late ${late.toFixed(2)} in-picture ${d2.toFixed(0)} 3D ${d3.toFixed(0)} deg, speed x${r.toFixed(2)}`); } else good++;
}
const q = (a: number[], k: number) => [...a].sort((x, y) => x - y)[Math.floor(k * (a.length - 1))]?.toFixed(2);
console.log(`${good} of 100 grabs and throws good; misses ${JSON.stringify(why)}. Direction error in the picture: middle ${q(angs, 0.5)}, 90% under ${q(angs, 0.9)} deg; speed kept: middle x${q(rat, 0.5)}, 10-90% x${q(rat, 0.1)}-${q(rat, 0.9)}`);
console.log(good >= 90 ? 'C7 passes (made-up hands with measured shake)' : 'C7 FAILS'); process.exit(good >= 90 ? 0 : 1);
