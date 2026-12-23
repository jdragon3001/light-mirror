// Edge-stopping smoothing of the shadow masks (a-trous), plus history for live video.
//!include common
struct Pass { step: f32, person: f32, hist: f32, pad: f32 }
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var src: texture_2d<f32>;
@group(0) @binding(3) var geo: texture_2d<f32>;
@group(0) @binding(4) var hist: texture_2d<f32>;
@group(0) @binding(5) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var<uniform> P: Pass;
@compute @workgroup_size(8, 8) fn atrous(@builtin(global_invocation_id) id: vec3u) {
  let sz = vec2i(textureDimensions(dst)); let p = vec2i(id.xy); if (any(p >= sz)) { return; }
  let g = textureLoad(geo, p, 0); let nn = normalize(g.xyz); let c = textureLoad(src, p, 0);
  var s = vec4f(0); var w = 0.0;
  let k = array<f32, 3>(0.375, 0.25, 0.0625);
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let q = clamp(p + vec2i(x, y) * i32(P.step), vec2i(0), sz - 1);
    let gq = textureLoad(geo, q, 0);
    let wd = exp(-abs(gq.w - g.w) / (0.004 * P.step + 0.002)) * pow(max(dot(normalize(gq.xyz), nn), 0.0), 8.0);
    let ww = k[abs(x)] * k[abs(y)] * wd; s += textureLoad(src, q, 0) * ww; w += ww; } }
  textureStore(dst, id.xy, select(c, s / max(w, 1e-5), w > 1e-4));
}
@compute @workgroup_size(8, 8) fn temporal(@builtin(global_invocation_id) id: vec3u) {
  let sz = vec2i(textureDimensions(dst)); let p = vec2i(id.xy); if (any(p >= sz)) { return; }
  let c = textureLoad(src, p, 0); var mn = c; var mx = c; var m = vec4f(0); var m2 = vec4f(0);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = textureLoad(src, clamp(p + vec2i(x, y) * 2, vec2i(0), sz - 1), 0); m += q; m2 += q * q; } }
  m /= 9.0; let sd = sqrt(max(m2 / 9.0 - m * m, vec4f(0)));
  let h = clamp(textureLoad(hist, p, 0), m - sd * 1.25 - 0.02, m + sd * 1.25 + 0.02);
  textureStore(dst, id.xy, mix(c, h, P.hist));
}
