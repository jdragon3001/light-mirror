//!include common
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var color: texture_2d<f32>; // linear light
@group(0) @binding(3) var lamp: texture_2d<f32>;
@group(0) @binding(4) var glow: texture_2d<f32>;
@group(0) @binding(5) var outC: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(6) var mul: texture_2d<f32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outC); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  var c = textureLoad(color, id.xy, 0).rgb * textureLoad(mul, id.xy, 0).rgb + min(textureLoad(lamp, id.xy, 0).rgb, vec3f(400.0)) + textureSampleLevel(glow, smp, uv, 0).rgb * F.noise.x;
  c = select(c, 0.7 + 0.3 * (1.0 - exp(-(c - 0.7) / 0.3)), c > vec3f(0.7));
  textureStore(outC, id.xy, vec4f(linToSrgb(c), 1));
}
