// Stand-in for detail.wgsl: linear picture -> albedo of person and room, relief normal, strand direction.
//!include common
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var color: texture_2d<f32>;    // linear light
@group(0) @binding(3) var bgColor: texture_2d<f32>;  // linear light
@group(0) @binding(4) var alpha: texture_2d<f32>;
@group(0) @binding(5) var geoP: texture_2d<f32>;
@group(0) @binding(6) var outP: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var outR: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var outN: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var outS: texture_storage_2d<rgba16float, write>;
fn fg(uv: vec2f) -> vec3f { return textureSampleLevel(color, smp, uv, 0).rgb; }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let a = clamp(textureSampleLevel(alpha, smp, uv, 0).x, 0.0, 1.0);
  let C = fg(uv); let B = textureSampleLevel(bgColor, smp, uv, 0).rgb;
  let Fg = clamp((C - (1.0 - a) * B) / max(a, 0.15), vec3f(0), vec3f(1.5));
  let n = normalize(textureSampleLevel(geoP, smp, uv, 0).xyz);
  textureStore(outP, id.xy, vec4f(min(Fg / F.ambient, vec3f(0.92)), a));
  textureStore(outR, id.xy, vec4f(min(B / F.ambient, vec3f(0.92)), 1));
  let e = 1.0 / F.full; let l0 = lum(C) + 0.01;
  let gx = (lum(fg(uv + vec2f(e.x, 0))) - lum(fg(uv - vec2f(e.x, 0)))) / l0; let gy = (lum(fg(uv + vec2f(0, e.y))) - lum(fg(uv - vec2f(0, e.y)))) / l0;
  textureStore(outN, id.xy, vec4f(normalize(n + F.detail * vec3f(-gx, gy, 0)), 0.5));
  let g2 = vec2f(gx, gy); textureStore(outS, id.xy, vec4f(normalize(vec2f(-gy, gx) + 1e-5), clamp(length(g2) * 3.0, 0.0, 1.0), 0));
}
