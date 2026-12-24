// The small geometry sums that run on the processor: face pose, distance from the eyes, the network view's camera, the room.
export type V3 = [number, number, number];
export const OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
export const INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];
export const EYES = [[33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246], [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466]];
/** One-euro filter: still when still, quick when quick. */
export class Euro { private x?: Float64Array; private v?: Float64Array; private t = 0; constructor(private min = 1.2, private beta = 0.02, private dc = 1) {}
  to(a: ArrayLike<number>, t: number) { if (!this.x || this.x.length !== a.length || t - this.t > 0.6) { this.x = Float64Array.from(a); this.v = new Float64Array(a.length); this.t = t; return this.x; } const dt = Math.max(1e-3, t - this.t); this.t = t; const k = (f: number) => 1 / (1 + 1 / (2 * Math.PI * f * dt)); const kd = k(this.dc);
    for (let i = 0; i < a.length; i++) { const v = (a[i] - this.x[i]) / dt; this.v![i] += (v - this.v![i]) * kd; this.x[i] += (a[i] - this.x[i]) * k(this.min + this.beta * Math.abs(this.v![i])); } return this.x; }
  reset() { this.x = undefined; } }
/** Rotation from a camera that looks straight at picture point (x, y in our axes, z = -1) into ours. Rows. */
export function lookAt(x: number, y: number): number[] { const l = Math.hypot(x, y, 1), d = [x / l, y / l, -1 / l], c = -d[2]; const v = [d[1], -d[0], 0]; // axis = (0,0,-1) x d
  const V = [[0, 0, v[1]], [0, 0, -v[0]], [-v[1], v[0], 0]], k = 1 / (1 + c), o: number[] = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o.push((i === j ? 1 : 0) + V[i][j] + k * (V[i][0] * V[0][j] + V[i][1] * V[1][j] + V[i][2] * V[2][j])); return o; }
/** Least squares: uv now -> uv before, turn + scale + shift, from face points (picture heights, so x and y are alike). */
export function similarity(now: Float64Array, before: Float64Array, aspect: number) { const n = now.length / 2; let mx = 0, my = 0, px = 0, py = 0; for (let i = 0; i < n; i++) { mx += now[i * 2] / n; my += now[i * 2 + 1] / n; px += before[i * 2] / n; py += before[i * 2 + 1] / n; }
  let a = 0, b = 0, s = 0; for (let i = 0; i < n; i++) { const x = (now[i * 2] - mx) * aspect, y = now[i * 2 + 1] - my, X = (before[i * 2] - px) * aspect, Y = before[i * 2 + 1] - py; a += x * X + y * Y; b += x * Y - y * X; s += x * x + y * y; } a /= s || 1; b /= s || 1;
  const m = [a, -b / aspect, b * aspect, a]; return { m, o: [px - 0.5 - (m[0] * (mx - 0.5) + m[1] * (my - 0.5)), py - 0.5 - (m[2] * (mx - 0.5) + m[3] * (my - 0.5))] }; }
export const median = (a: number[]) => { if (!a.length) return 0; a.sort((x, y) => x - y); return a[a.length >> 1]; };

/** How steep the network's unit-less depth must be so its slopes match its own normals. n: xyz planes, d: depth, both S x S; f: focal in network pixels. */
export function steepness(n: Float16Array, d: Float16Array, m: Float16Array, w: number, h: number, f: number) {
  const q: number[] = [], g: number[] = [], z: number[] = [], N = w * h, mid: number[] = [], step = 5, e = 3;
  for (let y = 8; y < h - 8; y += step) for (let x = 8; x < w - 8; x += step) {
    const i = y * w + x; if (m[i] < 0.95 || m[i - e * w] < 0.95 || m[i + e * w] < 0.95 || m[i - e] < 0.95 || m[i + e] < 0.95) continue; mid.push(d[i]);
    const X = (x + 0.5 - w / 2) / f, Y = -(y + 0.5 - h / 2) / f, nr = n[i] * X + n[N + i] * Y - n[2 * N + i]; if (nr > -0.4) continue;
    q.push((d[i + e] - d[i - e]) / (2 * e), (d[i + e * w] - d[i - e * w]) / (2 * e)); g.push(-n[i] / nr / f, n[N + i] / nr / f); z.push(d[i], d[i]);
  }
  if (q.length < 200) return null; const c = median(mid); let k = 0.6; const on = new Uint8Array(q.length).fill(1), r = new Float64Array(q.length);
  for (let it = 0; it < 5; it++) {
    let a = 0, b = 0; for (let i = 0; i < q.length; i++) if (on[i]) { a += q[i] * g[i] * (1 + k * (z[i] - c)); b += q[i] * q[i]; } k = Math.min(5, Math.max(0.02, a / (b || 1)));
    const s: number[] = []; for (let i = 0; i < q.length; i++) { r[i] = Math.abs(k * q[i] - g[i] * (1 + k * (z[i] - c))); if (i % 3 === 0) s.push(r[i]); } const cut = 3 * median(s) + 1e-6; for (let i = 0; i < q.length; i++) on[i] = r[i] < cut ? 1 : 0;
  }
  return { k, mid: c };
}

/** MoGe points (affine) -> true depth: finds the shift that makes x/z fit the lens. P: h x w x 3; f in its own pixels. */
export function mogeDepth(P: ArrayLike<number>, w: number, h: number, f: number, top: number, bottom: number) { let s = 0.5; for (let it = 0; it < 12; it++) { let a = 0, b = 0; for (let y = top + 3; y < bottom - 3; y += 9) for (let x = 5; x < w; x += 9) { const i = (y * w + x) * 3, X = P[i], Y = P[i + 1], Z = Math.max(P[i + 2] + s, 0.02), u = x + 0.5 - w / 2, v = y + 0.5 - h / 2; for (const [q, t] of [[X, u], [Y, v]]) { const e = (q * f) / Z - t, j = (-q * f) / (Z * Z), k = 1 / (1 + (e / 12) ** 2); a += k * j * e; b += k * j * j; } } s -= a / (b || 1); } return s; }

/** Fill unknown cells from known ones, coarse to fine. v: k values per cell. */
export function fill(v: Float32Array, known: Float32Array, w: number, h: number, k: number): Float32Array { if (w <= 2 || h <= 2) { const s = new Float64Array(k); let t = 1e-9; for (let i = 0; i < w * h; i++) { t += known[i]; for (let c = 0; c < k; c++) s[c] += v[i * k + c] * known[i]; } return Float32Array.from({ length: w * h * k }, (_, i) => s[i % k] / t); }
  const W = (w + 1) >> 1, H = (h + 1) >> 1, V = new Float32Array(W * H * k), K = new Float32Array(W * H); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, j = (y >> 1) * W + (x >> 1); K[j] += known[i]; for (let c = 0; c < k; c++) V[j * k + c] += v[i * k + c] * known[i]; }
  for (let j = 0; j < W * H; j++) if (K[j] > 0) { for (let c = 0; c < k; c++) V[j * k + c] /= K[j]; K[j] = Math.min(1, K[j]); } const U = fill(V, K, W, H, k), o = new Float32Array(v.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, a = known[i]; const fx = Math.max(0, Math.min(W - 1, (x + 0.5) / 2 - 0.5)), fy = Math.max(0, Math.min(H - 1, (y + 0.5) / 2 - 0.5)), x0 = fx | 0, y0 = fy | 0, x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1), p = fx - x0, q = fy - y0; for (let c = 0; c < k; c++) { const u = (U[(y0 * W + x0) * k + c] * (1 - p) + U[(y0 * W + x1) * k + c] * p) * (1 - q) + (U[(y1 * W + x0) * k + c] * (1 - p) + U[(y1 * W + x1) * k + c] * p) * q; o[i * k + c] = v[i * k + c] * a + u * (1 - a); } } return o; }

/** Beside the outline a surface goes on as it is (a chair stays a chair); deeper inside the smooth fill takes over. v: 4 values per cell, changed in place where unknown. */
export function extend(v: Float32Array, raw: Float32Array, known: Float32Array, w: number, h: number, reach: number) {
  const at = new Int32Array(w * h).fill(-1), dd = new Float32Array(w * h).fill(1e9); for (let i = 0; i < w * h; i++) if (known[i]) { at[i] = i; dd[i] = 0; }
  const tryAt = (i: number, x: number, y: number, j: number) => { if (at[j] < 0) return; const q = at[j], d = Math.hypot(x - (q % w), y - ((q / w) | 0)); if (d < dd[i]) { dd[i] = d; at[i] = q; } };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (x) tryAt(i, x, y, i - 1); if (y) { tryAt(i, x, y, i - w); if (x) tryAt(i, x, y, i - w - 1); if (x < w - 1) tryAt(i, x, y, i - w + 1); } }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (x < w - 1) tryAt(i, x, y, i + 1); if (y < h - 1) { tryAt(i, x, y, i + w); if (x) tryAt(i, x, y, i + w - 1); if (x < w - 1) tryAt(i, x, y, i + w + 1); } }
  for (let i = 0; i < w * h; i++) if (!known[i] && at[i] >= 0) { const k = Math.exp(-dd[i] / reach); for (let c = 0; c < 4; c++) v[i * 4 + c] = raw[at[i] * 4 + c] * k + v[i * 4 + c] * (1 - k); }
}
/** A surface that would stand in front of the person's outline moves back as a whole. z: metres, need: least metres (0 = no wish). */
export function pushBack(z: Float32Array, need: Float32Array, w: number, h: number) {
  // The depth net squeezes what is nearest the lens to nothing: a wall beside the person came out at 13 cm, and where a hand hid it the push below left a hand-shaped step that cast a shadow.
  // So nothing of the room comes nearer than the person, and it nears that limit gently.
  const wish = need.filter(v => v > 0).sort(), mid = wish[wish.length >> 1]; if (mid) for (let i = 0; i < w * h; i++) z[i] = (z[i] ** 8 + mid ** 8) ** 0.125;
  const p = new Float32Array(w * h), pin = new Uint8Array(w * h), L = z.map(Math.log); let any = false; for (let i = 0; i < w * h; i++) if (need[i] > 0) { pin[i] = 1; p[i] = Math.max(0, Math.log(need[i] / z[i])); any ||= p[i] > 0; } if (!any) return;
  const near = (i: number, j: number) => Math.exp(-(((L[i] - L[j]) / 0.03) ** 2));
  for (let k = 0; k < 8; k++) for (let n = 0; n < w * h; n++) { const i = k & 1 ? w * h - 1 - n : n; if (pin[i]) continue; const x = i % w; let a = 0, b = 0.004; if (x) { const q = near(i, i - 1); a += q * p[i - 1]; b += q; } if (x < w - 1) { const q = near(i, i + 1); a += q * p[i + 1]; b += q; } if (i >= w) { const q = near(i, i - w); a += q * p[i - w]; b += q; } if (i < w * h - w) { const q = near(i, i + w); a += q * p[i + w]; b += q; } p[i] = a / b; }
  for (let i = 0; i < w * h; i++) z[i] *= Math.exp(p[i]);
}
