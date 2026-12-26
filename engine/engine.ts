/// <reference types="@webgpu/types" />
import { Gpu, type Sources } from './gpu.ts';
import { Camera } from './camera.ts';
import { LAMP_MESHES, type LampShape } from './lampmesh.ts';

export interface Lamp { pos: [number, number, number]; radius: number; rgb: [number, number, number]; on?: boolean; /** how it looks; the light it gives is a sphere's */ shape?: 'globe' | 'none' /* its body is among the props */ }
export interface Settings {
  geoScale: number; rays: number; steps: number; atrous: number; roomDim: number; roomFill: number; bounce: number;
  detail: number; ambient: number; /* what a white sheet reads in the picture, linear; 0 = guess */ temporal: number; steady: number; /* share of the last frame's old-light and skin-tone fit that is kept, so a clip does not flicker with it */ bloom: number; sssSamples: number; debug: number;
}
export const FILM: Settings = { geoScale: 1, rays: 48, steps: 160, atrous: 1, roomDim: 1, roomFill: 0.032, bounce: 1, detail: 0.05, ambient: 0, temporal: 0, steady: 0.9, bloom: 0.08, sssSamples: 64, debug: 0 };
export const LIVE: Settings = { ...FILM, geoScale: 0.5, rays: 4, steps: 40, atrous: 3, temporal: 0.75, sssSamples: 20 };

/** Face pose in camera space: eye centres, viewing direction, face axes. */
export interface Face { irises?: ([number, number, number] | null)[]; gaze: number[]; origin: number[]; ipd: number; x: number[]; y: number[] }
/** Everything known about one frame. Textures may have any size; all colour is linear light. */
export interface Inputs {
  color: GPUTexture;    // rgba16float, linear light, full resolution
  depth: GPUTexture;    // r32float or r16float metres
  normal: GPUTexture;   // rgba16float camera space
  alpha: GPUTexture;    // r8unorm/r16float person matte
  parts0: GPUTexture;   // rgba8unorm skin, hair, eye, lips
  parts1: GPUTexture;   // rgba8unorm cloth, glasses, mouth, hand
  roomColor: GPUTexture; // linear light, empty room
  roomGeo: GPUTexture;  // rgba16float normal xyz, depth
  id?: number;          // camera frame number: same id = same camera frame drawn again, so grain and noise history hold still
  live?: any;           // instant.ts: the face points and outline of this same picture, for mirror.ts
  clean?: GPUTexture;   // filled in by the camera model: the picture's light without its noise
}

/** A virtual thing in the room. kind: 0 plain, 1 metal, 2 glass or water, 3 glowing, 4 frosted glass with a light in it, 5 clear lamp glass, 6 flame, 7 glowing tube. blocks: share of lamp light it stops.
 *  extra: for things that glow, seconds; for the rest, share of the lamps' light that never reaches them. */
export interface Prop { shape?: 'ball' | 'shard' | 'rod' | LampShape; extra?: number; pos: [number, number, number]; radius: number; basis?: number[]; color: [number, number, number]; kind: number; rough: number; blocks: number; variant?: number }
function sphereMesh(n = 48) { const v: number[] = [], i: number[] = []; for (let y = 0; y <= n / 2; y++) for (let x = 0; x <= n; x++) { const a = (x / n) * 2 * Math.PI, b = (y / (n / 2)) * Math.PI; const p = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)]; v.push(...p, ...p); }
  for (let y = 0; y < n / 2; y++) for (let x = 0; x < n; x++) { const a = y * (n + 1) + x, b = a + n + 1; i.push(a, b, a + 1, a + 1, b, b + 1); } return { v, i }; }
/** A closed rod, one unit in radius, from y = -1 to 1, with a slightly rounded rim. */
function rodMesh(n = 28) { const ring = [[0, -1, 0, -1], [0.88, -1, 0, -1], [1, -0.94, 1, 0], [1, 0.94, 1, 0], [0.88, 1, 0, 1], [0, 1, 0, 1]], v: number[] = [], i: number[] = []; for (const [r, y, nr, ny] of ring) for (let k = 0; k <= n; k++) { const a = (k / n) * 2 * Math.PI; v.push(r * Math.cos(a), y, r * Math.sin(a), nr * Math.cos(a), ny, nr * Math.sin(a)); }
  for (let j = 0; j + 1 < ring.length; j++) for (let k = 0; k < n; k++) { const a = j * (n + 1) + k, b = a + n + 1; i.push(a, b, a + 1, a + 1, b, b + 1); } return { v, i }; }
/** A thin splinter of curved glass: one triangle with a little thickness, flat faces. */
function shardMesh() { const P = [[-0.9, -0.5, 0.1], [0.8, -0.65, -0.1], [0.15, 0.95, 0.05]], t = 0.12; const v: number[] = [], i: number[] = []; const tri = (a: number[], b: number[], c: number[]) => { const u = b.map((x, k) => x - a[k]), w = c.map((x, k) => x - a[k]); const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n); for (const p of [a, b, c]) { i.push(v.length / 6); v.push(...p, ...n.map(x => x / l)); } };
  const f = P.map(p => [p[0], p[1], p[2] + t]), b = P.map(p => [p[0], p[1], p[2] - t]); tri(f[0], f[1], f[2]); tri(b[0], b[2], b[1]); for (let k = 0; k < 3; k++) { const m = (k + 1) % 3; tri(f[k], b[k], b[m]); tri(f[k], b[m], f[m]); } return { v, i }; }

export class LightEngine {
  readonly g: Gpu; /** Tone curve, noise meter, grain, exposure (camera.ts). Film: set camera.s.dt to seconds per frame. */ readonly camera?: Camera; private smp: GPUSampler; private uF: GPUBuffer; private uSteps: GPUBuffer[]; private uSss: GPUBuffer; private uBloom: GPUBuffer; private uTemporal: GPUBuffer; private uProps: GPUBuffer; private bInst: GPUBuffer; private meshes: { vb: GPUBuffer; ib: GPUBuffer; count: number }[] = [];
  private t: Record<string, GPUTexture> = {}; private pyr: { geo: GPUTexture; w: GPUTexture; out: GPUTexture; ow: GPUTexture }[] = [];
  private col: { c: GPUTexture; w: GPUTexture; out: GPUTexture; ow: GPUTexture }[] = []; private colR: { c: GPUTexture; w: GPUTexture; out: GPUTexture; ow: GPUTexture }[] = []; private blD: GPUTexture[] = []; private blU: GPUTexture[] = []; private frame = 0; private fullPrep: boolean; private histValid = false; private uWas: GPUBuffer; private was?: Face;
  constructor(readonly device: GPUDevice, src: Sources, readonly w: number, readonly h: number, public s: Settings) {
    const g = (this.g = new Gpu(device, src)); this.fullPrep = src.prep.includes('fn solve'); if (src.camera.includes('fn grain')) this.camera = new Camera(g, w, h);
    this.smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.uF = g.uniform(80 + 32 * 8 + 16 * 6, 'Frame');
    this.uSteps = [1, 2, 4, 8, 16].map(x => this.fill([x, 0, 0, 0]));
    this.uWas = g.uniform(48, 'Was'); this.uTemporal = this.fill([0, 0, s.temporal, 0]);
    this.uSss = this.fill([s.sssSamples, 1, 0, 0]);
    this.uBloom = this.fill([0.72, 0, 0, 0]);
    this.uProps = g.uniform(16 + 64 * 16, 'Props');
    this.bInst = device.createBuffer({ size: 80 * 640, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    for (const m of [sphereMesh(), shardMesh(), rodMesh(), ...Object.values(LAMP_MESHES).map(f => f())]) this.meshes.push(this.mesh(m));
    const G = (n: string, k = 1, f: GPUTextureFormat = 'rgba16float') => (this.t[n] = g.tex(w * s.geoScale * k, h * s.geoScale * k, f, n));
    const Full = (n: string, f: GPUTextureFormat = 'rgba16float') => (this.t[n] = g.tex(w, h, f, n));
    for (const n of ['visP', 'visR', 'tmpA', 'tmpB', 'histP', 'histR', 'dirP', 'dirR', 'irrP', 'geoR', 'geoB', 'geoS', 'geoH']) G(n);
    for (const n of ['bncP', 'bncR']) G(n, 0.25);
    G('thick', 0.5, 'r32float'); G('thru', 0.5); G('glow', 0.5);
    for (const n of ['albP', 'albR', 'detN', 'strand', 'lamp', 'mul', 'out16']) Full(n);
    this.t.out = g.tex(w, h, 'rgba8unorm', 'out');
    this.t.roomSoft = g.tex(16, 9); for (const n of ['patC', 'patN']) this.t[n] = g.tex(64, 36, 'rgba16float', n); for (const n of ['fit', 'fitOld']) this.t[n] = g.tex(16, 1, 'rgba16float', n); Full('base'); for (const n of ['wideA', 'wideB', 'guide']) this.t[n] = g.tex(w / 2, h / 2, 'rgba32float', n); for (const n of ['lev0', 'levC', 'lev']) this.t[n] = g.tex(128, 72, 'rgba16float', n); this.t.hueT = g.tex(w / 2, h / 2, 'rgba16float', 'hueT');
    for (const n of ['specs', 'specsOld']) this.t[n] = g.tex(17, 2, 'rgba16float', n); Full('own'); Full('rim'); Full('matte', 'r32float');
    let cw = w * s.geoScale * 0.5, ch = h * s.geoScale * 0.5;
    for (let i = 0; i < 8 && Math.min(cw, ch) >= 2; i++, cw = Math.floor(cw / 2), ch = Math.floor(ch / 2)) for (const c of [this.col, this.colR]) c.push({ c: g.tex(cw, ch), w: g.tex(i ? 1 : cw, i ? 1 : ch), out: g.tex(cw, ch), ow: g.tex(cw, ch, 'r32float') });
    this.t.props = g.tex(w, h, 'rgba16float', 'props', GPUTextureUsage.RENDER_ATTACHMENT);
    const vw = s.geoScale >= 1 ? 48 : 32, vh = 2 * Math.round((vw * h) / w);
    for (const n of ['vPos', 'vRad', 'vNor']) this.t[n] = g.tex(vw, vh, 'rgba16float', n);
    let pw = w * s.geoScale, ph = h * s.geoScale;
    for (let i = 0; i < 9 && Math.min(pw, ph) >= 2; i++, pw = Math.floor(pw / 2), ph = Math.floor(ph / 2))
      this.pyr.push({ geo: g.tex(pw, ph), w: g.tex(pw, ph, 'r32float'), out: g.tex(pw, ph), ow: g.tex(pw, ph, 'r32float') });
    let bw = w / 2, bh = h / 2;
    for (let i = 0; i < 7 && Math.min(bw, bh) >= 4; i++, bw /= 2, bh /= 2) { this.blD.push(g.tex(bw, bh)); this.blU.push(g.tex(bw, bh)); }
  }
  /** The lamps' bodies and the balls, drawn on their own; mirror.ts uses it without the rest of this engine. */
  static propDrawer(device: GPUDevice, g: Gpu) {
    const inst = device.createBuffer({ size: 80 * 640, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }), mk = (a: Float32Array | Uint32Array, u: number) => { const b = device.createBuffer({ size: a.byteLength, usage: u | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, a as any); return b; };
    const names = ['ball', 'shard', 'rod', ...Object.keys(LAMP_MESHES)], most = (k: string) => (k === 'rod' ? 360 : k === 'ball' || k === 'shard' ? 100 : k === 'balloon' ? 24 : 3), meshes = [sphereMesh(), shardMesh(), rodMesh(), ...Object.values(LAMP_MESHES).map(f => f())].map(m => ({ vb: mk(new Float32Array(m.v), GPUBufferUsage.VERTEX), ib: mk(new Uint32Array(m.i), GPUBufferUsage.INDEX), count: m.i.length }));
    return (enc: GPUCommandEncoder, bind: any, target: GPUTexture, props: Prop[]) => {
      let first = 0; const all: Prop[] = [], runs = names.map((k, i) => { const p = props.filter(p => (p.shape ?? 'ball') === k).slice(0, most(k)), r = { ...meshes[i], first, n: p.length }; first += p.length; all.push(...p); return r; }), iu = new Float32Array(Math.max(1, all.length) * 20);
      all.forEach((p, i) => { const b = p.basis ?? [p.radius, 0, 0, 0, p.radius, 0, 0, 0, p.radius]; iu.set([b[0], b[1], b[2], p.pos[0], b[3], b[4], b[5], p.pos[1], b[6], b[7], b[8], p.pos[2], ...p.color, 1, p.kind, p.rough, p.extra ?? 0, p.variant ?? 0], i * 20); });
      device.queue.writeBuffer(inst, 0, iu); g.draw(enc, 'props', { ...bind, inst }, target, target, runs); };
  }
  declare drawProps: ReturnType<typeof LightEngine.propDrawer>;
  private fill(v: number[]) { const b = this.g.uniform(v.length * 4); this.device.queue.writeBuffer(b, 0, new Float32Array(v)); return b; }
  private mesh(m: { v: number[]; i: number[] }) { const mk = (a: Float32Array | Uint32Array, u: number) => { const b = this.device.createBuffer({ size: a.byteLength, usage: u | GPUBufferUsage.COPY_DST }); this.device.queue.writeBuffer(b, 0, a as any); return b; };
    return { vb: mk(new Float32Array(m.v), GPUBufferUsage.VERTEX), ib: mk(new Uint32Array(m.i), GPUBufferUsage.INDEX), count: m.i.length }; }
  tex(name: string) { return this.t[name]; }
  get output() { return this.t.out; }
  resetHistory() { this.histValid = false; this.camera?.reset(); }

  render(enc: GPUCommandEncoder, I0: Inputs, lamps: Lamp[], fovY: number, face?: Face, props: Prop[] = []) {
    const { g, t, s, smp, uF: F } = this; const on = lamps.slice(0, 4);
    const gw = t.visP.width, gh = t.visP.height, focal = (0.5 * this.h) / Math.tan(fovY / 2);
    const u = new Float32Array(this.uF.size / 4);
    u.set([this.w, this.h, gw, gh, focal, on.length, this.frame++ % 1024, s.roomDim, s.rays, s.steps, s.roomFill, s.bounce, s.detail, s.ambient, s.temporal, s.debug, s.bloom, 0, this.histValid ? s.steady : 0, 0]);
    on.forEach((l, i) => u.set([...l.pos, l.radius, ...l.rgb, l.on === false ? 0 : l.shape === 'none' ? 4 : 1], 20 + i * 8));
    if (face) { face.irises?.forEach((c, i) => c && u.set([...c, 1], 84 + i * 4)); u.set([...face.gaze, 0, ...face.origin, face.ipd, ...face.x, 0, ...face.y, 0], 92); }
    this.device.queue.writeBuffer(this.uF, 0, u);

    // Virtual balls: spheres first, then shards, so each mesh draws one run of instances.
    const balls = props.filter(p => !p.shape || p.shape === 'ball').slice(0, 200), shards = props.filter(p => p.shape === 'shard').slice(0, 200 - balls.length), rods = props.filter(p => p.shape === 'rod').slice(0, 360);
    const bodies = Object.keys(LAMP_MESHES).map(k => props.filter(p => p.shape === k).slice(0, k === 'balloon' ? 24 : 3)), all = [...balls, ...shards, ...rods, ...bodies.flat()];
    const pu = new Float32Array(this.uProps.size / 4), iu = new Float32Array(all.length * 20); const solid = all.filter(p => p.blocks > 0).sort((a, b) => b.radius - a.radius).slice(0, 32);
    pu[0] = solid.length; solid.forEach((p, i) => { pu.set([...p.pos, p.radius], 4 + i * 4); pu.set([...p.color, p.blocks], 132 + i * 4); });
    all.forEach((p, i) => { const b = p.basis ?? [p.radius, 0, 0, 0, p.radius, 0, 0, 0, p.radius]; // 3x3 row-major: rotation x scale x radius
      iu.set([b[0], b[1], b[2], p.pos[0], b[3], b[4], b[5], p.pos[1], b[6], b[7], b[8], p.pos[2], ...p.color, 1, p.kind, p.rough, p.extra ?? 0, p.variant ?? 0], i * 20); });
    this.device.queue.writeBuffer(this.uProps, 0, pu); if (all.length) this.device.queue.writeBuffer(this.bInst, 0, iu);

    if (this.camera) this.camera.bloom = s.bloom; let I = this.camera?.begin(enc, I0) ?? I0; // picture -> light in the room

    // Person geometry, spread past the matte.
    const P = this.pyr;
    g.run(enc, 'fill', 'seed', { F, smp, srcGeo: I.depth, srcAux: I.normal, srcAlpha: I.alpha, outGeo: P[0].geo, outW: P[0].w }, P[0].geo);
    for (let i = 1; i < P.length; i++) g.run(enc, 'fill', 'pull', { F, smp, srcGeo: P[i - 1].geo, srcAlpha: P[i - 1].w, outGeo: P[i].geo, outW: P[i].w }, P[i].geo);
    let coarse = P[P.length - 1].geo;
    for (let i = P.length - 2; i >= 0; i--) { g.run(enc, 'fill', 'push', { F, smp, srcGeo: P[i].geo, srcAlpha: P[i].w, srcAux: coarse, outGeo: P[i].out, outW: P[i].ow }, P[i].geo); coarse = P[i].out; }
    let geoP = (t.geoP = P[0].out); const geoR = t.geoR;
    g.run(enc, 'copy', 'main', { smp, src: I.roomGeo, dst: geoR }, geoR);
    // The outline again from the picture: finer matte, the person's own colour, way out and distance.
    const seen = I.clean ?? I.color, C = this.col, CR = this.colR, raw = I.alpha;
    const spread = (C: typeof this.col) => { for (let i = 1; i < C.length; i++) g.run(enc, 'fill', 'pull', { F, smp, srcGeo: C[i - 1].c, srcAlpha: i > 1 ? C[i - 1].ow : C[0].w, outGeo: C[i].c, outW: C[i].ow }, C[i].c);
      let low = C[C.length - 1].c; for (let i = C.length - 2; i >= 0; i--) { g.run(enc, 'fill', 'push', { F, smp, srcGeo: C[i].c, srcAlpha: i ? C[i].ow : C[i].w, srcAux: low, outGeo: C[i].out }, C[i].c); low = C[i].out; } return low; };
    g.run(enc, 'matte', 'seedRoom', { F, smp, color: seen, alpha: raw, outP: CR[0].c, outPW: CR[0].w }, CR[0].c); const empty = spread(CR);
    g.run(enc, 'matte', 'seedBody', { F, smp, color: seen, alpha: raw, empty, outP: C[0].c, outPW: C[0].w }, C[0].c); const inner = spread(C); let b = 0; while (b < C.length - 2 && C[b].c.width > this.w / 64) b++;
    g.run(enc, 'matte', 'main', { F, smp, color: seen, alpha: raw, solid: inner, empty, broad: C[b].out, parts0: I.parts0, parts1: I.parts1, geoP, outP: t.own, outA: t.matte, outE: t.rim }, t.own);
    I = { ...I, alpha: t.matte };
    g.run(enc, 'thick', 'main', { F, smp, geo: geoP, alpha: raw, parts0: I.parts0, outT: t.thick }, t.thick);
    g.run(enc, 'matte', 'bend', { F, smp, geoP, rim: t.rim, thick: t.thick, parts1: I.parts1, outP: t.geoB }, t.geoB); geoP = t.geoB;
    if (s.geoScale >= 1 && s.steady > 0) { // film: hold the face's surface steady on the head (steady.wgsl)
      const w = this.was; this.device.queue.writeBuffer(this.uWas, 0, new Float32Array(this.histValid && w && face ? [...w.origin, 0.85, ...w.x, 0, ...w.y, 0] : new Array(12).fill(0))); this.was = face;
      g.run(enc, 'steady', 'main', { F, smp, geo: geoP, hist: t.geoH, dst: t.geoS, W: this.uWas }, t.geoS); enc.copyTextureToTexture({ texture: t.geoS }, { texture: t.geoH }, [gw, gh]); geoP = t.geoS; }
    g.run(enc, 'thick', 'thru', { F, smp, geo: geoP, alpha: I.alpha, thick: t.thick, parts0: I.parts0, parts1: I.parts1, outL: t.thru, outG: t.glow }, t.thru);

    // What everything is made of.
const prep = { F, smp, color: I.clean ?? I.color, bgColor: I.roomColor, alpha: I.alpha, geoP }, mats = { outP: t.albP, outR: t.albR, outN: t.detN, outS: t.strand };
    if (!this.fullPrep) g.run(enc, 'prep', 'main', { ...prep, ...mats }, t.albP);
    else {
      const parts = { parts0: I.parts0, parts1: I.parts1 };
      g.run(enc, 'prep', 'patches', { ...prep, ...parts, outP: t.patC, outN: t.patN }, t.patC);
      enc.copyTextureToTexture({ texture: t.fit }, { texture: t.fitOld }, [16, 1]);
      // Live: last frame's fit is still there and good enough to find old shine with; the full fit follows below.
      if (!(s.temporal > 0 && this.histValid)) g.run(enc, 'prep', 'solve', { F, smp, alpha: I.alpha, patC: t.patC, patN: t.patN, fitOld: t.fitOld, outP: t.fit }, { width: 1, height: 1 } as GPUTexture);
      g.run(enc, 'prep', 'mainBase', { ...prep, ...parts, fit: t.fit, own: t.own, outP: t.base }, t.base);
      // Old shadows on skin: smooth part of brightness that follows edges, then skin level and the better-lit side.
      g.run(enc, 'prep', 'mom', { F, smp, alpha: I.alpha, ...parts, base: t.base, outW: t.wideA }, t.wideA);
      const box = (a: string, b: string) => { g.run(enc, 'prep', 'boxH', { F, smp, wide: t[a], outW: t.wideB }, t.wideB); g.run(enc, 'prep', 'boxV', { F, smp, wide: t.wideB, outW: t[b] }, t[b]); };
      box('wideA', 'guide'); g.run(enc, 'prep', 'coef', { F, smp, wide: t.guide, outW: t.wideA }, t.wideA); box('wideA', 'guide');
      g.run(enc, 'prep', 'tint', { F, smp, alpha: I.alpha, ...parts, base: t.base, guide: t.guide, outP: t.hueT }, t.hueT);
      g.run(enc, 'prep', 'level', { F, smp, geoP, alpha: I.alpha, ...parts, base: t.base, outP: t.lev0, outN: t.levC }, t.lev0);
      g.run(enc, 'prep', 'spread', { F, smp, lev: t.lev0, outP: t.lev }, t.lev);
      g.run(enc, 'prep', 'solve', { F, smp, alpha: I.alpha, patC: t.patC, patN: t.patN, fitOld: t.fitOld, lev: t.lev0, levC: t.levC, outP: t.fit }, { width: 1, height: 1 } as GPUTexture);
      g.run(enc, 'prep', 'main', { ...prep, ...parts, ...mats, fit: t.fit, base: t.base, guide: t.guide, lev: t.lev, hueT: t.hueT }, t.albP);
    }

    // Shadows.
    enc.copyTextureToTexture({ texture: t.specs }, { texture: t.specsOld }, [17, 2]);
    g.run(enc, 'specs', 'main', { F, smp, parts1: I.parts1, own: t.own, old: t.specsOld, outP: t.specs }, { width: 1, height: 1 } as GPUTexture);
    g.run(enc, 'shadow', 'main', { F, smp, geoP, geoR, alpha: I.alpha, thick: t.thick, outP: t.visP, outR: t.visR, props: this.uProps, trust: P[0].w, parts1: I.parts1, specs: t.specs }, t.visP);
    const vis: GPUTexture[] = [];
    for (const [raw, geo, hist, keep] of [[t.visP, geoP, t.histP, 'P'], [t.visR, geoR, t.histR, 'R']] as const) {
      let a: GPUTexture = raw, b: GPUTexture = t.tmpA;
      if (s.temporal > 0) {
        if (this.histValid) { g.run(enc, 'denoise', 'temporal', { F, smp, src: a, geo, hist, dst: b, P: this.uTemporal }, b); enc.copyTextureToTexture({ texture: b }, { texture: raw }, [gw, gh]); }
        enc.copyTextureToTexture({ texture: raw }, { texture: hist }, [gw, gh]);
      }
      for (let i = 0; i < s.atrous; i++) { g.run(enc, 'denoise', 'atrous', { F, smp, src: a, geo, dst: b, P: this.uSteps[i] }, b); [a, b] = [b, a]; }
      if (a !== raw) enc.copyTextureToTexture({ texture: a }, { texture: raw }, [gw, gh]);
      vis.push(raw);
    }
    this.histValid = true;
    const [visP, visR] = vis;

    // Light on surfaces, then one bounce.
    g.run(enc, 'light', 'directPass', { F, smp, geoP, geoR, visP, visR, outP: t.dirP, outR: t.dirR }, t.dirP);
    g.run(enc, 'light', 'patches', { F, smp, geoP, geoR, albP: t.albP, albR: t.albR, inP: t.dirP, inR: t.dirR, outP: t.vPos, outR: t.vRad, outX: t.vNor }, t.vPos);
    g.run(enc, 'light', 'bouncePass', { F, smp, geoP, geoR, alpha: I.alpha, thick: t.thick, vPos: t.vPos, vRad: t.vRad, vNor: t.vNor, outP: t.bncP, outR: t.bncR }, t.bncP);

    // Light spreading inside skin.
    g.run(enc, 'sss', 'main', { F, smp, src: t.dirP, geo: geoP, parts0: I.parts0, parts1: I.parts1, dst: t.irrP, S: this.uSss, glow: t.glow }, t.irrP);

    g.run(enc, 'compose', 'main', { F, smp, geoP, geoR, visP, visR, albP: t.albP, albR: t.albR, irrP: t.irrP, irrR: t.dirR, bncP: t.bncP, bncR: t.bncR,
      detN: t.detN, parts0: I.parts0, parts1: I.parts1, thick: t.thick, thru: t.thru, strand: t.strand, rim: t.rim, specs: t.specs, fit: t.fit, outL: t.lamp }, t.lamp);

    g.run(enc, 'matte', 'soften', { F, smp, lampIn: t.lamp, rim: t.rim, geoP, outP: t.out16 }, t.out16); enc.copyTextureToTexture({ texture: t.out16 }, { texture: t.lamp }, [this.w, this.h]);
    g.run(enc, 'copy', 'main', { smp, src: I.roomColor, dst: t.roomSoft }, t.roomSoft);
    g.draw(enc, 'props', { F, smp, geoP, geoR, alpha: I.alpha, room: I.roomColor, roomSoft: t.roomSoft, fit: t.fit, inst: this.bInst }, t.props, t.props,
      [{ ...this.meshes[0], first: 0, n: balls.length }, { ...this.meshes[1], first: balls.length, n: shards.length }, { ...this.meshes[2], first: balls.length + shards.length, n: rods.length }, ...bodies.map((b, i) => ({ ...this.meshes[3 + i], first: all.length - bodies.slice(i).flat().length, n: b.length }))]);
    if (all.length) { g.run(enc, 'over', 'soft', { F, smp, top: t.props, dst: t.out16 }, t.out16); enc.copyTextureToTexture({ texture: t.out16 }, { texture: t.props }, [this.w, this.h]); }
    g.run(enc, 'ambient', 'main', { F, smp, color: seen, geoP, geoR, alpha: I.alpha, props: this.uProps, cover: t.props, fit: t.fit, rim: t.rim, empty, outM: t.mul }, t.mul);
    if (all.length) { g.run(enc, 'over', 'main', { F, smp, under: t.lamp, top: t.props, dst: t.out16 }, t.out16); enc.copyTextureToTexture({ texture: t.out16 }, { texture: t.lamp }, [this.w, this.h]); }

    // Lens and camera.
    let src = t.lamp; const D = this.blD, U = this.blU;
    for (const d of D) { g.run(enc, 'bloom', 'down', { smp, src, dst: d, b: this.uBloom }, d); src = d; }
    let up = D[D.length - 1];
    for (let i = D.length - 2; i >= 0; i--) { g.run(enc, 'bloom', 'up', { smp, src: D[i], add: up, dst: U[i], b: this.uBloom }, U[i]); up = U[i]; }
    if (this.camera) this.camera.finish(enc, { F, lamp: t.lamp, mul: t.mul, glow: up, small: D[Math.min(3, D.length - 1)], out: t.out });
    else g.run(enc, 'camera', 'main', { F, smp, color: I.color, lamp: t.lamp, mul: t.mul, glow: up, outC: t.out }, t.out);
  }
}
