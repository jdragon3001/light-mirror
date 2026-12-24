// What everything is made of, read from the camera picture: albedo without the light that is already there,
// the person's own colour at soft edges, fine relief, and which way hair runs.
//
//  patch  64x36 averages of the skin: colour and normal
//  solve  existing light on skin as 9 spherical harmonics of the normal, least squares, robust
//  base   full resolution: take off old shine, write log brightness for the next pass
//  Shadows of the old light on skin (hard ones too), so they are not taken for skin colour:
//  mom, boxH, boxV, coef  guided filter (He et al. 2010): the smooth part of brightness, following shadow edges
//  level, spread          how bright plain skin is around here, and which half of the face is better lit
//  tint                   skin colour without brightness, smoothed wide: webcam colour noise comes in blotches
//  main   put it together; relief and strand direction from log brightness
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
@group(0) @binding(22) var outW: texture_storage_2d<rgba32float, write>;
@group(0) @binding(10) var parts0: texture_2d<f32>; // skin, hair, eye, lips
@group(0) @binding(11) var parts1: texture_2d<f32>; // cloth, glasses, mouth, hand
@group(0) @binding(12) var patC: texture_2d<f32>;   // rgb skin colour, a = share of skin
@group(0) @binding(13) var patN: texture_2d<f32>;
@group(0) @binding(14) var fit: texture_2d<f32>;    // 0..8 light, 9 mean skin colour, 10 white level
@group(0) @binding(15) var fitOld: texture_2d<f32>;
@group(0) @binding(16) var own: texture_2d<f32>;    // the person's own colour, room taken out at the edge (matte.wgsl)
@group(0) @binding(17) var base: texture_2d<f32>;   // rgb person colour, a = log brightness

@group(0) @binding(18) var wide: texture_2d<f32>;   // input of the box and coef passes
@group(0) @binding(19) var guide: texture_2d<f32>;  // guided filter: slope, offset, weight
@group(0) @binding(20) var lev: texture_2d<f32>;    // x skin brightness around, y brightness of this spot, w known
@group(0) @binding(21) var levC: texture_2d<f32>;
@group(0) @binding(23) var hueT: texture_2d<f32>;   // log(colour / brightness), a = known

/// Where a face can be dark for other reasons than light: brows, beard, sideburns, nostrils, lids. In units of
/// the distance between the pupils. 0 = plain skin, whose brightness is taken to be even.
fn band(v: f32, lo: f32, hi: f32, s: f32) -> f32 { return smoothstep(lo - s, lo + s, v) * (1.0 - smoothstep(hi - s, hi + s, v)); }
fn mayBeDark(P: vec3f, lips: f32) -> f32 {
  if (F.faceO.w <= 0.0) { return max(0.5, lips); }
  let q = (P - F.faceO.xyz) / F.faceO.w; let x = abs(dot(q, F.faceX.xyz)); let y = dot(q, F.faceY.xyz);
  let brow = band(y, 0.16, 0.62, 0.06) * band(x, 0.08, 1.02, 0.06); let beard = band(y, -2.25, -0.86, 0.08) * (1.0 - smoothstep(1.2, 1.35, x));
  let burn = band(y, -1.6, 0.1, 0.1) * band(x, 0.98, 1.3, 0.06); let lids = 0.6 * band(y, -0.2, 0.18, 0.06) * band(x, 0.12, 0.85, 0.06);
  let lipHair = band(y, -1.1, -0.72, 0.05) * (1.0 - smoothstep(0.5, 0.66, x)); // moustache
  let nose = band(y, -0.88, -0.6, 0.05) * (1.0 - smoothstep(0.28, 0.36, x));
  return max(lips, max(max(max(brow, max(beard, lipHair)), max(burn, lids)), nose) * (1.0 - smoothstep(1.6, 2.4, length(q))));
}
const LIFT = 2.5; // keeps squares small enough to subtract
fn bodySkin(uv: vec2f) -> f32 { let p = textureSampleLevel(parts0, smp, uv, 0); return clamp(p.x + p.w + textureSampleLevel(parts1, smp, uv, 0).w, 0.0, 1.0) * smoothstep(0.85, 0.98, textureSampleLevel(alpha, smp, uv, 0).x); }
@compute @workgroup_size(8, 8) fn mom(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outW); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let l = textureSampleLevel(base, smp, uv, 0).a + LIFT; let m = bodySkin(uv); textureStore(outW, id.xy, vec4f(l * m, l * l * m, m, m));
}
fn boxR() -> i32 { let d = select(0.6, -F.faceO.z, F.faceO.w > 0.0); return clamp(i32(round(0.009 * F.focal / d * f32(textureDimensions(wide).x) / F.full.x)), 2, 12); }
fn box(id: vec2u, dir: vec2i) { let sz = vec2i(textureDimensions(outW)); if (any(vec2i(id) >= sz)) { return; } let r = boxR(); var s = vec4f(0);
  for (var i = -r; i <= r; i++) { s += textureLoad(wide, clamp(vec2i(id) + dir * i, vec2i(0), sz - 1), 0); } textureStore(outW, id, s / f32(2 * r + 1)); }
@compute @workgroup_size(8, 8) fn boxH(@builtin(global_invocation_id) id: vec3u) { box(id.xy, vec2i(1, 0)); }
@compute @workgroup_size(8, 8) fn boxV(@builtin(global_invocation_id) id: vec3u) { box(id.xy, vec2i(0, 1)); }
@compute @workgroup_size(8, 8) fn coef(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(outW))) { return; } let t = textureLoad(wide, id.xy, 0); let w = max(t.z, 1e-5); let mu = t.x / w; var v = max(t.y / w - mu * mu, 0.0);
  // Light that falls off evenly across the box is no edge: the mean already follows it. Only what is left over an even slope makes the filter hold on, or it would take the pores along with the slope.
  let r = boxR(); let hi = vec2i(textureDimensions(wide)) - 1; let p = vec2i(id.xy); var lin = 0.0;
  for (var k = 0; k < 2; k++) { let d = select(vec2i(0, r), vec2i(r, 0), k == 0); let a1 = textureLoad(wide, clamp(p + d, vec2i(0), hi), 0); let a0 = textureLoad(wide, clamp(p - d, vec2i(0), hi), 0);
    let s = (a1.x / max(a1.z, 1e-5) - a0.x / max(a0.z, 1e-5)) * step(0.5 * t.z, min(a1.z, a0.z)); lin += s * s / 12.0; }
  v = max(v - lin, 0.1 * v);
  let a = v / (v + 0.03); let m = smoothstep(0.02, 0.2, t.z); textureStore(outW, id.xy, vec4f(a, (1.0 - a) * mu, 1, 0) * m);
}
@compute @workgroup_size(8, 8) fn level(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; } var e = vec4f(0); var c = vec3f(0);
  for (var k = 0; k < 16; k++) {
    let uv = (vec2f(id.xy) + (vec2f(f32(k % 4), f32(k / 4)) + 0.5) / 4.0) / vec2f(sz); let b = textureSampleLevel(base, smp, uv, 0); let m = bodySkin(uv); if (m < 0.01) { continue; }
    let plain = m * (1.0 - mayBeDark(viewPos(F, uv, textureSampleLevel(geoP, smp, uv, 0).w), textureSampleLevel(parts0, smp, uv, 0).w));
    let x = exp(1.2 * b.a) * plain; e += vec4f(x, plain, (b.a + LIFT) * m, m); let y = exp(4.0 * min(b.a, -0.2)) * plain; c += b.rgb / max(lum(b.rgb), 1e-4) * y;
  }
  textureStore(outP, id.xy, e / 16.0); textureStore(outN, id.xy, vec4f(c / 16.0, 0));
}
@compute @workgroup_size(8, 8) fn spread(@builtin(global_invocation_id) id: vec3u) {
  let sz = vec2i(textureDimensions(outP)); if (any(vec2i(id.xy) >= sz)) { return; }
  let ipd = select(vec2f(0.063, 0.6), vec2f(F.faceO.w, -F.faceO.z), F.faceO.w > 0.0); let sg = max(0.45 * ipd.x * F.focal / ipd.y * f32(sz.x) / F.full.x, 1.0);
  let r = min(i32(ceil(sg * 2.2)), 12); var e = vec2f(0); var b = vec2f(0);
  for (var y = -r; y <= r; y++) { for (var x = -r; x <= r; x++) { let q = vec2i(id.xy) + vec2i(x, y); if (any(q < vec2i(0)) || any(q >= sz)) { continue; }
    let t = textureLoad(lev, q, 0); let d = f32(x * x + y * y); e += t.xy * exp(-0.5 * d / (sg * sg)); b += t.zw * exp(-0.6 * d); } }
  textureStore(outP, id.xy, vec4f(log((e.x + 1e-7) / (e.y + 1e-5) + 1e-4) / 1.2, b.x / max(b.y, 1e-4) - LIFT, smoothstep(0.02, 0.2, b.y), step(1e-3, e.y)));
}

fn smoothL(uv: vec2f) -> f32 { let g = textureSampleLevel(guide, smp, uv, 0); let k = g.xy / max(g.z, 1e-4); return k.x * (textureSampleLevel(base, smp, uv, 0).a + LIFT) + k.y - LIFT; }
@compute @workgroup_size(8, 8) fn tint(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  if (bodySkin(uv) < 0.01) { textureStore(outP, id.xy, vec4f(0)); return; }
  let R = 0.009 * F.focal / select(0.6, -F.faceO.z, F.faceO.w > 0.0); let lip = textureSampleLevel(parts0, smp, uv, 0).w; let b0 = smoothL(uv);
  var c = textureSampleLevel(base, smp, uv, 0).rgb; var w = 1.0;
  for (var i = 0; i < 24; i++) {
    let r = R * sqrt((f32(i) + 0.5) / 24.0); let t = 2.39996 * f32(i); let q = uv + r * vec2f(cos(t), sin(t)) / F.full;
    let p = textureSampleLevel(base, smp, q, 0); let db = (smoothL(q) - b0) / 0.45; // beard edge, brow and shadow edge stay
    let k = bodySkin(q) * exp(-db * db) * (1.0 - smoothstep(0.1, 0.5, abs(textureSampleLevel(parts0, smp, q, 0).w - lip))); c += p.rgb * k; w += k;
  }
  c /= w; textureStore(outP, id.xy, vec4f(log((c + 0.002) / (lum(c) + 0.002)), 1) * smoothstep(0.012, 0.06, lum(c)));
}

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

// 32 threads each add up a share of the patches; thread 0 solves. One thread alone took longer than the rest of the skin work together.
const TH = 32u; const TRI = 45u;
var<workgroup> gs: array<array<vec4f, 4>, 32>;            // plain sums per thread
var<workgroup> gA: array<array<f32, 45>, 32>; var<workgroup> gb: array<array<vec3f, 9>, 32>;
var<workgroup> gx: array<vec3f, 9>; var<workgroup> gm: vec4f; // the fit so far; mean colour, weight
@compute @workgroup_size(32) fn solve(@builtin(local_invocation_index) me: u32) {
  let sz = vec2i(textureDimensions(patC)); let cells = u32(sz.x * sz.y); var S = array<vec4f, 4>();
  // The white is read near the head: a bright window across the room says nothing about the light on the face.
  let seenHead = F.faceO.w > 0.0; let toPatch = f32(sz.x) / F.full.x; let headAt = select(0.5 * vec2f(sz), projUV(F, F.faceO.xyz) * vec2f(sz), seenHead); let headR = select(1e3, max(0.25 * F.focal / max(-F.faceO.z, 0.2) * toPatch, 1.5), seenHead);
  for (var c = me; c < cells; c += TH) { let q = vec2i(i32(c) % sz.x, i32(c) / sz.x); let p = textureLoad(patC, q, 0); S[0] += vec4f(p.rgb * p.a, p.a); let y = textureLoad(patN, q, 0).a; let far2 = dot(vec2f(q) - headAt, vec2f(q) - headAt) / (headR * headR); let room = 1.0 - textureSampleLevel(alpha, smp, (vec2f(q) + 0.5) / vec2f(sz), 0).x; let near = room * exp(-0.5 * far2) + 1e-5;
    S[1].x += pow(y, 6.0); S[1].z += near; S[1].w += near * log(y + 0.004); S[1].y += y * y; }
  let ls = vec2i(textureDimensions(lev)); // colour and brightness of this person's well-lit skin
  for (var c = me; c < u32(ls.x * ls.y); c += TH) { let q = vec2i(i32(c) % ls.x, i32(c) / ls.x); S[2] += vec4f(textureLoad(levC, q, 0).rgb, textureLoad(lev, q, 0).y); }
  gs[me] = S; workgroupBarrier();
  if (me == 0u) { var t = vec4f(0); for (var k = 0u; k < TH; k++) { t += gs[k][0]; } let mu = t.rgb / max(t.a, 1e-3); gm = vec4f(mu, t.a); gx[0] = mu; for (var k = 1; k < 9; k++) { gx[k] = vec3f(0); } }
  workgroupBarrier();
  let mean0 = gm.rgb; let W = gm.a; let m = max(lum(mean0), 1e-3);
  // Three rounds: patches far below the fit are beard, brow or cast shadow and count less each time.
  for (var r = 0; r < 3; r++) {
    var A = array<f32, 45>(); var b = array<vec3f, 9>(); let x = gx;
    for (var c0 = me; c0 < cells; c0 += TH) {
      let q = vec2i(i32(c0) % sz.x, i32(c0) / sz.x); let c = textureLoad(patC, q, 0); if (c.a < 0.3) { continue; }
      let f = sh(normalize(textureLoad(patN, q, 0).xyz + vec3f(0, 0, 1e-4)));
      var w = c.a; if (r > 0) { var e = vec3f(0); for (var k = 0; k < 9; k++) { e += x[k] * f[k]; } let d = (lum(c.rgb) - lum(e)) / (m * select(0.25, 0.15, lum(c.rgb) < lum(e))); w /= 1.0 + d * d; }
      var t = 0u; for (var k = 0; k < 9; k++) { b[k] += c.rgb * f[k] * w; for (var j = 0; j <= k; j++) { A[t] += f[k] * f[j] * w; t++; } } }
    gA[me] = A; gb[me] = b; workgroupBarrier();
    if (me == 0u && W > 4.0) {
      var M: array<array<f32, 9>, 9>; var y: array<vec3f, 9>;
      for (var k = 0; k < 9; k++) { for (var h = 0u; h < TH; h++) { y[k] += gb[h][k]; for (var j = 0; j <= k; j++) { M[k][j] += gA[h][k * (k + 1) / 2 + j]; } } }
      // The camera sees few directions: hold what it cannot see near plain, even light.
      for (var k = 1; k < 9; k++) { M[k][k] += W * select(0.02, 0.06, k > 3); } M[0][0] += 1e-3;
      for (var k = 0; k < 9; k++) { for (var j = 0; j <= k; j++) { // Cholesky
        var s = M[k][j]; for (var q = 0; q < j; q++) { s -= M[k][q] * M[j][q]; }
        if (k == j) { M[k][k] = sqrt(max(s, 1e-6)); } else { M[k][j] = s / M[j][j]; } } }
      for (var k = 0; k < 9; k++) { var s = y[k]; for (var q = 0; q < k; q++) { s -= M[k][q] * y[q]; } y[k] = s / M[k][k]; }
      for (var k = 8; k >= 0; k--) { var s = y[k]; for (var q = k + 1; q < 9; q++) { s -= M[q][k] * y[q]; } y[k] = s / M[k][k]; }
      gx = y;
    }
    workgroupBarrier();
  }
  // How hard the old light is: the patches turned away from it show the light from all sides, and what the others have on top of that is the lamp or window.
  // Shadows count in full here, unlike above: a ball beside the face has to be as dark on that side as the face.
  let toL = vec3f(lum(gx[1]), lum(gx[2]), lum(gx[3])); let l0 = toL / max(length(toL), 1e-5); var h0 = vec4f(0); var h1 = vec2f(0);
  for (var c0 = me; c0 < cells; c0 += TH) { let q = vec2i(i32(c0) % sz.x, i32(c0) / sz.x); let c = textureLoad(patC, q, 0); if (c.a < 0.3) { continue; }
    let h = dot(normalize(textureLoad(patN, q, 0).xyz + vec3f(0, 0, 1e-4)), l0); let s = max(h, 0.0); let y = lum(c.rgb); let away = smoothstep(0.05, -0.25, h); h0 += c.a * vec4f(1.0, s, s * s, away); h1 += c.a * y * vec2f(away, s); }
  gs[me][3] = h0; gA[me][0] = h1.x; gA[me][1] = h1.y; workgroupBarrier();
  if (me != 0u) { return; }
  var hs = vec4f(0); var hy = vec2f(0); for (var k = 0u; k < TH; k++) { hs += gs[k][3]; hy += vec2f(gA[k][0], gA[k][1]); }
  let seen = smoothstep(0.02, 0.1, hs.w / max(hs.x, 1e-3)); // little of the shadow side in view: do not guess it black
  let even = clamp(mix(0.35 * m, hy.x / max(hs.w, 1e-3), seen), 0.02 * m, m); let lampPart = max(hy.y - even * hs.y, 0.0) / max(hs.z, 1e-3);
  for (var k = 14; k < 16; k++) { let v = select(vec3f(even, lampPart, 0.0) / m, l0, k == 14); let was = textureLoad(fitOld, vec2i(k, 0), 0); textureStore(outP, vec2i(k, 0), vec4f(mix(v, was.rgb, select(0.0, F.noise.z, was.a > 0.5)), select(0.0, 1.0, W > 4.0))); }
  let x = gx; let mean = mean0; var tone = vec4f(0); var hot = 0.0; var by = vec2f(0); var all2 = 0.0; for (var k = 0u; k < TH; k++) { tone += gs[k][2]; hot += gs[k][1].x; by += gs[k][1].zw; all2 += gs[k][1].y; }
  let peak = log(lum(tone.rgb) / max(tone.a, 1e-4) + 1e-9) / 4.0; let hue = tone.rgb / max(lum(tone.rgb), 1e-9);
  // White level: what a white sheet would read. Set by hand, or guessed from the brightest patches and held
  // to values that leave the skin a possible albedo.
  var white = F.ambient;
  if (white <= 0.0) { white = pow(hot / f32(sz.x * sz.y), 1.0 / 6.0) / 0.6;
    // A bright window across the room says nothing about the light on the face: the walls beside the head do. Walls and furniture send back about a third.
    var backlit = 0.0; if (seenHead) { let beside = clamp(3.2 * exp(by.y / by.x), 0.4 * white, white); backlit = smoothstep(0.8, 0.5, beside / white); white = beside; } if (W > 4.0) { white = clamp(white, m / 0.38, m / mix(0.06, 0.1, backlit)); /* A face against the light is dark-skinned or in shade; brightness cannot tell which. 0.16 made dark-skinned 660c889ca656 light orange, 0.06 made light-skinned 2882d29980db and 71e22a082b30 (p12) dark brown. Test a change on these three and bc8766750010. */ } white = clamp(white, 0.02, 1.2); }
  // Walls stand further from the old light than the person, so by the person's white they read too dark and would
  // take too little of the lamp. Rooms send back about half the light on average; lift them towards that.
  let roomUp = clamp(0.6 * white / max(sqrt(all2 / f32(sz.x * sz.y)), 1e-4), 1.0, 2.1);
  let known = textureLoad(fitOld, vec2i(10, 0), 0).a; let keep = select(0.0, F.noise.z, known > 0.5);
  for (var k = 0; k < 14; k++) {
    var v = vec3f(white); if (k == 13) { v = vec3f(roomUp); } if (k == 11) { v = hue; } if (k == 12) { v = vec3f(peak); } if (k < 9) { v = x[k]; } else if (k == 9) { v = mean; }
    textureStore(outP, vec2i(k, 0), vec4f(mix(v, textureLoad(fitOld, vec2i(k, 0), 0).rgb, keep), select(0.0, 1.0, select(W > 4.0 || k == 10 || k == 13, tone.a > 0.5 || k == 13, k > 10))));
  }
}

@compute @workgroup_size(8, 8) fn mainBase(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let a = clamp(textureSampleLevel(alpha, smp, uv, 0).x, 0.0, 1.0);
  var c = textureLoad(own, id.xy, 0).rgb; // edge already unmixed, matte.wgsl
  // Old shine on skin is white light on top of skin colour: it shows as too much blue for the red.
  let k = skinAt(uv); let mean = textureLoad(fit, vec2i(9, 0), 0);
  if (k > 0.02 && mean.a > 0.5) {
    // Webcams store colour in blocks of 8 or 16 pixels, so the amount is read over a disc 5 mm wide and comes in gently: a hard start or stop draws the blocks on the skin.
    let r0 = 1.12 * clamp(mean.b / max(mean.r, 1e-3), 0.05, 0.85); let R = max(0.005 * F.focal / select(0.6, -F.faceO.z, F.faceO.w > 0.0), 4.0); var q = vec4f(c, 1) * 0.05;
    for (var i = 0; i < 24; i++) { let t = 2.39996 * f32(i); let u = uv + R * sqrt((f32(i) + 0.5) / 24.0) * vec2f(cos(t), sin(t)) / F.full; q += vec4f(textureSampleLevel(color, smp, u, 0).rgb, 1) * skinAt(u) * textureSampleLevel(alpha, smp, u, 0).x; }
    q /= q.w; let m = max(lum(mean.rgb), 1e-3); var s = max((q.b - r0 * q.r) / (1.0 - r0), 0.0); s = s * s / (s + 0.08 * m);
    // Only where it is also brighter than the skin around, so pale or pink skin is left alone.
    s *= smoothstep(0.95, 1.6, lum(q.rgb) / m) * k; let top = 0.6 * min(q.r, min(q.g, q.b)) + 1e-4; s = s / (1.0 + s / top);
    c -= vec3f(min(s, 0.6 * min(c.r, min(c.g, c.b))));
  }
  textureStore(outP, id.xy, vec4f(max(c, vec3f(0)), log(lum(max(c, vec3f(0))) + 0.004)));
}

/// Skin colour here, free of old light. Fine detail stays; the smooth part becomes this person's skin tone, plus
/// real pigment (beard, brow, lip) where a face can have it. Faces are alike left and right, so the pigment is
/// read on whichever side the old light reached better.
struct Spot { var1: f32, fine: f32, b: f32, edge: f32, known: f32, hue: vec3f }
fn spot(uv: vec2f, tone: vec3f, hairy: f32) -> Spot {
  let c = textureSampleLevel(base, smp, uv, 0); let g = textureSampleLevel(guide, smp, uv, 0); let k = g.xy / max(g.z, 1e-4);
  let h = textureSampleLevel(hueT, smp, uv, 0);
  // Pores and stubble stay out of the smooth part, or it would take their contrast with it. Beside an old shadow a step too big for a pore is its edge, and fades out without a threshold that could be seen.
  let e = 1.6 / F.full; var soft = c.a; var sq = c.a * c.a; for (var i = 0; i < 8; i++) { let t = 0.7854 * f32(i); let v = textureSampleLevel(base, smp, uv + e * vec2f(cos(t), sin(t)) * (1.0 + 0.4 * f32(i % 2)), 0).a; soft += v; sq += v * v; }
  soft /= 9.0; let var1 = max(sq / 9.0 - soft * soft, 0.0); let b = k.x * (soft + LIFT) + k.y - LIFT; let step1 = c.a - soft; let most = mix(0.5, mix(0.2, 0.5, hairy), smoothstep(0.7, 0.97, k.x)); let wide1 = soft - b;
  // Where old shine was taken off or the picture is nearly white, what is left is compression, not pores: never make it stronger than it was, and let it go towards white.
  let seen = textureSampleLevel(color, smp, uv, 0).rgb; let kept = clamp((lum(c.rgb) + 0.004) / (lum(seen) + 0.004), 0.3, 1.0) * (1.0 - smoothstep(0.7, 0.95, max(seen.r, max(seen.g, seen.b))));
  let fine = kept * (step1 / (1.0 + pow(abs(step1) / most, 4.0)) + wide1 - 0.6 * max(wide1, 0.0)); /* a bright patch wider than a pore is old shine */
  var hue = h.rgb - h.a * log(tone); hue *= smoothstep(0.55, 0.97, kept) / (1.0 + dot(hue, hue) / 0.12);
  return Spot(var1, fine, b, k.x, smoothstep(0.3, 0.8, g.z), hue);
}
/// Skin under soft light shows its own colour plus a white haze of reflected room, about 5% of white. On dark skin
/// the haze is half of what the camera sees: left in, the lamp would turn it ashy. Measured with tools/truth_ratio.py.
fn skinTone(tone: vec3f, peak: f32, white: f32) -> vec3f {
  let seen = tone * clamp(exp(peak) / (1.12 * white), 0.05, 0.43); let y = lum(seen);
  // No human skin is redder than this; a badly lit face must not turn to clay.
  let c0 = max(seen - 0.045, 0.35 * seen); let plain = max(c0, c0.r * vec3f(1.0, 0.52, 0.36));
  // Between dark and light, brightness alone cannot tell dark, shiny skin from light skin: shine and a white guessed too low lift it. Its colour can. Shine is white, and without it
  // skin this dark is far redder than skin this light (International Skin Spectra Archive, 15256 readings: green is 0.33 of red at 3% and 0.64 at 35%). So as much white comes off as brings
  // it to that line, but stops at the 0.14 where the band starts: skin that looks lighter must not come out darker. Outside the band nothing changes.
  let sure = smoothstep(0.18, 0.21, y) * (1.0 - smoothstep(0.30, 0.42, y));
  let a = 0.30 + 0.97 * y; let B = 1.0 - a - 0.97 * seen.r; let C = seen.r * a - seen.g; let off = clamp((sqrt(max(B * B - 3.88 * C, 0.0)) - B) / 1.94, 0.045, max(0.045, min(0.55 * y, y - 0.14)));
  let c1 = max(seen - off, 0.2 * seen); let d = lum(c1); let dark = max(c1, c1.r * vec3f(1.0, min(0.27 + 0.87 * d, 0.52), min(0.02 + d, 0.36)));
  return mix(plain, dark, sure);
}
/// Skin that the old light hit harder than the skin around takes its colour from there: the light's colour and clipping are in it.
fn plainHue(s: Spot, l: vec4f) -> f32 { return 1.0 - smoothstep(0.05, 0.5, s.b - l.x); }
fn pigment(s: Spot, l: vec4f, peak: f32) -> vec3f { let e = s.b - l.x; let d = min(e + 0.06, 0.0) * 1.03; /* small steps are light, not pigment */ return s.known * clamp(d, -1.9, 0.0) * smoothstep(-3.2, -2.3, e) * smoothstep(-3.0, -2.2, l.y - peak) + s.hue * plainHue(s, l); }
/// A brow is darker than the forehead right above it; old shadow darkens both. How dark that forehead is against plain skin (0 or less), for points round the brow.
fn browShade(P: vec3f) -> f32 {
  if (F.faceO.w <= 0.0) { return 0.0; } let q = (P - F.faceO.xyz) / F.faceO.w; let y = dot(q, F.faceY.xyz); let x = abs(dot(q, F.faceX.xyz)); let near = band(y, 0.16, 0.8, 0.1) * max(smoothstep(0.28, 0.5, y), smoothstep(0.75, 1.0, x)) * (1.0 - smoothstep(1.2, 1.5, x)); /* above and beside the brow; the brow itself keeps its colour */ if (near <= 0.0) { return 0.0; }
  var sum = 0.0; var all = 1e-3;
  for (var i = 0; i < 6; i++) { let u = projUV(F, P + F.faceO.w * (F.faceY.xyz * (0.76 + 0.12 * f32(i / 3) - y) + F.faceX.xyz * 0.12 * (f32(i % 3) - 1.0))); let g = textureSampleLevel(guide, smp, u, 0); let k = g.xy / max(g.z, 1e-4);
    let w = smoothstep(0.7, 0.95, bodySkin(u)); sum += w * (k.x * (textureSampleLevel(base, smp, u, 0).a + LIFT) + k.y - LIFT - textureSampleLevel(lev, smp, u, 0).x); all += w; }
  return min(sum / all, 0.0) * near * min(all, 1.0);
}
fn cleanSkin(uv: vec2f, P: vec3f, lips: f32, white: f32) -> vec3f {
  let tone = textureLoad(fit, vec2i(11, 0), 0).rgb; let peak = textureLoad(fit, vec2i(12, 0), 0).x; let zone = mayBeDark(P, lips); var s = spot(uv, tone, zone * (1.0 - lips)); let l = textureSampleLevel(lev, smp, uv, 0); s.b = min(s.b - browShade(P), max(s.b, l.x));
  var pig = pigment(s, l, peak);
  if (F.faceO.w > 0.0 && zone > 0.01) {
    let M = P - 2.0 * dot(P - F.faceO.xyz, F.faceX.xyz) * F.faceX.xyz; let um = projUV(F, M);
    if (all(um > vec2f(0)) && all(um < vec2f(1))) { let lm = textureSampleLevel(lev, smp, um, 0);
      let t = smoothstep(0.15, 0.7, lm.y - l.y) * lm.z * smoothstep(0.7, 0.95, bodySkin(um)) * (1.0 - smoothstep(0.012, 0.03, abs(textureSampleLevel(geoP, smp, um, 0).w + M.z))); /* the mirror point must be in view, not behind the jaw or ear */ if (t > 0.0) { var o = spot(um, tone, zone); o.b = min(o.b - browShade(M), max(o.b, lm.x)); pig = mix(pig, pigment(o, lm, peak), t); } }
  }
  let L0 = textureSampleLevel(base, smp, uv, 0).a; let noise = 0.0025 * exp(-L0) + 0.003; /* what the cleaner leaves behind */ let fine = s.known * min(exp(L0) / max(exp(L0) - 0.004, 1e-4), 1.6) * s.fine * (1.0 - 0.75 * smoothstep(0.25, 0.8, s.b - l.x)) / (1.0 + noise * noise / max(s.var1, 0.0144)) /* beard hair in shade is stronger than any noise: it stays */;
  return skinTone(tone, peak, white) * exp(mix(s.hue * plainHue(s, l) * mix(0.8, 1.0, zone) * clamp(1.0 - 1.5 * s.edge, 0.0, 1.0), pig, zone) + fine);
}
/// An eye that the old light left in shadow takes the light level of the other eye.
fn eyeLift(uv: vec2f, P: vec3f) -> f32 {
  if (F.faceO.w <= 0.0) { return 1.0; } let um = projUV(F, P - 2.0 * dot(P - F.faceO.xyz, F.faceX.xyz) * F.faceX.xyz); if (any(um < vec2f(0)) || any(um > vec2f(1))) { return 1.0; }
  let l = textureSampleLevel(lev, smp, uv, 0); let m = textureSampleLevel(lev, smp, um, 0); return exp(clamp(0.6 * (m.y - l.y) - 0.1, 0.0, 1.1) * l.z * m.z);
}
/// Nothing sends back more than 92% of the light. All three together, or a bright warm wall would turn white.
fn cap(c: vec3f) -> vec3f { return c * min(1.0, 0.92 / max(max(c.r, c.g), max(c.b, 1e-4))); }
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
  textureStore(outR, id.xy, vec4f(cap(textureSampleLevel(bgColor, smp, uv, 0).rgb / white * max(textureLoad(fit, vec2i(13, 0), 0).x, 1.0)), 1));
  let g = textureSampleLevel(geoP, smp, uv, 0); let n = normalize(g.xyz + vec3f(0, 0, 1e-5));
  if (a < 0.003 || g.w < 0.05) { /* no shape measured here: leave it to the room, or every later step divides by zero */ textureStore(outP, id.xy, vec4f(0)); textureStore(outN, id.xy, vec4f(n, 0.5)); textureStore(outS, id.xy, vec4f(0)); return; }
  let b = textureLoad(base, p, 0); let parts = textureSampleLevel(parts0, smp, uv, 0); let more = undecided(F, viewPos(F, uv, g.w), parts, textureSampleLevel(parts1, smp, uv, 0).x); let hair = parts.y + more.y; let skin = min(skinAt(uv) + more.x, 1.0);
  var alb = b.rgb / white; var shine = 1.0;
  let mean = textureLoad(fit, vec2i(9, 0), 0);
  if (mean.a > 0.5) {
    alb /= mix(oldLight(fit, n), vec3f(1), 0.9 * hair + 0.8 * parts.z);
    if (parts.z > 0.02) { alb *= mix(1.0, eyeLift(uv, viewPos(F, uv, g.w)), parts.z); }
    // Spectacle frames: black plastic reads grey through the lens's haze. Dark goes to black, a silver arm stays.
    let fr = textureSampleLevel(parts1, smp, uv, 0).y; alb *= mix(1.0, smoothstep(0.0, 0.3, lum(alb)), fr);
    // Part of what the photo shows of cloth is white shine off the threads, not their colour, and the lamp adds its own: take the old one off, or black cloth
    // comes out grey. Textile fibres (index about 1.5) mirror 0.04. Not for hair: read with the right camera curve, that made hair too dark on exact renders.
    alb = mix(alb, alb - 0.04 * (1.0 - exp(-max(alb, vec3f(0)) / 0.04)), textureSampleLevel(parts1, smp, uv, 0).x);
    alb *= mix(1.0, 0.55, hair); // hair in the picture is mostly shine, which the fibre model adds itself
    let own = clamp(skin + parts.w, 0.0, 1.0); if (own > 0.01 && textureLoad(fit, vec2i(12, 0), 0).a > 0.5) { var made = cleanSkin(uv, viewPos(F, uv, g.w), parts.w, white);
      // Under even light the photo's own soft shading (eye sockets, creases, under the chin) is no old shadow to remove but
      // depth every lamp will share: keep most of it. Measured on light-stage faces (C12). Under one-sided light take it all out.
      let w0 = vec3f(0.33); let one = length(vec3f(dot(textureLoad(fit, vec2i(1, 0), 0).rgb, w0), dot(textureLoad(fit, vec2i(2, 0), 0).rgb, w0), dot(textureLoad(fit, vec2i(3, 0), 0).rgb, w0))) / max(dot(textureLoad(fit, vec2i(0, 0), 0).rgb, w0), 1e-4);
      made *= pow(clamp(1.1 * lum(b.rgb / white) / max(lum(made), 1e-3), 0.2, 1.15), 0.8 * (1.0 - smoothstep(0.2, 0.5, one)));
      alb = mix(alb, made, own);
      // A smooth mirror patch is what makes skin look like wax. Pores and creases, dark in the picture, hold less shine, the ridges between them more; stubble covers it.
      var around = 0.0; for (var i = 0; i < 8; i++) { let t = 0.7854 * f32(i); let r = select(2.0, 4.5, i % 2 == 1); around += L(p + vec2i(round(r * vec2f(cos(t), sin(t))))) / 8.0; }
      let tone = skinTone(textureLoad(fit, vec2i(11, 0), 0).rgb, textureLoad(fit, vec2i(12, 0), 0).x, white);
      let stubble = smoothstep(0.98, 0.6, lum(alb) / max(lum(tone), 1e-3)) * (1.0 - parts.w);
      shine = mix(1.0, exp(clamp(1.2 * (b.a - around) / (1.0 + pow(0.0025 * exp(-b.a) / 0.03, 2.0)) /* in the dark it is compression blocks, not pores */, -0.9, 0.4)) * (1.0 - 0.7 * stubble), own); }
  }
  // The sheen of cloth sits on the same threads that show in the picture: bright thread, bright sheen. A flat sheen would lay a film over the weave.
  let cloth = textureSampleLevel(parts1, smp, uv, 0).x; if (cloth > 0.02) { var around = b.a; for (var i = 0; i < 8; i++) { let t = 0.7854 * f32(i); let r = select(1.5, 3.0, i % 2 == 1); around += L(p + vec2i(round(r * vec2f(cos(t), sin(t))))); } shine *= mix(1.0, exp(clamp(b.a - around / 9.0, -1.2, 0.6)), cloth); }
  // Towards the hairline fine hairs cover the skin and shade it: exact renders fall to half over the last centimetre. Evened out as skin, it ends in a bright cut instead.
  // The photo shows that fall under any light, so near hair colour and shine follow it, measured against the skin around.
  let bare = clamp(skin * (1.0 - hair), 0.0, 1.0); if (bare > 0.05) {
    var tuft = 0.0; /* from the outside in: most skin has no hair near and stops half way */ var ref2 = vec2f(1e-4 * exp(2.0 * b.a), 1e-4); let R = 0.012 * F.focal / g.w;
    for (var i = 15; i >= 0; i--) { if (i == 8 && tuft == 0.0) { break; } let t = 2.399963 * f32(i); let q = uv + R * sqrt((f32(i) + 0.5) / 16.0) * vec2f(cos(t), sin(t)) / F.full; let m = textureSampleLevel(parts0, smp, q, 0).xy; tuft += m.y / 16.0; if (m.x > 0.5) { ref2 += vec2f(exp(2.0 * textureSampleLevel(base, smp, q, 0).a), 1); } }
    let near = smoothstep(0.0, 0.3, tuft) * bare; let fall = exp(0.8 * clamp(b.a - 0.5 * log(ref2.x / ref2.y), -1.6, 0.0)); alb *= mix(1.0, fall, near); shine *= mix(1.0, 0.6 * fall, near); }
  textureStore(outP, id.xy, vec4f(cap(alb), a));

  // Relief: dark is deep. A dip of h millimetres darkens by about h / 0.6 in log light. Grain is told from
  // pores and creases by size: slopes below what the sensor's noise can make are taken out,
  // and so are steep steps in tone: brows, lips and nostrils are paint or shadow, not bumps.
  let mm = 1000.0 * g.w / F.focal; let lm = exp(b.a);
  let sigma = 0.0012 + 0.0035 * sqrt(lm); let grain = sigma / lm; // log units
  var h = vec2f(0); var s = 1;
  for (var o = 0; o < 3; o++) { let q = grad(p, s); let t = 1.6 * grain * 0.43 / f32(s * s); let e2 = dot(q, q); let paint = sqrt(e2) * f32(s) / 0.10; h += q * e2 / (e2 + t * t + 1e-9) / (1.0 + paint * paint) * array<f32, 3>(0.5, 0.3, 0.2)[o]; s *= 2; }
  let slope = clamp(h * F.detail * 4.0 / mm, vec2f(-0.7), vec2f(0.7)) * (1.0 - parts.z) * smoothstep(0.5, 0.95, a);
  textureStore(outN, id.xy, vec4f(normalize(n + vec3f(-slope.x, slope.y, 0)), 0.5 * shine)); // a = half the share of shine this spot gives

  // Hair direction: the axis along which brightness changes least, over 5x5 slopes.
  var st = vec4f(0);
  if (hair > 0.02) {
    var J = vec3f(0);
    for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
      let q = p + 2 * vec2i(x, y); let d = vec2f(L(q + vec2i(1, 0)) - L(q - vec2i(1, 0)), L(q + vec2i(0, 1)) - L(q - vec2i(0, 1)));
      J += vec3f(d.x * d.x, d.y * d.y, d.x * d.y) * exp(-0.2 * f32(x * x + y * y)); } }
    let dif = J.x - J.y; let r = sqrt(dif * dif + 4.0 * J.z * J.z); let th = 0.5 * atan2(2.0 * J.z, dif + 1e-12) + 0.5 * PI;
    let sure = r / (J.x + J.y + 40.0 * grain * grain + 1e-6);
    var dir = vec2f(cos(th), sin(th)); if (dir.y < 0.0) { dir = -dir; }
    st = vec4f(dir, smoothstep(0.1, 0.6, sure), 0);
  }
  textureStore(outS, id.xy, st);
}
