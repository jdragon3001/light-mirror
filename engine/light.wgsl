// Direct + bounced diffuse light on the geometry grid. Texture values are "white-surface brightness":
// picture value = albedo * value (that is E/pi).
// A lamp of intensity I at 1 m facing a white surface gives I/pi.
//!include common
//!include material
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var geoP: texture_2d<f32>;
@group(0) @binding(3) var geoR: texture_2d<f32>;
@group(0) @binding(4) var visP: texture_2d<f32>;
@group(0) @binding(5) var visR: texture_2d<f32>;
@group(0) @binding(6) var albP: texture_2d<f32>;
@group(0) @binding(7) var albR: texture_2d<f32>;
@group(0) @binding(8) var inP: texture_2d<f32>;  // direct (vpl pass) / bounce (final pass)
@group(0) @binding(9) var inR: texture_2d<f32>;
@group(0) @binding(10) var vPos: texture_2d<f32>;  // xyz, area*cos ; person on top half, room on bottom half
@group(0) @binding(11) var vRad: texture_2d<f32>;
@group(0) @binding(12) var vNor: texture_2d<f32>;
@group(0) @binding(13) var outP: texture_storage_2d<rgba16float, write>;
@group(0) @binding(14) var outR: texture_storage_2d<rgba16float, write>;
@group(0) @binding(15) var outX: texture_storage_2d<rgba16float, write>;

fn direct(P: vec3f, n: vec3f, v: vec4f) -> vec3f {
  var e = vec3f(0);
  for (var i = 0u; i < min(u32(F.nLights), 4u); i++) {
    let l = F.lights[i]; if (l.on < 0.5) { continue; }
    e += v[i] * sphere_irradiance(P, n, Light(l.pos, l.radius, l.rgb));
  }
  return e;
}
@compute @workgroup_size(8, 8) fn directPass(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let gp = textureLoad(geoP, id.xy, 0); let gr = textureLoad(geoR, id.xy, 0);
  textureStore(outP, id.xy, vec4f(direct(viewPos(F, uv, gp.w), normalize(gp.xyz), textureLoad(visP, id.xy, 0)), 1));
  textureStore(outR, id.xy, vec4f(direct(viewPos(F, uv, gr.w), normalize(gr.xyz), textureLoad(visR, id.xy, 0)), 1));
}
// Small patches that throw light back into the scene.
@compute @workgroup_size(8, 8) fn patches(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let half = sz.y / 2u; let room = id.y >= half; let c = vec2f(vec2u(id.x, id.y % half)); let cs = vec2f(1.0) / vec2f(f32(sz.x), f32(half));
  var pos = vec3f(0); var nor = vec3f(0); var rad = vec3f(0); var cov = 0.0;
  for (var k = 0; k < 16; k++) {
    let uv = (c + (vec2f(f32(k % 4), f32(k / 4)) + 0.5) / 4.0) * cs;
    let al = textureSampleLevel(albP, smp, uv, 0);
    if (room) {
      let g = textureSampleLevel(geoR, smp, uv, 0); let w = select(0.0, 1.0, g.w > 0.05);
      pos += viewPos(F, uv, g.w) * w; nor += g.xyz * w; cov += w;
      rad += textureSampleLevel(albR, smp, uv, 0).rgb * textureSampleLevel(inR, smp, uv, 0).rgb * w;
    } else {
      let g = textureSampleLevel(geoP, smp, uv, 0); let w = al.a;
      pos += viewPos(F, uv, g.w) * w; nor += g.xyz * w; cov += w;
      rad += al.rgb * textureSampleLevel(inP, smp, uv, 0).rgb * w;
    }
  }
  let w = max(cov, 1e-3); let P = pos / w; let n = normalize(nor / w + vec3f(0, 0, 1e-4)); let d = max(-P.z, 0.05);
  let px = cs * F.full * d / F.focal; let facing = max(dot(n, normalize(-P)), 0.25);
  textureStore(outP, id.xy, vec4f(P, px.x * px.y / facing * cov / 16.0));
  textureStore(outR, id.xy, vec4f(min(rad / w, vec3f(8)), 1)); textureStore(outX, id.xy, vec4f(n, 1));
}
fn gather(P: vec3f, n: vec3f) -> vec3f {
  let sz = vec2i(textureDimensions(vPos)); var e = vec3f(0);
  for (var y = 0; y < sz.y; y++) { for (var x = 0; x < sz.x; x++) {
    let a = textureLoad(vPos, vec2i(x, y), 0); if (a.w <= 0.0) { continue; }
    let d = a.xyz - P; let r2 = dot(d, d) + a.w * 0.5 + 1e-4; let w = d / sqrt(r2);
    let g = max(dot(n, w), 0.0) * max(-dot(textureLoad(vNor, vec2i(x, y), 0).xyz, w), 0.0);
    e += textureLoad(vRad, vec2i(x, y), 0).rgb * g * a.w / r2; } }
  return e / PI;
}
@compute @workgroup_size(8, 8) fn bouncePass(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let gp = textureSampleLevel(geoP, smp, uv, 0); let gr = textureSampleLevel(geoR, smp, uv, 0);
  // The part of the room the camera cannot see returns a dim, slightly warm glow.
  var fill = vec3f(0); for (var i = 0u; i < min(u32(F.nLights), 4u); i++) { fill += F.lights[i].rgb * step(0.5, F.lights[i].on); }
  fill *= F.roomFill * vec3f(1.12, 0.98, 0.85); // measured in two rendered rooms (tools/truth_ratio.py)
  let np = normalize(gp.xyz); let nr = normalize(gr.xyz);
  textureStore(outP, id.xy, vec4f(gather(viewPos(F, uv, gp.w), np) * F.bounce + 1.7 * fill * (0.56 + 0.44 * np.y), 1));
  textureStore(outR, id.xy, vec4f(gather(viewPos(F, uv, gr.w), nr) * F.bounce + fill * (0.56 + 0.44 * nr.y), 1));
}
