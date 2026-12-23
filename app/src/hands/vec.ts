/** Small vector helpers. Camera space: metres, +x right in the image, +y up, +z towards the viewer. */
export type V3 = [number, number, number];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const mad = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
export const smoothstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Rotate v about a unit axis. */
export const rotate = (v: V3, axis: V3, ang: number): V3 => {
  const c = Math.cos(ang), s = Math.sin(ang), d = dot(axis, v) * (1 - c), x = cross(axis, v);
  return [v[0] * c + x[0] * s + axis[0] * d, v[1] * c + x[1] * s + axis[1] * d, v[2] * c + x[2] * s + axis[2] * d];
};
/** Solve a small dense linear system in place (Gauss, partial pivot). Returns null when singular. */
export function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (Math.abs(A[p][i]) < 1e-12) return null;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) { const k = A[r][i] / A[i][i]; if (k) { for (let c = i; c < n; c++) A[r][c] -= k * A[i][c]; b[r] -= k * b[i]; } }
  }
  for (let i = n - 1; i >= 0; i--) { for (let c = i + 1; c < n; c++) b[i] -= A[i][c] * b[c]; b[i] /= A[i][i]; }
  return b;
}

/** Pinhole camera. Pixels are normalised 0..1, origin top-left, unmirrored. */
export interface Camera { fovY: number; aspect: number }
/** Slopes (x/-z, y/-z) of a normalised pixel. */
export const slopes = (c: Camera, u: number, v: number): [number, number] => { const t = Math.tan(c.fovY / 2); return [(u - 0.5) * 2 * t * c.aspect, (0.5 - v) * 2 * t]; };
/** Point at positive depth (distance along the view axis) behind a normalised pixel. */
export const unproject = (c: Camera, u: number, v: number, depth: number): V3 => { const [a, b] = slopes(c, u, v); return [a * depth, b * depth, -depth]; };
/** Normalised pixel and depth of a point. */
export const project = (c: Camera, p: V3): [number, number, number] => { const t = Math.tan(c.fovY / 2), d = -p[2]; return [0.5 + p[0] / (d * 2 * t * c.aspect), 0.5 - p[1] / (d * 2 * t), d]; };
