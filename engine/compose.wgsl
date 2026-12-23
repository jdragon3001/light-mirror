// Full-resolution lamp-only picture: soft light from the grid, relief and shine at every pixel.
//!include common
//!include material
//!include lens
//!include speck
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var geoP: texture_2d<f32>;
@group(0) @binding(3) var geoR: texture_2d<f32>;
@group(0) @binding(4) var visP: texture_2d<f32>;
@group(0) @binding(5) var visR: texture_2d<f32>;
@group(0) @binding(6) var albP: texture_2d<f32>;   // rgb albedo, a matte
@group(0) @binding(7) var albR: texture_2d<f32>;
@group(0) @binding(8) var irrP: texture_2d<f32>;   // after skin diffusion, direct only
@group(0) @binding(9) var irrR: texture_2d<f32>;
@group(0) @binding(10) var bncP: texture_2d<f32>;
@group(0) @binding(11) var bncR: texture_2d<f32>;
@group(0) @binding(12) var detN: texture_2d<f32>;  // relief normal of the visible surface, a = roughness hint
@group(0) @binding(13) var parts0: texture_2d<f32>; // skin, hair, eye, lips
@group(0) @binding(14) var parts1: texture_2d<f32>; // cloth, glasses, mouth, hand
@group(0) @binding(15) var thick: texture_2d<f32>;
@group(0) @binding(16) var strand: texture_2d<f32>; // xy = hair direction in picture, z = strength
@group(0) @binding(17) var thru: texture_2d<f32>;   // metres of flesh towards each lamp
@group(0) @binding(18) var outL: texture_storage_2d<rgba16float, write>;

@group(0) @binding(19) var rim: texture_2d<f32>;    // matte.wgsl: way out of the body, metres inside the outline
@group(0) @binding(20) var specs: texture_2d<f32>;  // specs.wgsl: lens outlines
@group(0) @binding(21) var fit: texture_2d<f32>;    // prep.wgsl: skin tone, white level

/// Which lens this pixel looks through: x = how much (0..1), y = eye, z = metres to its edge.
fn lensAt(pl: LensPlane, uv: vec2f) -> vec3f {
  if (!pl.on) { return vec3f(0); } let worn = textureLoad(specs, vec2i(16, 0), 0).x; if (worn < 0.05) { return vec3f(0); }
  let V = viewPos(F, uv, 1.0); let X = V * (dot(pl.o, pl.n) / dot(V, pl.n)); let q = X - pl.o; if (abs(dot(q, pl.x)) > 0.08 || abs(dot(q, pl.y)) > 0.05) { return vec3f(0); }
  let e = select(0, 1, distance(X, F.iris[1].xyz) < distance(X, F.iris[0].xyz)); let c = X - F.iris[e].xyz - pl.n * EYE_TO_LENS; let p = vec2f(dot(c, pl.x), dot(c, pl.y));
  let a = fract(atan2(p.y, p.x) / (2.0 * PI)) * 16.0; let k = i32(a); let R = mix(textureLoad(specs, vec2i(k % 16, e), 0).x, textureLoad(specs, vec2i((k + 1) % 16, e), 0).x, fract(a));
  return vec3f(worn * smoothstep(0.0008, -0.0008, length(p) - R + 0.0005), f32(e), R - length(p));
}
/// The lamp mirrored in a lens: small and bright on the front face, a little larger and dimmer from the back face.
fn lensGlint(pl: LensPlane, uv: vec2f, e: i32) -> vec3f {
  let V = viewPos(F, uv, 1.0); let X = V * (dot(pl.o, pl.n) / dot(V, pl.n)); let c = F.iris[e].xyz + pl.n * EYE_TO_LENS; let v = normalize(-X); var o = vec3f(0);
  let axis = normalize(pl.n + pl.x * 0.07 * sign(dot(c - pl.o, pl.x))); // lenses wrap a little round the face
  for (var i = 0u; i < min(u32(F.nLights), 4u); i++) { let L = F.lights[i]; if (L.on < 0.5 || dot(L.pos - pl.o, pl.n) < 0.0) { continue; } let l = Light(L.pos, 0.6 * L.radius, 0.36 * L.rgb); /* a frosted lamp is bright in its middle */ let px = -X.z / F.focal;
    o += (sphere_mirror(X, lens_normal(X, c, axis), v, l, 0.04, 2.0 * px / 0.13 + 0.05) + 0.8 * sphere_mirror(X, normalize(X - (c - axis * 0.085)), v, l, 0.04, 2.0 * px / 0.085 + 0.06)) * vec3f(0.08, 0.1, 0.09); } // coated lenses mirror well under one part in a hundred
  return o;
}
/// Loose hair in the lamp's light, as strands: noise fixed to the head, drawn out along the way the hair runs. 1 on average.
fn hash2(p: vec2f) -> f32 { let q = fract(p * vec2f(0.1031, 0.1030)); let r = q + dot(q, q.yx + 33.33); return fract((r.x + r.y) * r.x * 43.7); }
fn grainAt(p: vec2f) -> f32 { let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f); return mix(mix(hash2(i), hash2(i + vec2f(1, 0)), u.x), mix(hash2(i + vec2f(0, 1)), hash2(i + vec2f(1, 1)), u.x), u.y); }
fn strands(P: vec3f, T: vec3f, px: f32, amp: f32) -> f32 {
  let q = P - F.faceO.xyz; let X = select(vec3f(1, 0, 0), F.faceX.xyz, F.faceO.w > 0.0); let Y = select(vec3f(0, 1, 0), F.faceY.xyz, F.faceO.w > 0.0);
  let cell = max(0.0007, 1.5 * px); let p = vec2f(dot(q, X), dot(q, Y)) / cell; let t = normalize(vec2f(dot(T, X), dot(T, Y)) + vec2f(1e-5, 0)); var s = 0.0;
  let r = mat2x2f(0.8, 0.6, -0.6, 0.8); // two grids at an angle, or the grid itself shows
  for (var i = -4; i <= 4; i++) { let c = p + t * f32(i) * 1.2; s += 0.5 * (grainAt(c) + grainAt(r * c * 0.83 + 31.7)); }
  return exp((s / 9.0 - 0.5) * 6.5 * amp) * mix(1.0, 0.92, amp);
}
/// Skin relief finer than a webcam can show, about 1 and 2 mm, fixed to the face: 0 on average, about -1..1. Faint, and only a grain: no features.
fn poreAt(P: vec3f, px: f32) -> f32 {
  if (F.faceO.w <= 0.0) { return 0.0; } let q = P - F.faceO.xyz; let x = dot(q, F.faceX.xyz); // measured round the head by x alone, so a jump in measured depth cannot move it
  let p = vec2f(asin(clamp(x / 0.095, -0.98, 0.98)) * 0.095, dot(q, F.faceY.xyz)); let r = mat2x2f(0.8, 0.6, -0.6, 0.8);
  let near = smoothstep(1.0, 0.55, px / 0.0010); let far = smoothstep(1.0, 0.55, px / 0.0021);
  return ((grainAt(p / 0.0010) + grainAt(r * p / 0.0008 + 9.1) - 1.0) * near + (grainAt(r * p / 0.0021 + 41.3) - 0.5) * far) * 1.2;
}
struct Mat { p0: vec4f, p1: vec4f, thick: f32, thru: vec4f, strand: vec4f, edge: f32, bend: f32, inside: f32, chord: f32, lock: f32, grain: f32 }
/// How much the normals disagree within this pixel's reach (0 = flat). On a thin frame, or where the nose ends in
/// front of the cheek, only a sliver of the pixel mirrors the lamp, so shine is spread by it (Tokuyoshi and Kaplanyan 2019).
fn bendAt(uv: vec2f) -> f32 {
  let e = 1.25 / min(vec2f(textureDimensions(geoP)), vec2f(1280.0, 720.0)); /* the normal net's own texels */ var m = vec3f(0);
  for (var i = 0; i < 4; i++) { m += normalize(textureSampleLevel(geoP, smp, uv + e * vec2f(f32(i % 2) * 2.0 - 1.0, f32(i / 2) * 2.0 - 1.0), 0).xyz + vec3f(0, 0, 1e-5)) * 0.25; }
  let r = min(length(m), 1.0); return max((1.0 - r) / max(r, 0.1) - 0.002, 0.0);
}
fn lit(P: vec3f, n: vec3f, nd: vec4f, alb: vec3f, vis: vec4f, irr: vec3f, bnc: vec3f, m: Mat) -> vec3f {
  var s: Surface; s.pos = P; s.n = n; s.nDetail = normalize(nd.xyz); s.view = normalize(-P); s.albedo = alb; s.thickness = m.thick;
  s.strandDir = vec3f(m.strand.x, -m.strand.y, 0.0) * m.strand.z; s.roughness = 0.0; s.px = -P.z / F.focal;
  s.oil = 0.35;
  if (F.faceO.w > 0.0) { let q = P - F.faceO.xyz; let fr = face_region(vec2f(dot(q, F.faceX.xyz), dot(q, F.faceY.xyz)) / F.faceO.w);
    s.oil = mix(0.35, fr.oil, exp(-dot(q, q) / 0.02)); }
  let sum = dot(m.p0, vec4f(1)) + dot(m.p1, vec4f(1)); let k = 1.0 / max(sum, 1.0);
  let p0 = m.p0 * k; let p1 = m.p1 * k; let other = max(1.0 - sum, 0.0);
  let crown = P - (F.faceO.xyz + F.faceY.xyz * 0.11); let locks = (vec2f(grainAt(P.xy * 70.0 - F.faceO.xy * 70.0), grainAt(P.xy * 70.0 - F.faceO.xy * 70.0 + 17.3)) - 0.5) * 0.035;
  let fall = 0.5 * normalize(select(vec3f(0, -1, 0), crown - s.view * dot(crown, s.view) + vec3f(locks.x, locks.y - 0.02, 0), F.faceO.w > 0.0)); // hair runs away from the crown, in locks that lean a little
  let skin = p0.x + p1.w; let hair = p0.y; let eye = p0.z;
  var a = vec3f(1e-5); var b = vec3f(1e-5); var spec = vec3f(0); var fringe = vec3f(0); var own = vec3f(0);
  for (var i = 0u; i < min(u32(F.nLights), 4u); i++) {
    let L = F.lights[i]; if (L.on < 0.5) { continue; }
    let l = Light(L.pos, L.radius, L.rgb); let v = vis[i];
    // Relief: how much more or less this grain of surface faces the lamp than its surroundings do.
    let d = l.pos - P; let floorE = l.rgb / dot(d, d) * 0.03;
    a += (sphere_irradiance(P, s.nDetail, l) + floorE) * v; b += (sphere_irradiance(P, n, l) + floorE) * v;
    s.thickness = m.thru[i];
    if (skin > 0.02) { let h = shade_skin(s, l); spec += h.specular * v * skin; }
    // Metres of hair or fibre between here and the lamp, finer than the grid near the outline.
    let here = min(m.thru[i], 1.2 * m.thick); let path = max(m.thru[i] - here + here * m.chord / max(m.thick, 1e-4), 0.0005);
    if (hair > 0.02) {
      var hs = s; hs.thickness = path; let seen = smoothstep(0.15, 0.6, m.strand.z); let way = select(s.strandDir, -s.strandDir, dot(s.strandDir, fall) < 0.0); hs.strandDir = mix(fall, way, seen);
      let h = shade_hair(hs, l); let open = max(v, exp(-path / 0.009) * mix(0.25, 1.35, smoothstep(0.25, 0.75, grainAt(P.xy * 280.0 - F.faceO.xy * 280.0)))); // light also comes through the hair itself, more between locks than through them
      let g = m.lock * mix(strands(P, hs.strandDir, s.px, m.grain), 1.0, 0.6 * seen); spec += h.specular * open * hair * g; own += h.diffuse * open * hair * mix(1.0, g, 0.5); }
    // Cloth fibres and the down on skin stand out from the outline and catch a lamp behind.
    let bare = p1.x * 0.0010 + (skin + p0.w) * 0.0003;
    if (bare > 1e-5 && m.inside < 0.003) {
      let H = select(0.0003, 0.0010, p1.x > 0.5); let cover = clamp((H - m.inside) / (1.5 * s.px) + 0.5, 0.0, 1.0) * min(H / s.px, 1.0); let w = normalize(d); let c = -dot(w, s.view);
      let phase = 0.75 / (4.0 * PI * pow(1.25 - c, 1.5)); // g = 0.5
      fringe += l.rgb / dot(d, d) * phase * 0.22 * cover * max(v, exp(-path / 0.006)) * min(p1.x + skin + p0.w, 1.0) * mix(vec3f(0.5), sqrt(alb), 0.6); }
    if (eye > 0.02) {
      var e = EyePoint(P, n, 0.0); var best = 1.0;
      for (var j = 0; j < 2; j++) { let c = F.iris[j]; let dd = distance(c.xyz, P); if (c.w > 0.5 && dd < 0.03 && dd < best) { best = dd; e = eye_point(s, c.xyz, F.gaze.xyz); } }
      let h = shade_eye(s, l, e); spec += h.specular * v * eye; own += h.diffuse * v * eye * 0.35;
    }
    if (p0.w > 0.02) { spec += shade_lips(s, l).specular * v * p0.w; }
    if (p1.x > 0.02) { spec += shade_cloth(s, l).specular * v * p1.x; }
    if (p1.y > 0.02) { spec += shade_frame(s, l).specular * v * p1.y; }
    if (p1.z > 0.02) { spec += shade_teeth(s, l).specular * v * p1.z; }
    if (other > 0.02) { spec += shade_room(s, l).specular * v * other; }
  }
  spec *= mix(0.09 / (0.09 + 2.0 * m.bend), 1.0, clamp(eye + hair, 0.0, 1.0));
  // Skin that turns edge-on does so within a fraction of a pixel; the normal map draws it a pixel or two wide.
  spec *= mix(1.0, smoothstep(0.02, 0.3, dot(n, s.view)), min(skin + p0.w, 1.0));
  let bareSkin = min(skin + p0.w, 1.0); let pore = select(0.0, poreAt(P, s.px), bareSkin > 0.02); spec *= mix(1.0, 2.0 * nd.w * exp(0.35 * pore), bareSkin);
  // Flesh glows into its own creases, red most: fine relief is softer in red than in blue.
  let relief = mix(vec3f(1), clamp(a / b, vec3f(0.3), vec3f(2.2)), mix(vec3f(1), vec3f(0.45, 0.7, 0.85), min(skin + p0.w, 1.0))) * (1.0 + 0.025 * pore * bareSkin);
  if (F.debug == 1.0) { return irr * relief; } if (F.debug == 2.0) { return spec + fringe; } if (F.debug == 4.0) { return irr; }
  // The white of the eye sits in the lids' shade and scatters light: tie it to the light on the skin around it.
  return alb * (irr * relief * (1.0 - hair - 0.65 * eye) + own + bnc) + spec + fringe;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outL); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let ap = textureLoad(albP, id.xy, 0); let ar = textureLoad(albR, id.xy, 0); let a = ap.a;
  let dn = textureLoad(detN, id.xy, 0);
  var c = vec3f(0);
  if (a > 0.003) {
    let g = textureSampleLevel(geoP, smp, uv, 0); let P = viewPos(F, uv, g.w); let e = textureLoad(rim, id.xy, 0); let pxM = g.w / F.focal;
    // Wisps lie outside the map of parts: they are what the outline beside them is.
    let safe = 3.0 * F.full.y / 720.0; let q = uv - e.xy * e.w * max(safe - e.z / pxM, 0.0) / F.full;
    let x = select(0.05, max(e.z, 0.0), e.w > 0.5); let th = textureSampleLevel(thick, smp, q, 0).x; let chord = select(th, min(th, 0.6 * (sqrt(max(x - 0.0025, 0.0)) + 0.45 * sqrt(min(x + 1e-4, 0.0025)))), e.w > 0.5); // the outer 2.5 mm of hair is loose
    let p0 = textureSampleLevel(parts0, smp, q, 0); var lock = 1.0; var grain = 0.3; var skinC = ap.rgb;
    // What the lens mirrors of the old room is not the colour of the skin behind it, and must not light up with the lamp.
    let pl = lensPlane(F); let ls = lensAt(pl, uv); let peak = textureLoad(fit, vec2i(12, 0), 0);
    if (ls.x > 0.01 && peak.a > 0.5) {
      let T = textureLoad(fit, vec2i(11, 0), 0).rgb * clamp(exp(peak.x) / (1.25 * textureLoad(fit, vec2i(10, 0), 0).x), 0.05, 0.38); let y = lum(ap.rgb) / lum(T); let cool = (ap.b + 0.004) / (ap.r + 0.004) / (T.b / T.r);
      let mirror = max(smoothstep(1.02, 1.35, y), smoothstep(1.25, 1.8, cool) * smoothstep(0.15, 0.4, y)) * ls.x * (1.0 - 0.7 * p0.z);
      skinC = mix(ap.rgb, T * min(y, 0.9), mirror); }
    var way = vec4f(0); // hairs lie side by side: a direction that its neighbours do not share is camera noise
    if (p0.y > 0.02) { var t = vec3f(0); let r = i32(2.0 * F.full.y / 720.0) | 1; /* odd steps weighted 1 2 1 cancel a pattern that flips every pixel */ for (var i = 0; i < 9; i++) { let o = vec2i(i % 3 - 1, i / 3 - 1); let w = f32((2 - abs(o.x)) * (2 - abs(o.y))) / 16.0; let d = textureLoad(strand, clamp(vec2i(id.xy) + o * r, vec2i(0), vec2i(sz) - 1), 0); t += vec3f(d.x * d.x - d.y * d.y, 2.0 * d.x * d.y, 1.0) * d.z * w; }
      let k = length(t.xy); let h = 0.5 * atan2(t.y, t.x + 1e-9); way = vec4f(cos(h), sin(h), k * smoothstep(0.35, 0.8, k / max(t.z, 1e-4)), 0); }
    if (p0.y > 0.02) { var mean = 0.0; var sq = 0.0; let r = 3.0 * F.full.y / 720.0 / F.full; for (var i = 0; i < 6; i++) { let t = 1.0472 * f32(i); let y = textureSampleLevel(albP, smp, uv + r * vec2f(cos(t), sin(t)), 0); let v = mix(lum(ap.rgb), lum(y.rgb), y.a); mean += v / 6.0; sq += v * v / 6.0; }
      lock = pow(clamp((lum(ap.rgb) + 0.003) / (mean + 0.003), 0.5, 1.8), 1.1); // locks that are bright in the picture catch the lamp, gaps stay dark
      grain = clamp(sqrt(max(sq - mean * mean, 0.0)) / (mean + 0.003) * 2.4, 0.18, 0.6); } // no more contrast between strands than the picture itself shows
    c += a * lit(P, normalize(g.xyz), dn, skinC, textureSampleLevel(visP, smp, uv, 0), textureSampleLevel(irrP, smp, uv, 0).rgb,
      textureSampleLevel(bncP, smp, uv, 0).rgb, Mat(p0, textureSampleLevel(parts1, smp, q, 0), th, textureSampleLevel(thru, smp, q, 0), way, 1.0 - a, bendAt(uv), x, chord, lock, grain));
    if (ls.x > 0.01) { c += lensGlint(pl, uv, i32(ls.y)) * ls.x * smoothstep(0.0, 0.0015, ls.z); }
  }
  if (a < 0.997) {
    var wall = 1.0; if (a < 0.02) { wall = speck(albR, smp, F, uv); }
    let g = textureSampleLevel(geoR, smp, uv, 0); let P = viewPos(F, uv, max(g.w, 0.05)); let n = normalize(g.xyz);
    c += (1.0 - a) * select(vec3f(0), lit(P, n, vec4f(n, 0), ar.rgb * wall, textureSampleLevel(visR, smp, uv, 0), textureSampleLevel(irrR, smp, uv, 0).rgb,
      textureSampleLevel(bncR, smp, uv, 0).rgb, Mat(vec4f(0), vec4f(0), 0.3, vec4f(1), vec4f(0), 0.0, 0.0, 1.0, 0.3, 1.0, 0.0)), g.w > 0.05);
  }
  // The orb itself, hidden by whatever stands in front of it. Alpha carries it separately for bloom.
  var orb = vec3f(0);
  for (var i = 0u; i < min(u32(F.nLights), 4u); i++) {
    let l = F.lights[i]; if (l.on < 0.5 || l.on > 3.5 || l.pos.z > -0.05) { continue; }
    let ray = normalize(viewPos(F, uv, 1.0)); let tca = dot(l.pos, ray); var dd = sqrt(max(dot(l.pos, l.pos) - tca * tca, 0.0));
    let px = -l.pos.z / F.focal; // one pixel in metres at the orb
    var glass = -1.0; // brightness of a shaped lamp's own surface, against its middle
    if (l.on > 1.5) { let q = (viewPos(F, uv, -l.pos.z) - l.pos) / l.radius; var t = 9.0;
      if (l.on < 2.5) { // a candle flame: wide low down, drawn to a tip, 3.4 times as tall as wide, leaning as it burns; soft edges run through orange
        let h = clamp((q.y + 1.0) / 3.4, 0.0, 1.0); let lean = 0.35 * h * h * sin(F.frame * 0.21) * sin(F.frame * 0.083 + 1.0);
        let wide = 0.78 * pow(clamp(h * 4.0, 0.0, 1.0), 0.6) * pow(clamp(1.0 - h, 0.0, 1.0), 0.75) + 0.02; t = abs(q.x - lean) / wide + 3.0 * max(-1.0 - q.y, 0.0) + 3.0 * max(q.y - 2.4, 0.0);
        glass = 1.6 * exp(-5.0 * t * t) * mix(0.02, 1.0, smoothstep(0.05, 0.4, h));
      } else { // a pear-shaped bulb, frosted: hot in the middle, dimmer to the rim and the neck
        let neck = mix(0.893, 0.45, smoothstep(0.3, 1.7, q.y)); t = select(abs(q.x) / neck, length(q.xy), q.y < 0.45);
        glass = (0.012 + 1.5 * exp(-3.4 * dot(q.xy, q.xy))) * step(q.y, 1.75); }
      dd = l.radius * min(t, 0.999) + 9.0 * step(select(1.0, 1.9, l.on < 2.5), t); }
    let cover = select(smoothstep(l.radius + px, l.radius - px, dd), step(dd, l.radius), glass >= 0.0); if (cover <= 0.0) { continue; }
    let zFront = -l.pos.z - sqrt(max(l.radius * l.radius - dd * dd, 0.0));
    let gp = textureSampleLevel(geoP, smp, uv, 0).w; let gr = textureSampleLevel(geoR, smp, uv, 0).w;
    let clear = (1.0 - a * smoothstep(-0.004, 0.004, zFront - gp)) * select(1.0, 1.0 - (1.0 - a) * smoothstep(-0.01, 0.01, zFront - gr), gr > 0.05);
    // A frosted bulb: radiance = intensity / (area of disc), a touch brighter at the centre.
    let mu = sqrt(max(1.0 - dd * dd / (l.radius * l.radius), 0.0));
    orb += l.rgb / (PI * l.radius * l.radius) * select(0.75 + 0.35 * mu, glass, glass >= 0.0) * cover * clear;
  }
  textureStore(outL, id.xy, vec4f(min(c + orb, vec3f(6000.0)), 1.0));
}
