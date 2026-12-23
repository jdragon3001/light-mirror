// Push-pull fill: spreads the person's depth and normals outward past the matte, so soft hair
// edges are shaded with the person's own surface and never with an average of person and wall.
//!include common
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var srcGeo: texture_2d<f32>;   // seed: input depth; pull: finer level; push: this level
@group(0) @binding(3) var srcAux: texture_2d<f32>;   // seed: input normal; push: coarser filled level
@group(0) @binding(4) var srcAlpha: texture_2d<f32>; // weights (seed: matte)
@group(0) @binding(5) var outGeo: texture_storage_2d<rgba16float, write>; // nx,ny,nz,depth premultiplied by w
@group(0) @binding(6) var outW: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8) fn seed(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outGeo); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let d = textureSampleLevel(srcGeo, smp, uv, 0).x;
  let n = textureSampleLevel(srcAux, smp, uv, 0).xyz;
  // Only trust the solid inside of the matte: shrink by looking at the neighbours too.
  var a = textureSampleLevel(srcAlpha, smp, uv, 0).x;
  let px = 1.5 / vec2f(sz);
  a = min(a, min(textureSampleLevel(srcAlpha, smp, uv + vec2f(px.x, 0), 0).x, textureSampleLevel(srcAlpha, smp, uv - vec2f(px.x, 0), 0).x));
  a = min(a, min(textureSampleLevel(srcAlpha, smp, uv + vec2f(0, px.y), 0).x, textureSampleLevel(srcAlpha, smp, uv - vec2f(0, px.y), 0).x));
  let w = smoothstep(0.6, 0.97, a) * select(0.0, 1.0, d > 0.05);
  textureStore(outGeo, id.xy, vec4f(normalize(n + vec3f(0, 0, 1e-5)), d) * w);
  textureStore(outW, id.xy, vec4f(w));
}
@compute @workgroup_size(8, 8) fn pull(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outGeo); if (any(id.xy >= sz)) { return; }
  let m = vec2i(textureDimensions(srcGeo)) - 1; let b = vec2i(id.xy) * 2;
  var g = vec4f(0); var w = 0.0;
  for (var y = 0; y < 2; y++) { for (var x = 0; x < 2; x++) {
    let q = min(b + vec2i(x, y), m); g += textureLoad(srcGeo, q, 0); w += textureLoad(srcAlpha, q, 0).x; } }
  let k = min(1.0, w) / max(w, 1e-6); // keep weight saturated so far-away fill stays stable
  textureStore(outGeo, id.xy, g * k); textureStore(outW, id.xy, vec4f(w * k));
}
@compute @workgroup_size(8, 8) fn push(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outGeo); if (any(id.xy >= sz)) { return; }
  let g = textureLoad(srcGeo, id.xy, 0); let w = textureLoad(srcAlpha, id.xy, 0).x;
  let c = textureSampleLevel(srcAux, smp, (vec2f(id.xy) + 0.5) / vec2f(sz), 0);
  textureStore(outGeo, id.xy, g + c * (1.0 - w)); textureStore(outW, id.xy, vec4f(1));
}
