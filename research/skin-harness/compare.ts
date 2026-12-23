// Engine against Cycles on the Lee Perry-Smith head: every light path alone, same lamp, exact depth and normals.
// npx tsx research/skin-harness/compare.ts [lamp|all] [key=value settings]  -> numbers, and out/skin/lps_<lamp>.png (engine | truth, one row per path)
import fs from 'node:fs'; import { device, sources, upload, readback, writeImage, ROOT, LightEngine, FILM } from '../../tools/host.ts';
const T = `${ROOT}/data/lps/truth/`, meta = JSON.parse(fs.readFileSync(T + 'meta.json', 'utf8')), N = meta.size, half = N * N;
const f32 = (n: string) => { const b = fs.readFileSync(`${T}${n}.f32`); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
const args = process.argv.slice(2), which = !args[0] || args[0] === 'all' ? Object.keys(meta.lights) : [args[0]]; const set: any = { ...FILM, roomFill: 0, bounce: 0, bloom: 0 };
for (const a of args.slice(1)) { const [k, v] = a.split('='); set[k] = +v; }
const pos = f32('geo_pos'), nor = f32('geo_nor'), bump = f32('geobump_nor'), al = f32('geo_a'); const depth = new Float32Array(half), rgba = (a: Float32Array) => { const o = new Float16Array(half * 4); for (let i = 0; i < half; i++) { o[i * 4] = a[i * 3]; o[i * 4 + 1] = a[i * 3 + 1]; o[i * 4 + 2] = a[i * 3 + 2]; } return o; };
const a1 = al.length === half ? al : al.filter((_, i) => i % 3 === 0); const skin = new Uint8Array(half * 4); for (let i = 0; i < half; i++) { depth[i] = a1[i] > 0.99 ? -pos[i * 3 + 2] : 0; skin[i * 4] = 255; }
const d = await device(); const src = sources();
// The surface comes from Cycles here, so only shading is judged: white albedo, true bump.
src.prep = src.prep_stub.replace(/fn fg[\s\S]*/, `@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) { let uv = (vec2f(id.xy) + 0.5) / vec2f(textureDimensions(outP));
 textureStore(outP, id.xy, vec4f(1, 1, 1, textureSampleLevel(alpha, smp, uv, 0).x)); textureStore(outR, id.xy, vec4f(0)); textureStore(outN, id.xy, vec4f(textureLoad(color, id.xy, 0).xyz, 0.5)); textureStore(outS, id.xy, vec4f(0)); }`);
const zero = upload(d, N, N, 'rgba16float', new Float16Array(half * 4)), zeroB = upload(d, N, N, 'rgba8unorm', new Uint8Array(half * 4));
const I: any = { color: upload(d, N, N, 'rgba16float', rgba(bump)), depth: upload(d, N, N, 'r32float', depth), normal: upload(d, N, N, 'rgba16float', rgba(nor)), alpha: upload(d, N, N, 'r32float', a1), parts0: upload(d, N, N, 'rgba8unorm', skin), parts1: zeroB, roomColor: zero, roomGeo: zero };
const enc8 = (x: number) => 255 * Math.min(1, Math.max(0, x)) ** 0.4545;
for (const ln of which) {
  const rows: Uint8Array[] = []; const lamp = { pos: meta.lights[ln], radius: meta.radius, rgb: [meta.I, meta.I, meta.I] as any };
  const run = async (debug: number, stubSss = false) => { const s2 = stubSss ? { ...src, sss: src.sss_stub } : src; const e = new LightEngine(d, s2, N, N, { ...set, debug }); const c = d.createCommandEncoder(); e.render(c, I, [lamp], meta.fov * Math.PI / 180); d.queue.submit([c.finish()]); const probe = process.env.PROBE; if (probe && debug === 1 && !stubSss) { const th = new Float32Array((await readback(d, e.tex('thick'))).buffer), tr = new Float16Array((await readback(d, e.tex('thru'))).buffer), w = e.tex('thick').width;
    for (const q of probe.split(' ')) { const [x, y] = q.split(',').map(Number), i = Math.floor(y / N * w) * w + Math.floor(x / N * w); console.log('  probe', q, 'thick mm', (th[i] * 1000).toFixed(1), 'path mm', (tr[i * 4] * 1000).toFixed(1), 'n', [0, 1, 2].map(k => nor[(y * N + x) * 3 + k].toFixed(2)).join(' '), 'z', pos[(y * N + x) * 3 + 2].toFixed(3)); } }
  return new Float16Array((await readback(d, e.tex('lamp'))).buffer); };
  for (const [name, dbg, stub, gain] of [['white', 1, true, 1], ['sss', 1, false, 0.5], ['spec', 2, false, 1]] as const) {
    const t = f32(`${ln}_${name}`); const o = await run(dbg, stub);
    let sE = 0, sT = 0, ab = 0, n = 0; const ch = [0, 0, 0], ct = [0, 0, 0]; const img = new Uint8Array(N * 2 * N * 4); const show = name === 'spec' ? 6 : name === 'sss' ? 2.2 : 1.1;
    for (let i = 0; i < half; i++) { const x = i % N, y = (i / N) | 0; for (let k = 0; k < 3; k++) { const e = o[i * 4 + k] * gain, q = t[i * 3 + k]; if (a1[i] > 0.99) { sE += e; sT += q; ab += Math.abs(e - q); ch[k] += e; ct[k] += q; n++; } img[(y * 2 * N + x) * 4 + k] = enc8(e * show); img[(y * 2 * N + x + N) * 4 + k] = enc8(q * show); } img[(y * 2 * N + x) * 4 + 3] = img[(y * 2 * N + x + N) * 4 + 3] = 255; }
    console.log(ln.padEnd(6), name.padEnd(6), `total engine/truth ${(sE / sT).toFixed(3)}  rgb ${ch.map((c, k) => (c / ct[k]).toFixed(2)).join(' ')}  mean abs error ${(100 * ab / sT).toFixed(1)}%`); writeImage(`${ROOT}/out/skin/lps_${ln}_${name}.png`, 2 * N, N, img);
  }
}
d.destroy();
