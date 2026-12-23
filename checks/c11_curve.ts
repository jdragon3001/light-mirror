// The curve both ways, and how far our default lands from real cameras (DoRF) when light is added. tsx checks/c11_curve.ts
import { execFileSync } from 'node:child_process'; import { decode, encode, DEFAULT_CURVE } from '../engine/camera.ts';
let bad = 0; for (let i = 0; i < 256; i++) bad = Math.max(bad, Math.abs(encode(decode(i / 255)) * 255 - i)); console.log(`there and back: worst ${bad.toExponential(1)} of 255`); let fail = bad > 0.01 ? 1 : 0;
const txt = execFileSync('unzip', ['-p', 'data/camera/curves/dorfCurves.zip', 'dorfCurves.txt'], { maxBuffer: 1 << 28 }).toString('latin1').split(/\r?\n/).map(l => l.trim()); 
const inv = (I: number[], B: number[], b: number) => { let i = 1; while (i < B.length - 1 && B[i] < b) i++; return I[i - 1] + ((I[i] - I[i - 1]) * (b - B[i - 1])) / Math.max(1e-9, B[i] - B[i - 1]); }, fwd = (I: number[], B: number[], x: number) => inv(B, I, Math.min(1, x));
// What matters here: light added in the engine must land where the real camera would have put it.
const miss = (I: number[], B: number[], c = DEFAULT_CURVE) => { let e = 0, n = 0; for (let v = 0.1; v < 0.6; v += 0.05) for (const k of [1.5, 2.5]) { const t = fwd(I, B, inv(I, B, v) * k); if (t > 0.95) continue; e += (encode(decode(v, c) * k, c) - t) ** 2; n++; } return n ? Math.sqrt(e / n) * 255 : NaN; };
const a: number[] = [], r: number[] = []; const srgb = { contrast: 1, knee: 0.95, white: 1.0501 };
for (let i = 0; i + 5 < txt.length; i += 6) { if (!/^(dscs|optura|Sony|FP2900)/.test(txt[i])) continue; const I = txt[i + 3].split(/\s+/).map(Number), B = txt[i + 5].split(/\s+/).map(Number); const m = miss(I, B); if (m >= 0) { a.push(m); r.push(miss(I, B, srgb)); } }
const med = (x: number[]) => [...x].sort((p, q) => p - q)[x.length >> 1].toFixed(1); console.log(`${a.length} real digital cameras, brightness error after adding light: plain sRGB ${med(r)}, our default ${med(a)} of 255`);
if (+med(a) >= +med(r)) fail++; console.log(fail ? 'FAIL' : 'PASS'); process.exit(fail);
