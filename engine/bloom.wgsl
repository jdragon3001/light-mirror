// Lens glow: energy-conserving pyramid of tent blurs, wide tails like dusty glass.
//!include common
struct B { gain: f32, first: f32, /* brightest a lamp may feed into its halo; 0 = no limit */ most: f32, pad: f32 }
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var add: texture_2d<f32>;
@group(0) @binding(3) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var<uniform> b: B;
@compute @workgroup_size(8, 8) fn down(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(dst); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let e = 1.0 / vec2f(textureDimensions(src)); var c = vec3f(0);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    var t = textureSampleLevel(src, smp, uv + vec2f(f32(x), f32(y)) * e * 1.5, 0).rgb; if (b.most > 0.0) { t *= b.most / max(b.most, max(t.r, max(t.g, t.b))); }
    c += t * f32((2 - abs(x)) * (2 - abs(y))) / 16.0; } }
  textureStore(dst, id.xy, vec4f(c, 1));
}
@compute @workgroup_size(8, 8) fn up(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(dst); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let e = 1.0 / vec2f(textureDimensions(add)); var c = vec3f(0);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    c += textureSampleLevel(add, smp, uv + vec2f(f32(x), f32(y)) * e, 0).rgb * f32((2 - abs(x)) * (2 - abs(y))) / 16.0; } }
  textureStore(dst, id.xy, vec4f((textureLoad(src, id.xy, 0).rgb * (1.0 - b.gain) + c * b.gain), 1));
}
