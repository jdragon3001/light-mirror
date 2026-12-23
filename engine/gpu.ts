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

  private parse(code: string) {
    return [...code.replace(/\/\/.*$/gm, '').matchAll(/@group\(0\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?\s+(\w+)\s*:\s*([^;]+);/g)]
      .map(m => ({ b: +m[1], space: m[2] ?? '', name: m[3], type: m[4].trim() }));
  }
  private entries(vars: { b: number; name: string; type: string; space: string }[], visibility: number) {
    return vars.map(v => {
      const e: any = { binding: v.b, visibility };
      const st = v.type.match(/^texture_storage_(2d|2d_array|3d)<\s*(\w+)\s*,\s*(\w+)/);
      if (v.space.startsWith('uniform')) e.buffer = { type: 'uniform' };
      else if (v.space.startsWith('storage')) e.buffer = { type: /read_write/.test(v.space) ? 'storage' : 'read-only-storage' };
      else if (v.type === 'sampler') e.sampler = {};
      else if (st) e.storageTexture = { format: st[2], access: st[3] === 'write' ? 'write-only' : st[3] === 'read' ? 'read-only' : 'read-write' };
      else e.texture = { sampleType: /<u32>/.test(v.type) ? 'uint' : 'float' };
      return e as GPUBindGroupLayoutEntry;
    });
  }
  private group(layout: GPUBindGroupLayout, vars: any[], bind: Record<string, Bindable>, where: string) {
    for (const k of Object.keys(bind)) if (!vars.some(v => v.name === k)) throw new Error(`${where}: no binding called ${k}`);
    const entries = vars.map(v => {
      const r: any = bind[v.name]; let resource: any;
      if (r === undefined) {
        const st = v.type.match(/^texture_storage_2d<\s*(\w+)/);
        if (st) resource = this.dummy(st[1], true, v.b);
        else if (v.type.startsWith('texture_2d')) resource = this.dummy('rgba16float', false);
        else throw new Error(`${where} needs ${v.name}`);
      } else if (v.space) resource = { buffer: r };
      else resource = typeof r.createView === 'function' ? this.view(r) : r;
      return { binding: v.b, resource };
    });
    return this.device.createBindGroup({ layout, entries });
  }
  /** Raster pass on the same bind-by-name scheme (entry points vs / fs). */
  draw(enc: GPUCommandEncoder, file: string, bind: Record<string, Bindable>, target: GPUTexture, depth: GPUTexture, meshes: { vb: GPUBuffer; ib: GPUBuffer; count: number; first: number; n: number }[], additive = false) {
    const key = 'raster:' + file; let p = this.rasters.get(key);
    if (!p) {
      const code = this.code(file); const vis = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT; const vars = this.parse(code);
      const layout = this.device.createBindGroupLayout({ entries: this.entries(vars, vis) }); const module = this.device.createShaderModule({ label: file, code });
      const pipe = this.device.createRenderPipeline({ label: key, layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: 24, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }] }] },
        fragment: { module, entryPoint: 'fs', targets: [{ format: target.format, blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' }, multisample: { count: 4 }, depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' } });
      p = { pipe, layout, vars }; this.rasters.set(key, p);
    }
    let ms = this.msaa.get(target); if (!ms) { const mk = (f: GPUTextureFormat) => this.device.createTexture({ size: [target.width, target.height], format: f, sampleCount: 4, usage: GPUTextureUsage.RENDER_ATTACHMENT }); ms = [mk(target.format).createView(), mk('depth24plus').createView()]; this.msaa.set(target, ms); }
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: ms[0], resolveTarget: this.view(target), clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'discard' }], depthStencilAttachment: { view: ms[1], depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' } });
    if (meshes.some(m => m.n)) { pass.setPipeline(p.pipe); pass.setBindGroup(0, this.group(p.layout, p.vars, bind, file));
      for (const m of meshes) if (m.n) { pass.setVertexBuffer(0, m.vb); pass.setIndexBuffer(m.ib, 'uint32'); pass.drawIndexed(m.count, m.n, 0, 0, m.first); } }
    pass.end();
  }
  private rasters = new Map<string, { pipe: GPURenderPipeline; layout: GPUBindGroupLayout; vars: any[] }>(); private msaa = new WeakMap<GPUTexture, GPUTextureView[]>();

  private prepare(file: string, entry: string) {
    const key = file + ':' + entry;
    let p = this.pipes.get(key);
    if (p) return p;
    const code = this.code(file);
    const vars = this.parse(code), entries = this.entries(vars, GPUShaderStage.COMPUTE);
    const layout = this.device.createBindGroupLayout({ label: key, entries });
    const module = this.device.createShaderModule({ label: file, code });
    module.getCompilationInfo?.().then(i => { for (const m of i.messages) if (m.type === 'error') console.error(`${file}.wgsl:${m.lineNum}: ${m.message}\n   ${code.split('\n')[m.lineNum - 1]}`); });
    const pipe = this.device.createComputePipeline({ label: key, layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: entry } });
    p = { pipe, layout, vars };
    this.pipes.set(key, p);
    return p;
  }
  private view(t: GPUTexture) { let v = this.views.get(t); if (!v) { v = t.createView(); this.views.set(t, v); } return v; }
  private dummy(format: string, storage: boolean, slot = 0) { // one per slot: two writable bindings may not share a texture
    const k = format + storage + slot; let v = this.dummies.get(k);
    if (!v) { v = this.device.createTexture({ size: [1, 1], format: format as GPUTextureFormat, usage: storage ? GPUTextureUsage.STORAGE_BINDING : GPUTextureUsage.TEXTURE_BINDING }).createView(); this.dummies.set(k, v); }
    return v;
  }
  run(enc: GPUCommandEncoder, file: string, entry: string, bind: Record<string, Bindable>, size: GPUTexture, timestampWrites?: GPUComputePassTimestampWrites) {
    const { pipe, layout, vars } = this.prepare(file, entry);
    const pass = enc.beginComputePass({ label: `${file}:${entry}`, timestampWrites });
    pass.setPipeline(pipe); pass.setBindGroup(0, this.group(layout, vars, bind, `${file}:${entry}`));
    pass.dispatchWorkgroups(Math.ceil(size.width / 8), Math.ceil(size.height / 8)); pass.end();
  }
}
