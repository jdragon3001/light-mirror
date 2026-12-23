@group(0) @binding(0) var under: texture_2d<f32>;
@group(0) @binding(1) var top: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(dst); if (any(id.xy >= sz)) { return; }
  let t = textureLoad(top, id.xy, 0); textureStore(dst, id.xy, vec4f(textureLoad(under, id.xy, 0).rgb * (1.0 - t.a) + t.rgb, 1));
}
