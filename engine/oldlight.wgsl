/// The light that was already there, on a surface facing n, as a multiple of what skin gets on average.
fn oldLight(fit: texture_2d<f32>, n: vec3f) -> vec3f {
  let m = textureLoad(fit, vec2i(9, 0), 0); if (m.a < 0.5) { return vec3f(1); }
  let f = array<f32, 9>(1.0, n.x, n.y, n.z, n.x * n.y, n.y * n.z, 3.0 * n.z * n.z - 1.0, n.x * n.z, n.x * n.x - n.y * n.y);
  var e = vec3f(0); for (var k = 0; k < 9; k++) { e += textureLoad(fit, vec2i(k, 0), 0).rgb * f[k]; }
  return clamp(e / max(m.rgb, vec3f(1e-3)), vec3f(0.3), vec3f(2.6));
}
