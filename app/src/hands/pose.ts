import { type Camera, type V3, cross, dist, rotate, len, mul, slopes, solve } from './vec.ts';

/** One hand as MediaPipe gives it, for an UNMIRRORED picture. */
export interface RawHand {
  /** 21 points, 0..1, origin top-left. */
  image: { x: number; y: number }[];
  /** 21 points in metres, MediaPipe axes (x right, y down, z away from the camera). */
  world: { x: number; y: number; z: number }[];
  handedness?: 'Left' | 'Right';
  score?: number;
}
export const WRIST = 0, THUMB_TIP = 4, INDEX_MCP = 5, INDEX_TIP = 8, MIDDLE_MCP = 9, MIDDLE_TIP = 12, RING_MCP = 13, PINKY_MCP = 17;
/** Palm bones are rigid, so they carry the size. */
const PALM: [number, number][] = [[0, 5], [0, 9], [0, 13], [0, 17], [5, 17]];
/** Mean of those five lengths for an average adult, metres (see research/physics.md). */
export const DEFAULT_PALM = 0.0858;
const RIGID = [1, 0.4, 0.2, 0.1, 0.1, 1, 0.3, 0.1, 0.1, 1, 0.3, 0.1, 0.1, 1, 0.3, 0.1, 0.1, 1, 0.3, 0.1, 0.1];

export const palmSize = (p: V3[]) => PALM.reduce((s, [a, b]) => s + dist(p[a], p[b]), 0) / PALM.length;

export interface SolvedHand { joints: V3[]; depth: number; /** mean pixel miss as a slope */ residual: number; }

/**
 * Metric hand from picture points: MediaPipe's own 3D shape, scaled to this user's palm, moved and slightly turned
 * until it lands on the picture points. Then every joint is put exactly on its pixel at the solved depth.
 */
export function solveHand(raw: RawHand, cam: Camera, palm = DEFAULT_PALM): SolvedHand | null {
  let W = raw.world.map((p): V3 => [p.x, -p.y, -p.z]);
  const size = palmSize(W); if (!(size > 0.01)) return null;
  const S = raw.image.map((p) => slopes(cam, p.x, p.y));
  W = W.map((p) => mul(p, palm / size));
  // Linear start: X = a * D with D = -(Wz + Tz)  ->  Wx + Tx + a (Wz + Tz) = 0
  let T: V3 = [0, 0, -0.6];
  {
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
    W.forEach((p, i) => { for (const k of [0, 1]) { const r = [k ? 0 : 1, k ? 1 : 0, S[i][k]], y = -(p[k] + S[i][k] * p[2]); for (let m = 0; m < 3; m++) { b[m] += RIGID[i] * r[m] * y; for (let n = 0; n < 3; n++) A[m][n] += RIGID[i] * r[m] * r[n]; } } });
    const x = solve(A, b); if (!x || x[2] > -0.08) return null; T = x as V3;
  }
  // Gauss-Newton on turn (kept small) and place.
  let res = 0;
  for (let it = 0; it < 5; it++) {
    const A = Array.from({ length: 6 }, () => [0, 0, 0, 0, 0, 0]), b = [0, 0, 0, 0, 0, 0]; res = 0; let wsum = 0;
    W.forEach((p, i) => {
      const q: V3 = [p[0] + T[0], p[1] + T[1], p[2] + T[2]], d = -q[2];
      for (const k of [0, 1]) {
        const e = q[k] / d - S[i][k], w = RIGID[i] / (1 + (e / 0.02) ** 2); res += w * Math.abs(e); wsum += w;
        const g: V3 = [k ? 0 : 1 / d, k ? 1 / d : 0, q[k] / (d * d)];
        const j = [...cross(p, g), ...g];
        for (let m = 0; m < 6; m++) { b[m] -= w * j[m] * e; for (let n = 0; n < 6; n++) A[m][n] += w * j[m] * j[n]; }
      }
    });
    res /= wsum;
    for (let m = 0; m < 3; m++) A[m][m] += 2e-4; // MediaPipe's own turn is trusted to about 0.1 rad
    const x = solve(A, b); if (!x) return null;
    const om: V3 = [x[0], x[1], x[2]], ang = len(om);
    if (ang > 1e-9) { const ax = mul(om, 1 / ang); W = W.map((p) => rotate(p, ax, Math.min(ang, 0.3))); }
    T = [T[0] + x[3], T[1] + x[4], Math.min(-0.08, T[2] + x[5])];
  }
  const joints = W.map((p, i): V3 => { const d = Math.max(0.05, -(p[2] + T[2])); return [S[i][0] * d, S[i][1] * d, -d]; });
  const depth = -(joints[0][2] + joints[5][2] + joints[17][2]) / 3;
  return Number.isFinite(depth) && depth < 4 ? { joints, depth, residual: res } : null;
}
