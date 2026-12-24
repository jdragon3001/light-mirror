// Shapes of the lamps' bodies and the water balloon, turned on a lathe. x and z across, y up.
export type Mesh = { v: number[]; i: number[] };
/** Points [distance from the axis, height] from one end to the other; `dent` moves a point outwards by angle. Outward = to the right of the way from top to bottom. */
function lathe(line: [number, number][], n = 40, dent?: (a: number, r: number, y: number) => number): Mesh {
  const v: number[] = [], i: number[] = [], m = line.length, at = (j: number, k: number) => { const [r, y] = line[j], a = (k / n) * 2 * Math.PI, R = r + (dent ? dent(a, r, y) : 0); return [R * Math.cos(a), y, R * Math.sin(a)]; };
  for (let j = 0; j < m; j++) for (let k = 0; k <= n; k++) { const p = at(j, k), a = at(Math.max(0, j - 1), k), b = at(Math.min(m - 1, j + 1), k), c = at(j, k - 1), d = at(j, k + 1), s = b.map((x, q) => x - a[q]), t = d.map((x, q) => x - c[q]);
    let N = [t[1] * s[2] - t[2] * s[1], t[2] * s[0] - t[0] * s[2], t[0] * s[1] - t[1] * s[0]]; const l = Math.hypot(...N); if (l < 1e-9) N = [0, Math.sign(a[1] - b[1]) || (j ? -1 : 1), 0]; else N = N.map(x => x / l); v.push(...p, ...N); }
  for (let j = 0; j + 1 < m; j++) for (let k = 0; k < n; k++) { const a = j * (n + 1) + k, b = a + n + 1; i.push(a, b, a + 1, a + 1, b, b + 1); } return { v, i };
}
/** Corners as turned or pressed metal has them: rounded by up to `r` metres, never more than half the way to the next one. */
const turned = (p: [number, number][], r: number) => p.flatMap((q, i) => { if (!i || i === p.length - 1) return [q]; const go = (o: [number, number]): [number, number] => { const k = Math.min(0.48, r / (Math.hypot(o[0] - q[0], o[1] - q[1]) || 1)); return [q[0] + (o[0] - q[0]) * k, q[1] + (o[1] - q[1]) * k]; };
  const a = go(p[i - 1]), b = go(p[i + 1]); return [0, 0.25, 0.5, 0.75, 1].map(t => [0, 1].map(k => (1 - t) ** 2 * a[k] + 2 * t * (1 - t) * q[k] + t * t * b[k]) as [number, number]); });
const S = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** The glass of a 60 mm bulb, 1 = its radius: a ball that runs into a neck of 27 mm. */
const pear = () => { const p: [number, number][] = []; for (let i = 0; i <= 44; i++) { const y = 1.95 - (2.95 * i) / 44, ball = Math.sqrt(Math.max(0, 1 - y * y)), neck = 0.45 + 0.448 * (1 - S(0.3, 1.75, y)); p.push([y > 0.44 ? neck : ball, y]); } p.push([0, -1]); return lathe(p); };
/** Lampholder and the bulb's screw cap, metres, y = 0 at its lower rim. Cord grip on top. */
const holder = () => lathe(turned([[0, 0.052], [0.0042, 0.052], [0.0048, 0.041], [0.009, 0.039], [0.0165, 0.034], [0.0195, 0.027], [0.0195, 0.0105], [0.0212, 0.0095], [0.0212, 0.0035], [0.0198, 0.0025], [0.0198, 0], [0.0142, 0.0004], [0.0139, -0.0035], [0.0134, -0.0065], [0, -0.0065]], 0.004), 96);
/** Wax, 1 = its radius, y = 0 at the rim: a melted hollow, an uneven rim, two runs of wax. */
const wax = () => { const run = (a: number, y: number, at: number, len: number, w: number, h: number) => { let d = Math.abs(a - at) % (2 * Math.PI); d = Math.min(d, 2 * Math.PI - d); const k = -y; return h * Math.exp(-((d / w) ** 2)) * S(0.02, 0.3, k) * (1 - S(len - 0.35, len, k)) * (1 + 0.55 * Math.exp(-(((k - len + 0.5) / 0.35) ** 2))); };
  const p: [number, number][] = [[0, -0.42], [0.35, -0.4], [0.62, -0.32], [0.8, -0.14], [0.88, -0.02], [0.94, 0], [0.985, -0.05], [1, -0.16]]; for (let y = -0.35; y > -5; y -= 0.22) p.push([1 + 0.006 * -y, y]); p.push([1.04, -7], [1.06, -10], [1.07, -13]);
  const m = lathe(p, 48, (a, r, y) => (r > 0.86 ? run(a, y, 1.1, 2.7, 0.3, 0.17) + run(a, y, 2.5, 1.3, 0.24, 0.12) + run(a, y, 5.2, 3.6, 0.2, 0.12) + 0.012 * Math.sin(2 * a + 1.3 * y) : 0)); for (let j = 0; j < m.v.length; j += 6) { const x = m.v[j], z = m.v[j + 2], r = Math.hypot(x, z); if (m.v[j + 1] > -0.4 && r > 0.6) { const a = Math.atan2(z, x); m.v[j + 1] += S(0.6, 0.95, r) * (0.09 * Math.sin(a + 0.4) + 0.05 * Math.sin(2 * a + 2)); } } return m; };
/** A turned candlestick, metres, y = 0 where the wax comes out of the cup. It stands on the desk or the floor, out of the picture. */
const stick = () => lathe(turned([[0.0118, -0.004], [0.0124, 0.0006], [0.0145, 0.0004], [0.0142, -0.012], [0.0128, -0.0195], [0.02, -0.0215], [0.0325, -0.0178], [0.0345, -0.0183], [0.034, -0.0205], [0.021, -0.0245], [0.009, -0.0275], [0.0065, -0.034], [0.0105, -0.04], [0.0118, -0.045], [0.0105, -0.05], [0.0058, -0.056], [0.0052, -0.075], [0.0068, -0.15], [0.0095, -0.158], [0.0095, -0.164], [0.0062, -0.17], [0.0075, -0.6], [0.0085, -1.3], [0.06, -1.33], [0.075, -1.35]], 0.004), 96);
const sheet = (): Mesh => ({ v: [-1, -1, 0, 0, 0, 1, 1, -1, 0, 0, 0, 1, 1, 1, 0, 0, 0, 1, -1, 1, 0, 0, 0, 1], i: [0, 1, 2, 0, 2, 3] });
/** A water balloon, 1 = its radius: a little longer towards the knot, with the lip of the mouth above it. */
const balloon = () => { const p: [number, number][] = [[0, 1.27], [0.07, 1.3], [0.13, 1.36], [0.14, 1.35], [0.09, 1.27], [0.055, 1.2], [0.055, 1.18], [0.09, 1.16], [0.095, 1.13], [0.08, 1.1], [0.055, 1.085]]; for (let i = 3; i <= 40; i++) { const a = (i / 40) * Math.PI, y = Math.cos(a); p.push([Math.max(i === 40 ? 0 : 0.055, Math.sin(a)), y > 0 ? 1.075 * y : y]); } return lathe(p); };
/** In drawing order: solid things first, then what one sees through. */
export const LAMP_MESHES = { balloon, holder, wax, stick, pear, sheet };
export type LampShape = keyof typeof LAMP_MESHES;
