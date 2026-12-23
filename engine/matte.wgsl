// The person's outline, read again from the picture itself. A matte from a network is right to a pixel or two; at hair and
// cloth that is a visible cut line. Here the room's colour and the person's colour are spread across the outline from places
// that are surely one or the other, and each pixel between them is placed on the line that joins the two.
//  seedRoom, seedBody  sure room colour, then sure person colour, half size, for fill.wgsl's pull and push
//  bend   the surface turns away to exactly side-on at the outline; networks stop short of that
//  main  alpha again; the person's own colour with the room taken out; the outline's direction and distance
// Webcams store colour at half size and compress it hard, so at an outline only brightness can be unmixed: colour comes
// from the solid inside. In dark hair and cloth colour steps smaller than the codec can store are treated as noise.
//!include common
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var color: texture_2d<f32>;  // linear light, noise removed
@group(0) @binding(3) var alpha: texture_2d<f32>;
@group(0) @binding(4) var solid: texture_2d<f32>;  // person's colour, spread
@group(0) @binding(5) var empty: texture_2d<f32>;  // room's colour, spread
@group(0) @binding(6) var broad: texture_2d<f32>;  // person's colour averaged over about 64 pixels
@group(0) @binding(7) var parts0: texture_2d<f32>;
@group(0) @binding(8) var parts1: texture_2d<f32>;
@group(0) @binding(9) var geoP: texture_2d<f32>;
@group(0) @binding(10) var outP: texture_storage_2d<rgba16float, write>;  // seeds: colour x weight. main: own colour, a = alpha
@group(0) @binding(11) var outPW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(12) var rim: texture_2d<f32>;
@group(0) @binding(13) var thick: texture_2d<f32>;
@group(0) @binding(14) var outA: texture_storage_2d<r32float, write>;
@group(0) @binding(15) var outE: texture_storage_2d<rgba16float, write>;  // xy = way out of the body in the picture, z = metres inside the outline (negative = outside), w = 1 near it
fn A(uv: vec2f) -> f32 { return textureSampleLevel(alpha, smp, uv, 0).x; }
const RING = array<vec2f, 8>(vec2f(1, 0), vec2f(0.7071, 0.7071), vec2f(0, 1), vec2f(-0.7071, 0.7071), vec2f(-1, 0), vec2f(-0.7071, -0.7071), vec2f(0, -1), vec2f(0.7071, -0.7071));
fn seedAt(id: vec2u, inside: bool) {
  let sz = textureDimensions(outP); if (any(id >= sz)) { return; }
  let uv = (vec2f(id) + 0.5) / vec2f(sz); let u = F.full.y / 720.0 / F.full; var lo = A(uv); var hi = lo; var wide = lo;
  for (var i = 0; i < 8; i++) { let a = A(uv + RING[i] * 3.0 * u); lo = min(lo, a); hi = max(hi, a); if (inside) { wide = min(wide, A(uv + RING[i] * 10.0 * u)); } }
  let c = textureSampleLevel(color, smp, uv, 0).rgb; var w = 1.0 - smoothstep(0.01, 0.06, hi);
  if (inside) {
    // A gap in the hair shows the room, whatever the matte says: near the outline, room-coloured places are not the person.
    let R = textureSampleLevel(empty, smp, uv, 0).rgb; let same = 1.0 - smoothstep(0.25, 0.6, length(c - R) / (max(lum(c), lum(R)) + 0.01));
    w = smoothstep(0.9, 0.99, lo) * (1.0 - 0.98 * same * (1.0 - smoothstep(0.5, 0.95, wide)));
  }
  textureStore(outP, id, vec4f(c, 1) * w); textureStore(outPW, id, vec4f(w));
}
@compute @workgroup_size(8, 8) fn seedRoom(@builtin(global_invocation_id) id: vec3u) { seedAt(id.xy, false); }
@compute @workgroup_size(8, 8) fn seedBody(@builtin(global_invocation_id) id: vec3u) { seedAt(id.xy, true); }
fn hueOf(c: vec3f) -> vec3f { return (c + 0.0008) / (lum(c) + 0.0008); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let u = F.full.y / 720.0 / F.full; let a0 = clamp(A(uv), 0.0, 1.0); let C = textureLoad(color, id.xy, 0).rgb;
  // How far out loose hair may reach: 10 pixels of a 720 line picture at hair, 2 elsewhere.
  var lo = a0; var hi = a0; var out = vec2f(0); var near = a0; var far = a0; var deep = a0; var body = 0.0;
  for (var i = 0; i < 8; i++) {
    let d = RING[i]; let p = A(uv + d * 2.0 * u); let q = A(uv + d * 5.0 * u); let r = A(uv + d * 10.0 * u);
    lo = min(lo, p); near = max(near, p); far = max(far, max(p, max(q * 0.95, r * 0.8))); hi = max(hi, max(q, r)); out -= d * (p + q + r); lo = min(lo, q); deep = min(deep, r); body = max(body, min(A(uv + d * 9.0 * u), A(uv + d * 16.0 * u)));
  }
  // Between curls the room shows, far inside what the matte calls hair. Dark hair before a much brighter wall gives it away.
  let hair0 = max(textureSampleLevel(parts0, smp, uv, 0).y, textureSampleLevel(parts0, smp, uv - normalize(out + vec2f(1e-5, 0)) * 8.0 * u, 0).y); var hole = 1.0;
  if (hair0 > 0.3 && a0 > 0.05) { var wide = deep; for (var i = 0; i < 8; i++) { wide = min(wide, A(uv + RING[i] * 24.0 * u)); }
    if (wide < 0.5) { let S = textureSampleLevel(solid, smp, uv, 0).rgb; let R = textureSampleLevel(empty, smp, uv, 0).rgb; let D = S - R; let t = dot(C - R, D) / max(dot(D, D), 1e-7);
      hole = mix(1.0, clamp((t - 0.08) / 0.75, 0.0, 1.0), smoothstep(1.8, 3.0, lum(R) / (lum(S) + 0.004)) * smoothstep(0.3, 0.7, hair0)); } }
  var a = a0; var c = C; var e = vec4f(0, 0, select(-1.0, 1.0, a0 > 0.5), 0);
  if (hi > 0.01 && (a0 < 0.995 || min(lo, deep) < 0.99)) {
    let S = textureSampleLevel(solid, smp, uv, 0).rgb; let R = textureSampleLevel(empty, smp, uv, 0).rgb; out = normalize(out + vec2f(1e-5, 0));
    let hairy = textureSampleLevel(parts0, smp, uv - out * 5.0 * u, 0).y;
    // Where along person..room is this pixel? Only asked where the two differ clearly.
    let side = vec2f(-out.y, out.x) * 1.2 * u; let Cs = mix(0.34 * C + 0.33 * (textureSampleLevel(color, smp, uv + side, 0).rgb + textureSampleLevel(color, smp, uv - side, 0).rgb), C, 0.5 * hairy); // cloth and skin end in a smooth line
    let D = S - R; let t = dot(Cs - R, D) / max(dot(D, D), 1e-7); let differ = length(D) / (max(lum(S), lum(R)) + 0.01);
    let sure = smoothstep(0.35, 0.8, differ);
    let top = max(near, mix(near, far, hairy)); let low = mix(min(lo, a0), min(deep, lo), hairy); // a wisp may show outside; a gap may open near the edge only
    let guess = clamp(clamp((t - 0.03) / 0.94, 0.0, 1.0), low * 0.98, top);
    a = mix(a0, guess, sure * mix(0.3, 0.8, hairy)) * smoothstep(0.35, 0.85, body);  // a crumb that is not joined to the body is camera noise
    a = min(a, hole);
    // The outline: walk out (or in) to where the matte crosses one half.
    let sgn = select(-1.0, 1.0, a0 > 0.5); var last = a0; var at = 12.0;
    for (var k = 1; k <= 8; k++) { let s = 1.5 * f32(k); let v = A(uv + out * sgn * s * u); if ((v - 0.5) * sgn < 0.0) { at = s - 1.5 * (0.5 - v) / (last - v); break; } last = v; }
    e = vec4f(out, sgn * at * F.full.y / 720.0 * textureSampleLevel(geoP, smp, uv, 0).w / F.focal, 1);
    // Own colour. Brightness: take the room's share out, as far as it can be trusted. Colour: from the solid inside.
    let Y = (lum(Cs) - (1.0 - a) * lum(R)) / max(a, 0.1); let ys = lum(S);
    let y = mix(ys, clamp(Y, ys * 0.35, ys * 1.4 + 0.004), smoothstep(0.2, 0.95, a));
    c = mix(hueOf(S) * y, C, smoothstep(0.93, 0.995, lo));
  }
  a = min(a, hole);
  // Codec colour noise in dark hair and cloth: steps under about 8 of 255 are not real.
  let p0 = textureSampleLevel(parts0, smp, uv, 0); let p1 = textureSampleLevel(parts1, smp, uv, 0); let k = clamp(p0.y + p1.x, 0.0, 1.0);
  if (k > 0.01 && a > 0.01) {
    // A bright wall seen through or round the hair is not the hair's own colour: it must not shine in the lamp's light.
    let B = textureSampleLevel(broad, smp, uv, 0).rgb; let R = textureSampleLevel(empty, smp, uv, 0).rgb; let D = R - B; let through = smoothstep(0.05, 0.25, dot(c - B, D) / max(dot(D, D), 1e-6)) * smoothstep(1.5, 3.0, lum(R) / (lum(B) + 0.004)) * p0.y;
    c *= mix(1.0, min(1.0, 1.15 * lum(B) / max(lum(c), 1e-4)), through);
    let y = lum(c); let smooth_ = hueOf(B) * y; let d = linToSrgb(c) - linToSrgb(smooth_); let d2 = dot(d, d); let noise = mix(0.045, 0.08, p0.y); // hair is close to one colour
    c = mix(c, smooth_ + (c - smooth_) * d2 / (d2 + noise * noise), k);
  }
  textureStore(outP, id.xy, vec4f(max(c, vec3f(0)), a)); textureStore(outA, id.xy, vec4f(a)); textureStore(outE, id.xy, e);
}

@compute @workgroup_size(8, 8) fn bend(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let g = textureLoad(geoP, id.xy, 0); let e = textureSampleLevel(rim, smp, uv, 0); var n = normalize(g.xyz + vec3f(0, 0, 1e-5));
  let reach = 12.0 * F.full.y / 720.0 * g.w / F.focal; let x = max(e.z, 2e-4);
  let k = clamp(e.w, 0.0, 1.0) * (1.0 - smoothstep(0.4, 0.95, x / reach)) * (1.0 - textureSampleLevel(parts1, smp, uv, 0).y);
  if (k > 0.001) { // a round section of half chord c, x inside its edge, has radius (c^2 / x + x) / 2
    let c = 0.5 * textureSampleLevel(thick, smp, uv, 0).x; let R = min(clamp(0.5 * (c * c / x + x), 0.004, 0.08), 0.7 * reach); /* a broad flat thing, a palm, is round only at its very edge; a wider turn drew a bright line inside it */ let z = sqrt(max(x * (2.0 * R - x), 1e-8)) / R;
    let V = normalize(-viewPos(F, uv, 1.0)); let nv = dot(n, V);
    if (z < nv) { let o = vec3f(e.x, -e.y, 0); let T = normalize(o - V * dot(o, V) + vec3f(1e-6)); n = normalize(mix(n, T * sqrt(max(1.0 - z * z, 0.0)) + V * z, k)); }
  }
  textureStore(outP, id.xy, vec4f(n, g.w));
}

/// The lamp's picture, no sharper at the outline than a webcam draws an outline: about one pixel of blur in a 720 line picture.
@group(0) @binding(16) var lampIn: texture_2d<f32>;
@compute @workgroup_size(8, 8) fn soften(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; } let c = textureLoad(lampIn, id.xy, 0); let e = textureLoad(rim, id.xy, 0);
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let px = abs(e.z) * F.focal / max(textureSampleLevel(geoP, smp, uv, 0).w, 0.05) * 720.0 / F.full.y; let k = e.w * (1.0 - smoothstep(2.0, 5.0, px));
  if (k < 0.01) { textureStore(outP, id.xy, c); return; }
  var s = c * 0.25; let r = 1.1 * F.full.y / 720.0 / F.full;
  for (var i = 0; i < 8; i++) { s += textureSampleLevel(lampIn, smp, uv + RING[i] * r * select(1.0, 1.3, i % 2 == 1), 0) * select(0.125, 0.0625, i % 2 == 1); }
  textureStore(outP, id.xy, mix(c, s, k));
}
