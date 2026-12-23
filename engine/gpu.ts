/// <reference types="@webgpu/types" />
// Tiny pass runner: shaders name their inputs, callers bind by name.
export type Sources = Record<string, string>;
export type Bindable = GPUTexture | GPUTextureView | GPUBuffer | GPUSampler;

export class Gpu {
  private pipes = new Map<string, { pipe: GPUComputePipeline; layout: GPUBindGroupLayout; vars: { b: number; name: string; type: string; space: string }[] }>();
  private dummies = new Map<string, GPUTextureView>();
  private views = new WeakMap<GPUTexture, GPUTextureView>();
  constructor(readonly device: GPUDevice, private src: Sources) {}

  code(name: string, seen = new Set<string>()): string {
    if (seen.has(name)) return '';
    seen.add(name);
    let s = this.src[name];
    if (s === undefined) throw new Error(`shader not found: ${name}`);
    // material.wgsl also stands alone; common.wgsl already brings these two.
    if (name === 'material' && seen.has('common')) s = s.replace(/^const PI\b.*$/m, '').replace(/^fn lum\(.*$/m, '');
    return s.replace(/^\/\/!include (\w+).*$/gm, (_, n) => this.code(n, seen));
  }
  tex(w: number, h: number, format: GPUTextureFormat = 'rgba16float', label = '', extra = 0): GPUTexture {
    return this.device.createTexture({ label, size: [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | extra });
  }
  uniform(bytes: number, label = '') { return this.device.createBuffer({ label, size: Math.ceil(bytes / 16) * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); }

  private prepare(file: string, entry: string) {
    const key = file + ':' + entry;
    let p = this.pipes.get(key);
    if (p) return p;
    const code = this.code(file);
    const vars = [...code.replace(/\/\/.*$/gm, '').matchAll(/@group\(0\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?\s+(\w+)\s*:\s*([^;]+);/g)]
      .map(m => ({ b: +m[1], space: m[2] ?? '', name: m[3], type: m[4].trim() }));
    const entries = vars.map(v => {
      const e: any = { binding: v.b, visibility: GPUShaderStage.COMPUTE };
      const st = v.type.match(/^texture_storage_(2d|2d_array|3d)<\s*(\w+)\s*,\s*(\w+)/);
      if (v.space.startsWith('uniform')) e.buffer = { type: 'uniform' };
      else if (v.space.startsWith('storage')) e.buffer = { type: /read_write/.test(v.space) ? 'storage' : 'read-only-storage' };
      else if (v.type === 'sampler') e.sampler = {};
      else if (st) e.storageTexture = { format: st[2], access: st[3] === 'write' ? 'write-only' : st[3] === 'read' ? 'read-only' : 'read-write' };
      else e.texture = { sampleType: /<u32>/.test(v.type) ? 'uint' : 'float' };
      return e as GPUBindGroupLayoutEntry;
    });
    const layout = this.device.createBindGroupLayout({ label: key, entries });
    const module = this.device.createShaderModule({ label: file, code });
    module.getCompilationInfo?.().then(i => { for (const m of i.messages) if (m.type === 'error') console.error(`${file}.wgsl:${m.lineNum}: ${m.message}\n   ${code.split('\n')[m.lineNum - 1]}`); });
    const pipe = this.device.createComputePipeline({ label: key, layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: entry } });
    p = { pipe, layout, vars };
    this.pipes.set(key, p);
    return p;
  }
  private view(t: GPUTexture) { let v = this.views.get(t); if (!v) { v = t.createView(); this.views.set(t, v); } return v; }
  private dummy(format: string, storage: boolean) {
    const k = format + storage; let v = this.dummies.get(k);
    if (!v) { v = this.device.createTexture({ size: [1, 1], format: format as GPUTextureFormat, usage: storage ? GPUTextureUsage.STORAGE_BINDING : GPUTextureUsage.TEXTURE_BINDING }).createView(); this.dummies.set(k, v); }
    return v;
  }
  run(enc: GPUCommandEncoder, file: string, entry: string, bind: Record<string, Bindable>, size: GPUTexture, timestampWrites?: GPUComputePassTimestampWrites) {
    const { pipe, layout, vars } = this.prepare(file, entry);
    for (const k of Object.keys(bind)) if (!vars.some(v => v.name === k)) throw new Error(`${file}: no binding called ${k}`);
    const entries = vars.map(v => {
      const r: any = bind[v.name]; let resource: any;
      if (r === undefined) {
        const st = v.type.match(/^texture_storage_2d<\s*(\w+)/);
        if (st) resource = this.dummy(st[1], true);
        else if (v.type.startsWith('texture_2d')) resource = this.dummy('rgba16float', false);
        else throw new Error(`${file}:${entry} needs ${v.name}`);
      } else if (v.space) resource = { buffer: r };
      else resource = typeof r.createView === 'function' ? this.view(r) : r;
      return { binding: v.b, resource };
    });
    const pass = enc.beginComputePass({ label: `${file}:${entry}`, timestampWrites });
    pass.setPipeline(pipe); pass.setBindGroup(0, this.device.createBindGroup({ layout, entries }));
    pass.dispatchWorkgroups(Math.ceil(size.width / 8), Math.ceil(size.height / 8)); pass.end();
  }
}
