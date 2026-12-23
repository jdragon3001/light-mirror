//!include common
struct Dir { d: vec2f, pad: vec2f }
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var src: texture_2d<f32>;
@group(0) @binding(3) var geo: texture_2d<f32>;
@group(0) @binding(4) var parts0: texture_2d<f32>;
@group(0) @binding(5) var parts1: texture_2d<f32>;
@group(0) @binding(6) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var<uniform> D: Dir;
fn skinAt(uv: vec2f) -> f32 { let p = textureSampleLevel(parts0, smp, uv, 0); return clamp(p.x + p.w + textureSampleLevel(parts1, smp, uv, 0).w, 0.0, 1.0); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(dst); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let c = textureLoad(src, id.xy, 0).rgb; let k = skinAt(uv); let g = textureLoad(geo, id.xy, 0).w;
  if (k < 0.01) { textureStore(dst, id.xy, vec4f(c, 1)); return; }
  let mm = 0.001 * F.focal / g / F.full; // uv per millimetre
  let sig = vec3f(2.6, 1.1, 0.7); var s = c; var w = vec3f(1);
  for (var i = 1; i <= 10; i++) { for (var j = -1; j <= 1; j += 2) {
    let x = f32(i * i) / 100.0 * 7.0; let q = uv + D.d * mm * x * f32(j); let dq = textureSampleLevel(geo, smp, q, 0).w;
    let ww = exp(-x * x / (2.0 * sig * sig)) * f32(2 * i) * 0.35 * skinAt(q) * exp(-abs(dq - g) / 0.006);
    s += textureSampleLevel(src, smp, q, 0).rgb * ww; w += ww; } }
  textureStore(dst, id.xy, vec4f(mix(c, s / w, k), 1));
}
