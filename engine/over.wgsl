//!include common
@group(0) @binding(0) var under: texture_2d<f32>;
@group(0) @binding(1) var top: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(dst); if (any(id.xy >= sz)) { return; }
  let t = textureLoad(top, id.xy, 0); textureStore(dst, id.xy, vec4f(textureLoad(under, id.xy, 0).rgb * (1.0 - t.a) + t.rgb, 1));
}
@group(0) @binding(3) var<uniform> F: Frame;
@group(0) @binding(4) var smp: sampler;
/// Balls, cords and glass drawn as soft as a webcam draws a real edge: an edge spread over about three pixels at 720 lines, as measured on 13 webcam clips (1.45 px; lamps were drawn at 1.0), more when the lamp comes close,
/// because a webcam's focus is fixed at about 70 cm (opening 1.6 mm).
@compute @workgroup_size(8, 8) fn soft(@builtin(global_invocation_id) id: vec3u) {
  let sz = vec2i(textureDimensions(dst)); let p = vec2i(id.xy); if (any(p >= sz)) { return; } let near = select(0.0, 0.0008 * F.focal * abs(1.0 / max(-F.lights[0].pos.z, 0.1) - 1.43), F.nLights > 0.5);
  let one = 1.5 * f32(sz.y) / 720.0; let r = max(i32(round(sqrt(one * one + 0.5 * near * near))), 1); var c = vec4f(0);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { c += textureLoad(top, clamp(p + r * vec2i(x, y), vec2i(0), sz - 1), 0) * f32((2 - abs(x)) * (2 - abs(y))) / 16.0; } }
  if (r > 1 && any(c != vec4f(0))) { // wide: fill the gaps between those nine points
    let uv = (vec2f(p) + 0.5) / vec2f(sz); let R = 1.25 * sqrt(one * one + 0.5 * near * near); c = vec4f(0); var w = 0.0;
    for (var i = 0; i < 24; i++) { let q = sqrt((f32(i) + 0.5) / 24.0) * 1.7; let t = 2.39996 * f32(i); let k = exp(-q * q); c += k * textureSampleLevel(top, smp, uv + R * q * vec2f(cos(t), sin(t)) / vec2f(sz), 0); w += k; } c /= w; }
  textureStore(dst, p, c);
}
