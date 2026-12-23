/// <reference types="@webgpu/types" />
import { Gpu, type Sources } from './gpu.ts';

export interface Lamp { pos: [number, number, number]; radius: number; rgb: [number, number, number]; on?: boolean }
export interface Settings {
  geoScale: number; rays: number; steps: number; atrous: number; roomDim: number; roomFill: number; bounce: number;
  detail: number; ambient: number; temporal: number; bloom: number; sssSamples: number; debug: number;
}
export const FILM: Settings = { geoScale: 1, rays: 48, steps: 160, atrous: 1, roomDim: 1, roomFill: 0.004, bounce: 1, detail: 0.15, ambient: 0.6, temporal: 0, bloom: 0.045, sssSamples: 64, debug: 0 };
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
}

/** A virtual thing in the room. kind: 0 plain, 1 metal, 2 glass or water, 3 glowing. blocks: share of lamp light it stops. */
export interface Prop { shape?: 'ball' | 'shard'; pos: [number, number, number]; radius: number; basis?: number[]; color: [number, number, number]; kind: number; rough: number; blocks: number; variant?: number }
function sphereMesh(n = 48) { const v: number[] = [], i: number[] = []; for (let y = 0; y <= n / 2; y++) for (let x = 0; x <= n; x++) { const a = (x / n) * 2 * Math.PI, b = (y / (n / 2)) * Math.PI; const p = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)]; v.push(...p, ...p); }
  for (let y = 0; y < n / 2; y++) for (let x = 0; x < n; x++) { const a = y * (n + 1) + x, b = a + n + 1; i.push(a, b, a + 1, a + 1, b, b + 1); } return { v, i }; }
/** A thin splinter of curved glass: one triangle with a little thickness, flat faces. */
function shardMesh() { const P = [[-0.9, -0.5, 0.1], [0.8, -0.65, -0.1], [0.15, 0.95, 0.05]], t = 0.12; const v: number[] = [], i: number[] = []; const tri = (a: number[], b: number[], c: number[]) => { const u = b.map((x, k) => x - a[k]), w = c.map((x, k) => x - a[k]); const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n); for (const p of [a, b, c]) { i.push(v.length / 6); v.push(...p, ...n.map(x => x / l)); } };
  const f = P.map(p => [p[0], p[1], p[2] + t]), b = P.map(p => [p[0], p[1], p[2] - t]); tri(f[0], f[1], f[2]); tri(b[0], b[2], b[1]); for (let k = 0; k < 3; k++) { const m = (k + 1) % 3; tri(f[k], b[k], b[m]); tri(f[k], b[m], f[m]); } return { v, i }; }

export class LightEngine {
  readonly g: Gpu; private smp: GPUSampler; private uF: GPUBuffer; private uSteps: GPUBuffer[]; private uSss: GPUBuffer; private uBloom: GPUBuffer; private uTemporal: GPUBuffer; private uProps: GPUBuffer; private bInst: GPUBuffer; private meshes: { vb: GPUBuffer; ib: GPUBuffer; count: number }[] = [];
  private t: Record<string, GPUTexture> = {}; private pyr: { geo: GPUTexture; w: GPUTexture; out: GPUTexture; ow: GPUTexture }[] = [];
  private blD: GPUTexture[] = []; private blU: GPUTexture[] = []; private frame = 0; private histValid = false;
  constructor(readonly device: GPUDevice, src: Sources, readonly w: number, readonly h: number, public s: Settings) {
    const g = (this.g = new Gpu(device, src));
    this.smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.uF = g.uniform(80 + 32 * 8 + 16 * 6, 'Frame');
    this.uSteps = [1, 2, 4, 8, 16].map(x => this.fill([x, 0, 0, 0]));
    this.uTemporal = this.fill([0, 0, s.temporal, 0]);
    this.uSss = this.fill([s.sssSamples, 1, 0, 0]);
    this.uBloom = this.fill([0.6, 0, 0, 0]);
    this.uProps = g.uniform(16 + 64 * 16, 'Props');
    this.bInst = device.createBuffer({ size: 80 * 256, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    for (const m of [sphereMesh(), shardMesh()]) this.meshes.push(this.mesh(m));
    const G = (n: string, k = 1, f: GPUTextureFormat = 'rgba16float') => (this.t[n] = g.tex(w * s.geoScale * k, h * s.geoScale * k, f, n));
    const Full = (n: string, f: GPUTextureFormat = 'rgba16float') => (this.t[n] = g.tex(w, h, f, n));
    for (const n of ['visP', 'visR', 'tmpA', 'tmpB', 'histP', 'histR', 'dirP', 'dirR', 'irrP', 'geoR']) G(n);
    for (const n of ['bncP', 'bncR']) G(n, 0.25);
    G('thick', 0.5, 'r32float'); G('thru', 0.5); G('glow', 0.5);
    for (const n of ['albP', 'albR', 'detN', 'strand', 'lamp', 'mul', 'out16']) Full(n);
    this.t.out = g.tex(w, h, 'rgba8unorm', 'out');
    this.t.roomSoft = g.tex(16, 9);
    this.t.props = g.tex(w, h, 'rgba16float', 'props', GPUTextureUsage.RENDER_ATTACHMENT);
    const vw = s.geoScale >= 1 ? 48 : 32, vh = 2 * Math.round((vw * h) / w);
    for (const n of ['vPos', 'vRad', 'vNor']) this.t[n] = g.tex(vw, vh, 'rgba16float', n);
    let pw = w * s.geoScale, ph = h * s.geoScale;
    for (let i = 0; i < 9 && Math.min(pw, ph) >= 2; i++, pw = Math.floor(pw / 2), ph = Math.floor(ph / 2))
      this.pyr.push({ geo: g.tex(pw, ph), w: g.tex(pw, ph, 'r32float'), out: g.tex(pw, ph), ow: g.tex(pw, ph, 'r32float') });
    let bw = w / 2, bh = h / 2;
    for (let i = 0; i < 7 && Math.min(bw, bh) >= 4; i++, bw /= 2, bh /= 2) { this.blD.push(g.tex(bw, bh)); this.blU.push(g.tex(bw, bh)); }
  }
  private fill(v: number[]) { const b = this.g.uniform(v.length * 4); this.device.queue.writeBuffer(b, 0, new Float32Array(v)); return b; }
  private mesh(m: { v: number[]; i: number[] }) { const mk = (a: Float32Array | Uint32Array, u: number) => { const b = this.device.createBuffer({ size: a.byteLength, usage: u | GPUBufferUsage.COPY_DST }); this.device.queue.writeBuffer(b, 0, a as any); return b; };
    return { vb: mk(new Float32Array(m.v), GPUBufferUsage.VERTEX), ib: mk(new Uint32Array(m.i), GPUBufferUsage.INDEX), count: m.i.length }; }
  tex(name: string) { return this.t[name]; }
  get output() { return this.t.out; }
  resetHistory() { this.histValid = false; }

  render(enc: GPUCommandEncoder, I: Inputs, lamps: Lamp[], fovY: number, face?: Face, props: Prop[] = []) {
    const { g, t, s, smp, uF: F } = this; const on = lamps.slice(0, 4);
    const gw = t.visP.width, gh = t.visP.height, focal = (0.5 * this.h) / Math.tan(fovY / 2);
    const u = new Float32Array(this.uF.size / 4);
    u.set([this.w, this.h, gw, gh, focal, on.length, this.frame++ % 1024, s.roomDim, s.rays, s.steps, s.roomFill, s.bounce, s.detail, s.ambient, s.temporal, s.debug, s.bloom, 0, 0, 0]);
    on.forEach((l, i) => u.set([...l.pos, l.radius, ...l.rgb, l.on === false ? 0 : 1], 20 + i * 8));
    if (face) { face.irises?.forEach((c, i) => c && u.set([...c, 1], 84 + i * 4)); u.set([...face.gaze, 0, ...face.origin, face.ipd, ...face.x, 0, ...face.y, 0], 92); }
    this.device.queue.writeBuffer(this.uF, 0, u);

    // Virtual balls: spheres first, then shards, so each mesh draws one run of instances.
    const balls = props.filter(p => p.shape !== 'shard'), all = [...balls, ...props.filter(p => p.shape === 'shard')].slice(0, 256);
    const pu = new Float32Array(this.uProps.size / 4), iu = new Float32Array(all.length * 20); const solid = all.filter(p => p.blocks > 0).sort((a, b) => b.radius - a.radius).slice(0, 32);
    pu[0] = solid.length; solid.forEach((p, i) => { pu.set([...p.pos, p.radius], 4 + i * 4); pu.set([...p.color, p.blocks], 132 + i * 4); });
    all.forEach((p, i) => { const b = p.basis ?? [p.radius, 0, 0, 0, p.radius, 0, 0, 0, p.radius]; // 3x3 row-major: rotation x scale x radius
      iu.set([b[0], b[1], b[2], p.pos[0], b[3], b[4], b[5], p.pos[1], b[6], b[7], b[8], p.pos[2], ...p.color, 1, p.kind, p.rough, 0, p.variant ?? 0], i * 20); });
    this.device.queue.writeBuffer(this.uProps, 0, pu); if (all.length) this.device.queue.writeBuffer(this.bInst, 0, iu);

    // Person geometry, spread past the matte.
    const P = this.pyr;
    g.run(enc, 'fill', 'seed', { F, smp, srcGeo: I.depth, srcAux: I.normal, srcAlpha: I.alpha, outGeo: P[0].geo, outW: P[0].w }, P[0].geo);
    for (let i = 1; i < P.length; i++) g.run(enc, 'fill', 'pull', { F, smp, srcGeo: P[i - 1].geo, srcAlpha: P[i - 1].w, outGeo: P[i].geo, outW: P[i].w }, P[i].geo);
    let coarse = P[P.length - 1].geo;
    for (let i = P.length - 2; i >= 0; i--) { g.run(enc, 'fill', 'push', { F, smp, srcGeo: P[i].geo, srcAlpha: P[i].w, srcAux: coarse, outGeo: P[i].out, outW: P[i].ow }, P[i].geo); coarse = P[i].out; }
    const geoP = (t.geoP = P[0].out), geoR = t.geoR;
    g.run(enc, 'copy', 'main', { smp, src: I.roomGeo, dst: geoR }, geoR);
    g.run(enc, 'thick', 'main', { F, smp, geo: geoP, alpha: I.alpha, parts0: I.parts0, outT: t.thick }, t.thick);
    g.run(enc, 'thick', 'thru', { F, smp, geo: geoP, alpha: I.alpha, thick: t.thick, parts0: I.parts0, parts1: I.parts1, outL: t.thru, outG: t.glow }, t.thru);

    // What everything is made of.
    g.run(enc, 'prep', 'main', { F, smp, color: I.color, bgColor: I.roomColor, alpha: I.alpha, geoP, outP: t.albP, outR: t.albR, outN: t.detN, outS: t.strand }, t.albP);

    // Shadows.
    g.run(enc, 'shadow', 'main', { F, smp, geoP, geoR, alpha: I.alpha, thick: t.thick, outP: t.visP, outR: t.visR, props: this.uProps }, t.visP);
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
    g.run(enc, 'light', 'bouncePass', { F, smp, geoP, geoR, vPos: t.vPos, vRad: t.vRad, vNor: t.vNor, outP: t.bncP, outR: t.bncR }, t.bncP);

    // Light spreading inside skin.
    g.run(enc, 'sss', 'main', { F, smp, src: t.dirP, geo: geoP, parts0: I.parts0, parts1: I.parts1, dst: t.irrP, S: this.uSss, glow: t.glow }, t.irrP);

    g.run(enc, 'compose', 'main', { F, smp, geoP, geoR, visP, visR, albP: t.albP, albR: t.albR, irrP: t.irrP, irrR: t.dirR, bncP: t.bncP, bncR: t.bncR,
      detN: t.detN, parts0: I.parts0, parts1: I.parts1, thick: t.thick, thru: t.thru, strand: t.strand, outL: t.lamp }, t.lamp);

    g.run(enc, 'copy', 'main', { smp, src: I.roomColor, dst: t.roomSoft }, t.roomSoft);
    g.draw(enc, 'props', { F, smp, geoP, geoR, alpha: I.alpha, room: I.roomColor, roomSoft: t.roomSoft, inst: this.bInst }, t.props, t.props,
      [{ ...this.meshes[0], first: 0, n: Math.min(balls.length, 256) }, { ...this.meshes[1], first: balls.length, n: Math.max(0, all.length - balls.length) }]);
    g.run(enc, 'ambient', 'main', { F, smp, geoP, geoR, alpha: I.alpha, props: this.uProps, cover: t.props, outM: t.mul }, t.mul);
    if (all.length) { g.run(enc, 'over', 'main', { under: t.lamp, top: t.props, dst: t.out16 }, t.out16); enc.copyTextureToTexture({ texture: t.out16 }, { texture: t.lamp }, [this.w, this.h]); }

    // Lens and camera.
    let src = t.lamp; const D = this.blD, U = this.blU;
    for (const d of D) { g.run(enc, 'bloom', 'down', { smp, src, dst: d, b: this.uBloom }, d); src = d; }
    let up = D[D.length - 1];
    for (let i = D.length - 2; i >= 0; i--) { g.run(enc, 'bloom', 'up', { smp, src: D[i], add: up, dst: U[i], b: this.uBloom }, U[i]); up = U[i]; }
    g.run(enc, 'camera', 'main', { F, smp, color: I.color, lamp: t.lamp, mul: t.mul, glow: up, outC: t.out }, t.out);
  }
}
