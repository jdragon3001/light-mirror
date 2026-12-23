// First and last things the camera model does before the light engine runs:
// main: picture -> light in the room, plus the same picture with its noise taken out (materials are read from that, so added light carries no boiling noise).
// room: the empty room, decoded only. patches: small cut-outs for the noise meter. react: exposure and white balance.
//!include common
//!include curve
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) var<uniform> C: Cam;
@group(0) @binding(2) var color: texture_2d<f32>;    // sRGB-decoded picture
@group(0) @binding(3) var hist: texture_2d<f32>;     // last clean picture, picture values, a = how settled
@group(0) @binding(4) var outL: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var outClean: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var outHist: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var outP: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(8) var mul: texture_2d<f32>;
@group(0) @binding(9) var lamp: texture_2d<f32>;     // lamp picture, small copy from the glow pyramid
@group(0) @binding(10) var old: texture_2d<f32>;
@group(0) @binding(11) var outE: texture_storage_2d<rgba32float, write>;
fn near(d: vec3f, s: vec3f, k: f32) -> f32 { let q = d / (s * k); let w = max(1.0 - dot(q, q), 0.0); return w * w; } // 1 = same thing seen through noise, 0 = something else
fn same(d: vec3f, s: vec3f, k: f32) -> f32 { let q = d / (s * k); return 1.0 - smoothstep(0.5, 1.0, dot(q, q)); } // as near(), but certain until half way
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outL); if (any(id.xy >= sz)) { return; }
  let p = vec2i(id.xy); let raw = textureLoad(color, p, 0).rgb; let c = toYCC(linToSrgb(raw)); let s = max(sigAt(C, c.x).xyz, vec3f(0.0012));
  var a = c; var w = 1.0;
  for (var i = 0; i < 20; i++) { // golden-angle disc, wide enough to cross chroma blotches
    let r = 0.9 + 0.36 * f32(i); let t = 2.39996 * f32(i) + 0.6;
    let q = clamp(p + vec2i(round(r * vec2f(cos(t), sin(t)))), vec2i(0), vec2i(sz) - 1);
    let n = toYCC(linToSrgb(textureLoad(color, q, 0).rgb)); let k = near(n - c, s, 4.5); a += n * k; w += k;
  }
  a /= w; var ch = a; w = 1.0;
  for (var i = 0; i < 14; i++) { // colour only, wider: webcam colour noise comes in blotches 10 to 20 pixels across
    let r = 9.0 + 1.1 * f32(i); let t = 2.39996 * f32(i) + 1.9;
    let q = clamp(p + vec2i(round(r * vec2f(cos(t), sin(t)))), vec2i(0), vec2i(sz) - 1);
    let n = toYCC(linToSrgb(textureLoad(color, q, 0).rgb)); let k = near(n - a, s, 4.0); ch += n * k; w += k;
  }
  a = vec3f(a.x, ch.yz / w); let h = textureLoad(hist, p, 0); var settled = 0.0;
  if (C.grain.z > 0.0) { settled = min(h.w + 1.0, 32.0) * same(h.xyz - c, s, 5.0) * same(h.xyz - a, s, 3.6); a = mix(a, h.xyz, settled / (settled + 1.0)); }
  textureStore(outL, p, vec4f(undoTone(C, raw), 1));
  textureStore(outClean, p, vec4f(decode(C, clamp(toRGB(a), vec3f(0), vec3f(1))), 1));
  textureStore(outHist, p, vec4f(a, settled));
}
@compute @workgroup_size(8, 8) fn room(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(outL))) { return; }
  textureStore(outL, id.xy, vec4f(undoTone(C, textureLoad(color, id.xy, 0).rgb), 1));
}
// 40 patches of 64x64 in an 8x5 sheet.
@compute @workgroup_size(8, 8) fn patches(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(outP))) { return; }
  let i = (id.y / 64u) * 8u + id.x / 64u; let v = C.patch_[i / 2u]; let o = select(v.xy, v.zw, (i & 1u) == 1u);
  textureStore(outP, id.xy, vec4f(linToSrgb(textureLoad(color, vec2u(o) + id.xy % 64u, 0).rgb), 1));
}
// Real webcams meter the whole picture, middle first, on values that are already clipped. They only darken here:
// a room dimmed on purpose stays dim.
@compute @workgroup_size(1) fn react(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy > vec2u(0))) { return; }
  var a = vec3f(0); var b = vec3f(0); let full = vec2f(textureDimensions(color)); let W = C.curve.z;
  for (var y = 0; y < 27; y++) { for (var x = 0; x < 48; x++) {
    let uv = (vec2f(f32(x), f32(y)) + 0.5) / vec2f(48, 27); let q = (uv - 0.5) * 2.0; let w = 1.0 - 0.6 * min(dot(q, q) * 0.6, 1.0);
    let c = textureSampleLevel(color, smp, uv, 0).rgb; a += w * c;
    b += w * min(c * textureSampleLevel(mul, smp, uv, 0).rgb + textureSampleLevel(lamp, smp, uv, 0).rgb, vec3f(W));
  } }
  a += 1.0; b += 1.0; let la = lum(a); let lb = lum(b);
  let k = pow(min(la / lb, 1.0), C.ae.x); // brighter picture -> shorter exposure, not all the way
  let lit = clamp((lb - la) / la, 0.0, 1.0); let tint = pow((a / la) / (b / lb), vec3f(C.wb.x * lit));
  let goal = vec4f(clamp(tint / lum(tint), vec3f(0.6), vec3f(1.6)), log2(k)); var now = textureLoad(old, vec2u(0), 0);
  if (C.wb.w > 0.0) { now = goal; } else {
    let e = 1.0 - exp(-C.ae.y / select(C.ae.w, C.ae.z, goal.w < now.w));
    now = vec4f(mix(now.rgb, goal.rgb, 1.0 - exp(-C.ae.y / C.wb.y)), mix(now.w, goal.w, e));
    now = select(now, goal, abs(now - goal) < vec4f(5e-4));
  }
  textureStore(outE, vec2u(0), now);
}
