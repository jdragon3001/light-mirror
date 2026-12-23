// A loose hair that the matte missed hangs over the head as a black speck once the wall behind it is lit again. A speck is small,
// dark, close above the head, and has the same plain wall all round it. Returns what turns it into that wall.
fn speck(tex: texture_2d<f32>, smp: sampler, F: Frame, uv: vec2f) -> vec3f {
  if (F.faceO.w <= 0.0 || F.roomDim >= 1.0) { return vec3f(1); }
  let X = viewPos(F, uv, -F.faceO.z) - F.faceO.xyz; if (abs(X.x) > 0.105 || X.y < 0.05 || X.y > 0.26) { return vec3f(1); }
  let rgb = textureSampleLevel(tex, smp, uv, 0).rgb; let c = lum(rgb); var wall = vec3f(0); var lo = 1e3; var hi = 0.0; var sum = 0.0;
  for (var i = 0; i < 24; i++) { let t = 0.2618 * f32(i) + 0.05; /* close enough that a thin line, a door gap, cannot pass between two of them */ let w = textureSampleLevel(tex, smp, uv + 13.0 * F.full.y / 720.0 * vec2f(cos(t), sin(t)) / F.full, 0).rgb; wall += w / 24.0; let v = lum(w); lo = min(lo, v); hi = max(hi, v); sum += v / 24.0; }
  var close = 0.0; for (var i = 0; i < 8; i++) { let t = 0.7854 * f32(i); close += lum(textureSampleLevel(tex, smp, uv + 6.5 * F.full.y / 720.0 * vec2f(cos(t), sin(t)) / F.full, 0).rgb) / 8.0; } // a hair has the bare wall close by; a keyhole sits in its plate
  return mix(vec3f(1), clamp(wall / max(rgb, vec3f(1e-3)), vec3f(0.5), vec3f(12.0)), smoothstep(0.6, 0.8, lo / max(hi, 1e-4)) * smoothstep(0.98, 0.93, c / max(sum, 1e-4)) * smoothstep(0.7, 0.85, close / max(sum, 1e-4)) * smoothstep(1.0, 0.7, F.roomDim));
}
