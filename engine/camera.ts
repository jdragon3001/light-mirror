/// <reference types="@webgpu/types" />
// The camera model: tone curve, noise meter, grain, exposure and white balance. Used by engine.ts; how it fits together:
//   const cam = new Camera(gpu, w, h);
//   I = cam.begin(enc, I);                      // picture -> room light; I.clean = same without noise, for reading materials
//   ... light engine makes lamp, mul, glow ...
//   cam.finish(enc, {F, smp, lamp, mul, glow, small, out});   // small = lamp picture shrunk about 16x
//   await cam.measured();                       // optional, Node: wait until the noise meter has digested what it saw
// Callers upload pictures as plain sRGB-decoded values (host.ts toLinear, WebGPU srgb textures); only this file knows the camera's curve.
// Inputs.id = camera frame number. Without it every render counts as a new camera frame.
import type { Gpu } from './gpu.ts';

export interface Curve { contrast: number; knee: number; white: number }
/** Middle of 26 digital cameras in the DoRF set (tools/camera/fit_curves.py). Fixed on purpose: learning it from the camera's own
 *  exposure changes was tried and made real cameras worse, because an exposure pair cannot tell contrast from a bigger step (research/camera.md). */
export const DEFAULT_CURVE: Curve = { contrast: 1.35, knee: 0.4, white: 2 };
const PIV = 0.2140411;
const srgbDec = (e: number) => (e <= 0.04045 ? e / 12.92 : ((e + 0.055) / 1.055) ** 2.4), srgbEnc = (y: number) => (y <= 0.0031308 ? y * 12.92 : 1.055 * y ** (1 / 2.4) - 0.055);
/** picture value 0..1 -> light. Same as decode() in curve.wgsl. */
export function decode(e: number, c: Curve = DEFAULT_CURVE) { const v = srgbDec(Math.max(0, e)), k = c.knee, T = (c.white - k) / (1 - k); let y = v; if (v > k) { const u = Math.min(1, (v - k) / (1 - k)); y = k + ((1 - k) * 2 * u) / (1 - u + Math.sqrt((1 - u) ** 2 + (4 * u) / (T * T))); } return PIV * (y / PIV) ** (1 / c.contrast); }
export function encode(L: number, c: Curve = DEFAULT_CURVE) { const k = c.knee, T = (c.white - k) / (1 - k), y = PIV * (Math.max(0, L) / PIV) ** c.contrast; if (y <= k) return srgbEnc(y); const t = Math.min(T, (y - k) / (1 - k)); return srgbEnc(k + ((1 - k) * t * (1 + t / (T * T))) / (1 + t)); }

/** Noise of one camera. sigma[i] = strength of Y, Cb, Cr (0..1 picture values) at brightness i/16; tiles hold its grain. */
export interface Profile { sigma: number[][]; rho: number; psd: Float32Array[][]; measured: number; /** Brightness at which this camera burns out, 0 = not seen yet. Just below it the grain is still full, above it there is none. */ white?: number; /** How hard the cleaner may work, as a share of sigma. Below 1 while the noise is only guessed from one picture: there pores and noise look alike. */ clean?: number }
const N = 32, S = 64, COLS = 8, ROWS = 5, FRAMES = 12, FAR = 6, BINS = 17, T = 256;
/** Middle of eight real webcams from VCD2 (tools/camera/truth.py), in 1/255. */
const PRIOR = [[0.9, 0.5, 0.5], [1.3, 0.8, 0.8], [1.6, 0.9, 0.9], [1.7, 0.9, 0.9], [1.7, 0.9, 0.9], [1.6, 0.9, 0.9], [1.5, 0.8, 0.8], [1.4, 0.8, 0.8], [1.3, 0.8, 0.8], [1.2, 0.7, 0.7], [1.1, 0.7, 0.7], [1.0, 0.6, 0.6], [0.9, 0.6, 0.6], [0.8, 0.5, 0.5], [0.7, 0.4, 0.4], [0.5, 0.3, 0.3], [0.1, 0.1, 0.1]].map(r => r.map(v => v / 255));
/** Stand-in grain: brightness about 1.5 pixels wide, colour blotches about 5. */
const priorPsd = () => [0, 1].map(() => [0.65, 2, 2].map(s => Float32Array.from({ length: N * N }, (_, i) => { const x = Math.min(i % N, N - (i % N)) / N, y = Math.min((i / N) | 0, N - ((i / N) | 0)) / N; return Math.exp(-4 * Math.PI ** 2 * s * s * (x * x + y * y)) + 1e-4; })));

function fft(re: Float32Array, im: Float32Array, o: number, st: number, n: number, inv: boolean) {
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const a = o + i * st, c = o + j * st; let t = re[a]; re[a] = re[c]; re[c] = t; t = im[a]; im[a] = im[c]; im[c] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const an = ((inv ? 2 : -2) * Math.PI) / len; for (let k = 0; k < len / 2; k++) { const wr = Math.cos(an * k), wi = Math.sin(an * k); for (let i = k; i < n; i += len) { const a = o + i * st, b = a + (len / 2) * st, xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } } }
}
function fft2(re: Float32Array, im: Float32Array, n: number, inv = false) { for (let y = 0; y < n; y++) fft(re, im, y * n, 1, n, inv); for (let x = 0; x < n; x++) fft(re, im, x, n, n, inv); }
const HANN = Float32Array.from({ length: N }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / N) ** 2);

/** The measuring window hides how far neighbours move together: at 12 pixels it shows a third of the truth, so blotches came out a quarter too small.
 *  Its effect on the likeness of neighbours is known exactly, so it is divided out; `white` is the share of the noise that is only rounding to 8 bits, which the output adds by itself. */
function unwindow(P: Float32Array, white: number): Float32Array {
  const re = P.slice(), im = new Float32Array(N * N); fft2(re, im, N, true); const h = Array.from({ length: N }, (_, k) => { let a = 0, b = 0; for (let i = 0; i < N; i++) { a += HANN[i] * (HANN[i + k] ?? 0) + HANN[i] * (HANN[i + N - k] ?? 0); b += HANN[i] ** 2; } return k ? a / b : 1; });
  const z = re[0] || 1; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const dx = Math.min(x, N - x), dy = Math.min(y, N - y), r = Math.hypot(dx, dy), fade = r < 9 ? 1 : r > 15 ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * (r - 9)) / 6), i = y * N + x; re[i] = (re[i] / z / Math.max(h[dx] * h[dy], 0.12)) * fade; im[i] = 0; }
  re[0] = Math.max(re[0] - Math.min(0.8, white), 0.05); fft2(re, im, N); return re.map(v => Math.max(v, 1e-5));
}
/** Pictures the host still has in memory, by texture: lets the camera read a single photo's own noise before any second frame exists. */
export const PIXELS = new WeakMap<object, { w: number; h: number; data: Uint8Array }>();
/** Noise guessed from one picture. In its flattest places nothing but noise is left once a plane is taken out; a real pore or weave can only add to it, so the calm end counts. */
export function firstLook({ w, h, data }: { w: number; h: number; data: Uint8Array }): Learned | null {
  const B = 16, cx = Math.floor(w / B), cy = Math.floor(h / B), bins: number[][][] = Array.from({ length: BINS }, () => []), cell = [0, 1, 2].map(() => new Float32Array(cx * cy)), level = new Float32Array(cx * cy);
  const at = (x: number, y: number, o: Float32Array[], i: number) => { const q = (y * w + x) * 4, r = data[q] / 255, g = data[q + 1] / 255, b = data[q + 2] / 255; o[0][i] = 0.299 * r + 0.587 * g + 0.114 * b; o[1][i] = -0.168736 * r - 0.331264 * g + 0.5 * b; o[2][i] = 0.5 * r - 0.418688 * g - 0.081312 * b; };
  /** Takes the plane out of a square of side n; returns its mean and leaves the rest. */
  const flatten = (a: Float32Array, n: number) => { let m = 0, sx = 0, sy = 0; const c = (n - 1) / 2; for (let j = 0, i = 0; j < n; j++) for (let k = 0; k < n; k++, i++) { m += a[i]; sx += a[i] * (k - c); sy += a[i] * (j - c); } const v = (n * n * (n * n - 1)) / 12; m /= n * n; sx /= v; sy /= v; for (let j = 0, i = 0; j < n; j++) for (let k = 0; k < n; k++, i++) a[i] -= m + sx * (k - c) + sy * (j - c); return m; };
  const P = [0, 1, 2].map(() => new Float32Array(B * B));
  for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) { for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) at(x * B + i, y * B + j, P, j * B + i); const m = P.map(p => flatten(p, B)), s = P.map(p => Math.sqrt(p.reduce((a, b) => a + b * b, 0) / (B * B - 3))), k = y * cx + x; level[k] = m[0]; s.forEach((v, c) => (cell[c][k] = v)); if (m[0] > 0.01 && m[0] < 0.97) bins[Math.round(m[0] * 16)].push(s); }
  const known = bins.map((b, i) => ({ i, n: b.length, r: [0, 1, 2].map(c => { const v = b.map(s => s[c]).sort((p, q) => p - q); return Math.log(Math.min(3, Math.max(0.15, ((v[Math.floor(v.length * 0.25)] ?? 0) * 1.05) / PRIOR[i][c]))); }) })).filter(k => k.n >= 24 && k.i < 16);
  if (!known.length) return null;
  // One brightness level seen on one textured thing says little: each level leans on its neighbours.
  const sigma = PRIOR.map((p, i) => p.map((v, c) => { let a = 0, n = 0; for (const k of known) { const q = Math.min(k.n, 200) * Math.exp(-0.5 * ((k.i - i) / 1.5) ** 2) + 1e-6; a += k.r[c] * q; n += q; } return v * Math.exp(a / n); }));
  const psd = [0, 1].map(() => [0, 1, 2].map(() => new Float32Array(N * N))), got = [0, 0], D = [0, 1, 2].map(() => new Float32Array(N * N));
  const flat: { x: number; y: number; q: number; v: number }[] = []; for (let y = 0; y + 1 < cy; y += 2) for (let x = 0; x + 1 < cx; x += 2) { const ks = [y * cx + x, y * cx + x + 1, (y + 1) * cx + x, (y + 1) * cx + x + 1], v = (level[ks[0]] + level[ks[1]] + level[ks[2]] + level[ks[3]]) / 4; if (v < 0.03 || v > 0.94) continue; const s = sigma[Math.round(v * 16)][0]; flat.push({ x, y, v, q: Math.max(...ks.map(k => cell[0][k])) / s }); }
  for (const cls of [0, 1]) for (const f of flat.filter(f => (f.v < 0.35 ? 0 : 1) === cls && f.q < 1.6).sort((a, b) => a.q - b.q).slice(0, 60)) { got[cls]++; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) at(f.x * B + i, f.y * B + j, D, j * N + i);
    for (let c = 0; c < 3; c++) { flatten(D[c], N); const im = new Float32Array(N * N); let e = 0; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) D[c][j * N + i] *= HANN[i] * HANN[j]; fft2(D[c], im, N); for (let i = 0; i < N * N; i++) e += D[c][i] ** 2 + im[i] ** 2; if (e > 0) for (let i = 0; i < N * N; i++) psd[cls][c][i] += (D[c][i] ** 2 + im[i] ** 2) / e; } }
  const pr = priorPsd(), use = [0, 1].map(k => (got[k] >= 8 ? psd[k] : got[1 - k] >= 8 ? psd[1 - k] : pr[k])), profile: Profile = { sigma, rho: 0.2, psd: use, measured: 0, clean: 0.2 };
  return { profile, tiles: tilesOf(profile), sessions: 0 };
}

/** Turns small still cut-outs of consecutive camera frames into a noise profile. Pure CPU, too slow for the main thread: in the browser it lives in meter.worker.ts. */
export class NoiseMeter {
  private sheets: Uint8Array[] = []; private seen = -1; private sessions = 0;
  private sum = Array.from({ length: BINS }, () => [0, 0, 0, 0, 0]); // brightness bin: weight, var Y, Cb, Cr, var of neighbouring frames (Y)
  private psd = [0, 1].map(() => [0, 1, 2].map(() => new Float32Array(N * N))); private psdN = [0, 0]; private white = [0, 0];
  /** One 512x320 RGBA sheet per camera frame; `set` changes when the patches move. A new profile after every full set, else null. */
  push(set: number, sheet: Uint8Array): Learned | null {
    if (set < this.seen) return null; if (set > this.seen) { this.seen = set; this.sheets = []; }
    const last = this.sheets[this.sheets.length - 1]; if (last) { let same = true; for (let i = 0; i < sheet.length; i += 401) if (sheet[i] !== last[i]) { same = false; break; } if (same) return null; } // the camera repeated a frame
    this.sheets.push(sheet); if (this.sheets.length < FRAMES) return null; this.seen = set + 1; this.digest(this.sheets); this.sheets = [];
    const profile = this.profile(); return { profile, tiles: tilesOf(profile), sessions: this.sessions };
  }
  private digest(F: Uint8Array[]) {
    const W = S * COLS * 4, K = S / 16; const cells: { v: number; far: number[]; near: number; move: number; edge: number }[] = []; const quads: { v: number; P: Float32Array[]; ok: number[] }[] = [];
    const Y = F.map(() => [0, 1, 2].map(() => new Float32Array(S * S)));
    for (let p = 0; p < COLS * ROWS; p++) {
      const o = ((p / COLS) | 0) * S * W + (p % COLS) * S * 4;
      F.forEach((f, t) => { const m = [0, 0, 0], y = Y[t]; for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const q = o + j * W + i * 4, r = f[q] / 255, g = f[q + 1] / 255, b = f[q + 2] / 255, n = j * S + i; y[0][n] = 0.299 * r + 0.587 * g + 0.114 * b; y[1][n] = -0.168736 * r - 0.331264 * g + 0.5 * b; y[2][n] = 0.5 * r - 0.418688 * g - 0.081312 * b; for (let c = 0; c < 3; c++) m[c] += y[c][n]; } (y as any).m = m.map(x => x / (S * S)); });
      const M = Y.map(y => (y as any).m as number[]), base = cells.length;
      for (let cy = 0; cy < K; cy++) for (let cx = 0; cx < K; cx++) {
        const mean: number[] = []; let gx = 0, gy = 0;
        for (let t = 0; t < F.length; t++) { let a = 0, l = 0, u = 0; for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) { const v = Y[t][0][(cy * 16 + j) * S + cx * 16 + i]; a += v; if (i < 8) l += v; if (j < 8) u += v; } mean.push(a / 256); gx += (2 * l - a) / 128; gy += (2 * u - a) / 128; }
        const far = [0, 0, 0]; let near = 0;
        for (let t = 0; t + FAR < F.length; t++) for (let c = 0; c < 3; c++) { const a = Y[t][c], b = Y[t + FAR][c], d0 = M[t + FAR][c] - M[t][c]; for (let j = 0; j < 16; j++) { let q = (cy * 16 + j) * S + cx * 16; for (let i = 0; i < 16; i++, q++) far[c] += (b[q] - a[q] - d0) ** 2; } }
        for (let t = 0; t + 1 < F.length; t++) { const a = Y[t][0], b = Y[t + 1][0], d0 = M[t + 1][0] - M[t][0]; for (let j = 0; j < 16; j++) { let q = (cy * 16 + j) * S + cx * 16; for (let i = 0; i < 16; i++, q++) near += (b[q] - a[q] - d0) ** 2; } }
        const rel = mean.map((x, t) => x - M[t][0]), mr = rel.reduce((a, b) => a + b) / rel.length;
        cells.push({ v: mean.reduce((a, b) => a + b) / mean.length, far: far.map(x => x / (512 * (F.length - FAR))), near: near / (512 * (F.length - 1)), move: Math.sqrt(rel.reduce((a, b) => a + (b - mr) ** 2, 0) / rel.length), edge: Math.hypot(gx, gy) / F.length });
      }
      for (let qy = 0; qy < 2; qy++) for (let qx = 0; qx < 2; qx++) { // grain shape from 32x32 quarters, two far frame pairs each
        const P = [0, 1, 2].map(() => new Float32Array(N * N)), ok = [0, 1, 4, 5].map(k => base + k + qy * 8 + qx * 2); let v = 0; ok.forEach(k => (v += cells[k].v / 4));
        for (const t of [0, F.length - FAR - 1]) { const D = [0, 1, 2].map(c => { const a = Y[t][c], b = Y[t + FAR][c], d0 = M[t + FAR][c] - M[t][c], r = new Float32Array(N * N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const q = (qy * N + j) * S + qx * N + i; r[j * N + i] = (b[q] - a[q] - d0) * HANN[i] * HANN[j]; } return r; });
          const z = new Float32Array(N * N); fft2(D[0], z, N); fft2(D[1], D[2], N); // Cb and Cr share one transform
          for (let i = 0; i < N * N; i++) { const j = ((N - ((i / N) | 0)) % N) * N + ((N - (i % N)) % N); P[0][i] += D[0][i] ** 2 + z[i] ** 2; const ar = (D[1][i] + D[1][j]) / 2, ai = (D[2][i] - D[2][j]) / 2, br = (D[2][i] + D[2][j]) / 2, bi = (D[1][j] - D[1][i]) / 2; P[1][i] += ar * ar + ai * ai; P[2][i] += br * br + bi * bi; } }
        quads.push({ v, P, ok });
      }
    }
    // Still and flat: brightness of a cell may wander no more than the calmest quarter of cells does.
    const calm = [...cells].map(c => c.move).sort((a, b) => a - b)[cells.length >> 2], still = cells.map(c => c.move < Math.max(0.0025, calm * 2) && c.edge < 0.05);
    const bins: number[][] = Array.from({ length: BINS }, () => []); const usual = cells.filter((c, i) => still[i] && c.v > 0.7 && c.v < 0.9).map(c => c.far[0]).sort((a, b) => a - b), ref = usual[usual.length >> 1] ?? 0;
    // A burnt wall has no grain, and there is a lot of it: counted with the bright places just below white, it made their grain far too weak.
    const burnt = cells.map((c, i) => still[i] && c.v > 0.9 && usual.length > 3 && c.far[0] < ref * 0.15), top = cells.filter((_, i) => burnt[i]).map(c => c.v).sort((a, b) => a - b); if (top.length > 3) { this.white[0] += top[top.length >> 2]; this.white[1]++; }
    cells.forEach((c, i) => { if (still[i]) bins[burnt[i] ? 16 : Math.round(c.v * 16)].push(i); });
    const keep = new Uint8Array(cells.length);
    bins.forEach((b, i) => { if (b.length < 4) return; const med = b.map(k => cells[k].far[0]).sort((x, y) => x - y)[b.length >> 1]; const s = this.sum[i], old = Math.min(1, 60 / (s[0] + 1e-9)); for (let k = 0; k < 5; k++) s[k] *= old;
      for (const k of b) if (cells[k].far[0] < med * 2.5) { keep[k] = 1; s[0]++; for (let c = 0; c < 3; c++) s[1 + c] += cells[k].far[c]; s[4] += cells[k].near; } });
    quads.forEach(q => { if (!q.ok.every(k => keep[k])) return; const cls = q.v < 0.35 ? 0 : 1; this.psdN[cls]++; for (let c = 0; c < 3; c++) { let e = 0; for (const x of q.P[c]) e += x; if (e > 0) for (let i = 0; i < N * N; i++) this.psd[cls][c][i] += q.P[c][i] / e; } });
    this.sessions++;
  }
  profile(): Profile {
    const known = this.sum.map((s, i) => ({ i, n: s[0], r: [1, 2, 3].map(c => Math.log(Math.max(Math.sqrt(s[c] / Math.max(s[0], 1)), 1e-4) / PRIOR[i][c - 1])) })).filter(k => k.n >= 6);
    const sigma = PRIOR.map((p, i) => { if (!known.length) return p.map(v => v * 0.35); /* nothing measured yet: guess low, or the cleaner takes pores for noise */ const a = known.filter(k => k.i <= i).pop(), b = known.find(k => k.i >= i), f = a && b && a !== b ? (i - a.i) / (b.i - a.i) : 0; return p.map((v, c) => v * Math.exp(a && b ? a.r[c] * (1 - f) + b.r[c] * f : (a ?? b)!.r[c])); }); if (this.white[1]) sigma[15] = sigma[14].slice(); // full grain right up to where it burns out
    let w = 0, n = 0, f = 0; for (const s of this.sum) { w += s[0]; n += s[4]; f += s[1]; } const pr = priorPsd();
    const enough = this.psdN.map(x => x >= 6); const psd = [0, 1].map(k => (enough[k] ? this.psd[k] : enough[1 - k] ? this.psd[1 - k] : pr[k]).map(p => p.slice()));
    return { sigma, rho: f > 0 ? Math.min(0.92, Math.max(0, 1 - n / f)) : 0.2, psd, measured: Math.min(1, w / 200), white: this.white[1] ? this.white[0] / this.white[1] : 0 };
  }
}
/** Small random source with a fixed seed, so films repeat exactly. */
function rng(seed: number) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** Seamless 256x256 grain with the measured spectrum: Y, Cb, Cr, each of strength 1. */
export function grainTile(psd: Float32Array[], seed: number): Float32Array {
  const out = new Float32Array(T * T * 4), r = rng(seed);
  for (let c = 0; c < 3; c++) { const re = new Float32Array(T * T), im = new Float32Array(T * T); for (let i = 0; i < T * T; i++) re[i] = Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); fft2(re, im, T);
    const P = psd[c], k = N / T; let e = 0;
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const fx = x * k, fy = y * k, i = fx | 0, j = fy | 0, u = fx - i, v = fy - j, g = (a: number, b: number) => P[(b % N) * N + (a % N)]; const a = x || y ? Math.sqrt((g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v) : 0; re[y * T + x] *= a; im[y * T + x] *= a; }
    fft2(re, im, T, true); for (const v of re) e += v * v; e = 1 / Math.sqrt(e / (T * T)); for (let i = 0; i < T * T; i++) out[i * 4 + c] = re[i] * e; }
  return out;
}

export interface Learned { profile: Profile; tiles: Uint8Array[]; sessions: number }
/** Dark and bright grain as rgba16float bytes. */
export const tilesOf = (p: Profile) => p.psd.map((x, i) => { const s = p.sigma.slice(i ? 6 : 1, i ? 14 : 6), white = (c: number) => (c ? 0 : (0.29 / 255) ** 2 / (s.reduce((a, r) => a + r[c] ** 2, 0) / s.length)); return new Uint8Array(new Float16Array(grainTile(x.map((q, c) => unwindow(q, white(c))), 11 + i)).buffer); });

export interface CameraSettings { curve: Curve; exposure: number; balance: number; grain: number; dt: number }
export class Camera {
  // Exposure gives back about 60% of the added light in stops, over about half a second; white balance an eighth of the tint, slower (research/camera.md).
  s: CameraSettings = { curve: DEFAULT_CURVE, exposure: 0.6, balance: 0.12, grain: 1, dt: 0 };
  private meter = new NoiseMeter(); private worker?: Worker; private set = 0; private taken = 0; sessions = 0; profile: Profile = this.meter.profile();
  private u: GPUBuffer; private t: Record<string, GPUTexture> = {}; private smp: GPUSampler; private frame = -1; private lastId?: number; private fresh = true; private jump = true; private r = rng(7); private last = 0;
  private sides: { u: GPUBuffer; lev: { c: GPUTexture; w: GPUTexture; out: GPUTexture; ow: GPUTexture }[] }[] = [];
  private corners = new Float32Array(96); private reads: { b: GPUBuffer; busy: boolean }[] = []; private pend: (() => void)[] = []; private waits: Promise<void>[] = []; private settle = 2; private room?: GPUTexture; private roomOut?: GPUTexture;
  constructor(private g: Gpu, readonly w: number, readonly h: number) {
    this.u = g.uniform(64 + 16 * (8 + 17 + 24), 'Cam'); this.smp = g.device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    for (const n of ['scene', 'clean', 'gain', 'histA', 'histB']) this.t[n] = g.tex(w, h, 'rgba16float', n); for (const n of ['expoA', 'expoB']) this.t[n] = g.tex(1, 1, 'rgba32float', n);
    for (let k = 0; k < 2; k++) { const u = g.uniform(16), lev: Camera['sides'][number]['lev'] = []; g.device.queue.writeBuffer(u, 0, new Float32Array([k, 0, 0, 0])); for (let i = 0, x = w >> 2, y = h >> 2; i < 9 && Math.min(x, y) >= 1; i++, x >>= 1, y >>= 1) lev.push({ c: g.tex(x, y), w: g.tex(i ? 1 : x, i ? 1 : y), out: g.tex(x, y), ow: g.tex(x, y, 'r32float') }); this.sides.push({ u, lev }); }
    for (const [n, k] of [['full0', 4], ['fullX', 4], ['full1', 8], ['full2', 16], ['full3', 32], ['full4', 64], ['gain0', 4], ['lit0', 4], ['gainS', 4], ['litS', 4]] as const) this.t[n] = g.tex(w / k, h / k, 'rgba16float', n);
    this.t.sheet = g.tex(S * COLS, S * ROWS, 'rgba8unorm', 'sheet'); for (const n of ['tileD', 'tileB']) this.t[n] = g.tex(T, T, 'rgba16float', n);
    this.move(); this.grain(tilesOf(this.profile));
    if (typeof document !== 'undefined') { this.worker = new Worker(new URL('./meter.worker.ts', import.meta.url), { type: 'module' }); this.worker.onmessage = e => this.adopt(e.data); }
  }
  /** Spreads the colour of bright, unclipped things over the clipped ones, room and person apart, then works out the lost light. */
  private unclip(enc: GPUCommandEncoder, I: { color: GPUTexture; roomColor: GPUTexture; alpha?: GPUTexture }) {
    const { g, t, smp, u: C } = this, F = C;
    this.sides.forEach(({ u: P, lev }, k) => {
      g.run(enc, 'clip', 'seed', { smp, C, P, color: k ? I.color : I.roomColor, alpha: I.alpha!, outT: lev[0].c, outW: lev[0].w, outG: k ? t.full0 : t.fullX }, lev[0].c);
      for (let i = 1; i < lev.length; i++) g.run(enc, 'fill', 'pull', { F, smp, srcGeo: lev[i - 1].c, srcAlpha: i > 1 ? lev[i - 1].ow : lev[0].w, outGeo: lev[i].c, outW: lev[i].ow }, lev[i].c);
      let low = lev[lev.length - 1].c; for (let i = lev.length - 2; i >= 0; i--) { g.run(enc, 'fill', 'push', { F, smp, srcGeo: lev[i].c, srcAlpha: i ? lev[i].ow : lev[i].w, srcAux: low, outGeo: lev[i].out }, lev[i].c); low = lev[i].out; }
    });
    for (let i = 1; i < 5; i++) g.run(enc, 'bloom', 'down', { smp, src: t['full' + (i - 1)], dst: t['full' + i], b: C }, t['full' + i]);
    const room = { smp, C, P: this.sides[0].u }, tintR = this.sides[0].lev[0].out;
    g.run(enc, 'clip', 'rough', { ...room, alpha: I.alpha!, pic: t.histA, tintR, full: t.full4, outT: t.gain0, outW: t.lit0 }, t.gain0);
    g.run(enc, 'clip', 'smoothOut', { ...room, tintR: t.gain0, tintP: t.lit0, outT: t.gainS, outW: t.litS }, t.gainS);
    g.run(enc, 'clip', 'main', { ...room, alpha: I.alpha!, pic: t.histA, tintR, tintP: this.sides[1].lev[0].out, gainS: t.gainS, litS: t.litS, outG: t.gain, outL: t.clean }, t.gain);
  }
  destroy() { for (const s of this.sides) for (const l of s.lev) for (const x of Object.values(l)) x.destroy(); this.worker?.terminate(); for (const x of Object.values(this.t)) x.destroy(); this.roomOut?.destroy(); }
  reset() { this.fresh = this.jump = true; }
  /** Exposure right now: white balance r, g, b and log2 of the exposure. For tests and read-outs. */
  get exposure() { return this.t.expoA; }
  private grain(tiles: Uint8Array[]) { ['tileD', 'tileB'].forEach((n, i) => this.g.device.queue.writeTexture({ texture: this.t[n] }, tiles[i] as any, { bytesPerRow: T * 8 }, [T, T])); }
  private adopt(l: Learned) { this.profile = l.profile; this.sessions = l.sessions; this.grain(l.tiles); this.next(); }
  private next() { this.taken = 0; this.set++; this.move(); this.settle = this.sessions < 6 ? 3 : 300; }
  move() { const v = this.strips, n = Math.floor((this.w + v) / (2 * v)); for (let i = 0; i < COLS * ROWS; i++) { const x = v ? Math.floor(this.r() * n) * 2 * v + this.r() * (v - S) : this.r() * (this.w - S); this.corners[i * 2] = Math.floor(Math.max(0, Math.min(x, this.w - S))); this.corners[i * 2 + 1] = Math.floor(this.r() * Math.max(1, this.h - S)); } }
  begin<X extends { color: GPUTexture; roomColor: GPUTexture; alpha?: GPUTexture; clean?: GPUTexture; id?: number }>(enc: GPUCommandEncoder, I: X): X {
    const { g, t, smp, u: C } = this; const isNew = I.id === undefined || I.id !== this.lastId; this.lastId = I.id;
    for (const f of this.pend.splice(0)) f(); // sheets copied by commands that are submitted by now
    if (isNew) { this.frame++; if (this.frame) [t.histA, t.histB] = [t.histB, t.histA]; }
    const now = performance.now(), dt = this.s.dt || Math.min(0.1, (now - this.last) / 1000); this.last = now;
    if (this.fresh && !this.sessions && isNew) { const px = PIXELS.get(I.color), l = px && firstLook(px); if (l) { this.profile = l.profile; this.grain(l.tiles); } }
    const c = this.s.curve, P = this.profile, rho = P.rho, n = rho < 0.05 ? 1 : 8, U = new Float32Array(this.u.size / 4);
    U.set([c.contrast, c.knee, c.white, 0.03, this.s.exposure, dt, 0.35, 0.8, this.s.balance, 1.5, this.bloom, this.jump ? 1 : 0, n, this.s.grain, this.fresh ? 0 : 1, this.frame]);
    // Grain now = a fading mix of the last frames' grain, so it moves like the camera's own.
    let e = 0; for (let i = 0; i < n; i++) e += rho ** (2 * i); for (let i = 0; i < n; i++) { const q = rng((this.frame - i) * 7919 + 13); U.set([Math.floor(q() * T), Math.floor(q() * T), rho ** i / Math.sqrt(e), P.clean ?? 1], 16 + i * 4); }
    P.sigma.forEach((s, i) => U.set([...s, i === 16 ? P.white ?? 0 : Math.min(1, Math.max(0, (0.5 - i / 16) / 0.3))], 48 + i * 4)); U.set(this.corners, 116); g.device.queue.writeBuffer(C, 0, U);
    if (isNew) { g.run(enc, 'develop', 'main', { smp, C, color: I.color, hist: t.histB, outL: t.scene, outHist: t.histA }, t.scene); this.unclip(enc, I); this.fresh = false; }
    if (this.room !== I.roomColor || isNew) { this.room = I.roomColor; if (this.roomOut?.width !== I.roomColor.width || this.roomOut?.height !== I.roomColor.height) { this.roomOut?.destroy(); this.roomOut = g.tex(I.roomColor.width, I.roomColor.height, 'rgba16float', 'roomLight'); } g.run(enc, 'clip', 'room', { smp, C, P: this.sides[0].u, color: I.roomColor, tintR: this.sides[0].lev[0].out, full: t.full4, gainS: t.gainS, alpha: I.alpha!, outL: this.roomOut! }, this.roomOut!); }
    if (isNew && I.color.width === this.w && I.color.height === this.h && this.w > S && this.h > S) this.look(enc, I.color);
    return { ...I, color: t.scene, clean: t.clean, roomColor: this.roomOut! };
  }
  bloom = 0.08;
  /** For tests: the noise meter looks only at every other strip of this many pixels, so the rest can judge it. 0 = everywhere. */
  strips = 0;
  /** Copies this frame's patches out. Busy for the first seconds, then one set about every ten. */
  private look(enc: GPUCommandEncoder, color: GPUTexture) {
    if (this.settle > 0 && --this.settle > 0) return; let r = this.reads.find(x => !x.busy);
    if (!r) { if (this.reads.length > 3) return; r = { b: this.g.device.createBuffer({ size: S * COLS * 4 * S * ROWS, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), busy: false }; this.reads.push(r); }
    r.busy = true; this.g.run(enc, 'develop', 'patches', { smp: this.smp, C: this.u, color, outP: this.t.sheet }, this.t.sheet); enc.copyTextureToBuffer({ texture: this.t.sheet }, { buffer: r.b, bytesPerRow: S * COLS * 4 }, [S * COLS, S * ROWS]);
    const x = r, set = this.set; this.pend.push(() => { this.waits.push(x.b.mapAsync(GPUMapMode.READ).then(() => {
      const a = new Uint8Array(x.b.getMappedRange().slice(0)); x.b.unmap(); x.busy = false; if (set !== this.set) return;
      if (++this.taken > FRAMES * 4) return this.next(); // the camera sends almost nothing new
      if (this.worker) this.worker.postMessage([set, a], [a.buffer]); else { const l = this.meter.push(set, a); if (l) this.adopt(l); }
    }).catch(() => { x.busy = false; })); if (this.waits.length > 8) this.waits.shift(); });
  }
  /** Waits for the meter to finish with everything seen so far (film, tests). */
  async measured() { for (const f of this.pend.splice(0)) f(); await Promise.all(this.waits.splice(0)); return this.profile; }
  finish(enc: GPUCommandEncoder, b: { F: GPUBuffer; lamp: GPUTexture; mul: GPUTexture; glow: GPUTexture; small: GPUTexture; out: GPUTexture }) {
    const { g, t, smp, u: C } = this; [t.expoA, t.expoB] = [t.expoB, t.expoA];
    g.run(enc, 'develop', 'react', { smp, C, color: t.scene, mul: b.mul, lamp: b.small, old: t.expoB, outE: t.expoA }, t.expoA); this.jump = false;
    g.run(enc, 'camera', 'main', { F: b.F, smp, C, color: t.scene, lamp: b.lamp, mul: b.mul, glow: b.glow, clean: t.histA, gain: t.gain, expo: t.expoA, tileD: t.tileD, tileB: t.tileB, outC: b.out }, b.out);
  }
}
