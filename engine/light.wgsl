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
@group(0) @binding(16) var alpha: texture_2d<f32>;
@group(0) @binding(17) var thick: texture_2d<f32>;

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
const FILL = vec3f(1.05, 0.7, 0.73);
/// How much of the room a point on the body sees past the body itself (neck under chin, eye sockets): x = share, yzw = which way it lies.
/// 1 and 2/3 n in the open. The same directions everywhere, so there is no noise to flicker: 40 of 8 steps in Film, 10 of 4 in Live.
fn openRoom(P: vec3f, n: vec3f) -> vec4f {
  var o = vec4f(0); var all = 0.0; let S = P + n * 0.004;
  let dirs = i32(clamp(F.steps * 0.25, 10.0, 40.0)); let steps = i32(clamp(F.steps * 0.05, 4.0, 8.0));
  for (var i = 0; i < dirs; i++) {
    let y = 1.0 - (2.0 * f32(i) + 1.0) / f32(dirs); let r = sqrt(1.0 - y * y); let ph = 2.39996323 * (f32(i) + 0.5); let d = vec3f(r * cos(ph), y, r * sin(ph)); let c = dot(n, d); if (c <= 0.0) { continue; }
    var tr = 1.0; var s0 = 0.0;
    for (var k = 0; k < steps; k++) { let q = (f32(k) + 0.7) / f32(steps); let s = 0.2 * q * q; let ds = s - s0; s0 = s; let X = S + d * s; if (X.z > -0.05) { break; }
      let u = projUV(F, X); if (any(u < vec2f(0)) || any(u > vec2f(1))) { break; } let into = -X.z - textureSampleLevel(geoP, smp, u, 0).w; let th = textureSampleLevel(thick, smp, u, 0).x;
      tr *= 1.0 - textureSampleLevel(alpha, smp, u, 0).x * smoothstep(0.002, 0.004 + 0.5 * ds, into) * (1.0 - smoothstep(th, th + ds, into)); }
    o += c * tr * vec4f(1.0, d); all += c;
  }
  return o / max(all, 1e-3);
}
@compute @workgroup_size(8, 8) fn bouncePass(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let gp = textureSampleLevel(geoP, smp, uv, 0); let gr = textureSampleLevel(geoR, smp, uv, 0);
  // The part of the room the camera cannot see returns a dim, slightly warm glow.
  var fill = vec3f(0); for (var i = 0u; i < min(u32(F.nLights), 4u); i++) { fill += F.lights[i].rgb * step(0.5, F.lights[i].on); }
  fill *= F.roomFill * vec3f(1.12, 0.98, 0.85); // measured in two rendered rooms (tools/truth_ratio.py)
  let np = normalize(gp.xyz); let nr = normalize(gr.xyz);
  // On the person: light from all sides, more from above, a little more from the lamp's side. Fitted to exact indirect light on two rendered people, lamps behind the head (R2 0.86; 0.4 without openRoom).
  let P = viewPos(F, uv, gp.w); var e = vec3f(0);
  if (textureSampleLevel(alpha, smp, uv, 0).x > 0.004) { let o = openRoom(P, np); for (var i = 0u; i < min(u32(F.nLights), 4u); i++) { let l = F.lights[i]; e += l.rgb * step(0.5, l.on) * max(FILL.x * o.x + FILL.y * o.z + FILL.z * dot(o.yzw, normalize(l.pos - P)), 0.0); } }
  textureStore(outP, id.xy, vec4f(gather(P, np) * F.bounce + 1.7 * F.roomFill * vec3f(1.12, 0.98, 0.85) * e, 1));
  textureStore(outR, id.xy, vec4f(gather(viewPos(F, uv, gr.w), nr) * F.bounce + fill * (0.56 + 0.44 * nr.y), 1));
}
