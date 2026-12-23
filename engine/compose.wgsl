// Full-resolution lamp-only picture: soft light from the grid, relief and shine at every pixel.
//!include common
//!include material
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

struct Mat { p0: vec4f, p1: vec4f, thick: f32, thru: vec4f, strand: vec4f, edge: f32 }
fn lit(P: vec3f, n: vec3f, nd: vec4f, alb: vec3f, vis: vec4f, irr: vec3f, bnc: vec3f, m: Mat) -> vec3f {
  var s: Surface; s.pos = P; s.n = n; s.nDetail = normalize(nd.xyz); s.view = normalize(-P); s.albedo = alb; s.thickness = m.thick;
  s.strandDir = vec3f(m.strand.x, -m.strand.y, 0.0) * m.strand.z; s.roughness = 0.0; s.px = -P.z / F.focal;
  s.oil = 0.35;
  if (F.faceO.w > 0.0) { let q = P - F.faceO.xyz; let fr = face_region(vec2f(dot(q, F.faceX.xyz), dot(q, F.faceY.xyz)) / F.faceO.w);
    s.oil = mix(0.35, fr.oil, exp(-dot(q, q) / 0.02)); }
  let sum = dot(m.p0, vec4f(1)) + dot(m.p1, vec4f(1)); let k = 1.0 / max(sum, 1.0);
  let p0 = m.p0 * k; let p1 = m.p1 * k; let other = max(1.0 - sum, 0.0);
  let skin = p0.x + p1.w; let hair = p0.y; let eye = p0.z;
  var a = vec3f(1e-5); var b = vec3f(1e-5); var spec = vec3f(0); var own = vec3f(0);
  for (var i = 0u; i < min(u32(F.nLights), 4u); i++) {
    let L = F.lights[i]; if (L.on < 0.5) { continue; }
    let l = Light(L.pos, L.radius, L.rgb); let v = vis[i];
    // Relief: how much more or less this grain of surface faces the lamp than its surroundings do.
    let d = l.pos - P; let floorE = l.rgb / dot(d, d) * 0.03;
    a += (sphere_irradiance(P, s.nDetail, l) + floorE) * v; b += (sphere_irradiance(P, n, l) + floorE) * v;
    s.thickness = m.thru[i];
    if (skin > 0.02) { let h = shade_skin(s, l); spec += h.specular * v * skin; }
    if (hair > 0.02) { var hs = s; hs.thickness = min(m.thru[i], mix(0.05, 0.002, m.edge)); let h = shade_hair(hs, l); spec += h.specular * v * hair; own += h.diffuse * v * hair; }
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
  // Flesh glows into its own creases, red most: fine relief is softer in red than in blue.
  let relief = mix(vec3f(1), clamp(a / b, vec3f(0.3), vec3f(2.2)), mix(vec3f(1), vec3f(0.45, 0.7, 0.85), min(skin + p0.w, 1.0)));
  if (F.debug == 1.0) { return irr * relief; } if (F.debug == 2.0) { return spec; } if (F.debug == 4.0) { return irr; }
  // The white of the eye sits in the lids' shade and scatters light: tie it to the light on the skin around it.
  return alb * (irr * relief * (1.0 - hair - 0.65 * eye) + own + bnc) + spec;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outL); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let ap = textureLoad(albP, id.xy, 0); let ar = textureLoad(albR, id.xy, 0); let a = ap.a;
  let dn = textureLoad(detN, id.xy, 0);
  var c = vec3f(0);
  if (a > 0.003) {
    let g = textureSampleLevel(geoP, smp, uv, 0); let P = viewPos(F, uv, g.w);
    c += a * lit(P, normalize(g.xyz), dn, ap.rgb, textureSampleLevel(visP, smp, uv, 0), textureSampleLevel(irrP, smp, uv, 0).rgb,
      textureSampleLevel(bncP, smp, uv, 0).rgb, Mat(textureSampleLevel(parts0, smp, uv, 0), textureSampleLevel(parts1, smp, uv, 0),
      textureSampleLevel(thick, smp, uv, 0).x, textureSampleLevel(thru, smp, uv, 0), textureLoad(strand, id.xy, 0), 1.0 - a));
  }
  if (a < 0.997) {
    let g = textureSampleLevel(geoR, smp, uv, 0); let P = viewPos(F, uv, max(g.w, 0.05)); let n = normalize(g.xyz);
    c += (1.0 - a) * select(vec3f(0), lit(P, n, vec4f(n, 0), ar.rgb, textureSampleLevel(visR, smp, uv, 0), textureSampleLevel(irrR, smp, uv, 0).rgb,
      textureSampleLevel(bncR, smp, uv, 0).rgb, Mat(vec4f(0), vec4f(0), 0.3, vec4f(1), vec4f(0), 0.0)), g.w > 0.05);
  }
  // The orb itself, hidden by whatever stands in front of it. Alpha carries it separately for bloom.
  var orb = vec3f(0);
  for (var i = 0u; i < min(u32(F.nLights), 4u); i++) {
    let l = F.lights[i]; if (l.on < 0.5 || l.pos.z > -0.05) { continue; }
    let ray = normalize(viewPos(F, uv, 1.0)); let tca = dot(l.pos, ray); let dd = sqrt(max(dot(l.pos, l.pos) - tca * tca, 0.0));
    let px = -l.pos.z / F.focal; // one pixel in metres at the orb
    let cover = smoothstep(l.radius + px, l.radius - px, dd); if (cover <= 0.0) { continue; }
    let zFront = -l.pos.z - sqrt(max(l.radius * l.radius - dd * dd, 0.0));
    let gp = textureSampleLevel(geoP, smp, uv, 0).w; let gr = textureSampleLevel(geoR, smp, uv, 0).w;
    let clear = (1.0 - a * smoothstep(-0.004, 0.004, zFront - gp)) * select(1.0, 1.0 - (1.0 - a) * smoothstep(-0.01, 0.01, zFront - gr), gr > 0.05);
    // A frosted bulb: radiance = intensity / (area of disc), a touch brighter at the centre.
    let mu = sqrt(max(1.0 - dd * dd / (l.radius * l.radius), 0.0));
    orb += l.rgb / (PI * l.radius * l.radius) * (0.75 + 0.35 * mu) * cover * clear;
  }
  textureStore(outL, id.xy, vec4f(min(c + orb, vec3f(6000.0)), 1.0));
}
