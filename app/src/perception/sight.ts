// One MediaPipe tool in a worker of its own, so that finding the face never waits for finding the parts, and neither holds up the shape.
import { FaceLandmarker, FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import loader from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url'; import wasm from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import faceModel from '../../../data/models/lite/face_landmarker.task?url'; import partsModel from '../../../data/models/lite/selfie_multiclass_256x256.tflite?url';
const me = self as any; let copies = 0; me.import = (u: string) => import(/* @vite-ignore */ `${u}${u.includes('?') ? '&' : '?'}copy=${copies++}`); // a retry needs a fresh copy of the loader
const fetch0 = me.fetch.bind(me); me.fetch = (u: any, o: any) => (/^https?:\/\/(?!127\.0\.0\.1|localhost)/.test(String(u?.url ?? u)) ? Promise.resolve(new Response('')) : fetch0(u, o)); // usage reports stay at home
export interface FaceSight { id: number; ms: number; points: Float64Array | null; /** depth of each point, in picture widths, smaller is nearer */ z: Float64Array | null; matrix: number[] | null }
export interface PartsSight { id: number; ms: number; w: number; h: number; /** hair, skin and things worn or held, nothing, clothes */ share: Uint8Array }
const canvas = new OffscreenCanvas(1, 1); let face: FaceLandmarker | null = null, seg: ImageSegmenter | null = null, last = 0;
async function boot(what: string) {
  const files = { wasmLoaderPath: loader, wasmBinaryPath: wasm } as Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>, base = (modelAssetPath: string, delegate: 'GPU' | 'CPU') => ({ baseOptions: { modelAssetPath, delegate }, canvas, runningMode: 'VIDEO' as const });
  const either = async <T,>(f: (d: 'GPU' | 'CPU') => Promise<T>) => { try { return await f('GPU'); } catch (e) { console.warn('on the processor instead', e); return f('CPU'); } };
  if (what === 'face') face = await either(d => FaceLandmarker.createFromOptions(files, { ...base(faceModel, d), numFaces: 1, outputFacialTransformationMatrixes: true, minFaceDetectionConfidence: 0.4, minFacePresenceConfidence: 0.4, minTrackingConfidence: 0.4 }));
  else seg = await either(d => ImageSegmenter.createFromOptions(files, { ...base(partsModel, d), outputConfidenceMasks: true, outputCategoryMask: false }));
}
/** Puts the five masks into one small picture on the graphics chip, so that the slow way back to the processor is taken once and not five times. */
let gl: WebGL2RenderingContext, prog: WebGLProgram, fb: WebGLFramebuffer, vao: WebGLVertexArrayObject, size = 0;
function pack(t: WebGLTexture[], w: number, h: number) {
  if (!gl) {
    gl = canvas.getContext('webgl2') as WebGL2RenderingContext; prog = gl.createProgram()!; const add = (type: number, src: string) => { const x = gl.createShader(type)!; gl.shaderSource(x, '#version 300 es\n' + src); gl.compileShader(x); gl.attachShader(prog, x); };
    add(gl.VERTEX_SHADER, 'void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0, 1); }');
    add(gl.FRAGMENT_SHADER, 'precision highp float; uniform highp sampler2D m[5]; out vec4 o; void main() { ivec2 p = ivec2(gl_FragCoord.xy); o = vec4(texelFetch(m[0], p, 0).r, texelFetch(m[1], p, 0).r + texelFetch(m[2], p, 0).r + texelFetch(m[4], p, 0).r, 0, texelFetch(m[3], p, 0).r); }');
    gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('masks: ' + gl.getProgramInfoLog(prog)); gl.useProgram(prog); for (let i = 0; i < 5; i++) gl.uniform1i(gl.getUniformLocation(prog, `m[${i}]`), i); fb = gl.createFramebuffer()!; vao = gl.createVertexArray()!;
  }
  const was = { p: gl.getParameter(gl.CURRENT_PROGRAM), f: gl.getParameter(gl.FRAMEBUFFER_BINDING), v: gl.getParameter(gl.VERTEX_ARRAY_BINDING), r: gl.getParameter(gl.VIEWPORT), b: gl.isEnabled(gl.BLEND) };
  gl.useProgram(prog); gl.bindVertexArray(vao); gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); if (size !== w * h) { size = w * h; const o = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, o); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, o, 0); }
  for (let i = 0; i < 5; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t[i + 1]); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); } gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3);
  const out = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out); for (let i = 0; i < 5; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); } gl.activeTexture(gl.TEXTURE0);
  gl.useProgram(was.p); gl.bindFramebuffer(gl.FRAMEBUFFER, was.f); gl.bindVertexArray(was.v); gl.viewport(was.r[0], was.r[1], was.r[2], was.r[3]); if (was.b) gl.enable(gl.BLEND); return out;
}
me.onmessage = async ({ data: m }: MessageEvent) => {
  if (m.boot) return boot(m.boot).then(() => me.postMessage({ ready: true, mesh: m.boot === 'face' ? FaceLandmarker.FACE_LANDMARKS_TESSELATION.map(c => [c.start, c.end]) : null }), e => me.postMessage({ failed: String(e?.message ?? e) }));
  const t0 = performance.now(), f = m.bitmap as ImageBitmap | VideoFrame; last = Math.max(last + 1, Math.round(m.t));
  try {
    if (face) { const r = face.detectForVideo(f, last), lm = r.faceLandmarks[0]; let points: Float64Array | null = null, z: Float64Array | null = null; if (lm) { points = new Float64Array(lm.length * 2); z = Float64Array.from(lm, p => p.z); lm.forEach((p, i) => { points![i * 2] = p.x; points![i * 2 + 1] = p.y; }); } me.postMessage({ id: m.id, ms: performance.now() - t0, points, z, matrix: lm ? [...r.facialTransformationMatrixes[0].data] : null } satisfies FaceSight); }
    else if (seg) { const r = seg.segmentForVideo(f, last), k = r.confidenceMasks!, w = k[0].width, h = k[0].height, share = pack(k.map(m => m.getAsWebGLTexture()), w, h); r.close(); me.postMessage({ id: m.id, ms: performance.now() - t0, w, h, share } satisfies PartsSight, [share.buffer]); }
  } catch (e) { me.postMessage({ id: m.id, failed: String(e) }); } finally { f.close(); }
};
