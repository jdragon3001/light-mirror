// C6: bounce height within 5% of the set bounciness, 200 random throws never fall through, a ball that rolls past an edge falls.
// node checks/c06-bounce.ts [--sabotage]   (sabotage: wrong bounciness, a paper desk with a hole, an endless desk: must fail)
import { createWorld } from '../app/src/physics/index.ts'; import { MATERIALS } from '../app/src/physics/materials.ts'; import type { Room } from '../app/src/room/index.ts'; import type { BallKind, V3 } from '../app/src/types.ts';
const bad = process.argv.includes('--sabotage'), kinds = Object.keys(MATERIALS) as BallKind[]; let fails = 0; const say = (ok: boolean, s: string) => { console.log(ok ? 'ok  ' : 'FAIL', s); if (!ok) fails++; };
const rect = (n: V3, d: number, pts: V3[]) => ({ normal: n, d, polygon: pts, pixels: 1000, error: 0 });
const DESK = -0.3, X = bad ? 3 : 0.6, hole = bad ? 0.15 : 0;
const room = (): Room => ({ up: [0, 1, 0], rest: null, version: 1, planes: [
  { name: 'desk', ...rect([0, 1, 0], DESK, [[-X, DESK, -0.1], [X, DESK, -0.1], [X, DESK, -0.9 + hole], [-X, DESK, -0.9 + hole]]) },
  { name: 'floor', solid: true, ...rect([0, 1, 0], -1.05, [[-3, -1.05, 0.5], [3, -1.05, 0.5], [3, -1.05, -3], [-3, -1.05, -3]]) },
  { name: 'wall', solid: true, ...rect([0, 0, 1], -0.9, [[-3, -1, -0.9], [3, -1, -0.9], [3, 1, -0.9], [-3, 1, -0.9]]) }] });
/** The truth: exact fall with air drag by fine steps, independent of the engine. Returns rebound height. */
function rebound(k: BallKind, h: number) { const m = MATERIALS[k], c = (0.5 * 1.2 * Math.PI * m.radius ** 2 * m.drag) / m.mass, dt = 1e-5; let y = h, v = 0; while (y > 0) { v += (-9.81 + c * v * v) * dt; y += v * dt; } v = -v * m.bounce; y = 0; while (v > 0) { v += (-9.81 - c * v * v) * dt; y += v * dt; } return y; }
// Bounce, at display rates people really have (the frame time jitters).
let worst = 0, which = ""; for (const k of kinds) for (const h of [0.12, 0.3, 0.5]) for (const hz of [30, 60, 120]) {
  if (Math.sqrt(2 * 9.81 * h) > MATERIALS[k].breaks) continue; const w = await createWorld(); w.useRoom(room()); const id = w.spawn(k, [0, DESK + MATERIALS[k].radius + h, -0.5]); let up = 0, hit = false; w.on('hit', () => (hit = true));
  for (let t = 0; t < 1.6; ) { const dt = (1 / hz) * (0.7 + 0.6 * Math.random()); t += dt; w.step(dt, []); const b = w.ball(id)!; if (hit) { if (b.vel[1] < -0.05) break; up = Math.max(up, b.pos[1] - DESK - MATERIALS[k].radius + (b.vel[1] > 0 && b.vel[1] < 0.5 ? b.vel[1] ** 2 / 19.62 : 0)); } }
  const want = rebound(k, h) * (bad ? 0.8 : 1), e = Math.abs(up / want - 1); if (e > worst) { worst = e; which = `${k}, ${h} m`; } if (e > 0.05) say(false, `${k} from ${h} m at ${hz} fps: rose ${(up * 100).toFixed(1)} cm, should be ${(want * 100).toFixed(1)}`);
}
say(worst <= 0.05, `bounce height, worst of ${kinds.length} balls x 3 heights x 3 frame rates: ${(worst * 100).toFixed(1)}% off (${which}; limit 5%)`);
// 200 throws aimed at the desk, the wall and the floor.
let through = 0, broke = 0; const tally: Record<string, number> = {}; for (let n = 0; n < 200; n++) {
  const k = kinds[n % kinds.length], w = await createWorld(); w.useRoom(room()); const r = MATERIALS[k].radius, from: V3 = [(Math.random() - 0.5) * 0.8, DESK + r + 0.05 + Math.random() * 0.5, -0.25 - Math.random() * 0.4], id = w.spawn(k, from), sp = 1 + Math.random() * 12, a = Math.random() * 6.283, u = Math.random() * 1.6 - 1, q = Math.sqrt(1 - u * u);
  w.shove(id, from, [sp * q * Math.cos(a), sp * u, sp * q * Math.sin(a)], [Math.random() * 60 - 30, Math.random() * 60 - 30, Math.random() * 60 - 30]); w.on('break', () => broke++); let lost = '', prev = from;
  for (let i = 0; i < 180 && !lost; i++) { w.step(1 / 60, []); const b = w.ball(id); if (!b) break; const p = b.pos;
    const crossedDesk = prev[1] > DESK && p[1] < DESK && (() => { const f = (prev[1] - DESK) / (prev[1] - p[1]), x = prev[0] + (p[0] - prev[0]) * f, z = prev[2] + (p[2] - prev[2]) * f; return Math.abs(x) < 0.6 && z < -0.1 && z > -0.9; })();
    if (crossedDesk) lost = 'desk'; else if (p[2] < -0.9 + r * 0.5) lost = 'wall'; else if (p[1] < -1.05 + r * 0.5) lost = 'floor'; prev = p; }
  if (lost) { through++; tally[lost] = (tally[lost] ?? 0) + 1; }
}
say(through === 0, `200 random throws up to 13 m/s with spin: ${through} went through something ${JSON.stringify(tally)}; ${broke} broke on impact, as they should`);
// Rolling off.
for (const k of kinds) { const w = await createWorld(); w.useRoom(room()); const r = MATERIALS[k].radius, id = w.spawn(k, [0.35, DESK + r + 0.001, -0.5]); w.shove(id, [0.35, DESK + r + 0.001, -0.5], [0.8, 0, 0], [0, 0, -0.8 / r]); let left = NaN, stay = true; const hits: string[] = []; w.on('hit', e => hits.push(e.surface)); w.on('break', e => hits.push(e.surface));
  for (let i = 0; i < 240; i++) { w.step(1 / 60, []); const b = w.ball(id); if (!b) break; if (b.pos[0] < 0.6 && b.pos[1] < DESK + r - 0.004) stay = false; if (Number.isNaN(left) && b.pos[1] < DESK - 0.05) left = b.pos[0]; }
  say(stay && left > 0.6 && left < 0.95 && hits.includes('floor'), `${k} rolls to the edge at 60 cm and falls: left the desk at ${(left * 100).toFixed(0)} cm, then hit ${hits.join(', ') || 'nothing'}`); }
console.log(fails ? `C6 FAILS (${fails})` : 'C6 passes'); process.exit(fails ? 1 : 0);
