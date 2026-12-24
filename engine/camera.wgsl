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
@group(0) @binding(12) var gain: texture_2d<f32>;  // how much brighter clipped places really were (clip.wgsl)
@group(0) @binding(11) var tileB: texture_2d<f32>; // and in bright ones
fn grain(p: vec2u, dark: f32) -> vec3f {
  var n = vec3f(0); let a = sqrt(clamp(dark, 0.0, 1.0)); let b = sqrt(1.0 - clamp(dark, 0.0, 1.0));
  for (var i = 0u; i < u32(C.grain.x); i++) { let o = C.off[i]; let q = p + vec2u(o.xy); n += o.z * (a * textureLoad(tileD, q & vec2u(255u), 0).xyz + b * textureLoad(tileB, (q + vec2u(97u, 41u)) & vec2u(255u), 0).xyz); }
  return n;
}
// A webcam's small, touched lens: the glow smears along the wipe marks and is uneven round the lamp, and a faint ghost sits across the middle.
fn lensGlow(uv: vec2f) -> vec3f {
  let g = textureSampleLevel(glow, smp, uv, 0).rgb; let w = vec2f(F.full.y / F.full.x, 1.0); let d = vec2f(0.42, 0.91) * w;
  var o = g;
  for (var i = 0u; i < min(u32(F.nLights), 4u); i++) { let l = F.lights[i]; if (l.on < 0.5 || l.pos.z > -0.1) { continue; }
    let c = projUV(F, l.pos); if (any(c < vec2f(0)) || any(c > vec2f(1))) { continue; } let seen = smoothstep(4.0, 40.0, lum(textureSampleLevel(lamp, smp, c, 0).rgb)); if (seen <= 0.0) { continue; }
    let v = (uv - c) / w; let a = atan2(v.y, v.x + 1e-9); let turn = 5.0 * c.x + 3.0 * c.y; // other smears lie in the way when the lamp stands elsewhere
    o *= 1.0 + seen * smoothstep(0.02, 0.12, length(v)) * (0.13 * sin(3.0 * a + 0.7 + turn) + 0.08 * sin(7.0 * a + 2.1 - 2.0 * turn) + 0.05 * sin(17.0 * a + 3.0 * turn));
    if (length(v) < 0.22) { var s = vec3f(0); let j = 0.5 * ign(uv * F.full, 0.0); for (var i = -14; i <= 14; i++) { let t = f32(i) + j; s += textureSampleLevel(glow, smp, uv + d * t * 0.0075, 0).rgb * exp(-0.22 * abs(t)); } o += seen * 0.009 * s * smoothstep(0.22, 0.06, length(v)); }
    let q = length((uv - (vec2f(1.0) - c)) / w) / 0.022; o += seen * l.rgb * vec3f(0.25, 1.0, 0.75) * 0.035 * smoothstep(1.0, 0.55, q); }
  return o;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outC); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let ex = textureLoad(expo, vec2u(0), 0); let k = ex.rgb * exp2(ex.w);
  let L0 = textureLoad(color, id.xy, 0).rgb; var m = textureLoad(mul, id.xy, 0).rgb;
  // Unchanged light keeps the picture as it was; the dimmer it gets, the more of what clipping hid comes back.
  let dimmer = 1.0 - max(m.r * k.r, max(m.g * k.g, m.b * k.b)); m *= mix(vec3f(1), textureLoad(gain, id.xy, 0).rgb, smoothstep(0.0, 0.35, dimmer));
  // A webcam's lens and scaling draw no edge sharper than about two pixels; a lamp cut out sharper than the room looks pasted in. Lit skin and walls carry the picture's own softness already.
  var seen = textureLoad(lamp, id.xy, 0).rgb; var soft = 0.25 * min(seen, vec3f(400.0)); var top = lum(seen); let step1 = 1.25 * F.full.y / 720.0 / F.full;
  for (var i = 0; i < 8; i++) { let t = 0.7854 * f32(i); let o = min(textureSampleLevel(lamp, smp, uv + step1 * vec2f(cos(t), sin(t)) * select(1.0, 1.4, i % 2 == 1), 0).rgb, vec3f(400.0)); soft += o * select(0.125, 0.0625, i % 2 == 1); top = max(top, lum(o)); }
  seen = mix(seen, soft, smoothstep(2.0, 12.0, top));
  var add = min(seen, vec3f(400.0)) * (1.0 - C.wb.z) + lensGlow(uv) * C.wb.z;
  add += C.curve.w * max(lum(add) - C.curve.z, 0.0); // far past clipping every colour turns white
  let e0 = encode(C, L0); let e1 = encode(C, k * (L0 * m + add));
  // How much the change of light and curve stretches the noise that is already there.
  let q0 = textureLoad(clean, id.xy, 0); let c0 = q0.xyz; let b0 = clamp(toRGB(c0), vec3f(0.004), vec3f(0.996)); let h = 0.004;
  let d0 = decode(C, b0); let dp = decode(C, b0 + h); let dn = decode(C, b0 - h); let mid = encode(C, k * (d0 * m + add));
  let g = dot(LW, encode(C, k * (dp * m + add)) - encode(C, k * (dn * m + add))) / (2.0 * h);
  // The lamp's light is read off the cleaned picture; a little noise survives cleaning and comes back with the light.
  let gl = dot(LW, encode(C, k * (d0 * m + add * dp / d0)) - encode(C, k * (d0 * m + add * dn / d0))) / (2.0 * h) * min(lum(m), 1.0);
  let s0 = sigAt(C, c0.x); let s1 = sigAt(C, dot(LW, mid)); let have = g * s0.xyz; let want = s1.xyz;
  let changed = smoothstep(0.0005, 0.003, max(max(abs(e1.r - e0.r), abs(e1.g - e0.g)), abs(e1.b - e0.b)));
  let burn = C.sig[16].w; let flat = select(0.0, smoothstep(burn - 0.012, burn - 0.002, dot(LW, mid)), burn > 0.0); // where this camera burns out it shows neither grain nor dither
  let even = (1.0 - smoothstep(0.7, 1.4, want.x * 255.0) * C.grain.y) * (1.0 - flat); // share of dither: grain above about one 8-bit step hides the steps by itself, and dither on top made it too fine; fainter grain would be rounded away without it
  let left = gl * gl * s0.xyz * s0.xyz * mix(0.9, 0.25, smoothstep(0.3, 1.0, C.off[0].w)) / (1.0 + q0.w / 8.0) + vec3f(1.3e-6 * (1.0 + even * even), 0.0, 0.0); // rounding to 8 bits, and dither
  let more = sqrt(max(want * want - have * have - left, vec3f(0))) * grain(id.xy, s1.w);
  let less = (1.0 - min(want / max(have, vec3f(1e-6)), vec3f(1))) * g * (toYCC(e0) - c0);
  let dither = (ign(vec2f(id.xy), C.grain.w % 64.0) - 0.5) * even;
  textureStore(outC, id.xy, vec4f(e1 + changed * (C.grain.y * toRGB(more - less) + dither / 255.0), 1));
}
