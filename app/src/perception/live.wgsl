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

fn lin(x: vec3f) -> vec3f { return select(pow((x + 0.055) / 1.055, vec3f(2.4)), x / 12.92, x <= vec3f(0.04045)); }
fn inCrop(uv: vec2f) -> vec2f { return (uv - L.crop.xy) / L.crop.zw; }
// Fades out at the sides of the view, but not where the view ends with the picture.
fn inside(q: vec2f) -> f32 {
  let lo = select(q, vec2f(1), L.crop.xy <= vec2f(0.002)); let hi = select(1.0 - q, vec2f(1), L.crop.xy + L.crop.zw >= vec2f(0.998)); let e = min(lo, hi); return smoothstep(0.0, 0.03, min(e.x, e.y));
}
fn past(uv: vec2f) -> vec2f { return vec2f(dot(L.mov.xy, uv - 0.5), dot(L.mov.zw, uv - 0.5)) + 0.5 + L.moveO.xy; }

// a = camera frame as sent -> o16 linear light
@compute @workgroup_size(8, 8) fn color(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(o16))) { return; }
  textureStore(o16, id.xy, vec4f(lin(textureLoad(a, id.xy, 0).rgb), 1.0));
}

// Colour-guided matte (He's guided filter, coefficients at the network's size, applied at full size).
// a = raw frame, b = network matte. S.x = radius. First the local means, then the line that fits matte to colour.
@compute @workgroup_size(8, 8) fn fit(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; }
  let q0 = (vec2f(id.xy) + 0.5) / vec2f(sz); let px = 1.0 / vec2f(sz);
  var m = vec3f(0); var p = 0.0; var mp = vec3f(0); var rr = vec3f(0); var gb = vec3f(0); var n = 0.0; // rr: xx xy xz, gb: yy yz zz
  let R = i32(S.x);
  for (var y = -R; y <= R; y++) { for (var x = -R; x <= R; x++) {
    let q = q0 + vec2f(f32(x), f32(y)) * px; let I = textureSampleLevel(a, smp, L.crop.xy + q * L.crop.zw, 0).rgb; let v = textureSampleLevel(b, smp, q, 0).x;
    m += I; p += v; mp += I * v; rr += I.x * I; gb += vec3f(I.y * I.y, I.y * I.z, I.z * I.z); n += 1.0; } }
  m /= n; p /= n; mp = mp / n - m * p; let e = 6e-4;
  let xx = rr.x / n - m.x * m.x + e; let xy = rr.y / n - m.x * m.y; let xz = rr.z / n - m.x * m.z; let yy = gb.x / n - m.y * m.y + e; let yz = gb.y / n - m.y * m.z; let zz = gb.z / n - m.z * m.z + e;
  let c0 = vec3f(yy * zz - yz * yz, xz * yz - xy * zz, xy * yz - xz * yy); let c1 = vec3f(c0.y, xx * zz - xz * xz, xy * xz - xx * yz); let c2 = vec3f(c0.z, c1.z, xx * yy - xy * xy);
  let det = xx * c0.x + xy * c0.y + xz * c0.z; let k = vec3f(dot(c0, mp), dot(c1, mp), dot(c2, mp)) / max(det, 1e-12);
  textureStore(o16, id.xy, vec4f(k, p - dot(k, m)));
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

// a = class shares (hair, body skin, face skin, cloth), b = drawn face shapes (lips, eyes, mouth), c = other share, d = drawn hands and the area round the eyes; o8, p8 = parts
@compute @workgroup_size(8, 8) fn parts(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o8); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let q = inCrop(uv);
  var k = vec4f(0); var x = 0.0; let r = 0.5 / vec2f(textureDimensions(a));
  for (var i = 0; i < 4; i++) { let o = q + r * vec2f(select(-1.0, 1.0, (i & 1) == 1), select(-1.0, 1.0, i > 1)); k += textureSampleLevel(a, smp, o, 0) * 0.25; x += textureSampleLevel(c, smp, o, 0).x * 0.25; }
  k = pow(k, vec4f(1.6)); x = pow(x, 1.6); let t = 1.0 / max(k.x + k.y + k.z + k.w + x, 1e-3); k *= t; x *= t;
  let m = textureSampleLevel(b, smp, uv, 0); let lips = m.r * (1.0 - m.b); let mouth = m.b; let eye = m.g; let keep = (1.0 - lips) * (1.0 - mouth) * (1.0 - eye); let dr = textureSampleLevel(d, smp, uv, 0); let hand = dr.r; let near = dr.g; let skin = k.y + k.z;
  textureStore(o8, id.xy, vec4f(skin * (1.0 - hand) * keep, k.x * keep, eye, lips));
  textureStore(p8, id.xy, vec4f((k.w + x * (1.0 - near)) * keep, x * near * keep, mouth, skin * hand * keep));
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
