import { dot, cross, sub, type V3 } from '../hands/vec.ts';
export type Quat = { x: number; y: number; z: number; w: number };
export const toV = (a: V3) => ({ x: a[0], y: a[1], z: a[2] });
export const toA = (v: { x: number; y: number; z: number }): V3 => [v.x, v.y, v.z];
/** Turn whose x, y, z axes are the three given unit vectors. */
export function quat(x: V3, y: V3, z: V3): Quat {
  const t = x[0] + y[1] + z[2];
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; return { x: (y[2] - z[1]) / s, y: (z[0] - x[2]) / s, z: (x[1] - y[0]) / s, w: s / 4 }; }
  if (x[0] > y[1] && x[0] > z[2]) { const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2; return { x: s / 4, y: (y[0] + x[1]) / s, z: (z[0] + x[2]) / s, w: (y[2] - z[1]) / s }; }
  if (y[1] > z[2]) { const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2; return { x: (y[0] + x[1]) / s, y: s / 4, z: (z[1] + y[2]) / s, w: (z[0] - x[2]) / s }; }
  const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2; return { x: (z[0] + x[2]) / s, y: (z[1] + y[2]) / s, z: s / 4, w: (x[1] - y[0]) / s };
}
/** 3x3 rows of a turn. */
export const rows = ({ x, y, z, w }: Quat): number[] => [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
/** Stretch by 1+k along `n` after the turn R, volume kept. */
export function stretch(n: V3, k: number, R: number[]): number[] {
  const s = 1 + k, c = 1 / Math.sqrt(s), out: number[] = [];
  for (let i = 0; i < 3; i++) { const r = [0, 1, 2].map(j => (i === j ? c : 0) + (s - c) * n[i] * n[j]); for (let j = 0; j < 3; j++) out.push(r[0] * R[j] + r[1] * R[3 + j] + r[2] * R[6 + j]); }
  return out;
}
/** Is a point on the plane within its (convex) outline? Either winding. */
export function inside(polygon: V3[], normal: V3, x: V3): boolean {
  let s = 0; const n = polygon.length;
  for (let i = 0; i < n; i++) { const c = dot(cross(sub(polygon[(i + 1) % n], polygon[i]), sub(x, polygon[i])), normal); if (Math.abs(c) < 1e-9) continue; if (s && Math.sign(c) !== s) return false; s = Math.sign(c); }
  return n > 2;
}
