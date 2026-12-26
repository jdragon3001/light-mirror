// The person's rounded shape, from the outline and the head found in this same picture. Everything here is smooth on purpose:
// light falls softly over a shape, and every fine thing you see comes from the camera picture itself.
//!include common
struct Body { c: vec4f, x: vec4f, y: vec4f, z: vec4f } // an ellipsoid: middle, and its three axes divided by their radii squared to 1; c.w = 1 when known
struct Extra { head: Body, nose: Body, trunk: Body, far: f32, wall: f32, keep: f32, face: f32, eyes: array<vec4f, 2>, lids: array<vec4f, 2> }
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var<uniform> X: Extra;
@group(0) @binding(3) var a: texture_2d<f32>;
@group(0) @binding(4) var b: texture_2d<f32>;
@group(0) @binding(5) var c: texture_2d<f32>;
@group(0) @binding(6) var d: texture_2d<f32>;
@group(0) @binding(7) var e: texture_2d<f32>;
@group(0) @binding(8) var g: texture_2d<f32>;
@group(0) @binding(9) var o16: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var p16: texture_storage_2d<rgba16float, write>;
@group(0) @binding(11) var o32: texture_storage_2d<r32float, write>;
fn tent(t: texture_2d<f32>, uv: vec2f) -> vec4f { let s = 1.0 / vec2f(textureDimensions(t)); var o = vec4f(0); for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { o += textureSampleLevel(t, smp, uv + vec2f(f32(x), f32(y)) * s, 0) * f32((2 - abs(x)) * (2 - abs(y))) / 16.0; } } return o; }
/// Outline of the person as the network sees it, 256 squares wide: x person, y hair, z brightness inside the person, w clothes.
@compute @workgroup_size(8, 8) fn mask(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let s = tent(a, uv); let p = clamp(s.x + s.y + s.w, 0.0, 1.0); textureStore(o16, id.xy, vec4f(p, s.x, lum(textureSampleLevel(c, smp, uv, 0).rgb) * p, s.w));
}
@compute @workgroup_size(8, 8) fn down(@builtin(global_invocation_id) id: vec3u) { let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } textureStore(o16, id.xy, tent(a, (vec2f(id.xy) + 0.5) / vec2f(sz))); }
// The fine outline: the network's soft one, fitted to the edges of the picture (guided filter, He et al.), in colour.
@compute @workgroup_size(8, 8) fn moments(@builtin(global_invocation_id) id: vec3u) { let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let I = sqrt(textureSampleLevel(a, smp, uv, 0).rgb); let l = lum(I); let p = textureSampleLevel(b, smp, uv, 0).x; textureStore(o16, id.xy, vec4f(l, p, l * p, l * l)); }
fn box(id: vec2u, dir: vec2i) { let sz = vec2i(textureDimensions(o16)); let q = vec2i(id); if (any(q >= sz)) { return; } var s = vec4f(0); for (var i = -4; i <= 4; i++) { s += textureLoad(a, clamp(q + dir * i, vec2i(0), sz - 1), 0); } textureStore(o16, q, s / 9.0); }
@compute @workgroup_size(8, 8) fn boxH(@builtin(global_invocation_id) id: vec3u) { box(id.xy, vec2i(1, 0)); }
@compute @workgroup_size(8, 8) fn boxV(@builtin(global_invocation_id) id: vec3u) { box(id.xy, vec2i(0, 1)); }
@compute @workgroup_size(8, 8) fn line(@builtin(global_invocation_id) id: vec3u) { let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let m = textureLoad(a, id.xy, 0); let k = (m.z - m.x * m.y) / (m.w - m.x * m.x + 0.0016); textureStore(o16, id.xy, vec4f(k, m.y - k * m.x, 0, 0)); }
@compute @workgroup_size(8, 8) fn matte(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o32); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let k = textureSampleLevel(b, smp, uv, 0); let raw = textureSampleLevel(c, smp, uv, 0).x;
  let v = k.x * lum(sqrt(textureLoad(a, id.xy, 0).rgb)) + k.y; textureStore(o32, id.xy, vec4f(smoothstep(0.22, 0.97, clamp(v, raw - 0.45, raw + 0.45)), 0, 0, 0));
}
struct Hit { n: vec3f, far: f32, inside: f32 }
/// Where the line of sight through uv meets an ellipsoid; inside = 1 in its middle, 0 at its outline, below 0 beside it.
fn meet(B: Body, uv: vec2f) -> Hit {
  let r = normalize(viewPos(F, uv, 1.0)); let M = transpose(mat3x3f(B.x.xyz, B.y.xyz, B.z.xyz)); let p = M * (-B.c.xyz); let v = M * r; let A = dot(v, v); let h = dot(p, v); let q = h * h - A * (dot(p, p) - 1.0);
  let t = (-h - sqrt(max(q, 0.0))) / A; let P = r * t; let n = transpose(M) * (p + v * t); let near = p - v * h / A; return Hit(normalize(n), -P.z, 1.0 - length(near));
}
/// a..d: the outline at four sizes, e: the face mesh (normal, metres), g: its weight. Gives normal + metres, and (head, face mesh, hair, person).
@compute @workgroup_size(8, 8) fn body(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let asp = F.full.x / F.full.y;
  let m = tent(a, uv); var G = vec2f(0); var H = 0.0; // a pillow: the outline blurred at three sizes and read as height
  { let s = 1.0 / vec2f(textureDimensions(b)); G += 0.35 * vec2f((tent(b, uv + vec2f(s.x, 0)).x - tent(b, uv - vec2f(s.x, 0)).x) / (2.0 * s.x * asp), (tent(b, uv + vec2f(0, s.y)).x - tent(b, uv - vec2f(0, s.y)).x) / (2.0 * s.y)); H += 0.35 * tent(b, uv).x; }
  { let s = 1.0 / vec2f(textureDimensions(c)); G += 0.35 * vec2f((tent(c, uv + vec2f(s.x, 0)).x - tent(c, uv - vec2f(s.x, 0)).x) / (2.0 * s.x * asp), (tent(c, uv + vec2f(0, s.y)).x - tent(c, uv - vec2f(0, s.y)).x) / (2.0 * s.y)); H += 0.35 * tent(c, uv).x; }
  { let s = 1.0 / vec2f(textureDimensions(d)); G += 0.3 * vec2f((tent(d, uv + vec2f(s.x, 0)).x - tent(d, uv - vec2f(s.x, 0)).x) / (2.0 * s.x * asp), (tent(d, uv + vec2f(0, s.y)).x - tent(d, uv - vec2f(0, s.y)).x) / (2.0 * s.y)); H += 0.3 * tent(d, uv).x; }
  var n = normalize(vec3f(-G.x * 0.3, G.y * 0.3, 1.0)); var z = X.far + 0.10 - 0.07 * H; var w = 0.0;
  if (X.head.c.w > 0.5) { let h = meet(X.head, uv); w = smoothstep(-0.02, 0.22, h.inside) * (1.0 - smoothstep(0.4, 0.8, m.w)); n = normalize(mix(n, h.n, w)); z = mix(z, h.far, w); }
  let f = textureSampleLevel(e, smp, uv, 0); let k = textureSampleLevel(g, smp, uv, 0).x; let mine = select(0.0, k * smoothstep(0.0, 0.25, f.z), f.w > 0.05); // a hand before the face is not the face: X.keep comes from the parts below
  let on = mine * (1.0 - smoothstep(0.45, 0.8, m.w)); if (on > 0.0) { n = normalize(mix(n, normalize(mix(f.xyz, n, 0.3)), on)); z = mix(z, f.w, on); }
  textureStore(o16, id.xy, vec4f(n, z)); textureStore(p16, id.xy, vec4f(max(w, on), on, m.y, m.x));
}
/// Takes the last seams out of the shape.
@compute @workgroup_size(8, 8) fn calm(@builtin(global_invocation_id) id: vec3u) { let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let v = tent(a, (vec2f(id.xy) + 0.5) / vec2f(sz)); textureStore(o16, id.xy, vec4f(normalize(v.xyz), v.w)); }
/// How bright the person and the room are in the camera's picture: x person, y room. Slow, so the light never pumps.
@compute @workgroup_size(1) fn meter() {
  var s = vec4f(0); for (var y = 0; y < 27; y++) { for (var x = 0; x < 48; x++) { let uv = (vec2f(f32(x), f32(y)) + 0.5) / vec2f(48, 27); let l = min(lum(textureSampleLevel(a, smp, uv, 0).rgb), 0.8); let p = textureSampleLevel(b, smp, uv, 0); let k = p.w * (0.15 + p.x); s += vec4f(l * k, k, l * (1.0 - p.w), 1.0 - p.w); } }
  let now = vec2f(s.x / max(s.y, 1e-3), s.z / max(s.w, 1e-3)); let was = textureLoad(c, vec2i(0), 0); var v = vec2f(select(now.y, now.x, s.y > 2.0), now.y); if (X.keep > 0.0 && was.w > 0.5) { v = mix(v, was.xy, X.keep); } textureStore(o16, vec2i(0), vec4f(v, 0, 1));
}
/// The room without the person, learned as they move. a: picture, b: outline, c: what was known.
@compute @workgroup_size(8, 8) fn room(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(o16); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let p = tent(b, uv).x; let now = tent(a, uv).rgb; let was = textureLoad(c, id.xy, 0); let k = (1.0 - smoothstep(0.02, 0.2, p)) * select(1.0, 0.1, was.w > 0.5);
  if (was.w < 0.5 && k < 0.5) { var s = vec4f(0); let r = vec2i(sz) - 1; for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { let t = textureLoad(c, clamp(vec2i(id.xy) + vec2i(x, y) * 3, vec2i(0), r), 0); s += vec4f(t.rgb, 1.0) * f32(t.w > 0.1); } } textureStore(o16, id.xy, vec4f(s.rgb / max(s.w, 1.0), select(0.0, 0.25, s.w > 0.0))); return; } // never seen yet: the colours around it flow in
  textureStore(o16, id.xy, vec4f(mix(was.rgb, now, k), 1));
}
