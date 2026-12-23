// What everything is made of, read from the camera picture: albedo without the light that is already there,
// the person's own colour at soft edges, fine relief, and which way hair runs.
//
//  patch  64x36 averages of the skin: colour and normal
//  solve  existing light on skin as 9 spherical harmonics of the normal, least squares, robust
//  seed   the person's solid colour, spread outward by fill.wgsl's pull and push (for hair edges)
//  base   full resolution: unmix the edge, take off old shine, write log brightness for the next pass
//  main   divide the old light out; relief and strand direction from log brightness
//!include common
//!include oldlight
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var color: texture_2d<f32>;    // linear light
@group(0) @binding(3) var bgColor: texture_2d<f32>;  // linear light
@group(0) @binding(4) var alpha: texture_2d<f32>;
@group(0) @binding(5) var geoP: texture_2d<f32>;
@group(0) @binding(6) var outP: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var outR: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var outN: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var outS: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var parts0: texture_2d<f32>; // skin, hair, eye, lips
@group(0) @binding(11) var parts1: texture_2d<f32>; // cloth, glasses, mouth, hand
@group(0) @binding(12) var patC: texture_2d<f32>;   // rgb skin colour, a = share of skin
@group(0) @binding(13) var patN: texture_2d<f32>;
@group(0) @binding(14) var fit: texture_2d<f32>;    // 0..8 light, 9 mean skin colour, 10 white level
@group(0) @binding(15) var fitOld: texture_2d<f32>;
@group(0) @binding(16) var solid: texture_2d<f32>;  // person's colour, spread past the edge
@group(0) @binding(17) var base: texture_2d<f32>;   // rgb person colour, a = log brightness

fn sh(n: vec3f) -> array<f32, 9> {
  return array<f32, 9>(1.0, n.x, n.y, n.z, n.x * n.y, n.y * n.z, 3.0 * n.z * n.z - 1.0, n.x * n.z, n.x * n.x - n.y * n.y);
}
fn skinAt(uv: vec2f) -> f32 { return clamp(textureSampleLevel(parts0, smp, uv, 0).x + textureSampleLevel(parts1, smp, uv, 0).w, 0.0, 1.0); }

@compute @workgroup_size(8, 8) fn patches(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  var c = vec3f(0); var n = vec3f(0); var w = 0.0; var all = vec3f(0);
  for (var k = 0; k < 64; k++) {
    let uv = (vec2f(id.xy) + (vec2f(f32(k % 8), f32(k / 8)) + 0.5) / 8.0) / vec2f(sz);
    let p = textureSampleLevel(color, smp, uv, 0).rgb; all += p;
    let clipped = smoothstep(0.85, 0.97, max(p.r, max(p.g, p.b)));
    let v = skinAt(uv) * smoothstep(0.9, 1.0, textureSampleLevel(alpha, smp, uv, 0).x) * (1.0 - clipped);
    c += p * v; n += textureSampleLevel(geoP, smp, uv, 0).xyz * v; w += v;
  }
  textureStore(outP, id.xy, vec4f(c / max(w, 1e-4), w / 64.0));
  textureStore(outN, id.xy, vec4f(n / max(w, 1e-4), lum(all) / 64.0));
}

@compute @workgroup_size(1) fn solve() {
  let sz = vec2i(textureDimensions(patC)); var x: array<vec3f, 9>; var mean = vec3f(0); var W = 0.0; var hot = 0.0;
  for (var y = 0; y < sz.y; y++) { for (var i = 0; i < sz.x; i++) { let c = textureLoad(patC, vec2i(i, y), 0); mean += c.rgb * c.a; W += c.a; hot += pow(textureLoad(patN, vec2i(i, y), 0).a, 6.0); } }
  mean /= max(W, 1e-3); let m = max(lum(mean), 1e-3); x[0] = mean;
  if (W > 4.0) {
    // Three rounds: patches far below the fit are beard, brow or cast shadow and count less each time.
    for (var r = 0; r < 3; r++) {
      var A: array<array<f32, 9>, 9>; var b: array<vec3f, 9>;
      for (var y = 0; y < sz.y; y++) { for (var i = 0; i < sz.x; i++) {
        let c = textureLoad(patC, vec2i(i, y), 0); if (c.a < 0.3) { continue; }
        let f = sh(normalize(textureLoad(patN, vec2i(i, y), 0).xyz + vec3f(0, 0, 1e-4)));
        var w = c.a; if (r > 0) { var e = vec3f(0); for (var k = 0; k < 9; k++) { e += x[k] * f[k]; } let d = (lum(c.rgb) - lum(e)) / (m * select(0.25, 0.15, lum(c.rgb) < lum(e))); w /= 1.0 + d * d; }
        for (var k = 0; k < 9; k++) { b[k] += c.rgb * f[k] * w; for (var j = 0; j <= k; j++) { A[k][j] += f[k] * f[j] * w; } } } }
      // The camera sees few directions: hold what it cannot see near plain, even light.
      for (var k = 1; k < 9; k++) { A[k][k] += W * select(0.02, 0.06, k > 3); } A[0][0] += 1e-3;
      for (var k = 0; k < 9; k++) { for (var j = 0; j <= k; j++) { // Cholesky
        var s = A[k][j]; for (var q = 0; q < j; q++) { s -= A[k][q] * A[j][q]; }
        if (k == j) { A[k][k] = sqrt(max(s, 1e-6)); } else { A[k][j] = s / A[j][j]; } } }
      for (var k = 0; k < 9; k++) { var s = b[k]; for (var q = 0; q < k; q++) { s -= A[k][q] * x[q]; } x[k] = s / A[k][k]; }
      for (var k = 8; k >= 0; k--) { var s = x[k]; for (var q = k + 1; q < 9; q++) { s -= A[q][k] * x[q]; } x[k] = s / A[k][k]; }
    }
  }
  // White level: what a white sheet would read. Set by hand, or guessed from the brightest patches and held
  // to values that leave the skin a possible albedo.
  var white = F.ambient;
  if (white <= 0.0) { white = pow(hot / f32(sz.x * sz.y), 1.0 / 6.0) / 0.6; if (W > 4.0) { white = clamp(white, m / 0.38, m / 0.06); } white = clamp(white, 0.02, 1.2); }
  let known = textureLoad(fitOld, vec2i(10, 0), 0).a; let keep = select(0.0, 0.9, F.temporal > 0.0 && known > 0.5);
  for (var k = 0; k < 11; k++) {
    var v = vec3f(white); if (k < 9) { v = x[k]; } else if (k == 9) { v = mean; }
    textureStore(outP, vec2i(k, 0), vec4f(mix(v, textureLoad(fitOld, vec2i(k, 0), 0).rgb, keep), select(0.0, 1.0, W > 4.0 || k == 10)));
  }
}

@compute @workgroup_size(8, 8) fn seed(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let w = smoothstep(0.9, 0.995, textureSampleLevel(alpha, smp, uv, 0).x);
  textureStore(outP, id.xy, vec4f(textureSampleLevel(color, smp, uv, 0).rgb, 1) * w); textureStore(outN, id.xy, vec4f(w));
}

@compute @workgroup_size(8, 8) fn mainBase(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let a = clamp(textureSampleLevel(alpha, smp, uv, 0).x, 0.0, 1.0);
  let C = textureLoad(color, id.xy, 0).rgb; var c = C;
  if (a < 0.995) {
    // C = a*F + (1-a)*B. Solving for F blows up noise and matte errors as a falls, so lean on the solid colour.
    let S = textureSampleLevel(solid, smp, uv, 0).rgb; let B = textureSampleLevel(bgColor, smp, uv, 0).rgb;
    let U = clamp((C - (1.0 - a) * B) / max(a, 0.05), S * 0.35, S * 2.0 + 0.01);
    c = mix(S, U, smoothstep(0.15, 0.85, a));
  }
  // Old shine on skin is white light on top of skin colour: it shows as too much blue for the red.
  let k = skinAt(uv); let mean = textureLoad(fit, vec2i(9, 0), 0);
  if (k > 0.02 && mean.a > 0.5) {
    let r0 = clamp(mean.b / max(mean.r, 1e-3), 0.05, 0.85); let e = 2.0 / F.full; var q = c;
    q += textureSampleLevel(color, smp, uv + vec2f(e.x, e.y), 0).rgb + textureSampleLevel(color, smp, uv + vec2f(-e.x, e.y), 0).rgb + textureSampleLevel(color, smp, uv + vec2f(e.x, -e.y), 0).rgb + textureSampleLevel(color, smp, uv - e, 0).rgb; q /= 5.0;
    let s = (q.b - (r0 * 1.12) * q.r) / (1.0 - r0 * 1.12);
    // Only where it is also brighter than the skin around, so pale or pink skin is left alone.
    c -= vec3f(clamp(s, 0.0, 0.5 * min(c.r, min(c.g, c.b))) * smoothstep(1.05, 1.35, lum(q) / max(lum(mean.rgb), 1e-3)) * k);
  }
  textureStore(outP, id.xy, vec4f(max(c, vec3f(0)), log(lum(max(c, vec3f(0))) + 0.004)));
}

/// Shadows the smooth light cannot explain (under the chin, beside the nose): how dark this patch of skin is
/// against the fit. Beard is dark too but greyer than skin, so it is left alone.
fn castShadow(uv: vec2f, e: vec3f) -> f32 {
  var s = vec4f(0); let px = 0.75 / vec2f(textureDimensions(patC));
  for (var k = 0; k < 9; k++) { let c = textureSampleLevel(patC, smp, uv + vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0) * px, 0); s += vec4f(c.rgb * c.a, c.a); }
  if (s.a < 0.5) { return 1.0; }
  let c = s.rgb / s.a; let m = textureLoad(fit, vec2i(9, 0), 0).rgb;
  let red = (c.r / max(c.b, 1e-3)) / (m.r / max(m.b, 1e-3));
  return mix(1.0, clamp(lum(c) / max(lum(e * m), 1e-3), 0.3, 1.0), 0.7 * smoothstep(0.8, 0.95, red));
}
fn L(p: vec2i) -> f32 { return textureLoad(base, clamp(p, vec2i(0), vec2i(F.full) - 1), 0).a; }
fn grad(p: vec2i, s: i32) -> vec2f { // Sobel at step s, in log units per pixel; y down
  let a = L(p + vec2i(-s, -s)); let b = L(p + vec2i(0, -s)); let c = L(p + vec2i(s, -s)); let d = L(p + vec2i(-s, 0));
  let e = L(p + vec2i(s, 0)); let f = L(p + vec2i(-s, s)); let g = L(p + vec2i(0, s)); let h = L(p + s);
  return vec2f(c + 2.0 * e + h - a - 2.0 * d - f, f + 2.0 * g + h - a - 2.0 * b - c) / (8.0 * f32(s));
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let p = vec2i(id.xy); let a = clamp(textureSampleLevel(alpha, smp, uv, 0).x, 0.0, 1.0);
  let white = textureLoad(fit, vec2i(10, 0), 0).x;
  textureStore(outR, id.xy, vec4f(min(textureSampleLevel(bgColor, smp, uv, 0).rgb / white, vec3f(0.92)), 1));
  let g = textureSampleLevel(geoP, smp, uv, 0); let n = normalize(g.xyz + vec3f(0, 0, 1e-5));
  if (a < 0.003) { textureStore(outP, id.xy, vec4f(0)); textureStore(outN, id.xy, vec4f(n, 0.5)); textureStore(outS, id.xy, vec4f(0)); return; }
  let b = textureLoad(base, p, 0); let parts = textureSampleLevel(parts0, smp, uv, 0); let hair = parts.y; let skin = skinAt(uv);
  var alb = b.rgb / white;
  let mean = textureLoad(fit, vec2i(9, 0), 0);
  if (mean.a > 0.5) {
    var e = oldLight(fit, n); e *= mix(1.0, castShadow(uv, e), skin); alb /= mix(e, vec3f(1), 0.5 * hair + 0.8 * parts.z);
    // Where hardly any light fell the picture holds noise, not colour: lean on the person's average skin.
    // Judged by the light, not the pixel, or eyebrows would turn to skin.
    let seen = smoothstep(0.004, 0.02, lum(e * mean.rgb)); alb = mix(mix(alb, mean.rgb / white, 0.8 * skin), alb, seen);
  }
  textureStore(outP, id.xy, vec4f(min(alb, vec3f(0.92)), a));

  // Relief: dark is deep. A dip of h millimetres darkens by about h / 0.6 in log light. Grain is told from
  // pores and creases by size: slopes below what the sensor's noise can make are taken out,
  // and so are steep steps in tone: brows, lips and nostrils are paint or shadow, not bumps.
  let mm = 1000.0 * g.w / F.focal; let lm = exp(b.a);
  let sigma = max(F.noise.x, 0.0012) + max(F.noise.y, 0.0035) * sqrt(lm); let grain = sigma / lm; // log units
  var h = vec2f(0); var s = 1;
  for (var o = 0; o < 3; o++) { let q = grad(p, s); let t = 1.6 * grain * 0.43 / f32(s * s); let e2 = dot(q, q); let paint = sqrt(e2) * f32(s) / 0.10; h += q * e2 / (e2 + t * t + 1e-9) / (1.0 + paint * paint) * array<f32, 3>(0.5, 0.3, 0.2)[o]; s *= 2; }
  let slope = clamp(h * F.detail * 4.0 / mm, vec2f(-0.7), vec2f(0.7)) * (1.0 - parts.z) * smoothstep(0.5, 0.95, a);
  textureStore(outN, id.xy, vec4f(normalize(n + vec3f(-slope.x, slope.y, 0)), 0.5));

  // Hair direction: the axis along which brightness changes least, over 5x5 slopes.
  var st = vec4f(0);
  if (hair > 0.02) {
    var J = vec3f(0);
    for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
      let q = p + 2 * vec2i(x, y); let d = vec2f(L(q + vec2i(1, 0)) - L(q - vec2i(1, 0)), L(q + vec2i(0, 1)) - L(q - vec2i(0, 1)));
      J += vec3f(d.x * d.x, d.y * d.y, d.x * d.y) * exp(-0.2 * f32(x * x + y * y)); } }
    let dif = J.x - J.y; let r = sqrt(dif * dif + 4.0 * J.z * J.z); let th = 0.5 * atan2(2.0 * J.z, dif) + 0.5 * PI;
    let sure = r / (J.x + J.y + 40.0 * grain * grain + 1e-6);
    var dir = vec2f(cos(th), sin(th)); if (dir.y < 0.0) { dir = -dir; }
    st = vec4f(dir, smoothstep(0.1, 0.6, sure), 0);
  }
  textureStore(outS, id.xy, st);
}
