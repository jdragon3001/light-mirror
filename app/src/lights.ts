// Every lamp he can pick. Each is a small recipe: time and the place he holds it -> up to four sphere lights.
import type { Lamp, V3 } from './types.ts'; import type { Prop } from '../../engine/engine.ts';
export function kelvin(k: number): V3 { const t = k / 100; const r = t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332, g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.1 * (t - 60) ** -0.0755, b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5 * Math.log(t - 10) - 305;
  const l = [r, g, b].map(c => (Math.min(255, Math.max(0, c)) / 255) ** 2.2); const y = 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; return l.map(c => (c / y) ** 0.72) as V3; } // a camera half adapts to a warm lamp, so the colour is held back
const noise = (t: number, s: number) => { const i = Math.floor(t), f = t - i, h = (n: number) => { const x = Math.sin(n * 127.1 + s * 311.7) * 43758.5453; return x - Math.floor(x); }; const u = f * f * (3 - 2 * f); return h(i) * (1 - u) + h(i + 1) * u; };
const flicker = (t: number, s = 0) => 0.72 + 0.2 * noise(t * 2.3, s) + 0.16 * noise(t * 7.1, s + 5) + 0.08 * noise(t * 19, s + 9) - 0.25 * Math.max(0, noise(t * 0.9, s + 2) - 0.8) * 5 * noise(t * 13, s);
const lamp = (p: V3, radius: number, c: V3, i: number, shape?: Lamp['shape']): Lamp => ({ pos: p, radius, shape, rgb: [c[0] * i, c[1] * i, c[2] * i] });
export interface Look { id: string; name: string; dot: string; room: number; power: number; color?: V3; make(at: V3, t: number, power: number, color: V3, head: V3): Lamp[]; /** What holds the light: cord, cap, wax. */ body?(lamps: Lamp[], t: number): Prop[] }
const rod = (pos: V3, r: number, half: number, color: V3, rough = 0.5, kind = 0): Prop => ({ shape: 'rod', pos, radius: r, basis: [r, 0, 0, 0, half, 0, 0, 0, r], color, kind, rough, blocks: 0 });
/** Turned by `yaw` about its own axis, then leaning by lx, lz (small angles); r across, h along. */
const stand = (r: number, h: number, yaw = 0, lx = 0, lz = 0) => { const c = Math.cos(yaw), s = Math.sin(yaw); return [r * c, h * lx, r * s, -r * (c * lx - s * lz), h, -r * (s * lx + c * lz), -r * s, h * lz, r * c]; };
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]; const times = (c: V3, k: number) => c.map(v => v * k) as V3;
/** No two lamps are the same: each time one is picked up, this number says which bulb, which candle. 0 to 1. */
let which = 0.3; export const vary = (x: number) => { which = x - Math.floor(x); }; const pick = (k: number) => { const x = Math.sin(which * 917.3 + k * 78.233) * 43758.5453; return x - Math.floor(x); }; const among = <T,>(k: number, a: T[]) => a[Math.floor(pick(k) * a.length)];
/** How brightly an even disc of this size would shine. */
const disc = (l: Lamp) => times(l.rgb as V3, 1 / (Math.PI * l.radius ** 2));
const globe = (l: Lamp, t: number, k = 0): Prop => ({ shape: 'ball', pos: l.pos, radius: l.radius, color: disc(l), kind: 4, rough: 0.2, blocks: 0, extra: t, variant: 0.05 + 0.9 * ((which + k * 0.37) % 1) });
/** A bulb on its cord. Clear glass with glowing threads, or frosted glass. The holder is brass, white or steel: a black one took on the tone of a dark cupboard behind it and looked like clear glass. */
function bulb([l]: Lamp[]): Prop[] {
  const r = l.radius, lx = 0.09 * (pick(1) - 0.5), lz = 0.09 * (pick(2) - 0.5), up: V3 = [lx, 1, lz], top = add(l.pos, up, r * 1.84), yaw = pick(3) * 6.28, L = disc(l), out: Prop[] = [];
  const [body, rough, metal]: [V3, number, number] = among(4, [[[0.7, 0.5, 0.26], 0.35, 1], [[0.62, 0.6, 0.55], 0.35, 0], [[0.7, 0.5, 0.26], 0.35, 1], [[0.6, 0.6, 0.62], 0.3, 1]]), cord: V3 = among(5, [[0.02, 0.019, 0.018], [0.02, 0.019, 0.018], [0.5, 0.48, 0.44], [0.17, 0.12, 0.075]]), clear = pick(6) < 0.6;
  if (clear) { const n = among(7, [4, 6]), len = r * 0.62, R = r * 0.27, slant = 0.13; // threads between a glass post and the bottom of the bulb
    for (let i = 0; i < n; i++) { const a = yaw + (i / n) * 2 * Math.PI, s = i % 2 ? slant : -slant, w = 0.00085, c: V3 = [R * Math.cos(a), r * 0.12, R * Math.sin(a)]; out.push({ ...rod(add(l.pos, c), w, len, times(l.rgb as V3, 1 / (n * 4 * w * len) / 0.785), 0.5, 3), basis: stand(w, len, 0, lx - Math.sin(a) * s, lz + Math.cos(a) * s) }); }
    out.push({ ...rod(add(l.pos, up, r * 1.28), 0.0022, r * 0.5, [0.35, 0.34, 0.32], 0.2), basis: stand(0.0022, r * 0.5, 0, lx, lz) }); }
  out.push({ shape: 'holder', pos: top, radius: 0.015, basis: stand(1, 1, yaw, lx, lz), color: body, kind: metal, rough, blocks: 0, extra: 0.05 });
  out.push({ ...rod(add(add(top, up, 0.05), [0, 1.5, 0]), 0.003, 1.5, cord, 0.8), extra: 0.94 }); // its own holder keeps the light off the cord
  out.push({ shape: 'pear', pos: l.pos, radius: r, basis: stand(r, r, yaw, lx, lz), color: clear ? times(l.rgb as V3, 0.9) : L, kind: clear ? 5 : 4, rough: 0.1, blocks: 0, variant: clear ? pick(9) : 1 });
  return out;
}
/** The flame moves, the candle does not. */
const sway = (t: number): V3 => [0.004 * (noise(t * 3, 3) - 0.5), 0.006 * (flicker(t) - 0.9), 0.004 * (noise(t * 3.3, 4) - 0.5)];
function candle([l]: Lamp[], t: number): Prop[] {
  const foot = add(l.pos, sway(t), -1), H = 0.033 + 0.008 * pick(1) + 0.012 * (flicker(t) - 0.9), r = 0.0098 + 0.0022 * pick(2), long = 0.07 + 0.07 * pick(3), rim = foot[1] - 0.0165, base = rim + 0.0035, c = l.rgb as V3, y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const metal: Prop = among(4, [{ color: [0.72, 0.5, 0.24], kind: 1, rough: 0.32 }, { color: [0.03, 0.03, 0.032], kind: 0, rough: 0.45 }, { color: [0.6, 0.58, 0.54], kind: 0, rough: 0.2 }] as any), stem = long / 13, bend = 0.25 * (pick(5) - 0.5);
  return [{ ...rod([foot[0], rim + 0.001, foot[2]], 0.0006, 0.0055, [0.02, 0.014, 0.01], 0.9), basis: stand(0.0006, 0.0055, 0, bend, 0.1) },
    { shape: 'wax', pos: [foot[0], rim, foot[2]], radius: r, basis: stand(r, stem, pick(6) * 6.28, 0.02 * (pick(7) - 0.5), 0), color: among(8, [[0.86, 0.82, 0.72], [0.88, 0.86, 0.8], [0.8, 0.66, 0.4]]), kind: 0, rough: 0.4, blocks: 0, variant: 2, extra: 0.85 },
    { ...metal, shape: 'stick', pos: [foot[0], rim - long * 0.9, foot[2]], radius: 0.012, basis: stand(1, 1), blocks: 0, extra: 0.93 },
    { shape: 'sheet', pos: [l.pos[0] + 0.004 * bend, base + 0.5 * H, l.pos[2]], radius: 0.008, basis: [0.4 * H, 0, 0, 0, 0.6 * H, 0, 0, 0, 1], color: times(c.map(v => 0.86 * v + 0.14 * y) as V3, 1 / (0.2 * H * H)), kind: 6, rough: 0, blocks: 0, extra: t % 1000, variant: pick(9) }];
}
/** A length of gas-filled tube with black rubber ends, hanging on its two leads. */
function neon(l: Lamp[]): Prop[] {
  const a = l[0].pos, b = l[Math.min(3, l.length - 1)].pos, mid = add(a, add(b, a, -1), 0.5), half = 0.11, r = 0.0065, I = l.slice(0, 4).reduce((s, x) => add(s, x.rgb as V3), [0, 0, 0] as V3), dark: V3 = [0.02, 0.02, 0.022];
  return [{ ...rod(mid, r, half, times(I, 1 / (4 * r * half) / 0.8), 0.1, 7) }, ...[-1, 1].map(k => rod([mid[0], mid[1] + k * (half + 0.008), mid[2]], 0.0085, 0.014, dark, 0.45)),
    { ...rod([mid[0], mid[1] + half + 1.52, mid[2]], 0.0018, 1.5, dark, 0.6), extra: 0.9 }, { ...rod([mid[0] + 0.0135, mid[1] + 1.4, mid[2] - 0.006], 0.0016, 1.515, dark, 0.6), extra: 0.3 }];
}
/** A lamp on a stand: round frosted head, black housing under it, pole down out of the picture. */
const posted = (l: Lamp, variant = 2): Prop[] => { const r = l.radius, k = r / 0.02, p = l.pos, dark: V3 = [0.025, 0.025, 0.027]; return [{ ...globe(l, 0), variant }, { shape: 'holder', pos: [p[0], p[1] - r * 0.9, p[2]], radius: r * 0.8, basis: [0.8 * k, 0, 0, 0, -0.8 * k, 0, 0, 0, -0.8 * k], color: dark, kind: 0, rough: 0.5, blocks: 0, extra: 0.3 }, { ...rod([p[0], p[1] - r * 2.8 - 1.4, p[2]], 0.009, 1.4, dark, 0.4), extra: 0.9 }]; };
/** The orb: one LED filament wound into a ball like yarn, turning slowly. Every turn is a round hoop, each tilted a little further than the last. */
function wound([l]: Lamp[], t: number): Prop[] {
  const M = 320, T = 11, R = l.radius, w = 0.0005, out: Prop[] = [], P: V3[] = [];
  for (let i = 0; i < M; i++) { const u = i / M, s = u * T * 2 * Math.PI, a = u * 2 * Math.PI, tilt = 1.15 + 0.75 * Math.sin(a * 2), r = R * (0.95 + 0.05 * Math.sin(a * 7)), yaw = a + t * 0.35, x = Math.cos(s), y = Math.sin(s) * Math.sin(tilt), z = Math.sin(s) * Math.cos(tilt); P.push([r * (x * Math.cos(yaw) + z * Math.sin(yaw)), r * y, r * (z * Math.cos(yaw) - x * Math.sin(yaw))]); }
  const glow = times(l.rgb as V3, 0);
  let long = 0; const seg = P.map((a, i) => { const b = P[(i + 1) % M], d = add(b, a, -1), h = Math.hypot(...d) / 2; long += h; return { a, d, h }; });
  glow.forEach((_, i) => (glow[i] = (l.rgb[i] as number) / (4 * w * long) / 0.785 * 0.045)); // drawn far dimmer than it shines, as an eye sees it: at its true brightness the camera melts the winding into a white disc
  for (const { a, d, h } of seg) { const y = times(d, 0.5 / h), q: V3 = Math.abs(y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], X = [q[1] * y[2] - q[2] * y[1], q[2] * y[0] - q[0] * y[2], q[0] * y[1] - q[1] * y[0]], n = Math.hypot(...X), x = X.map(v => v / n), z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]], H = h * 1.04;
    out.push({ ...rod(add(add(l.pos, a), d, 0.5), w, H, glow, 0.5, 3), basis: [x[0] * w, y[0] * H, z[0] * w, x[1] * w, y[1] * H, z[1] * w, x[2] * w, y[2] * H, z[2] * w] }); }
  return out;
}
export const LOOKS: Look[] = [
  { id: 'orb', name: 'Orb', dot: '#ffb765', room: 0.4, power: 0.42, color: kelvin(2900), make: (at, _t, p, c) => [lamp(at, 0.045, c, p, 'none')], body: wound },
  { id: 'bulb', name: 'Bulb', dot: 'radial-gradient(circle at 50% 60%,#fff3d6 45%,#6b5230 50%)', room: 0.45, power: 0.34, color: kelvin(2700), make: (at, t, p, c) => { const s = 0.006 * Math.sin(t * 1.9); return [lamp([at[0] + s, at[1], at[2] + 0.004 * Math.sin(t * 1.5 + 1)], 0.03, c, p, 'none')]; }, body: bulb },
  { id: 'candle', name: 'Candle', dot: '#ff8a2b', room: 0.35, power: 0.16, color: [2, 0.7, 0.22], /* 1900 K, with the blue that ten photographs of candlelight show: a twentieth to a quarter of the red, never none. Without it a wall near the flame clips to lemon yellow */ make: (at, t, p, c) => [lamp(add(at, sway(t)), 0.011, c, p * flicker(t), 'none')], body: candle },
  { id: 'pair', name: 'Two orbs', dot: 'linear-gradient(90deg,#ff7a3c 50%,#4aa3ff 50%)', room: 0.4, power: 0.24, make: (at, _t, p, _c, h) => [lamp(at, 0.03, kelvin(2400), p, 'none'), lamp([2 * h[0] - at[0], at[1] * 0.6 + h[1] * 0.4, 2 * h[2] - at[2] + 0.12], 0.03, [0.25, 0.75, 2.6], p * 0.9, 'none')], body: (l, t) => l.slice(0, 2).map((x, i) => globe(x, t, i)) },
  { id: 'neon', name: 'Neon tube', dot: 'linear-gradient(90deg,#ff3fa4,#ff86cb)', room: 0.35, power: 0.26, color: [2.6, 0.28, 1.5], make: (at, t, p, c) => { const buzz = noise(t * 0.7, 8) > 0.94 ? 0.4 + 0.6 * noise(t * 40, 1) : 1; return [-1.5, -0.5, 0.5, 1.5].map(k => lamp([at[0], at[1] + k * 0.055, at[2]], 0.017, c, (p / 4) * buzz, 'none')); }, body: neon },
  { id: 'police', name: 'Police', dot: 'linear-gradient(90deg,#ff2020 50%,#2350ff 50%)', room: 0.25, power: 0.55, make: (_at, t, p, _c, h) => { const a = (t * 1.6) % 1, on = (x: number) => (a >= x && a < x + 0.4 && Math.floor(a * 20) % 2 === 0 ? 1 : 0.004); return [lamp([h[0] - 0.75, h[1] + 0.25, h[2] + 0.25], 0.06, [3.6, 0.08, 0.05], p * on(0), 'none'), lamp([h[0] + 0.75, h[1] + 0.25, h[2] + 0.25], 0.06, [0.1, 0.3, 5], p * on(0.5), 'none')]; }, body: l => l.slice(0, 2).flatMap(l => posted(l, 3)) },
  { id: 'storm', name: 'Lightning', dot: '#cfe0ff', room: 0.18, power: 14, make: (_at, t, p, _c, h) => { const k = Math.floor(t / 4.2), s = t - k * 4.2 - 1.5 * noise(k * 7, 1); const f = s < 0 || s > 0.8 ? 0 : Math.exp(-s * 9) + 0.8 * Math.exp(-Math.abs(s - 0.16) * 40) + 0.5 * Math.exp(-Math.abs(s - 0.33) * 30); return [lamp([h[0] + (noise(k, 2) > 0.5 ? 1.6 : -1.6), h[1] + 1.1, h[2] + 0.5], 0.25, [0.8, 1, 1.5], p * f, 'none')]; } },
  { id: 'sunset', name: 'Sunset', dot: 'linear-gradient(#ffb24d,#ff5b2e)', room: 0.45, power: 3.2, make: (_at, t, p, _c, h) => [lamp([h[0] - 1.35, h[1] + 0.12 + 0.02 * Math.sin(t * 0.05), h[2] + 0.55], 0.09, kelvin(2150), p, 'none')] },
  { id: 'studio', name: 'Studio', dot: '#ffffff', room: 0.8, power: 0.75, make: (_at, _t, p, _c, h) => [lamp([h[0] - 0.55, h[1] + 0.35, h[2] + 0.55], 0.24, kelvin(5200), p, 'none'), lamp([h[0] + 0.5, h[1] + 0.35, h[2] - 0.45], 0.08, kelvin(6500), p * 0.5, 'none')], body: l => posted(l[1]) },
];
