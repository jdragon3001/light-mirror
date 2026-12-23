/// <reference types="@webgpu/types" />
import { Gpu, type Sources } from './gpu.ts';

export interface Lamp { pos: [number, number, number]; radius: number; rgb: [number, number, number]; on?: boolean }
export interface Settings {
  geoScale: number; rays: number; steps: number; atrous: number; roomDim: number; roomFill: number; bounce: number;
  detail: number; ambient: number; temporal: number; bloom: number; sssPasses: number;
}
export const FILM: Settings = { geoScale: 1, rays: 48, steps: 160, atrous: 1, roomDim: 1, roomFill: 0.004, bounce: 1, detail: 0.15, ambient: 0.6, temporal: 0, bloom: 0.045, sssPasses: 1 };
export const LIVE: Settings = { ...FILM, geoScale: 0.5, rays: 4, steps: 40, atrous: 3, temporal: 0.75 };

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

export class LightEngine {
  readonly g: Gpu; private smp: GPUSampler; private uF: GPUBuffer; private uSteps: GPUBuffer[]; private uDirs: GPUBuffer[]; private uBloom: GPUBuffer; private uTemporal: GPUBuffer;
  private t: Record<string, GPUTexture> = {}; private pyr: { geo: GPUTexture; w: GPUTexture; out: GPUTexture; ow: GPUTexture }[] = [];
  private blD: GPUTexture[] = []; private blU: GPUTexture[] = []; private frame = 0; private histValid = false;
  constructor(readonly device: GPUDevice, src: Sources, readonly w: number, readonly h: number, public s: Settings) {
    const g = (this.g = new Gpu(device, src));
    this.smp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.uF = g.uniform(80 + 32 * 8 + 16 * 6, 'Frame');
    this.uSteps = [1, 2, 4, 8, 16].map(x => this.fill([x, 0, 0, 0]));
    this.uTemporal = this.fill([0, 0, s.temporal, 0]);
    this.uDirs = [[1, 0], [0, 1], [0.7071, 0.7071], [0.7071, -0.7071]].map(d => this.fill([...d, 0, 0]));
    this.uBloom = this.fill([0.6, 0, 0, 0]);
    const G = (n: string, k = 1, f: GPUTextureFormat = 'rgba16float') => (this.t[n] = g.tex(w * s.geoScale * k, h * s.geoScale * k, f, n));
    const Full = (n: string, f: GPUTextureFormat = 'rgba16float') => (this.t[n] = g.tex(w, h, f, n));
    for (const n of ['visP', 'visR', 'tmpA', 'tmpB', 'histP', 'histR', 'dirP', 'dirR', 'irrP', 'geoR']) G(n);
    for (const n of ['bncP', 'bncR']) G(n, 0.25);
    G('thick', 0.5, 'r32float');
    for (const n of ['albP', 'albR', 'detN', 'strand', 'lamp']) Full(n);
    this.t.out = g.tex(w, h, 'rgba8unorm', 'out');
    const vw = s.geoScale >= 1 ? 48 : 32, vh = 2 * Math.round((vw * h) / w);
    for (const n of ['vPos', 'vRad', 'vNor']) this.t[n] = g.tex(vw, vh, 'rgba16float', n);
    let pw = w * s.geoScale, ph = h * s.geoScale;
    for (let i = 0; i < 9 && Math.min(pw, ph) >= 2; i++, pw = Math.floor(pw / 2), ph = Math.floor(ph / 2))
      this.pyr.push({ geo: g.tex(pw, ph), w: g.tex(pw, ph, 'r32float'), out: g.tex(pw, ph), ow: g.tex(pw, ph, 'r32float') });
    let bw = w / 2, bh = h / 2;
    for (let i = 0; i < 7 && Math.min(bw, bh) >= 4; i++, bw /= 2, bh /= 2) { this.blD.push(g.tex(bw, bh)); this.blU.push(g.tex(bw, bh)); }
  }
  private fill(v: number[]) { const b = this.g.uniform(v.length * 4); this.device.queue.writeBuffer(b, 0, new Float32Array(v)); return b; }
  tex(name: string) { return this.t[name]; }
  get output() { return this.t.out; }
  resetHistory() { this.histValid = false; }

  render(enc: GPUCommandEncoder, I: Inputs, lamps: Lamp[], fovY: number, face?: Face) {
    const { g, t, s, smp, uF: F } = this; const on = lamps.slice(0, 4);
    const gw = t.visP.width, gh = t.visP.height, focal = (0.5 * this.h) / Math.tan(fovY / 2);
    const u = new Float32Array(this.uF.size / 4);
    u.set([this.w, this.h, gw, gh, focal, on.length, this.frame++ % 1024, s.roomDim, s.rays, s.steps, s.roomFill, s.bounce, s.detail, s.ambient, s.temporal, 0, s.bloom, 0, 0, 0]);
    on.forEach((l, i) => u.set([...l.pos, l.radius, ...l.rgb, l.on === false ? 0 : 1], 20 + i * 8));
    if (face) { face.irises?.forEach((c, i) => c && u.set([...c, 1], 84 + i * 4)); u.set([...face.gaze, 0, ...face.origin, face.ipd, ...face.x, 0, ...face.y, 0], 92); }
    this.device.queue.writeBuffer(this.uF, 0, u);

    // Person geometry, spread past the matte.
    const P = this.pyr;
    g.run(enc, 'fill', 'seed', { F, smp, srcGeo: I.depth, srcAux: I.normal, srcAlpha: I.alpha, outGeo: P[0].geo, outW: P[0].w }, P[0].geo);
    for (let i = 1; i < P.length; i++) g.run(enc, 'fill', 'pull', { F, smp, srcGeo: P[i - 1].geo, srcAlpha: P[i - 1].w, outGeo: P[i].geo, outW: P[i].w }, P[i].geo);
    let coarse = P[P.length - 1].geo;
    for (let i = P.length - 2; i >= 0; i--) { g.run(enc, 'fill', 'push', { F, smp, srcGeo: P[i].geo, srcAlpha: P[i].w, srcAux: coarse, outGeo: P[i].out, outW: P[i].ow }, P[i].geo); coarse = P[i].out; }
    const geoP = P[0].out, geoR = t.geoR;
    g.run(enc, 'copy', 'main', { smp, src: I.roomGeo, dst: geoR }, geoR);
    g.run(enc, 'thick', 'main', { F, smp, geo: geoP, alpha: I.alpha, outT: t.thick }, t.thick);

    // What everything is made of.
    g.run(enc, 'prep', 'main', { F, smp, color: I.color, bgColor: I.roomColor, alpha: I.alpha, geoP, outP: t.albP, outR: t.albR, outN: t.detN, outS: t.strand }, t.albP);

    // Shadows.
    g.run(enc, 'shadow', 'main', { F, smp, geoP, geoR, alpha: I.alpha, thick: t.thick, outP: t.visP, outR: t.visR }, t.visP);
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
    g.run(enc, 'sss', 'main', { F, smp, src: t.dirP, geo: geoP, parts0: I.parts0, parts1: I.parts1, dst: t.tmpA, D: this.uDirs[0] }, t.tmpA);
    g.run(enc, 'sss', 'main', { F, smp, src: t.tmpA, geo: geoP, parts0: I.parts0, parts1: I.parts1, dst: t.irrP, D: this.uDirs[1] }, t.irrP);

    g.run(enc, 'compose', 'main', { F, smp, geoP, geoR, visP, visR, albP: t.albP, albR: t.albR, irrP: t.irrP, irrR: t.dirR, bncP: t.bncP, bncR: t.bncR,
      detN: t.detN, parts0: I.parts0, parts1: I.parts1, thick: t.thick, strand: t.strand, outL: t.lamp }, t.lamp);

    // Lens and camera.
    let src = t.lamp; const D = this.blD, U = this.blU;
    for (const d of D) { g.run(enc, 'bloom', 'down', { smp, src, dst: d, b: this.uBloom }, d); src = d; }
    let up = D[D.length - 1];
    for (let i = D.length - 2; i >= 0; i--) { g.run(enc, 'bloom', 'up', { smp, src: D[i], add: up, dst: U[i], b: this.uBloom }, U[i]); up = U[i]; }
    g.run(enc, 'camera', 'main', { F, smp, color: I.color, lamp: t.lamp, glow: up, outC: t.out }, t.out);
  }
}
