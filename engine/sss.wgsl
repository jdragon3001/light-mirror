// Light spreading sideways under the skin. One pass, no noise, no history.
//
// Input is E/pi with shadows, before albedo; the picture's albedo is multiplied in afterwards, so pores and
// freckles stay sharp. Skin, lips and hands only; everything else is copied.
//
// Kernel: normalised diffusion, R(r) = s (e^{-sr} + e^{-sr/3}) / (8 pi r), s per channel (Christensen &
// Burley 2015), with measured diffuse mean free paths of skin 3.67, 1.37, 0.68 mm (Jensen et al. 2001).
// Distances are real 3D millimetres, so the blur keeps its size when the person leans in and light does
// not leak from nose to cheek.
//!include common
struct Sss { samples: f32, scale: f32, pad: vec2f } // 20 live, 64 film ; 1 = real skin
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var src: texture_2d<f32>;
@group(0) @binding(3) var geo: texture_2d<f32>;
@group(0) @binding(4) var parts0: texture_2d<f32>;
@group(0) @binding(5) var parts1: texture_2d<f32>;
@group(0) @binding(6) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var<uniform> S: Sss;
@group(0) @binding(8) var glow: texture_2d<f32>; // light that came through thin flesh
const DMFP = vec3f(3.67, 1.37, 0.68); // mm

fn flesh(uv: vec2f) -> f32 { let p = textureSampleLevel(parts0, smp, uv, 0); return clamp(p.x + p.w + textureSampleLevel(parts1, smp, uv, 0).w, 0.0, 1.0); }

/// Radius (in 1/s) inside which a share u of the energy falls: exact inverse of
/// 1 - e^{-x}/4 - 3/4 e^{-x/3} (Golubev, SIGGRAPH 2018).
fn burley_radius(u: f32) -> f32 {
  let c = 1.0 - u; let g = 1.0 + 4.0 * c * (2.0 * c + sqrt(1.0 + 4.0 * c * c));
  let n = pow(g, -1.0 / 3.0); let p = g * n * n;
  return 3.0 * log((1.0 + p + n) / (4.0 * c));
}
fn inside(s: vec3f, r: f32) -> vec3f { return 1.0 - 0.25 * exp(-s * r) - 0.75 * exp(-s * r / 3.0); }

@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(dst); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let own = textureLoad(src, id.xy, 0).rgb + textureSampleLevel(glow, smp, uv, 0).rgb; let k = flesh(uv);
  if (k < 0.01) { textureStore(dst, id.xy, vec4f(own, 1)); return; }
  let P = viewPos(F, uv, textureLoad(geo, id.xy, 0).w);
  let toUV = 0.001 * F.focal / -P.z / F.full;              // uv per millimetre
  let r0 = 0.5642 / (toUV.x * f32(sz.x));                  // disc with the area of one texel, mm
  let s = 3.5 / (DMFP * max(S.scale, 1e-3));               // 3.5: Burley's factor at mid albedo
  // The texel's own share is integrated exactly, so sharp shadows survive in blue and green.
  let w0 = inside(s, r0); let u0 = w0.r; let n = i32(S.samples);
  var sum = vec3f(0); var wsum = vec3f(1e-6);
  for (var i = 0; i < n; i++) {
    // Sample the widest channel (red); the others reweight. Golden-angle spiral.
    let u = mix(u0, 0.985, (f32(i) + 0.5) / f32(n)); let r = burley_radius(u) / s.r; let phi = f32(i) * 2.39996323;
    let q = uv + vec2f(cos(phi), sin(phi)) * r * toUV;
    if (any(q < vec2f(0)) || any(q > vec2f(1))) { continue; }
    let r3 = max(distance(viewPos(F, q, textureSampleLevel(geo, smp, q, 0).w), P) * 1000.0, r);
    let pdf = s.r * (exp(-s.r * r) + exp(-s.r * r / 3.0)) / r;
    let w = s * (exp(-s * r3) + exp(-s * r3 / 3.0)) / r3 / pdf * flesh(q);
    sum += (textureSampleLevel(src, smp, q, 0).rgb + textureSampleLevel(glow, smp, q, 0).rgb) * w; wsum += w;
  }
  let side = select(own, sum / wsum, wsum.r > 1e-4);
  textureStore(dst, id.xy, vec4f(mix(own, mix(side, own, w0), k), 1));
}
