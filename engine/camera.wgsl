// The camera: old light and new light in, the picture this very camera would have made out.
//  new light = exposure * (old light * mul + lamp + lens glow), then the camera's curve.
//  The noise already in a pixel stays and is scaled by what the curve does to it; where the camera shows more noise at the
//  new brightness the missing part is added (same grain size, colour and movement), where it shows less the surplus is removed.
//  Nothing changed = the input, exactly.
//!include common
//!include curve
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var color: texture_2d<f32>;  // light in the room (develop.wgsl)
@group(0) @binding(3) var lamp: texture_2d<f32>;
@group(0) @binding(4) var glow: texture_2d<f32>;
@group(0) @binding(5) var outC: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(6) var mul: texture_2d<f32>;
@group(0) @binding(7) var<uniform> C: Cam;
@group(0) @binding(8) var clean: texture_2d<f32>;  // the same picture without its noise, picture values Y Cb Cr
@group(0) @binding(9) var expo: texture_2d<f32>;   // white balance rgb, log2 exposure
@group(0) @binding(10) var tileD: texture_2d<f32>; // this camera's grain in dark areas: Y Cb Cr, strength 1
@group(0) @binding(11) var tileB: texture_2d<f32>; // and in bright ones
fn grain(p: vec2u, dark: f32) -> vec3f {
  var n = vec3f(0); let a = sqrt(clamp(dark, 0.0, 1.0)); let b = sqrt(1.0 - clamp(dark, 0.0, 1.0));
  for (var i = 0u; i < u32(C.grain.x); i++) { let o = C.off[i]; let q = p + vec2u(o.xy); n += o.z * (a * textureLoad(tileD, q & vec2u(255u), 0).xyz + b * textureLoad(tileB, (q + vec2u(97u, 41u)) & vec2u(255u), 0).xyz); }
  return n;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outC); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let ex = textureLoad(expo, vec2u(0), 0); let k = ex.rgb * exp2(ex.w);
  let L0 = textureLoad(color, id.xy, 0).rgb; let m = textureLoad(mul, id.xy, 0).rgb;
  var add = min(textureLoad(lamp, id.xy, 0).rgb, vec3f(400.0)) * (1.0 - C.wb.z) + textureSampleLevel(glow, smp, uv, 0).rgb * C.wb.z;
  add += C.curve.w * max(lum(add) - C.curve.z, 0.0); // far past clipping every colour turns white
  let e0 = encode(C, L0); let e1 = encode(C, k * (L0 * m + add));
  // How much the change of light and curve stretches the noise that is already there.
  let c0 = textureLoad(clean, id.xy, 0).xyz; let b0 = clamp(toRGB(c0), vec3f(0.004), vec3f(0.996)); let h = 0.004;
  let up = encode(C, k * (decode(C, b0 + h) * m + add)); let mid = encode(C, k * (decode(C, b0) * m + add)); let dn = encode(C, k * (decode(C, b0 - h) * m + add));
  let g = dot(LW, up - dn) / (2.0 * h);
  let s0 = sigAt(C, c0.x); let s1 = sigAt(C, dot(LW, mid)); let have = g * s0.xyz; let want = s1.xyz;
  let changed = smoothstep(0.0005, 0.003, max(max(abs(e1.r - e0.r), abs(e1.g - e0.g)), abs(e1.b - e0.b)));
  let more = sqrt(max(want * want - have * have, vec3f(0))) * grain(id.xy, s1.w);
  let less = (1.0 - min(want / max(have, vec3f(1e-6)), vec3f(1))) * g * (toYCC(e0) - c0);
  let dither = ign(vec2f(id.xy), C.grain.w % 64.0) - 0.5;
  textureStore(outC, id.xy, vec4f(e1 + changed * (C.grain.y * toRGB(more - less) + dither / 255.0), 1));
}
