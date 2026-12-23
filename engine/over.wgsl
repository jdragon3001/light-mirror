@group(0) @binding(0) var under: texture_2d<f32>;
@group(0) @binding(1) var top: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(dst); if (any(id.xy >= sz)) { return; }
  let t = textureLoad(top, id.xy, 0); textureStore(dst, id.xy, vec4f(textureLoad(under, id.xy, 0).rgb * (1.0 - t.a) + t.rgb, 1));
}
/// Balls, cords and glass drawn as soft as a webcam draws a real edge: a tent about two pixels wide at 720 lines.
@compute @workgroup_size(8, 8) fn soft(@builtin(global_invocation_id) id: vec3u) {
  let sz = vec2i(textureDimensions(dst)); let p = vec2i(id.xy); if (any(p >= sz)) { return; } let r = max(i32(round(f32(sz.y) / 720.0)), 1); var c = vec4f(0);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { c += textureLoad(top, clamp(p + r * vec2i(x, y), vec2i(0), sz - 1), 0) * f32((2 - abs(x)) * (2 - abs(y))) / 16.0; } }
  textureStore(dst, p, c);
}
