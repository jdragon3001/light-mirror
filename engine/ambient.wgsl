// What virtual balls take away from the light that was already in the room: soft contact shadows.
//!include common
//!include oldlight
//!include speck
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var geoP: texture_2d<f32>;
@group(0) @binding(3) var geoR: texture_2d<f32>;
@group(0) @binding(4) var alpha: texture_2d<f32>;
@group(0) @binding(5) var<uniform> props: Props;
@group(0) @binding(6) var cover: texture_2d<f32>;  // props picture, a = coverage
@group(0) @binding(8) var fit: texture_2d<f32>;    // light that was already there (prep.wgsl)
@group(0) @binding(7) var outM: texture_storage_2d<rgba16float, write>;
@group(0) @binding(9) var color: texture_2d<f32>;
@group(0) @binding(10) var rim: texture_2d<f32>;    // matte.wgsl: metres inside the outline
@group(0) @binding(11) var empty: texture_2d<f32>;  // matte.wgsl: the room's colour, spread
fn open(P: vec3f, n: vec3f) -> f32 {
  var o = 1.0; let up = normalize(vec3f(0.0, 1.0, 0.25)); // most rooms are lit from the ceiling
  for (var i = 0u; i < u32(props.n.x); i++) {
    let d = props.s[i].xyz - P; let r = props.s[i].w; let l = length(d); if (l > r * 14.0) { continue; }
    let w = d / l; let s2 = min(r * r / (l * l), 1.0);
    // Share of the sky this ball hides, half from everywhere and half from a wide patch overhead.
    let even = max(dot(n, w), 0.0) * s2;
    let cone = 0.5; let c = dot(up, w); let over = smoothstep(cos(cone + asin(sqrt(s2))), 1.0, c) * min(s2 / (sin(cone) * sin(cone)), 1.0) * max(dot(n, up), 0.0);
    o *= 1.0 - props.c[i].w * clamp(0.55 * even + 0.6 * over, 0.0, 0.95);
  }
  return o;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outM); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); var m = 1.0;
  if (props.n.x > 0.0) {
    let a = textureSampleLevel(alpha, smp, uv, 0).x;
    let gp = textureSampleLevel(geoP, smp, uv, 0); let gr = textureSampleLevel(geoR, smp, uv, 0);
    m = mix(open(viewPos(F, uv, gr.w), normalize(gr.xyz + vec3f(0, 0, 1e-5))), open(viewPos(F, uv, gp.w), normalize(gp.xyz + vec3f(0, 0, 1e-5))), a);
  }
  // Dimming the room also evens out its light on the person, or the old lamp stays on the wrong cheek.
  let a = textureSampleLevel(alpha, smp, uv, 0).x; let n = normalize(textureSampleLevel(geoP, smp, uv, 0).xyz + vec3f(0, 0, 1e-5));
  let even = mix(vec3f(1), clamp(1.0 / oldLight(fit, n), vec3f(0.4), vec3f(1.5)), 0.85 * clamp(1.0 - F.roomDim, 0.0, 1.0) * a);
  var wall = vec3f(1); if (a < 0.02) { wall = speck(color, smp, F, uv); }
  // Webcams sharpen: a pale line runs round the person on the wall. In daylight nobody sees it; in a dimmed room it cuts the person out. It goes down to the wall beside it.
  let e = textureSampleLevel(rim, smp, uv, 0); let px = -e.z * F.focal / max(textureSampleLevel(geoP, smp, uv, 0).w, 0.05) * 720.0 / F.full.y;
  let k = e.w * (1.0 - smoothstep(4.0, 8.0, px)) * smoothstep(0.9, 0.5, a) * smoothstep(1.0, 0.7, F.roomDim);
  if (k > 0.0) { let c = lum(textureSampleLevel(color, smp, uv, 0).rgb); let R = lum(textureSampleLevel(empty, smp, uv, 0).rgb); let body = lum(textureSampleLevel(color, smp, uv - e.xy * (7.0 + px) * F.full.y / 720.0 / F.full, 0).rgb);
    var lo = R; var hi = R; for (var i = 0; i < 8; i++) { let t = 0.7854 * f32(i); let v = lum(textureSampleLevel(empty, smp, uv + 14.0 * F.full.y / 720.0 * vec2f(cos(t), sin(t)) / F.full, 0).rgb); lo = min(lo, v); hi = max(hi, v); }
    let plain = smoothstep(0.7, 0.88, lo / max(hi, 1e-3)); // a bright line on a blind or a shelf is really there
    wall *= mix(1.0, clamp(R / max(c, 1e-3), 0.5, 1.0), k * plain * smoothstep(1.0, 0.7, body / max(R, 1e-3))); } // only where the body is the darker side: a white shirt before a dark wall is brighter for good reason
  textureStore(outM, id.xy, vec4f(even * wall * (m * (1.0 - textureSampleLevel(cover, smp, uv, 0).a) * F.roomDim), 1));
}
