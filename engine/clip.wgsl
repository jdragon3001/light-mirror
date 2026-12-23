// Puts back what a clipped picture lost. Near white the three channels stop at different points, so a warm wall reads yellow, then white, in rings;
// dim that and the rings show. Here the colour comes from the nearest bright but unclipped surface (spread by fill.wgsl), the brightness from the
// channel that clipped last, and the middle of a fully white patch rises a little further.
// Result: how many times brighter the light really was, per channel. Exactly 1 away from clipping. The untouched picture is kept beside it (camera.wgsl).
//!include common
//!include curve
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) var<uniform> C: Cam;
@group(0) @binding(2) var color: texture_2d<f32>;   // seed, room: sRGB-decoded picture
@group(0) @binding(3) var alpha: texture_2d<f32>;
@group(0) @binding(4) var pic: texture_2d<f32>;     // main: noise-free picture, picture values Y Cb Cr
@group(0) @binding(5) var tintR: texture_2d<f32>;   // colour of light things nearby: room
@group(0) @binding(6) var tintP: texture_2d<f32>;   // and person
@group(0) @binding(7) var full: texture_2d<f32>;    // small blurred map of what is clipped in all channels
@group(0) @binding(8) var outT: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var outW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var outG: texture_storage_2d<rgba16float, write>;
@group(0) @binding(11) var outL: texture_storage_2d<rgba16float, write>;
@group(0) @binding(12) var<uniform> P: vec4f;       // x: 0 = room, 1 = person
fn hi(e: vec3f) -> f32 { return max(e.r, max(e.g, e.b)); }
fn lo(e: vec3f) -> f32 { return min(e.r, min(e.g, e.b)); }
@compute @workgroup_size(8, 8) fn seed(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outT); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); var c = vec4f(0); var white = 0.0;
  for (var i = 0; i < 16; i++) {
    let q = uv + (vec2f(f32(i % 4), f32(i / 4)) - 1.5) * 0.25 / vec2f(sz); let e = linToSrgb(textureSampleLevel(color, smp, q, 0).rgb);
    let a = textureSampleLevel(alpha, smp, q, 0).x; var o = a; // widest matte nearby: hair edges are half wall, half hair, and would pass for a grey wall
    for (var j = 0; j < 4; j++) { let d = 0.012 * vec2f(cos(1.5708 * f32(j) + 0.785), sin(1.5708 * f32(j) + 0.785)); o = max(o, textureSampleLevel(alpha, smp, q + d, 0).x); }
    let mine = smoothstep(0.7, 1.0, select(1.0 - o, a, P.x > 0.5));
    let w = smoothstep(0.7, 0.86, hi(e)) * (1.0 - smoothstep(0.89, 0.95, hi(e))) * mine * 0.02; let L = decode(C, e); c += vec4f(L / max(lum(L), 1e-3), 1) * w; white += smoothstep(0.88, 1.0, lo(e)) * (1.0 - a);
  }
  // The small weight (0.02) lets many pixels outvote a few odd ones before the fill settles on a colour.
  textureStore(outT, id.xy, c / 16.0); textureStore(outW, id.xy, vec4f(c.a / 16.0)); textureStore(outG, id.xy, vec4f(white / 16.0));
}
fn lost(e: vec3f, tint: vec3f, dome: f32) -> vec3f {
  let t = smoothstep(0.82, 0.97, hi(e)); if (t <= 0.0 || lo(tint) < 0.02) { return vec3f(1); }
  let L = max(decode(C, e), vec3f(1e-3)); let n = tint / lum(tint); let b = L / n; let ok = 1.01 - smoothstep(vec3f(0.86), vec3f(0.985), e);
  let y = max(dot(b, ok) / dot(ok, vec3f(1)), hi(b) * smoothstep(0.9, 0.975, lo(e))) * (1.0 + 0.6 * dome);
  return mix(vec3f(1), n * y / L, t);
}
fn soft(uv: vec2f) -> f32 { let e = 0.7 / vec2f(textureDimensions(full)); return 0.25 * (textureSampleLevel(full, smp, uv + e, 0).r + textureSampleLevel(full, smp, uv - e, 0).r + textureSampleLevel(full, smp, uv + vec2f(e.x, -e.y), 0).r + textureSampleLevel(full, smp, uv + vec2f(-e.x, e.y), 0).r); }
fn capped(c: vec3f) -> vec3f { return c * min(1.0, C.curve.z / max(hi(c), 1e-3)); } // materials need the colour, not the extra brightness
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outG); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let e = clamp(toRGB(textureLoad(pic, id.xy, 0).xyz), vec3f(0), vec3f(1)); let r = textureSampleLevel(tintR, smp, uv, 0).rgb; let p = textureSampleLevel(tintP, smp, uv, 0).rgb;
  // A clipped highlight on a person is half skin, half the colour of the room's light.
  var tint = mix(r, 0.5 * (r + p), textureSampleLevel(alpha, smp, uv, 0).x * step(0.02, lo(p))); if (lo(r) < 0.02) { tint = p; }
  let g = lost(e, tint, soft(uv)); textureStore(outG, id.xy, vec4f(g, 1)); textureStore(outL, id.xy, vec4f(capped(decode(C, e) * g), 1));
}
@compute @workgroup_size(8, 8) fn room(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outL); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let c = textureLoad(color, id.xy, 0).rgb; textureStore(outL, id.xy, vec4f(capped(undoTone(C, c) * lost(linToSrgb(c), textureSampleLevel(tintR, smp, uv, 0).rgb, soft(uv))), 1));
}
