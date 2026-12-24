// A hand stays in hand on a busy Mac: looks come 4 times a second and 0.25 s late. On a quiet Mac a hand that leaves is gone within 0.3 s.   tsx checks/c07_slow_hands.ts [--sabotage]
import type { RawHand } from '../app/src/hands/pose.ts'; import { HandTracker } from '../app/src/hands/tracker.ts';
const F = 0.5 / Math.tan(0.73 / 2), A = 16 / 9, cam = { fovY: 0.73, aspect: A };
/** An open hand, 0.6 m away, x metres to the side, as MediaPipe gives it. */
const hand = (x: number): RawHand => {
  const w = [[0, 0]]; [-0.045, -0.025, 0, 0.022, 0.042].forEach((s, f) => { for (let i = 1; i <= 4; i++) w.push(f ? [s, 0.07 + 0.024 * i] : [s - 0.008 * i, 0.012 + 0.024 * i]); });
  return { image: w.map(([a, b]) => ({ x: 0.5 + ((a + x) / 0.6) * F / A, y: 0.5 - ((b - 0.05) / 0.6) * F })), world: w.map(([a, b]) => ({ x: a, y: -(b - 0.05), z: 0 })), handedness: 'Left', score: 0.95 };
};
const run = (gap: number, late: number, end: number, stop = Infinity) => { const T = new HandTracker(), seen: { t: number; n: number }[] = []; let look = 0; for (let t = 0; t < end; t += 1 / 60) { while (look + late <= t) { T.push(look < stop ? [hand(0.1 * Math.sin(look))] : [], cam, look * 1000); look += gap; } seen.push({ t, n: T.at(t * 1000).length }); } return seen; };
const sab = process.argv.includes('--sabotage'), slow = run(0.25, sab ? 1.2 : 0.25, 6).filter(s => s.t > 2), kept = slow.filter(s => s.n === 1).length / slow.length, gone = run(0.033, 0.03, 4, 2).find(s => s.t > 2 && !s.n)?.t ?? 9;
const a = kept === 1, b = gone < 2.35; console.log(`${a ? 'ok  ' : 'FAIL'} busy Mac, 4 looks a second: the hand is there ${(100 * kept).toFixed(0)}% of the time (must be 100)`); console.log(`${b ? 'ok  ' : 'FAIL'} quiet Mac: a hand that leaves is gone after ${(gone - 2).toFixed(2)} s (limit 0.35)`); process.exitCode = a && b ? 0 : 1;
