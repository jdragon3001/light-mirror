// Shared by every pass. Camera space: +x right, +y up, camera looks along -z, metres.
struct LightU { pos: vec3f, radius: f32, rgb: vec3f, on: f32 }
struct Frame {
  full: vec2f,        // picture size, pixels
  geo: vec2f,         // geometry/shadow grid size
  focal: f32,         // in full-picture pixels
  nLights: f32,
  frame: f32,
  roomDim: f32,       // multiplier on the light that was already there
  rays: f32,
  steps: f32,
  roomFill: f32,      // light returned by the unseen rest of the room
  bounce: f32,        // gain on one-bounce light
  detail: f32,        // strength of recovered surface relief
  ambient: f32,       // how strongly the existing room lights a white surface (linear), for albedo
  temporal: f32,      // 0 = no history
  debug: f32,
  noise: vec4f,       // x: share of light spread by the lens, z: share of the last frame's old-light fit that is kept, 0 on the first frame
  lights: array<LightU, 8>,
  iris: array<vec4f, 2>,  // xyz metres, w = 1 when known
  gaze: vec4f,
  faceO: vec4f,       // midpoint between the eyes, w = distance between pupils (0 = no face)
  faceX: vec4f, faceY: vec4f,  // face axes in camera space
}
const PI = 3.14159265;
fn viewPos(F: Frame, uv: vec2f, d: f32) -> vec3f {
  let p = (uv - 0.5) * F.full / F.focal;
  return vec3f(p.x * d, -p.y * d, -d);
}
fn projUV(F: Frame, p: vec3f) -> vec2f {
  let d = max(-p.z, 1e-4);
  return vec2f(p.x, -p.y) * F.focal / d / F.full + 0.5;
}
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
// Interleaved gradient + R2 sequence: cheap blue-ish noise that differs every frame.
fn ign(p: vec2f, k: f32) -> f32 { let q = p + 5.588238 * k; return fract(52.9829189 * fract(dot(q, vec2f(0.06711056, 0.00583715)))); }
fn r2(i: f32) -> vec2f { return fract(vec2f(0.5) + i * vec2f(0.7548776662, 0.5698402909)); }
fn srgbToLin(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
fn linToSrgb(c: vec3f) -> vec3f { let x = max(c, vec3f(0)); return select(1.055 * pow(x, vec3f(1.0 / 2.4)) - 0.055, x * 12.92, x <= vec3f(0.0031308)); }
fn basis(n: vec3f) -> mat3x3f {
  let s = select(-1.0, 1.0, n.z >= 0.0); let a = -1.0 / (s + n.z); let b = n.x * n.y * a;
  return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n);
}
// Balls and shards in the room, as spheres for shadows and bounce. xyz metres, w radius.
struct Props { n: vec4f, s: array<vec4f, 32>, c: array<vec4f, 32> } // c: colour, w = how much light it stops
