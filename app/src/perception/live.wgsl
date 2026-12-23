// Live G-buffer on the GPU: puts the network's square view back into the picture, sharpens the matte along the
// picture's own edges, steadies everything over time, makes depth agree with the normals, and keeps the empty room.
struct Live {
  full: vec2f, geo: vec2f,         // picture and geometry sizes
  crop: vec4f,                     // square view in picture uv: x, y, w, h
  r0: vec4f, r1: vec4f, r2: vec4f, // rows: network camera -> our camera. w: distance (m), steepness, middle depth
  mov: vec4f, moveO: vec4f,       // this frame's uv -> last frame's uv: 2x2 and offset. moveO.z = 1 when history is valid, .w = matte gain
  o: vec4f,                        // focal in picture heights, frame count, room learning rate, person known
}
@group(0) @binding(0) var<uniform> L: Live;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var a: texture_2d<f32>;
@group(0) @binding(3) var b: texture_2d<f32>;
@group(0) @binding(4) var c: texture_2d<f32>;
@group(0) @binding(5) var d: texture_2d<f32>;
@group(0) @binding(6) var o16: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var p16: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var o32: texture_storage_2d<r32float, write>;
@group(0) @binding(9) var o8: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(10) var p8: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(11) var<uniform> S: vec4f;
@group(0) @binding(12) var<uniform> J: array<vec4f, 43>; // hands in the newest picture. [0]: how many, width / height. Then 21 points each: uv

fn lin(x: vec3f) -> vec3f { return select(pow((x + 0.055) / 1.055, vec3f(2.4)), x / 12.92, x <= vec3f(0.04045)); }
fn inCrop(uv: vec2f) -> vec2f { return (uv - L.crop.xy) / L.crop.zw; }
// Fades out at the sides of the view, but not where the view ends with the picture.
fn inside(q: vec2f) -> f32 {
  let lo = select(q, vec2f(1), L.crop.xy <= vec2f(0.002)); let hi = select(1.0 - q, vec2f(1), L.crop.xy + L.crop.zw >= vec2f(0.998)); let e = min(lo, hi); return smoothstep(0.0, 0.03, min(e.x, e.y));
}
fn past(uv: vec2f) -> vec2f { return vec2f(dot(L.mov.xy, uv - 0.5), dot(L.mov.zw, uv - 0.5)) + 0.5 + L.moveO.xy; }

// ---- Carrying the shape forward. The networks are slower than the camera, so the newest picture is shown at once and the last
// finished shape is moved onto it. "Key" = the picture that shape came from. Flow = where in the key a spot of the newest picture was (uv).
// small: a = picture or finer level -> o16, a few times smaller
@compute @workgroup_size(8, 8) fn small(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let px = 1.0 / vec2f(sz); let uv = (vec2f(id.xy) + 0.5) * px; var v = vec3f(0);
  for (var y = 0; y < 4; y++) { for (var x = 0; x < 4; x++) { v += textureSampleLevel(a, smp, uv + (vec2f(f32(x), f32(y)) - 1.5) * 0.25 * px, 0).rgb; } }
  textureStore(o16, id.xy, vec4f(v / 16.0, 1.0));
}
// The same from the camera picture, as logarithms: what the search below compares.
@compute @workgroup_size(8, 8) fn first(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let px = 1.0 / vec2f(sz); let uv = (vec2f(id.xy) + 0.5) * px; var v = vec3f(0);
  for (var y = 0; y < 4; y++) { for (var x = 0; x < 4; x++) { v += textureSampleLevel(a, smp, uv + (vec2f(f32(x), f32(y)) - 1.5) * 0.25 * px, 0).rgb; } }
  textureStore(o16, id.xy, vec4f(0.35 * log(v / 16.0 + 0.04), 1.0));
}
// A webcam sets its exposure anew while the last shape is still carried, and a face that is 30% darker must not be matched to the darker skin next to it. So first:
// how much has each brightness changed since the key? a = newest, b = key, both at the smallest size -> 16 steps of brightness, each with the shift most of its spots agree on (what moved is left out).
fn grey(c: vec3f) -> f32 { return clamp((dot(c, vec3f(0.3, 0.6, 0.1)) + 1.13) / 1.15, 0.0, 1.0); }
@compute @workgroup_size(16) fn tone(@builtin(global_invocation_id) id: vec3u) {
  if (id.x > 15u) { return; } let sz = vec2i(textureDimensions(a)); let at = (f32(id.x) + 0.5) / 16.0; var s = vec3f(0);
  for (var turn = 0; turn < 4; turn++) { let r = array<f32, 4>(0.3, 0.13, 0.06, 0.035)[turn]; var sum = vec4f(0);
    for (var y = 0; y < sz.y; y++) { for (var x = y & 1; x < sz.x; x += 2) { let I = textureLoad(a, vec2i(x, y), 0).rgb; let g = (grey(I) - at) / 0.06; let t = I - textureLoad(b, vec2i(x, y), 0).rgb; let far = dot(t - s, t - s) / (r * r); sum += vec4f(t, 1) * exp(-0.5 * g * g) / ((1.0 + far) * (1.0 + far)); } }
    s = sum.rgb / (sum.w + 0.5); }
  textureStore(o16, vec2u(id.x, 0u), vec4f(s, 1));
}
fn differ(p: vec2f, m: vec2f, px: vec2f, s: vec3f) -> f32 { var e = 0.0; // 5 x 5 patch, capped so that a covered corner does not decide. s = the shift of this brightness
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) { let q = p + vec2f(f32(x), f32(y)) * px; let t = textureSampleLevel(a, smp, q, 0).rgb - textureSampleLevel(b, smp, q + m, 0).rgb - s; e += min(dot(t, t), 0.03); } } return e; }
// a = newest at this size, b = key at this size, c = flow so far (coarser, or the last frame's); S.x = search radius, S.y = 1 when c holds something, d = the shift of each brightness
@compute @workgroup_size(8, 8) fn flow(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let px = 1.0 / vec2f(sz); let uv = (vec2f(id.xy) + 0.5) * px;
  let s = textureSampleLevel(d, smp, vec2f(grey(textureLoad(a, id.xy, 0).rgb), 0.5), 0).rgb; var m = vec2f(0); var best = differ(uv, m, px, s) - 0.0004;
  if (S.y > 0.5) { let r = 1.5 / vec2f(textureDimensions(c)); for (var i = 0; i < 5; i++) { let o = vec2f(select(0.0, f32(1 - 2 * (i & 1)), i == 1 || i == 2), select(0.0, f32(1 - 2 * (i & 1)), i > 2)); let k = textureSampleLevel(c, smp, uv + o * r, 0).xy; let e = differ(uv, k, px, s); if (e < best) { best = e; m = k; } } }
  let R = i32(S.x); let m0 = m;
  for (var y = -R; y <= R; y++) { for (var x = -R; x <= R; x++) { if (x == 0 && y == 0) { continue; } let k = m0 + vec2f(f32(x), f32(y)) * px; let e = differ(uv, k, px, s) + 0.0006 * f32(x * x + y * y); if (e < best) { best = e; m = k; } } }
  // between the pixels: a parabola through the neighbours' errors
  let l = differ(uv, m - vec2f(px.x, 0), px, s); let g = differ(uv, m + vec2f(px.x, 0), px, s); let u = differ(uv, m - vec2f(0, px.y), px, s); let h = differ(uv, m + vec2f(0, px.y), px, s); let e0 = differ(uv, m, px, s);
  m += 0.5 * px * clamp(vec2f((l - g) / max(l + g - 2.0 * e0, 1e-5), (u - h) / max(u + h - 2.0 * e0, 1e-5)), vec2f(-1), vec2f(1)) * smoothstep(0.0, 0.0015, min(l + g, u + h) - 2.0 * e0);
  textureStore(o16, id.xy, vec4f(m, best, 1.0));
}
// The neighbour that agrees best with all the others, weighted by likeness of colour: removes stray vectors, keeps the outline. a = newest at this size, c = flow
@compute @workgroup_size(8, 8) fn calm(@builtin(global_invocation_id) id: vec3u) {
  let sz = vec2i(textureDimensions(o16)); let p = vec2i(id.xy); if (any(p >= sz)) { return; } let I = textureLoad(a, p, 0).rgb; var f: array<vec3f, 9>; var n = 0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let q = clamp(p + vec2i(x, y) * 2, vec2i(0), sz - 1); let t = textureLoad(a, q, 0).rgb - I; f[n] = vec3f(textureLoad(c, q, 0).xy, exp(-dot(t, t) / 0.006) + 0.02); n++; } }
  var m = f[4].xy; var best = 1e9; for (var i = 0; i < 9; i++) { var e = 0.0; for (var j = 0; j < 9; j++) { e += f[j].z * distance(f[i].xy, f[j].xy); } if (e < best) { best = e; m = f[i].xy; } }
  var sum = vec3f(0); for (var i = 0; i < 9; i++) { let w = f[i].z * exp(-pow(distance(f[i].xy, m) * 200.0, 2.0)); sum += vec3f(f[i].xy, 1) * w; } textureStore(o16, id.xy, vec4f(sum.xy / max(sum.z, 1e-6), 0, 1));
}
// a = key geometry, d = flow -> o16 on the newest picture
@compute @workgroup_size(8, 8) fn carry(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let g = textureSampleLevel(a, smp, uv + textureSampleLevel(d, smp, uv, 0).xy, 0); textureStore(o16, id.xy, vec4f(normalize(g.xyz + vec3f(0, 0, 1e-5)), g.w));
}
// Bones of a hand: from, to, radius in palm widths. Real finger widths: a wide stroke would reach the cheek behind a thumb.
const BONES = array<vec3f, 24>(vec3f(1, 2, .24), vec3f(2, 3, .22), vec3f(3, 4, .21), vec3f(5, 6, .19), vec3f(6, 7, .19), vec3f(7, 8, .19), vec3f(9, 10, .19), vec3f(10, 11, .19), vec3f(11, 12, .19), vec3f(13, 14, .19), vec3f(14, 15, .19), vec3f(15, 16, .19), vec3f(17, 18, .19), vec3f(18, 19, .19), vec3f(19, 20, .19),
  vec3f(0, 1, .32), vec3f(1, 5, .26), vec3f(0, 5, .3), vec3f(0, 9, .3), vec3f(0, 13, .3), vec3f(0, 17, .3), vec3f(5, 9, .24), vec3f(9, 13, .24), vec3f(13, 17, .24));
// How much this spot belongs to a hand: close to a bone, and not far behind it. c = geometry on the newest picture
fn handAt(uv: vec2f, z: f32) -> f32 {
  var best = 0.0; let k = vec2f(J[0].y, 1); let p = uv * k;
  for (var h = 0; h < i32(J[0].x); h++) { let o = 1 + h * 21; let s = max(distance(J[o + 5].xy * k, J[o + 17].xy * k), 0.72 * distance(J[o].xy * k, J[o + 9].xy * k)); if (distance(p, J[o + 9].xy * k) > 3.2 * s) { continue; }
    for (var i = 0; i < 24; i++) { let b = BONES[i]; let A = J[o + i32(b.x)].xy * k; let d = J[o + i32(b.y)].xy * k - A; let q = A + d * clamp(dot(p - A, d) / max(dot(d, d), 1e-8), 0.0, 1.0); let m = clamp((b.z + 0.05 - distance(p, q) / s) / 0.06, 0.0, 1.0);
      if (m > best) { best = max(best, m * clamp((0.055 - (z - textureSampleLevel(c, smp, q / k, 0).w)) / 0.025, 0.0, 1.0)); } } }
  return best;
}
// a, b = key parts, c = geometry on the newest picture, d = flow -> o8, p8
@compute @workgroup_size(8, 8) fn carryParts(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o8); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let q = uv + textureSampleLevel(d, smp, uv, 0).xy; var A = textureSampleLevel(a, smp, q, 0); var B = textureSampleLevel(b, smp, q, 0); let h = handAt(uv, textureSampleLevel(c, smp, uv, 0).w); B.a = A.r * h; A.r *= 1.0 - h; textureStore(o8, id.xy, A); textureStore(p8, id.xy, B);
}

// a = camera frame as sent -> o16 linear light
@compute @workgroup_size(8, 8) fn color(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(o16))) { return; }
  textureStore(o16, id.xy, vec4f(lin(textureLoad(a, id.xy, 0).rgb), 1.0));
}

// Colour-guided matte (He's guided filter, coefficients at the network's size, applied at full size).
// a = newest frame, b = network matte of the key, d = flow. S.x = radius. First the local means, then the line that fits matte to colour.
@compute @workgroup_size(8, 8) fn fit(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; }
  let q0 = (vec2f(id.xy) + 0.5) / vec2f(sz); let px = 1.0 / vec2f(sz);
  var m = vec3f(0); var p = 0.0; var mp = vec3f(0); var rr = vec3f(0); var gb = vec3f(0); var n = 0.0; var lo = 1.0; var hi = 0.0; // rr: xx xy xz, gb: yy yz zz
  let R = i32(S.x);
  for (var y = -R; y <= R; y++) { for (var x = -R; x <= R; x++) {
    let q = q0 + vec2f(f32(x), f32(y)) * px; let at = L.crop.xy + q * L.crop.zw; let I = textureSampleLevel(a, smp, at, 0).rgb; let v = textureSampleLevel(b, smp, inCrop(at + textureSampleLevel(d, smp, at, 0).xy), 0).x;
    if (abs(x) < 3 && abs(y) < 3) { lo = min(lo, v); hi = max(hi, v); } m += I; p += v; mp += I * v; rr += I.x * I; gb += vec3f(I.y * I.y, I.y * I.z, I.z * I.z); n += 1.0; } }
  m /= n; p /= n; mp = mp / n - m * p; let e = 6e-4;
  let xx = rr.x / n - m.x * m.x + e; let xy = rr.y / n - m.x * m.y; let xz = rr.z / n - m.x * m.z; let yy = gb.x / n - m.y * m.y + e; let yz = gb.y / n - m.y * m.z; let zz = gb.z / n - m.z * m.z + e;
  let c0 = vec3f(yy * zz - yz * yz, xz * yz - xy * zz, xy * yz - xz * yy); let c1 = vec3f(c0.y, xx * zz - xz * xz, xy * xz - xx * yz); let c2 = vec3f(c0.z, c1.z, xx * yy - xy * xy);
  let det = xx * c0.x + xy * c0.y + xz * c0.z; let k = vec3f(dot(c0, mp), dot(c1, mp), dot(c2, mp)) / max(det, 1e-12);
  // Away from its outline the network is sure. There its own word counts: where person and background have one colour (black hair, headphones before a black chair) the fit finds nothing to follow and would spread a fog.
  let sure = max(smoothstep(0.65, 0.85, lo), 1.0 - smoothstep(0.05, 0.25, hi));
  textureStore(o16, id.xy, mix(vec4f(k, p - dot(k, m)), vec4f(0, 0, 0, select(0.0, 1.0, lo > 0.5)), sure));
}
// a = raw frame, b = coefficients, c = last matte (r), d = last raw frame; o32 = matte
@compute @workgroup_size(8, 8) fn matte(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o32); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let q = inCrop(uv); let I = textureSampleLevel(a, smp, uv, 0).rgb;
  var k = vec4f(0); let r = 2.0 / vec2f(textureDimensions(b));
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { k += textureSampleLevel(b, smp, q + vec2f(f32(x), f32(y)) * r, 0) / 9.0; } }
  var v = clamp((dot(k.rgb, I) + k.a - 0.03) / 0.94, 0.0, 1.0) * inside(q) * L.moveO.w;
  if (L.moveO.z > 0.5) { // steady where the picture itself is steady
    let df = length(textureSampleLevel(d, smp, uv, 0).rgb - I); let h = textureSampleLevel(c, smp, uv, 0).x; v = mix(v, h, 0.72 * exp(-df * df / 0.0016)); }
  textureStore(o32, id.xy, vec4f(v));
}

// a = network normal xyz + depth, b = last geometry, c = matte now; o16 = our normal + metres
@compute @workgroup_size(8, 8) fn geo(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let q = clamp(inCrop(uv), vec2f(0.002), vec2f(0.998)); let g = textureSampleLevel(a, smp, q, 0);
  var n = normalize(vec3f(dot(L.r0.xyz, g.xyz), dot(L.r1.xyz, g.xyz), dot(L.r2.xyz, g.xyz)) + vec3f(0, 0, 1e-5));
  var z = L.r0.w * max(1.0 + L.r1.w * (g.w - L.r2.w), 0.25);
  if (L.moveO.z > 0.5) { let p = past(uv); if (all(p > vec2f(0)) && all(p < vec2f(1))) { let h = textureSampleLevel(b, smp, p, 0); let same = smoothstep(0.80, 0.97, dot(h.xyz, n)) * (1.0 - smoothstep(0.012, 0.035, abs(h.w - z))) * 0.65; n = normalize(mix(n, h.xyz, same)); z = mix(z, h.w, same); } }
  textureStore(o16, id.xy, vec4f(n, z));
}
// One smoothing step in log depth at spacing S.x: every pixel moves to where its neighbours' slopes say it is.
// a = start (normal + depth), b = current; steps over real jumps are left alone.
@compute @workgroup_size(8, 8) fn relax(@builtin(global_invocation_id) id: vec3u) {
  let sz = vec2i(textureDimensions(o16)); let p = vec2i(id.xy); if (any(p >= sz)) { return; }
  let s = i32(S.x); let g0 = textureLoad(a, p, 0); let g = textureLoad(b, p, 0); let l0 = log(g0.w); let f = L.o.x * f32(sz.y);
  let r = vec3f((vec2f(p) + 0.5 - vec2f(sz) * 0.5) / f, 1.0) * vec3f(1, -1, -1);
  var sum = l0 * S.y; var w = S.y;
  for (var k = 0; k < 4; k++) { let o = vec2i(select(0, 1 - 2 * k, k < 2), select(0, 5 - 2 * k, k > 1)) * s; let q = p + o; if (any(q < vec2i(0)) || any(q >= sz)) { continue; }
    let h = textureLoad(b, q, 0); let m = normalize(g.xyz + h.xyz + vec3f(0, 0, 1e-4)); let nr = min(dot(m, r), -0.12); // slope of log depth along the picture
    let t = -(m.x * f32(o.x) - m.y * f32(o.y)) / (f * nr); let jump = abs(log(textureLoad(a, q, 0).w) - l0 - t) / f32(s); let v = 1.0 / (1.0 + pow(jump / 0.010, 4.0));
    sum += v * (log(h.w) - t); w += v; }
  textureStore(o16, id.xy, vec4f(g.xyz, exp(sum / w)));
}

// a = geometry -> o32 = its metres
@compute @workgroup_size(8, 8) fn split(@builtin(global_invocation_id) id: vec3u) { if (any(id.xy >= textureDimensions(o32))) { return; } textureStore(o32, id.xy, vec4f(textureLoad(a, id.xy, 0).w)); }

// a = class shares (hair, body skin, face skin, cloth), b = drawn face shapes (lips, eyes, mouth), c = other share, d = the area round the eyes; o8, p8 = parts
@compute @workgroup_size(8, 8) fn parts(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o8); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let q = inCrop(uv);
  var k = vec4f(0); var x = 0.0; let r = 0.5 / vec2f(textureDimensions(a));
  for (var i = 0; i < 4; i++) { let o = q + r * vec2f(select(-1.0, 1.0, (i & 1) == 1), select(-1.0, 1.0, i > 1)); k += textureSampleLevel(a, smp, o, 0) * 0.25; x += textureSampleLevel(c, smp, o, 0).x * 0.25; }
  k = pow(k, vec4f(1.6)); x = pow(x, 1.6); let t = 1.0 / max(k.x + k.y + k.z + k.w + x, 1e-3); k *= t; x *= t;
  let m = textureSampleLevel(b, smp, uv, 0); let lips = m.r * (1.0 - m.b); let mouth = m.b; let eye = m.g; let keep = (1.0 - lips) * (1.0 - mouth) * (1.0 - eye); let dr = textureSampleLevel(d, smp, uv, 0); let near = dr.g; let skin = k.y + k.z;
  textureStore(o8, id.xy, vec4f(skin * keep, k.x * keep, eye, lips));
  textureStore(p8, id.xy, vec4f((k.w + x * (1.0 - near)) * keep, x * near * keep, mouth, 0.0));
}

// The empty room. a = linear frame, b = matte, c = room so far (w: how well known); o16 = room
@compute @workgroup_size(8, 8) fn room(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); var m = 0.0; let r = 0.010 * vec2f(L.full.y / L.full.x, 1.0);
  for (var i = 0; i < 12; i++) { let t = f32(i) * 2.399963; m = max(m, textureSampleLevel(b, smp, uv + r * sqrt((f32(i) + 0.5) / 12.0) * 1.6 * vec2f(cos(t), sin(t)), 0).x); }
  let old = textureLoad(c, id.xy, 0); let now = textureSampleLevel(a, smp, uv, 0).rgb; let see = 1.0 - smoothstep(0.01, 0.04, m);
  let k = see * max(1.0 / (1.0 + old.w * 60.0), L.o.z); textureStore(o16, id.xy, vec4f(mix(old.rgb, now, k), min(1.0, old.w + see * (1.0 / 60.0) + see * select(0.0, 0.2, old.w == 0.0))));
}
// Fill what was never seen: coarse levels first. a = finer (premultiplied by known)
@compute @workgroup_size(8, 8) fn seed(@builtin(global_invocation_id) id: vec3u) { if (any(id.xy >= textureDimensions(o16))) { return; } let v = textureLoad(a, id.xy, 0); let w = smoothstep(0.0, 0.15, v.w); textureStore(o16, id.xy, vec4f(v.rgb * w, w)); }
@compute @workgroup_size(8, 8) fn pull(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let m = vec2i(textureDimensions(a)) - 1; let q = vec2i(id.xy) * 2; var v = vec4f(0);
  for (var y = -1; y < 3; y++) { for (var x = -1; x < 3; x++) { v += textureLoad(a, clamp(q + vec2i(x, y), vec2i(0), m), 0) * select(1.0, 3.0, x == 0 || x == 1) * select(1.0, 3.0, y == 0 || y == 1) / 64.0; } }
  let k = min(1.0, v.w * 4.0) / max(v.w, 1e-6); textureStore(o16, id.xy, v * k);
}
@compute @workgroup_size(8, 8) fn push(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let v = textureLoad(a, id.xy, 0); let up = textureSampleLevel(b, smp, (vec2f(id.xy) + 0.5) / vec2f(sz), 0).rgb; textureStore(o16, id.xy, vec4f(v.rgb + up * (1.0 - v.w), 1.0));
}
