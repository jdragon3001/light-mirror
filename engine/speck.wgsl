// A loose hair that the matte missed hangs over the head as a black speck once the wall behind it is lit again. A speck is small,
// dark, close above the head, and has the same plain wall all round it. Returns how much to lift it to match that wall.
fn speck(tex: texture_2d<f32>, smp: sampler, F: Frame, uv: vec2f) -> f32 {
  if (F.faceO.w <= 0.0 || F.roomDim >= 1.0) { return 1.0; }
  let X = viewPos(F, uv, -F.faceO.z) - F.faceO.xyz; if (abs(X.x) > 0.14 || X.y < 0.05 || X.y > 0.26) { return 1.0; }
  let c = lum(textureSampleLevel(tex, smp, uv, 0).rgb); var lo = 1e3; var hi = 0.0; var sum = 0.0;
  for (var i = 0; i < 8; i++) { let t = 0.7854 * f32(i) + 0.2; let v = lum(textureSampleLevel(tex, smp, uv + 13.0 * F.full.y / 720.0 * vec2f(cos(t), sin(t)) / F.full, 0).rgb); lo = min(lo, v); hi = max(hi, v); sum += v / 8.0; }
  return mix(1.0, clamp(sum / max(c, 1e-3), 1.0, 8.0), smoothstep(0.6, 0.8, lo / max(hi, 1e-4)) * smoothstep(0.98, 0.93, c / max(sum, 1e-4)) * smoothstep(1.0, 0.7, F.roomDim));
}
