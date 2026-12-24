// The camera's tone curve, both ways. Same numbers as engine/camera.ts: decode() / encode().
// Picture value 0..1 -> sRGB decode -> undo contrast and highlight shoulder -> light in the room (1 = an ordinary white, C.curve.z = where the sensor clips).
struct Cam {
  curve: vec4f,   // contrast, knee, white (light level that reads 255), colour leak between sensor filters when very bright
  ae: vec4f,      // exposure: strength, seconds since last frame, seconds to darken, seconds to brighten
  wb: vec4f,      // white balance: strength, seconds to adapt, share of light spread by the lens, 1 = no history (jump)
  grain: vec4f,   // number of tile layers in time, strength 0..1, 1 = clean-picture history usable, camera frame number
  off: array<vec4f, 8>,  // tile offset x, y, weight: one per past frame, newest first; w of the first = how hard the cleaner works, 1 = full
  sig: array<vec4f, 17>, // noise strength of Y, Cb, Cr at brightness i/16, w = share of the dark tile; in the last one the brightness where this camera burns out, 0 = not known
  patch_: array<vec4f, 24>, // corners of the measuring patches, two per entry
}
const PIV = 0.2140411;
const LW = vec3f(0.299, 0.587, 0.114);
fn toYCC(c: vec3f) -> vec3f { return vec3f(dot(c, LW), dot(c, vec3f(-0.168736, -0.331264, 0.5)), dot(c, vec3f(0.5, -0.418688, -0.081312))); }
fn toRGB(y: vec3f) -> vec3f { return vec3f(y.x + 1.402 * y.z, y.x - 0.344136 * y.y - 0.714136 * y.z, y.x + 1.772 * y.y); }
/// sRGB-decoded picture value -> light
fn undoTone(C: Cam, v: vec3f) -> vec3f {
  let k = C.curve.y; let T = (C.curve.z - k) / (1.0 - k); let u = clamp((v - k) / (1.0 - k), vec3f(0), vec3f(1));
  let t = 2.0 * u / ((1.0 - u) + sqrt((1.0 - u) * (1.0 - u) + 4.0 * u / (T * T)));
  let y = select(max(v, vec3f(0)), k + (1.0 - k) * t, v > vec3f(k));
  return PIV * pow(y / PIV, vec3f(1.0 / C.curve.x));
}
fn decode(C: Cam, e: vec3f) -> vec3f { return undoTone(C, srgbToLin(e)); }
/// light -> picture value, clipped at 1
fn encode(C: Cam, L: vec3f) -> vec3f {
  let k = C.curve.y; let T = (C.curve.z - k) / (1.0 - k); let y = PIV * pow(max(L, vec3f(0)) / PIV, vec3f(C.curve.x));
  let t = clamp((y - k) / (1.0 - k), vec3f(0), vec3f(T));
  return linToSrgb(select(y, k + (1.0 - k) * t * (1.0 + t / (T * T)) / (1.0 + t), y > vec3f(k)));
}
fn sigAt(C: Cam, v: f32) -> vec4f { let x = clamp(v, 0.0, 1.0) * 16.0; let i = u32(min(floor(x), 15.0)); let w = C.sig[16].w; let top = i == 15u;
  let s = vec4f(mix(C.sig[i].xyz, C.sig[i + 1u].xyz, select(x - f32(i), 0.0, top && w > 0.0)), select(mix(C.sig[i].w, C.sig[i + 1u].w, x - f32(i)), 0.0, top));
  return vec4f(mix(s.xyz, C.sig[16].xyz, select(0.0, smoothstep(w - 0.012, w - 0.002, v), w > 0.0)), s.w); }
