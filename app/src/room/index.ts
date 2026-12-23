// The empty room as clean shapes: depth pictures in, flat surfaces plus a rough mesh of the rest out. Pure maths, no browser.
import { type V3, add, clamp, cross, dot, len, mad, mul, norm, sub } from '../hands/vec.ts';

export interface Plane { name: string; normal: V3; /** dot(normal, p) = d on the surface; normal points into the room */ d: number; polygon: V3[]; pixels: number; error: number; guessed?: boolean; /** nothing was seen behind it, so it goes on for ever */ solid?: boolean }
export interface Room { up: V3; planes: Plane[]; rest: { v: Float32Array; i: Uint32Array } | null; version: number }

/** Smallest-spread direction of a weighted 3x3 covariance (Jacobi). */
function flattest(C: number[][]): V3 {
  const A = C.map(r => [...r]), E = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let s = 0; s < 12; s++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
    if (Math.abs(A[p][q]) < 1e-15) continue; const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), k = t * c;
    for (let i = 0; i < 3; i++) { const a = A[i][p], b = A[i][q]; A[i][p] = c * a - k * b; A[i][q] = k * a + c * b; }
    for (let i = 0; i < 3; i++) { const a = A[p][i], b = A[q][i]; A[p][i] = c * a - k * b; A[q][i] = k * a + c * b; const e = E[i][p], f = E[i][q]; E[i][p] = c * e - k * f; E[i][q] = k * e + c * f; }
  }
  const m = [0, 1, 2].reduce((a, b) => (A[b][b] < A[a][a] ? b : a)); return [E[0][m], E[1][m], E[2][m]];
}
export function hull(p: [number, number][]): [number, number][] {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]), x = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (q: [number, number][]) => { const h: [number, number][] = []; for (const v of q) { while (h.length > 1 && x(h[h.length - 2], h[h.length - 1], v) <= 0) h.pop(); h.push(v); } h.pop(); return h; };
  return [...half(s), ...half(s.reverse())];
}
export const basisOf = (n: V3): [V3, V3] => { const a = norm(cross(Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], n)); return [a, cross(n, a)]; };

export class RoomModel {
  w = 0; h = 0; mean = new Float32Array(0); weight = new Float32Array(0); private odd = new Uint8Array(0); fovY = 0.73; room: Room = { up: [0, 1, 0], planes: [], rest: null, version: 0 };
  /** Hand-made corrections, metres along each plane's normal; they win over the estimate. */
  private fixed = new Map<string, number>(); private last: Plane[] = [];

  /** Adds one look at the empty room (metres, row-major). `known` 0 = never seen (behind the person). */
  add(depth: Float32Array, known: Uint8Array | null, w: number, h: number, fovY: number): Room {
    if (w !== this.w || h !== this.h || Math.abs(fovY - this.fovY) > 0.01) { this.w = w; this.h = h; this.fovY = fovY; this.mean = new Float32Array(w * h); this.weight = new Float32Array(w * h); this.odd = new Uint8Array(w * h); }
    // Depth models breathe in scale from frame to frame: line the new look up with what we have before averaging.
    const r: number[] = []; for (let i = 0; i < depth.length; i += 3) if (this.weight[i] > 0 && depth[i] > 0.05 && (!known || known[i])) r.push(depth[i] / this.mean[i]);
    r.sort((a, b) => a - b); const med = r.length > 200 ? r[r.length >> 1] : 1, wt = this.maxWeight(), scale = clamp(med, 0.7, 1.4);
    if (r.length > 200 && Math.abs(med - 1) > 0.001) { const g = 1 + (scale - 1) / (wt + 1); for (let i = 0; i < this.mean.length; i++) this.mean[i] *= g; }
    const s = r.length > 200 ? (1 + (scale - 1) / (wt + 1)) / scale : 1;
    for (let i = 0; i < depth.length; i++) {
      const d = depth[i] * s; if (!(d > 0.05 && d < 12) || (known && !known[i])) continue;
      if (!this.weight[i]) { this.mean[i] = d; this.weight[i] = 1; continue; }
      if (Math.abs(d / this.mean[i] - 1) > 0.12) { if (++this.odd[i] > 3) { this.mean[i] = d; this.weight[i] = 1; this.odd[i] = 0; } continue; } // something really moved
      this.odd[i] = 0; this.weight[i] = Math.min(20, this.weight[i] + 1); this.mean[i] += (d - this.mean[i]) / this.weight[i];
    }
    return this.fit();
  }
  private maxWeight() { let m = 0; for (let i = 0; i < this.weight.length; i += 7) m = Math.max(m, this.weight[i]); return m; }

  private fit(): Room {
    const { w, h, mean } = this, t = Math.tan(this.fovY / 2), asp = w / h, N = w * h, P = new Float32Array(N * 3), Q = new Float32Array(N * 3), ok = new Uint8Array(N);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { const d = this.weight[i] ? mean[i] : 0; ok[i] = d > 0 && d < 8 ? 1 : 0; P[i * 3] = ((x + 0.5) / w * 2 - 1) * t * asp * d; P[i * 3 + 1] = (1 - (y + 0.5) / h * 2) * t * d; P[i * 3 + 2] = -d; }
    const at = (i: number): V3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], R = 3;
    // Surface direction per pixel over a 7-pixel cross, skipping depth jumps.
    for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) { const i = y * w + x; if (!ok[i]) continue; const a = i - R, b = i + R, c = i - R * w, e = i + R * w; if (!(ok[a] && ok[b] && ok[c] && ok[e]) || Math.abs(mean[a] + mean[b] - 2 * mean[i]) > 0.05 * mean[i] || Math.abs(mean[c] + mean[e] - 2 * mean[i]) > 0.05 * mean[i]) { ok[i] = 2; continue; } const n = norm(cross(sub(at(b), at(a)), sub(at(c), at(e)))); const s = dot(n, at(i)) > 0 ? -1 : 1; Q[i * 3] = n[0] * s; Q[i * 3 + 1] = n[1] * s; Q[i * 3 + 2] = n[2] * s; }
    const free = new Uint8Array(N); let left = 0; const idx: number[] = []; for (let i = 0; i < N; i++) if (ok[i] === 1 && (Q[i * 3] || Q[i * 3 + 1] || Q[i * 3 + 2])) { free[i] = 1; left++; }
    let seed = 12345; const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const tol = (z: number) => 0.008 + 0.018 * z * z ** 0.5, found: { n: V3; d: number; px: number[]; err: number }[] = [], minPx = Math.max(80, N * 0.012);
    for (let k = 0; k < 7 && left > minPx; k++) {
      idx.length = 0; for (let i = 0; i < N; i++) if (free[i]) idx.push(i); const some: number[] = []; for (let i = 0; i < 900; i++) some.push(idx[(rnd() * idx.length) | 0]);
      let best = 0, bn: V3 = [0, 1, 0], bd = 0;
      for (let c = 0; c < 260; c++) {
        // Three nearby-ish points give a steadier plane than one noisy pixel direction.
        const i = idx[(rnd() * idx.length) | 0], q: V3 = [Q[i * 3], Q[i * 3 + 1], Q[i * 3 + 2]], pick = () => { for (let u = 0; u < 12; u++) { const j = idx[(rnd() * idx.length) | 0]; if (Q[j * 3] * q[0] + Q[j * 3 + 1] * q[1] + Q[j * 3 + 2] * q[2] > 0.85 && Math.abs(dot(q, sub(at(j), at(i)))) < 0.12) return j; } return -1; };
        const a = pick(), b = pick(); let n = q; if (a >= 0 && b >= 0) { const m = cross(sub(at(a), at(i)), sub(at(b), at(i))); if (len(m) > 0.004) { n = norm(m); if (dot(n, q) < 0) n = mul(n, -1); } } const d = dot(n, at(i)); let s = 0;
        for (const j of some) { const z = -P[j * 3 + 2]; if (Math.abs(n[0] * P[j * 3] + n[1] * P[j * 3 + 1] + n[2] * P[j * 3 + 2] - d) < tol(z) && n[0] * Q[j * 3] + n[1] * Q[j * 3 + 1] + n[2] * Q[j * 3 + 2] > 0.8) s++; }
        if (s > best) { best = s; bn = n; bd = d; }
      }
      if ((best / 900) * idx.length < minPx) break;
      // Least squares on everything that agrees, far pixels counting less, repeated as the set settles.
      let n = bn, d = bd, px: number[] = [], err = 0;
      for (let it = 0; it < 6; it++) {
        px = []; let W = 0, c: V3 = [0, 0, 0]; const ws: number[] = []; for (const j of idx) { const z = -P[j * 3 + 2], e = Math.abs(n[0] * P[j * 3] + n[1] * P[j * 3 + 1] + n[2] * P[j * 3 + 2] - d) / (1.5 * tol(z)); if (e < 1 && n[0] * Q[j * 3] + n[1] * Q[j * 3 + 1] + n[2] * Q[j * 3 + 2] > 0.7) { const g = (1 - e * e) ** 2 / (z * z); px.push(j); ws.push(g); W += g; c = mad(c, at(j), g); } }
        if (px.length < 30) break; c = mul(c, 1 / W); const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; px.forEach((j, m) => { const p = sub(at(j), c); for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += ws[m] * p[a] * p[b]; });
        let m = flattest(C); if (dot(m, n) < 0) m = mul(m, -1); n = m; d = dot(n, c); err = Math.sqrt(Math.max(0, px.reduce((s, j, k) => s + ws[k] * (dot(n, at(j)) - d) ** 2, 0) / W));
      }
      if (px.length < minPx) { for (const j of px) free[j] = 0; left -= px.length; if (!px.length) break; continue; }
      found.push({ n, d, px, err }); for (const j of idx) if (free[j] && Math.abs(dot(n, at(j)) - d) < 2 * tol(-P[j * 3 + 2])) { free[j] = 0; left--; }
    }
    // Which way is up: the camera is held roughly level, so trust flat things facing up, walls second.
    // A small patch that does not stand square to a much larger wall is a bump in the depth picture, not a desk.
    const upright = found.filter(f => Math.abs(f.n[1]) < 0.5), big = [...upright].sort((a, b) => b.px.length - a.px.length)[0], bump = (f: (typeof found)[0]) => !!big && f !== big && f.px.length < big.px.length / 6 && Math.abs(dot(f.n, big.n)) > 0.14 && Math.abs(dot(f.n, big.n)) < 0.99;
    for (let i = found.length - 1; i >= 0; i--) if (Math.abs(found[i].n[1]) > 0.5 && bump(found[i])) found.splice(i, 1);
    const flat = found.filter(f => Math.abs(f.n[1]) > 0.78); let up: V3 = [0, 1, 0];
    if (flat.length) { const A = flat.reduce((a, b) => (b.px.length > a.px.length ? b : a)); up = A.n[1] > 0 ? A.n : mul(A.n, -1); let s: V3 = [0, 0, 0]; for (const f of flat) { const m = f.n[1] > 0 ? f.n : mul(f.n, -1); if (dot(m, up) > 0.99) s = mad(s, m, f.px.length); } up = norm(s); }
    // Real walls stand straight up: nudge "up" and the walls to agree when they nearly do.
    for (let it = 0; it < 3; it++) for (const f of upright) if (!bump(f)) { const k = dot(f.n, up); if (Math.abs(k) < 0.14 || !flat.length) { const share = flat.length ? f.px.length / (f.px.length + flat.reduce((s, q) => s + q.px.length, 0)) : 1; up = norm(mad(up, f.n, -k * share)); } }
    const planes: Plane[] = []; let nWall = 0, nDesk = 0;
    for (const f of found) {
      let n = f.n; const k = dot(n, up); const c = mul(f.px.reduce((s, j) => add(s, at(j)), [0, 0, 0] as V3), 1 / f.px.length); let name = 'surface';
      if (k > 0.985) n = up; else if (k < -0.985) n = mul(up, -1); else if (Math.abs(k) < 0.14) n = norm(mad(n, up, -k));
      const d = f.px.reduce((s, j) => s + dot(n, at(j)), 0) / f.px.length;
      if (k > 0.985) name = -d > 0.98 ? 'floor' : ++nDesk > 1 ? `shelf ${nDesk - 1}` : 'desk'; else if (k < -0.985) name = 'ceiling'; else if (Math.abs(k) < 0.14) name = ++nWall > 1 ? `wall ${nWall}` : 'wall';
      planes.push({ name, normal: n, d: n === f.n ? f.d : d, pixels: f.px.length, error: f.err, polygon: this.outline(f.px, P, n, n === f.n ? f.d : d, c) });
    }
    for (const p of planes) { let far = 0, all = 0; for (let i = 0; i < N; i += 5) if (ok[i]) { all++; if (dot(p.normal, at(i)) - p.d < -0.12) far++; } p.solid = far < all * 0.03; }
    const floors = planes.filter(p => p.name === 'floor').sort((a, b) => a.d - b.d); floors.slice(1).forEach((p, i) => (p.name = `shelf ${nDesk + i}`));
    this.keepNames(planes);
    for (const p of planes) { const c = this.fixed.get(p.name); if (c !== undefined) { const m = c - p.d; p.d = c; p.polygon = p.polygon.map(q => mad(q, p.normal, m)); } }
    this.last = planes; const all = [...planes];
    const square = (n: V3, d: number, x0: number, x1: number, z0: number, z1: number): V3[] => { const a = norm(cross(n, [0, 0, 1])), b = norm(cross(a, n)); return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => mad(mad(mul(n, d), a, x), b, -z)); };
    // No desk in the picture: most webcams stand on one, so put it just where the picture ends.
    if (!planes.some(p => p.name === 'desk')) { const d = this.fixed.get('desk') ?? -Math.tan(this.fovY / 2) * 0.47; all.push({ name: 'desk', normal: up, d, pixels: 0, error: 0.2, guessed: true, polygon: square(up, d, -0.7, 0.7, 0.02, 0.62) }); }
    if (!planes.some(p => p.name === 'floor')) { const desk = all.find(p => p.name === 'desk')!, d = this.fixed.get('floor') ?? Math.min(desk.d - 0.73, -1); all.push({ name: 'floor', normal: up, d, pixels: 0, error: 0.2, guessed: true, polygon: square(up, d, -3, 3, -1, 5) }); }
    // Everything that is not flat becomes a coarse mesh.
    const S = 2, gw = Math.floor(w / S), gh = Math.floor(h / S), v = new Float32Array(gw * gh * 3), use = new Uint8Array(gw * gh), tri: number[] = [];
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const i = y * S * w + x * S, g = y * gw + x, p = at(i); v.set(p, g * 3); if (!ok[i] || mean[i] > 5) continue; use[g] = 1; for (const q of planes) { const e = dot(q.normal, p) - q.d; if (e < 0.03 + 0.02 * mean[i]) { use[g] = 0; break; } } }
    for (let y = 0; y < gh - 1; y++) for (let x = 0; x < gw - 1; x++) { const a = y * gw + x, q = [a, a + 1, a + gw, a + gw + 1]; if (!q.every(k => use[k])) continue; const z = q.map(k => -v[k * 3 + 2]); if (Math.max(...z) - Math.min(...z) > 0.08 * z[0]) continue; tri.push(a, a + gw, a + 1, a + 1, a + gw, a + gw + 1); }
    this.room = { up, planes: all, rest: tri.length > 30 ? { v, i: new Uint32Array(tri) } : null, version: this.room.version + 1 };
    return this.room;
  }
  /** A surface keeps its name from one estimate to the next, so a correction stays with it. */
  private keepNames(planes: Plane[]) {
    for (const o of this.last) { const near = planes.filter(p => dot(p.normal, o.normal) > 0.95 && Math.abs(p.d - (this.fixed.has(o.name) ? p.d : o.d)) < 0.08); const m = near.find(p => p.name === o.name) ?? near.sort((a, b) => Math.abs(a.d - o.d) - Math.abs(b.d - o.d))[0]; if (m && m.name !== o.name) { const other = planes.find(p => p.name === o.name); if (other) other.name = m.name; m.name = o.name; } }
  }
  /** Edge of the visible patch: main connected part only, and past the picture's border it goes on for half a metre. */
  private outline(px: number[], P: Float32Array, n: V3, d: number, c: V3): V3[] {
    const { w, h } = this, [a, b] = basisOf(n), inSet = new Uint8Array(w * h), seen = new Uint8Array(w * h); for (const j of px) inSet[j] = 1; let best: number[] = [];
    for (const s of px) { if (seen[s]) continue; const q = [s]; seen[s] = 1; for (let k = 0; k < q.length; k++) { const j = q[k], x = j % w; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const m = j + dy * w + dx; if (x + dx < 0 || x + dx >= w || m < 0 || m >= w * h || seen[m] || !inSet[m]) continue; seen[m] = 1; q.push(m); } } if (q.length > best.length) best = q; }
    const pts: [number, number][] = []; const on = (j: number) => { const p: V3 = [P[j * 3], P[j * 3 + 1], P[j * 3 + 2]], k = d / dot(n, p); return k > 0.7 && k < 1.4 ? mul(p, k) : mad(p, n, d - dot(n, p)); };
    let mid: V3 = [0, 0, 0]; for (const j of best) mid = add(mid, on(j)); mid = mul(mid, 1 / best.length);
    for (const j of best) {
      let cnt = 0; for (const m of [j - 1, j + 1, j - w, j + w]) cnt += inSet[m] ?? 0; if (cnt < 2) continue; const p = on(j); pts.push([dot(p, a), dot(p, b)]);
      const x = j % w, y = (j / w) | 0, out: V3 = [x < 5 ? -1 : x > w - 6 ? 1 : 0, 0, y > h - 6 ? 1 : 0]; if (y < 5) out[1] = 1;
      if (out[0] || out[1] || out[2]) { const o = sub(out, mul(n, dot(out, n))); if (len(o) > 0.3) { const e = mad(p, norm(o), y > h - 6 && !out[0] ? Math.min(0.5, Math.max(0, -p[2] - 0.03)) : 0.5); pts.push([dot(e, a), dot(e, b)]); } }
    }
    void c; return hull(pts).map(([u, v]) => add(add(mul(n, d), mul(a, u)), mul(b, v)));
  }
  /** Dragging a surface: it moves along its own normal until it passes through `to`, and stays there. null forgets the correction. */
  correct(name: string, to: V3 | null): Room { const p = this.room.planes.find(q => q.name === name); if (to === null) this.fixed.delete(name); else if (p) { this.fixed.set(name, dot(p.normal, to)); } return this.w ? this.fit() : this.room; }
}
