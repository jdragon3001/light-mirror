// How deep is the thing at this pixel? Camera sees only fronts, so the back is guessed:
// a surface surrounded by itself (head, chest) is deep, a finger or a wisp of hair is thin.
//!include common
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var geo: texture_2d<f32>;
@group(0) @binding(3) var alpha: texture_2d<f32>;
@group(0) @binding(4) var outT: texture_storage_2d<r32float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outT); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let d = textureSampleLevel(geo, smp, uv, 0).w;
  // Largest disc of the same surface that fits around this pixel, softly.
  var t = 0.0;
  for (var r = 0; r < 5; r++) {
    let rad = 0.008 * pow(1.75, f32(r)); // 0.8, 1.4, 2.5, 4.3, 7.5 cm
    let ruv = rad * F.focal / max(d, 0.1) / F.full;
    var inside = 0.0;
    for (var k = 0; k < 12; k++) {
      let a = (f32(k) + 0.5 * f32(r & 1)) * PI / 6.0;
      let q = uv + vec2f(cos(a), sin(a)) * ruv;
      let dq = textureSampleLevel(geo, smp, q, 0).w;
      inside += textureSampleLevel(alpha, smp, q, 0).x * (1.0 - smoothstep(0.7 * rad + 0.02, 1.2 * rad + 0.04, abs(dq - d)));
    }
    t += rad * smoothstep(0.55, 1.0, inside / 12.0) * 0.95;
  }
  textureStore(outT, id.xy, vec4f(clamp(t, 0.006, 0.16)));
}
