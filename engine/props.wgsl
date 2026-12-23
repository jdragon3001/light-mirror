// Virtual balls and shards drawn as real geometry, lit by the room picture and by the lamps,
// and hidden behind whatever really stands in front of them.
//!include common
//!include material
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var geoP: texture_2d<f32>;
@group(0) @binding(3) var geoR: texture_2d<f32>;
@group(0) @binding(4) var alpha: texture_2d<f32>;
@group(0) @binding(5) var room: texture_2d<f32>;   // linear picture of the empty room, small mips made by blur chain
@group(0) @binding(6) var roomSoft: texture_2d<f32>;
struct Inst { m0: vec4f, m1: vec4f, m2: vec4f, color: vec4f, mat: vec4f } // rows of a 3x4 matrix; mat: kind, roughness, wobble, seed
@group(0) @binding(7) var<storage, read> inst: array<Inst>;
struct V { @builtin(position) p: vec4f, @location(0) w: vec3f, @location(1) n: vec3f, @location(2) @interpolate(flat) i: u32, @location(3) o: vec3f }
@vertex fn vs(@location(0) pos: vec3f, @location(1) nor: vec3f, @builtin(instance_index) i: u32) -> V {
  let I = inst[i]; let P = vec3f(dot(I.m0.xyz, pos) + I.m0.w, dot(I.m1.xyz, pos) + I.m1.w, dot(I.m2.xyz, pos) + I.m2.w);
  // normals through the cofactor matrix so squashed balls shade right
  let r0 = cross(I.m1.xyz, I.m2.xyz); let r1 = cross(I.m2.xyz, I.m0.xyz); let r2_ = cross(I.m0.xyz, I.m1.xyz);
  var o: V; o.w = P; o.n = normalize(vec3f(dot(r0, nor), dot(r1, nor), dot(r2_, nor)) + 1e-9); o.i = i; o.o = pos;
  let near = 0.05; let far = 12.0; let sx = 2.0 * F.focal / F.full.x; let sy = 2.0 * F.focal / F.full.y;
  o.p = vec4f(P.x * sx, P.y * sy, (-P.z - near) * far / (far - near), -P.z); return o;
}
// Light coming from a direction. The camera saw only the part in front of it; the rest is guessed
// by folding directions back into the picture, softened, which is what the eye accepts on a small ball.
fn env(P: vec3f, d: vec3f, rough: f32) -> vec3f {
  var uv: vec2f;
  if (d.z < -0.15) { let q = P + d * (1.2 / max(-d.z, 0.15)); uv = projUV(F, q); } else { uv = vec2f(0.5 + 0.45 * d.x, 0.5 - 0.45 * d.y); }
  uv = 1.0 - abs(1.0 - fract(uv * 0.5) * 2.0); // mirror repeat
  let sharp = textureSampleLevel(room, smp, uv, 0).rgb; let soft = textureSampleLevel(roomSoft, smp, uv, 0).rgb;
  return mix(sharp, soft, clamp(rough * 1.6, 0.0, 1.0)) * F.roomDim * mix(1.0, 1.35, smoothstep(0.0, 1.0, d.y));
}
fn lampsMirror(P: vec3f, n: vec3f, v: vec3f, f0: f32, rough: f32) -> vec3f {
  var s = vec3f(0); for (var i = 0u; i < min(u32(F.nLights), 4u); i++) { let L = F.lights[i]; if (L.on < 0.5) { continue; }
    let l = Light(L.pos, L.radius, L.rgb);
    if (rough < 0.12) { s += sphere_mirror(P, n, v, l, f0, 0.01 + rough); } else { s += sphere_ggx(P, n, v, l, rough * rough, f0); } } return s; }
fn lampsDiffuse(P: vec3f, n: vec3f) -> vec3f { var s = vec3f(0); for (var i = 0u; i < min(u32(F.nLights), 4u); i++) { let L = F.lights[i]; if (L.on > 0.5) { s += sphere_irradiance(P, n, Light(L.pos, L.radius, L.rgb)); } } return s; }
@fragment fn fs(v: V, @builtin(front_facing) ff: bool) -> @location(0) vec4f {
  let I = inst[v.i]; let kind = I.mat.x; let rough = I.mat.y; let P = v.w; let V_ = normalize(-P); var n = normalize(v.n); let nv = dot(n, V_);
  if (nv < -0.35) { n = -n; } else if (nv < 0.06) { n = normalize(n + V_ * (0.06 - nv)); } // at the very rim the smooth normal can tip away from the eye: lean it back, or it sparkles
  let uv = projUV(F, P); let z = -P.z;
  let a = textureSampleLevel(alpha, smp, uv, 0).x; let gp = textureSampleLevel(geoP, smp, uv, 0).w; let gr = textureSampleLevel(geoR, smp, uv, 0).w;
  let clear = (1.0 - a * smoothstep(-0.004, 0.006, z - gp)) * select(1.0, 1.0 - (1.0 - a) * smoothstep(0.0, 0.02, z - gr - 0.01), gr > 0.05);
  if (clear < 0.01) { discard; }
  let fr = fresnel(0.04, dot(n, V_)); let R = reflect(-V_, n); var c = vec3f(0); var o = 1.0;
  let amb = env(P, n, 1.0) / max(F.ambient, 0.05) * F.ambient;
  if (kind < 0.5) {        // plain: rubber, ping-pong. Object-space seam and speckle keep it from looking like a disc.
    var alb = I.color.rgb; if (I.mat.w > 0.5 && I.mat.w < 1.5) { let seam = abs(v.o.y - 0.32 * sin(3.0 * atan2(v.o.z, v.o.x))); alb *= mix(0.35, 1.0, smoothstep(0.015, 0.035, seam)); }
    c = alb * (amb * 1.0 + lampsDiffuse(P, n)) + env(P, R, rough) * fr * (1.0 - rough) + lampsMirror(P, n, V_, 0.04, rough);
    if (I.mat.w > 1.5) { let d = (1.0 - v.o.y) * length(vec3f(I.m0.y, I.m1.y, I.m2.y)); // wax: the flame shines down into it and fades out along the stick
      c += alb * vec3f(1.0, 0.72, 0.45) * F.lights[0].rgb * (18.0 * exp(-d / 0.014) + 3.0 * exp(-d / 0.045)) * (0.55 + 0.45 * dot(n, V_)); }
  } else if (kind < 1.5) { // metal
    c = I.color.rgb * (env(P, R, rough) + lampsMirror(P, n, V_, 1.0, rough));
  } else if (kind < 2.5) { // glass and water: see the room bent through it
    let ior = select(1.5, 1.33, I.mat.w > 0.5); let t = refract(-V_, n, 1.0 / ior); let back = normalize(t + (-n) * 0.35);
    c = env(P, back, 0.0) * I.color.rgb * (1.0 - fr) + env(P, R, 0.0) * fr + lampsMirror(P, n, V_, 0.04, 0.02)
      + I.color.rgb * lampsMirror(P, -normalize(n + V_ * 0.2), V_, 0.04, 0.1) * 0.5 + I.color.rgb * lampsDiffuse(P, n) * 0.04; o = 0.97;
  } else {                 // glowing thread ball
    c = I.color.rgb; o = 0.0;
  }
  return vec4f(c, o) * clear * vec4f(1, 1, 1, 1);
}
