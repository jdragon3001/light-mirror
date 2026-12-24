// Virtual balls and shards drawn as real geometry, lit by the room picture and by the lamps,
// and hidden behind whatever really stands in front of them.
//!include common
//!include material
//!include oldlight
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var geoP: texture_2d<f32>;
@group(0) @binding(3) var geoR: texture_2d<f32>;
@group(0) @binding(4) var alpha: texture_2d<f32>;
@group(0) @binding(5) var room: texture_2d<f32>;   // linear picture of the empty room, small mips made by blur chain
@group(0) @binding(6) var roomSoft: texture_2d<f32>;
@group(0) @binding(8) var fit: texture_2d<f32>;       // the light that was already there (prep.wgsl)
struct Inst { m0: vec4f, m1: vec4f, m2: vec4f, color: vec4f, mat: vec4f } // rows of a 3x4 matrix; mat: kind, roughness, extra (engine.ts), variant
@group(0) @binding(7) var<storage, read> inst: array<Inst>;
struct V { @builtin(position) p: vec4f, @location(0) @interpolate(perspective, centroid) w: vec3f, @location(1) @interpolate(perspective, centroid) n: vec3f, @location(2) @interpolate(flat) i: u32, @location(3) @interpolate(perspective, centroid) o: vec3f } // centroid: at an outline the middle of the pixel can lie off the shape, and values guessed there sparkle
@vertex fn vs(@location(0) pos: vec3f, @location(1) nor: vec3f, @builtin(instance_index) i: u32) -> V {
  let I = inst[i]; let P = vec3f(dot(I.m0.xyz, pos) + I.m0.w, dot(I.m1.xyz, pos) + I.m1.w, dot(I.m2.xyz, pos) + I.m2.w);
  // normals through the cofactor matrix so squashed balls shade right
  let r0 = cross(I.m1.xyz, I.m2.xyz); let r1 = cross(I.m2.xyz, I.m0.xyz); let r2_ = cross(I.m0.xyz, I.m1.xyz);
  var o: V; o.w = P; o.n = normalize(vec3f(dot(r0, nor), dot(r1, nor), dot(r2_, nor)) + 1e-9); o.i = i; o.o = pos;
  let near = 0.05; let far = 12.0; let sx = 2.0 * F.focal / F.full.x; let sy = 2.0 * F.focal / F.full.y;
  o.p = vec4f(P.x * sx, P.y * sy, (-P.z - near) * far / (far - near), -P.z); return o;
}
// Light coming from a direction. The camera saw only the part in front of it; the rest is guessed
// by folding directions back into the picture, softened, which is what the eye accepts on a small ball.
fn env(P: vec3f, d: vec3f, rough: f32) -> vec3f {
  var uv: vec2f;
  if (d.z < -0.15) { let q = P + d * (1.2 / max(-d.z, 0.15)); uv = projUV(F, q); } else { uv = vec2f(0.5 + 0.45 * d.x, 0.5 - 0.45 * d.y); }
  uv = 1.0 - abs(1.0 - fract(uv * 0.5) * 2.0); // mirror repeat
  let sharp = textureSampleLevel(room, smp, uv, 0).rgb; let soft = textureSampleLevel(roomSoft, smp, uv, 0).rgb;
  return mix(sharp, soft, clamp(rough * 1.6, 0.0, 1.0)) * F.roomDim * mix(1.0, 1.35, smoothstep(0.0, 1.0, d.y));
}
/// The room's light on a ball at C, against the light beside the person: nearer the wall it goes to what the wall shows (a wall sends back about half). Once for a whole ball, or what stands behind it cuts it in two.
fn nearness(C: vec3f) -> f32 {
  let uv = projUV(F, C); let near = -F.faceO.z; let far = textureSampleLevel(geoR, smp, uv, 0).w; let white = textureLoad(fit, vec2i(10, 0), 0); if (F.faceO.w <= 0.0 || white.a < 0.5 || far < near + 0.15) { return 1.0; }
  let wall = lum(textureSampleLevel(roomSoft, smp, uv, 0).rgb); return mix(1.0, clamp(wall / 0.45 / max(white.x, 1e-3), 0.1, 1.5), smoothstep(near + 0.05, far, -C.z));
}
/// What a white thing facing n would read from the light that was already in the room: the level, the direction and the share of hard light are measured on the face (prep.wgsl), so its dark side is as dark as the face's. Tinted by the walls it faces.
fn roomLight(P: vec3f, n: vec3f, near: f32) -> vec3f {
  let white = textureLoad(fit, vec2i(10, 0), 0); if (white.a < 0.5) { return env(P, n, 1.0); }
  var e = vec3f(0); for (var i = 0; i < 9; i++) { e += textureSampleLevel(roomSoft, smp, vec2f(0.5 + 0.2 * n.x, 0.5 - 0.2 * n.y) + 0.25 * vec2f(f32(i % 3 - 1), f32(i / 3 - 1)), 0).rgb; } // a wide look, or one red door paints an edge on the ball
  let l = textureLoad(fit, vec2i(14, 0), 0); let part = textureLoad(fit, vec2i(15, 0), 0); let s = dot(n, normalize(l.xyz + 1e-6));
  let shape = select(1.0, part.x + part.y * 0.5 * (s + sqrt(s * s + 0.006)), l.a > 0.5);
  let even = mix(vec3f(1), clamp(1.0 / oldLight(fit, n), vec3f(0.4), vec3f(1.5)), 0.85 * clamp(1.0 - F.roomDim, 0.0, 1.0)); // a dimmed room is evened out on the person too, by just this (ambient.wgsl)
  return white.x * near * F.roomDim * shape * even * mix(vec3f(1), e / max(lum(e), 1e-4), 0.35);
}
/// The room's own lamp or window as a ball mirrors it: the hard share of the light, put in a soft patch of the sky that lights a white sheet as much as the real one does.
fn roomGlint(d: vec3f, rough: f32, near: f32) -> vec3f {
  let l = textureLoad(fit, vec2i(14, 0), 0); let white = textureLoad(fit, vec2i(10, 0), 0).x; if (l.a < 0.5) { return vec3f(0); }
  let w = 0.22 + 0.8 * rough; return vec3f(white * near * F.roomDim * textureLoad(fit, vec2i(15, 0), 0).y / (w * w) * exp(-2.0 * (1.0 - dot(d, normalize(l.xyz + 1e-6))) / (w * w)));
}
fn lampsMirror(P: vec3f, n: vec3f, v: vec3f, f0: f32, rough: f32) -> vec3f {
  var s = vec3f(0); for (var i = 0u; i < min(u32(F.nLights), 4u); i++) { let L = F.lights[i]; if (L.on < 0.5) { continue; }
    let l = Light(L.pos, L.radius, L.rgb);
    if (rough < 0.12) { s += sphere_mirror(P, n, v, l, f0, 0.01 + rough); } else { s += sphere_ggx(P, n, v, l, rough * rough, f0); } } return s; }
fn lampsDiffuse(P: vec3f, n: vec3f) -> vec3f { var s = vec3f(0); for (var i = 0u; i < min(u32(F.nLights), 4u); i++) { let L = F.lights[i]; if (L.on > 0.5) { s += sphere_irradiance(P, n, Light(L.pos, L.radius, L.rgb)); } } return s; }
fn hash3(p: vec3f) -> f32 { let q = fract(p * vec3f(0.1031, 0.1030, 0.0973)); let r = q + dot(q, q.yzx + 33.33); return fract((r.x + r.y) * r.z * 43.7); }
fn mist(p: vec3f) -> f32 { let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f); var o = 0.0;
  for (var k = 0; k < 8; k++) { let c = vec3f(f32(k & 1), f32((k >> 1) & 1), f32(k >> 2)); let w = mix(1.0 - u, u, c); o += w.x * w.y * w.z * hash3(i + c); } return o; }
/// A bulb's threads stand below its holder's edge, but its glass bulges out past it and sends about a twenty-fifth of the light back up along the side.
fn glassGlow(P: vec3f, n: vec3f) -> vec3f { var s = vec3f(0); for (var i = 0u; i < min(u32(F.nLights), 4u); i++) { let L = F.lights[i]; if (L.on > 0.5) { let d = L.pos - P; s += L.rgb * 0.04 / dot(d, d) * (0.5 + 0.5 * dot(n, normalize(d))) * smoothstep(0.2, 0.1, length(d)); } } return s; }
/// The orb is a ball of light, not of glass: it thins out towards its outline, so no camera finds a hard edge there.
fn orbFade(h: f32) -> f32 { return pow(clamp(1.0 - h, 0.0, 1.0), 1.3); }
/// Frosted glass with a small, very bright heart. color = the radiance an even disc of this size would have; the heart holds nearly all of the light,
/// so the glow in the lens is right, and the glass round it stays just short of what the sensor can hold, as in photographs of opal lamps.
fn frosted(I: Inst, P: vec3f, V_: vec3f, n: vec3f, o: vec3f) -> vec3f {
  let c = vec3f(I.m0.w, I.m1.w, I.m2.w); let r2 = I.m0.x * I.m0.x + I.m1.x * I.m1.x + I.m2.x * I.m2.x; let t = dot(c, V_); let h = max(dot(c, c) - t * t, 0.0) / r2; let mu = max(dot(n, V_), 0.0); let warm = vec3f(1.04, 0.95, 0.78);
  if (I.mat.w >= 3.0) { let tint = I.color.rgb / max(max(I.color.r, I.color.g), max(I.color.b, 1e-6)); // a beacon: a small hot lamp in a dome of coloured plastic
    return I.color.rgb * (14.0 * exp(-22.0 * h) + 0.02 * exp(-1.5 * h) + 0.006 * (0.4 + 0.6 * mu)) + tint * 0.15 * roomLight(P, n, 1.0); }
  if (I.mat.w >= 2.0) { return I.color.rgb * (0.4 + 0.75 * mu); } // a dome made to shine evenly
  if (I.mat.w >= 1.0) { return I.color.rgb * (26.0 * exp(-26.0 * h) + warm * (0.05 * exp(-3.2 * h) + 0.0035 * (0.5 + 0.5 * mu))); } // a bulb
  let q = o * 1.6 + vec3f(0.0, -0.11 * I.mat.z, 7.0 * I.mat.w); let fog = 0.65 * mist(q) + 0.35 * mist(q * 2.1 + 3.7); // the orb: slow mist in a ball of glass
  return I.color.rgb * (20.0 * exp(-20.0 * h) + warm * 0.07 * exp(-2.0 * h) * mix(0.5, 1.4, smoothstep(0.3, 0.7, fog))) * orbFade(h);
}
/// A candle flame on a card facing the camera, 1.2 flames high: a drop, widest at a third, that sways and draws out to a tip; blue and see-through at the wick.
fn flame(I: Inst, o: vec2f) -> vec4f {
  let h = 0.5 + 0.6 * o.y; let s = I.mat.z; let w7 = I.mat.w * 6.28; let H = clamp(h, 0.001, 0.999);
  let x = 0.4 * o.x - H * H * (0.16 * sin(1.7 * s + w7) * sin(0.6 * s + 2.0 * w7) + 0.05 * sin(5.0 * H - 7.0 * s));
  let t = abs(x) / (0.145 / 0.4 * pow(H, 0.45) * pow(1.0 - H, 1.05) + 0.004); let body = exp(-5.5 * t * t) * smoothstep(0.0, 0.03, h) * smoothstep(1.02, 0.9, h);
  let lit = mix(0.0015, 1.0, smoothstep(0.08, 0.36, h + 0.05 * t)) * mix(1.0, 0.25, smoothstep(0.6, 1.0, h));
  let c = I.color.rgb * mix(vec3f(1), vec3f(1.05, 0.72, 0.35), smoothstep(0.35, 1.15, t)) * lit + vec3f(0.12, 0.3, 1.1) * smoothstep(0.26, 0.05, h) * (0.4 + t);
  return vec4f(c * body, 0.25 * min(2.0 * body, 1.0));
}
@fragment fn fs(v: V, @builtin(front_facing) ff: bool) -> @location(0) vec4f {
  let I = inst[v.i]; let kind = I.mat.x; let rough = I.mat.y; let P = v.w; let V_ = normalize(-P); var n = normalize(v.n); let nv = dot(n, V_);
  if (nv < -0.35) { n = -n; } else if (nv < 0.06) { n = normalize(n + V_ * (0.06 - nv)); } // at the very rim the smooth normal can tip away from the eye: lean it back, or it sparkles
  let uv = projUV(F, P); let z = -P.z;
  let a = textureSampleLevel(alpha, smp, uv, 0).x; let gp = textureSampleLevel(geoP, smp, uv, 0).w; let gr = textureSampleLevel(geoR, smp, uv, 0).w;
  let clear = (1.0 - a * smoothstep(-0.004, 0.006, z - gp)) * select(1.0, 1.0 - (1.0 - a) * smoothstep(0.0, 0.02, z - gr - 0.01), gr > 0.05);
  if (clear < 0.01) { discard; }
  let fr = fresnel(0.04, dot(n, V_)); let R = reflect(-V_, n); var c = vec3f(0); var o = 1.0;
  let near = nearness(vec3f(I.m0.w, I.m1.w, I.m2.w));
  let amb = select(roomLight(P, n, near), 0.8 * env(P, normalize(n + V_), 1.0), I.mat.z > 0.0); // lamp bodies (extra > 0) stand in front of the room's own light
  if (kind > 7.5) { // a balloon full of water: thin rubber, cloudy where one looks straight through it, deeper in colour at the outline and where it is not stretched, at the knot
    let deep = max(pow(1.0 - clamp(nv, 0.0, 1.0), 2.0) * 0.55, smoothstep(1.02, 1.1, v.o.y)); let pale = mix(I.color.rgb, vec3f(0.8), 0.15); let alb = mix(pale, pow(I.color.rgb, vec3f(1.7)) * 0.75, deep);
    let front = roomLight(P, n, near) + lampsDiffuse(P, n); let back = roomLight(P, -n, near) + lampsDiffuse(P, -n); // the water spreads what enters on the far side
    c = alb * (0.62 * front + 0.3 * mix(vec3f(1), I.color.rgb, 0.5) * back) + 0.1 * pale * env(P, -V_, 0.8) + (env(P, R, rough) + roomGlint(R, rough, near)) * fr + lampsMirror(P, n, V_, 0.04, rough);
    return vec4f(c, 1.0) * clear;
  }
  if (kind > 3.5) {
    if (kind < 4.5) { c = frosted(I, P, V_, n, v.o); if (I.mat.w >= 1.0) { c += env(P, R, 0.15) * fr; } else { if (nv < 0.0) { discard; } let mid = vec3f(I.m0.w, I.m1.w, I.m2.w); let t = dot(mid, V_); o = 0.94 * orbFade((dot(mid, mid) - t * t) / (I.m0.x * I.m0.x + I.m1.x * I.m1.x + I.m2.x * I.m2.x)); } } // frosted
    else if (kind < 5.5) { // clear: seen at its outline, where one looks through much glass, and by what it mirrors. color = how brightly its dust and tint shine
      if (nv < 0.0) { discard; } let edge = pow(1.0 - clamp(nv, 0.0, 1.0), 2.5); o = 0.05 + 0.92 * pow(1.0 - clamp(nv, 0.0, 1.0), 1.6); // at the rim it bends the view away to the darker sides, so it stands out as a dark line on a white wall
      c = env(P, R, 0.0) * fr + env(P, -V_, 0.6) * edge * 0.25 + I.color.rgb * (0.42 * mix(0.6, 1.4, mist(v.o * 5.0 + 9.0 * I.mat.w)) + 0.7 * edge); }
    else if (kind < 6.5) { let f = flame(I, v.o.xy); c = f.rgb; o = f.a; }
    else { let mu = max(dot(n, V_), 0.0); c = I.color.rgb * (0.25 + 0.75 * mu) + env(P, R, 0.05) * fr; } // tube
    return vec4f(c, o) * clear;
  }
  let open = 1.0 - I.mat.z;
  let glass = select(vec3f(0), glassGlow(P, n), I.mat.z > 0.0 && I.mat.z < 0.1);
  if (kind < 0.5) {        // plain: rubber, ping-pong. Object-space seam and speckle keep it from looking like a disc.
    var alb = I.color.rgb; if (I.mat.w > 0.5 && I.mat.w < 1.5) { let seam = abs(v.o.y - 0.32 * sin(3.0 * atan2(v.o.z, v.o.x))); alb *= mix(0.35, 1.0, smoothstep(0.015, 0.035, seam)); }
    c = alb * (amb + glass + lampsDiffuse(P, n) * open) + (env(P, R, rough) + roomGlint(R, rough, near) * open) * fr * (1.0 - rough) + lampsMirror(P, n, V_, 0.04, rough) * open;
    if (I.mat.w > 1.5) { let d = max(-v.o.y - 0.1, 0.0) * length(vec3f(I.m0.y, I.m1.y, I.m2.y)); // wax: the flame shines down into it; red goes furthest
      let g = F.lights[0].rgb; let shine = mix(g, vec3f(lum(g)), vec3f(0.3)); c += alb * shine * (12.0 * exp(-d / vec3f(0.0105, 0.0085, 0.0065)) + 1.5 * exp(-d / vec3f(0.075, 0.065, 0.055))) * (0.5 + 0.5 * dot(n, V_)); }
  } else if (kind < 1.5) { // metal
    c = I.color.rgb * (env(P, R, rough) + 0.6 * glass + roomGlint(R, rough, near) * open + lampsMirror(P, n, V_, 1.0, rough) * open);
  } else if (kind < 2.5) { // glass and water: see the room bent through it
    let ior = select(1.5, 1.33, I.mat.w > 0.5); let t = refract(-V_, n, 1.0 / ior); let back = normalize(t + (-n) * 0.35);
    c = env(P, back, 0.0) * I.color.rgb * (1.0 - fr) + (env(P, R, 0.0) + roomGlint(R, 0.0, near)) * fr + lampsMirror(P, n, V_, 0.04, 0.02)
      + I.color.rgb * lampsMirror(P, -normalize(n + V_ * 0.2), V_, 0.04, 0.1) * 0.5 + I.color.rgb * lampsDiffuse(P, n) * 0.04; o = 0.97;
  } else {                 // glowing thread ball
    c = I.color.rgb; o = 0.0;
  }
  return vec4f(c, o) * clear * vec4f(1, 1, 1, 1);
}
