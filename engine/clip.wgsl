// Puts back what a clipped picture lost. Near white the three channels stop at different points, so a warm wall reads yellow, then white, in rings;
// dim that and the rings show. Here the colour comes from the nearest bright but unclipped surface (spread by fill.wgsl), the brightness from the
// channel that clipped last, and the middle of a fully white patch rises a little further.
// Result: how many times brighter the light really was, per channel. Exactly 1 away from clipping. The untouched picture is kept beside it (camera.wgsl).
//!include common
//!include curve
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) var<uniform> C: Cam;
@group(0) @binding(2) var color: texture_2d<f32>;   // seed, room: sRGB-decoded picture
@group(0) @binding(3) var alpha: texture_2d<f32>;
@group(0) @binding(4) var pic: texture_2d<f32>;     // main: noise-free picture, picture values Y Cb Cr
@group(0) @binding(5) var tintR: texture_2d<f32>;   // colour of light things nearby: room
@group(0) @binding(6) var tintP: texture_2d<f32>;   // and person
@group(0) @binding(7) var full: texture_2d<f32>;    // small blurred map of what is clipped in all channels
@group(0) @binding(8) var outT: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var outW: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var outG: texture_storage_2d<rgba16float, write>;
@group(0) @binding(11) var outL: texture_storage_2d<rgba16float, write>;
@group(0) @binding(13) var gainS: texture_2d<f32>;  // smooth log gain, a = how much wall is there
@group(0) @binding(14) var litS: texture_2d<f32>;   // smooth log light
@group(0) @binding(12) var<uniform> P: vec4f;       // x: 0 = room, 1 = person
fn hi(e: vec3f) -> f32 { return max(e.r, max(e.g, e.b)); }
fn lo(e: vec3f) -> f32 { return min(e.r, min(e.g, e.b)); }
@compute @workgroup_size(8, 8) fn seed(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outT); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); var c = vec4f(0); var white = 0.0;
  for (var i = 0; i < 16; i++) {
    let q = uv + (vec2f(f32(i % 4), f32(i / 4)) - 1.5) * 0.25 / vec2f(sz); let e = linToSrgb(textureSampleLevel(color, smp, q, 0).rgb);
    let a = textureSampleLevel(alpha, smp, q, 0).x; var o = a; // widest matte nearby: hair edges are half wall, half hair, and would pass for a grey wall
    for (var j = 0; j < 4; j++) { let d = 0.012 * vec2f(cos(1.5708 * f32(j) + 0.785), sin(1.5708 * f32(j) + 0.785)); o = max(o, textureSampleLevel(alpha, smp, q + d, 0).x); }
    let mine = smoothstep(0.7, 1.0, select(1.0 - o, a, P.x > 0.5));
    let w = smoothstep(0.7, 0.86, hi(e)) * (1.0 - smoothstep(0.89, 0.95, hi(e))) * mine * 0.02; let L = decode(C, e); c += vec4f(L / max(lum(L), 1e-3), 1) * w; white += smoothstep(0.84, 0.94, lo(e)) * (1.0 - a);
  }
  // The small weight (0.02) lets many pixels outvote a few odd ones before the fill settles on a colour.
  textureStore(outT, id.xy, c / 16.0); textureStore(outW, id.xy, vec4f(c.a / 16.0)); textureStore(outG, id.xy, vec4f(white / 16.0));
}
fn lost(e: vec3f, tint: vec3f, dome: f32) -> vec3f {
  let t = smoothstep(0.82, 0.97, hi(e)); if (t <= 0.0 || lo(tint) < 0.02) { return vec3f(1); }
  let L = max(decode(C, e), vec3f(1e-3)); let n = tint / lum(tint); let b = L / n; let ok = 1.01 - smoothstep(vec3f(0.86), vec3f(0.985), e);
  let y = max(dot(b, ok) / dot(ok, vec3f(1)), hi(b) * smoothstep(0.9, 0.975, lo(e))) * (1.0 + 1.0 * pow(dome, 1.3)); // how far past white the middle was nobody knows: held near white it comes back as a flat beige patch, raised by 1.8 a dimmed warm wall came back white (checks/c11_wall.ts)
  return mix(vec3f(1), n * y / L, t);
}
fn soft(uv: vec2f) -> f32 { let e = 0.7 / vec2f(textureDimensions(full)); return 0.25 * (textureSampleLevel(full, smp, uv + e, 0).r + textureSampleLevel(full, smp, uv - e, 0).r + textureSampleLevel(full, smp, uv + vec2f(e.x, -e.y), 0).r + textureSampleLevel(full, smp, uv + vec2f(-e.x, e.y), 0).r); }
fn capped(c: vec3f) -> vec3f { return c * min(1.0, C.curve.z / max(hi(c), 1e-3)); } // materials need the colour, not the extra brightness
fn person(uv: vec2f) -> f32 { return textureSampleLevel(alpha, smp, uv, 0).x; }
fn wall(e: vec3f) -> f32 { return smoothstep(0.3, 0.6, hi(e)); } // dark things in front of a wall take no part in its rebuilding
// The hand-over from clipped to unclipped is worked out small and soft (quarter size), so camera speckle and thin lines on a wall cannot switch it on and off.
// outT: log of the lost light, outW: log of the light itself; both times their weight, weight in a.
@compute @workgroup_size(8, 8) fn rough(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outT); if (any(id.xy >= sz)) { return; } let mid = (vec2f(id.xy) + 0.5) / vec2f(sz); let r = textureSampleLevel(tintR, smp, mid, 0).rgb; let dome = soft(mid);
  var g = vec4f(0); var l = vec4f(0);
  for (var i = 0; i < 16; i++) { let q = mid + (vec2f(f32(i % 4), f32(i / 4)) - 1.5) * 0.25 / vec2f(sz); let e = clamp(toRGB(textureSampleLevel(pic, smp, q, 0).xyz), vec3f(0), vec3f(1));
    let w = (1.0 - smoothstep(0.05, 0.5, person(q))) * wall(e); g += vec4f(log(lost(e, r, dome)), 1) * w; l += vec4f(log(max(decode(C, e), vec3f(1e-3))), 1) * w; }
  textureStore(outT, id.xy, g / 16.0); textureStore(outW, id.xy, l / 16.0);
}
@compute @workgroup_size(8, 8) fn smoothOut(@builtin(global_invocation_id) id: vec3u) { // tintR: rough gain, tintP: rough light
  let sz = vec2i(textureDimensions(outT)); let p = vec2i(id.xy); if (any(p >= sz)) { return; } let me = textureLoad(tintP, p, 0); let here = me.rgb / max(me.a, 1e-4); var g = vec4f(0); var l = vec4f(0);
  for (var y = -5; y <= 5; y++) { for (var x = -5; x <= 5; x++) { let q = p + vec2i(x, y); if (any(q < vec2i(0)) || any(q >= sz)) { continue; }
    let b = textureLoad(tintP, q, 0); if (b.a < 1e-3) { continue; } let d = lum(b.rgb / b.a - here) / 0.35; // another surface, not another speck
    let w = exp(-f32(x * x + y * y) / 14.0 - select(0.0, d * d, me.a > 0.01)); g += textureLoad(tintR, q, 0) * w; l += b * w; } }
  textureStore(outT, p, vec4f(g.rgb / max(g.a, 1e-4), g.a)); textureStore(outW, p, vec4f(l.rgb / max(l.a, 1e-4), l.a));
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outG); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let e = clamp(toRGB(textureLoad(pic, id.xy, 0).xyz), vec3f(0), vec3f(1)); let L = max(decode(C, e), vec3f(1e-3)); let a = person(uv);
  let G = textureSampleLevel(gainS, smp, uv, 0); let S = textureSampleLevel(litS, smp, uv, 0);
  // Near clipping the curve is so steep that faint texture reads twice as strong: bring small ripples back down, leave real edges.
  let d = S.rgb - log(L); let edge = smoothstep(0.12, 0.4, hi(abs(d))); let calm = 0.65 * smoothstep(0.8, 0.95, encode(C, exp(S.rgb)).r) * (1.0 - edge);
  // A line or corner takes the brightness of the wall around it but only the colour it lost itself.
  let own = log(lost(e, textureSampleLevel(tintR, smp, uv, 0).rgb, 0.0)); let G1 = mix(G.rgb, vec3f(lum(G.rgb) - lum(own)) + own, edge);
  // A thin dark line on a nearly white wall is half wall: undoing the camera's steep curve there turned faint panel lines into ink.
  let ink = 0.45 * smoothstep(0.8, 0.95, encode(C, exp(S.rgb)).r) * edge * max(d, vec3f(0));
  var g = exp((G1 + calm * d + ink) * wall(e) * smoothstep(0.0, 0.05, G.a));
  if (a > 0.02) { // a clipped highlight on a person is half skin, half the colour of the room's light
    let r = textureSampleLevel(tintR, smp, uv, 0).rgb; let p = textureSampleLevel(tintP, smp, uv, 0).rgb; let tint = select(select(0.5 * (r + p), r, lo(p) < 0.02), p, lo(r) < 0.02);
    // White beside the outline is the wall, not the person: given the person's colour it drew a pale lilac band round the hair.
    let wallToo = smoothstep(0.8, 0.93, lo(e)) * (1.0 - smoothstep(0.6, 0.97, a)) * smoothstep(0.0, 0.05, G.a);
    var mine = lost(e, tint, 0.0);
    // Near white one step of the picture is a big step of light, so pixel by pixel a burnt-out cheek came back as flat patches with hard rims. The lost light is worked out over what is about as bright, and small ripples are brought down with it.
    let burnt = smoothstep(0.8, 0.92, hi(e));
    if (burnt > 0.0) { let v = dot(e, LW); var s = vec4f(0); var l = vec3f(0);
      for (var i = 0; i < 32; i++) { let t = 2.39996 * f32(i); let q = uv + 14.0 * sqrt((f32(i) + 0.5) / 32.0) * vec2f(cos(t), sin(t)) / 720.0 * vec2f(f32(sz.y) / f32(sz.x), 1.0);
        let n = clamp(toRGB(textureSampleLevel(pic, smp, q, 0).xyz), vec3f(0), vec3f(1)); let d = (dot(n, LW) - v) / 0.12; let w = person(q) * max(1.0 - d * d, 0.0) + 1e-5; s += vec4f(log(lost(n, tint, 0.0)), 1) * w; l += log(max(decode(C, n), vec3f(1e-3))) * w; }
      mine = mix(mine, exp(s.rgb / s.w + 0.7 * (l / s.w - log(L))), burnt); }
    g = mix(g, mine, smoothstep(0.02, 0.6, a) * (1.0 - wallToo)); }
  textureStore(outG, id.xy, vec4f(g, 1)); textureStore(outL, id.xy, vec4f(capped(L * g), 1));
}
@compute @workgroup_size(8, 8) fn room(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outL); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  // The lamp shines on this colour. Speckles of colour that are lost in grey daylight turn red and green under a warm lamp, so colour is averaged over what has the same brightness; brightness itself is kept.
  let raw = toYCC(linToSrgb(textureLoad(color, id.xy, 0).rgb)); var ch = vec3f(raw.yz, 1.0);
  for (var i = 0; i < 24; i++) { let r = 1.5 + 0.75 * f32(i); let t = 2.39996 * f32(i); let n = toYCC(linToSrgb(textureSampleLevel(color, smp, uv + r * vec2f(cos(t), sin(t)) / 720.0 * vec2f(f32(sz.y) / f32(sz.x), 1.0), 0).rgb)); let d = (n - raw) / vec3f(0.07, 0.09, 0.09); let w = max(1.0 - dot(d, d), 0.0); ch += vec3f(n.yz, 1.0) * w * w; }
  let e = clamp(toRGB(vec3f(raw.x, ch.xy / ch.z)), vec3f(0), vec3f(1)); let c = srgbToLin(e); let G = textureSampleLevel(gainS, smp, uv, 0);
  let g = mix(lost(e, textureSampleLevel(tintR, smp, uv, 0).rgb, soft(uv)), exp(G.rgb * wall(e)), smoothstep(0.0, 0.3, G.a) * (1.0 - person(uv))); // behind the person only the filled-in room is known
  textureStore(outL, id.xy, vec4f(capped(undoTone(C, c) * g), 1));
}
