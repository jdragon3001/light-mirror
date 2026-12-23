// sss.wgsl: light spreading sideways under the skin. One compute pass, no noise, no history.
//
// Input is Shade.diffuse * shadow (E/pi, before albedo). Multiply by the picture's albedo AFTER this,
// so pores and freckles stay sharp. Only skin, lips and hands are touched; everything else is copied.
//
// Kernel: normalised diffusion, R(r) = s (e^{-sr} + e^{-sr/3}) / (8 pi r), s per channel
// (Christensen & Burley 2015), with measured diffuse mean free paths of skin 3.67, 1.37, 0.68 mm
// (Jensen et al. 2001). Distances are real 3D millimetres from depth, so the blur keeps its true size
// when the person leans in, and light does not leak across a nose or jaw edge.

struct SssParams {
  size: vec2f,       // pixels of the irradiance texture
  tanHalfFov: vec2f, // x, y
  scale: f32,        // 1 = real skin; the art control
  samples: f32,      // 24 live, 64 film
  pad: vec2f,
}
@group(0) @binding(0) var irradiance: texture_2d<f32>;                       // rgb = E/pi * shadow
@group(0) @binding(1) var depthTex: texture_2d<f32>;                         // r = metres, positive
@group(0) @binding(2) var partsTex: texture_2d<u32>;                         // r = part id
@group(0) @binding(3) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var<uniform> P: SssParams;

const SSS_DMFP = vec3f(3.67, 1.37, 0.68); // mm

fn is_flesh(p: u32) -> bool { return p == 1u || p == 4u || p == 8u; }

/// Radius (in units of 1/s) inside which a share u of the energy falls: the inverse of
/// 1 - e^{-x}/4 - 3/4 e^{-x/3}. Exact solution (Golubev, SIGGRAPH 2018).
fn burley_radius(u: f32) -> f32 {
  let c = 1.0 - u;
  let g = 1.0 + 4.0 * c * (2.0 * c + sqrt(1.0 + 4.0 * c * c));
  let n = pow(g, -1.0 / 3.0);
  let p = g * n * n;
  return 3.0 * log((1.0 + p + n) / (4.0 * c));
}

fn at(tex: texture_2d<f32>, px: vec2f) -> vec4f {
  let d = vec2f(textureDimensions(tex));
  return textureLoad(tex, vec2i(clamp(px / P.size * d, vec2f(0.0), d - 1.0)), 0);
}

/// Bilinear fetch by hand, so the pass needs no filterable-float feature.
fn irr(px: vec2f) -> vec3f {
  let q = px - 0.5; let i = floor(q); let f = q - i;
  let a = at(irradiance, i + vec2f(0.5, 0.5)).rgb; let b = at(irradiance, i + vec2f(1.5, 0.5)).rgb;
  let c = at(irradiance, i + vec2f(0.5, 1.5)).rgb; let d = at(irradiance, i + vec2f(1.5, 1.5)).rgb;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

@compute @workgroup_size(8, 8)
fn sss_main(@builtin(global_invocation_id) id: vec3u) {
  if (any(vec2f(id.xy) >= P.size)) { return; }
  let c = vec2f(id.xy) + 0.5;
  let own = at(irradiance, c);
  let pd = vec2f(textureDimensions(partsTex));
  let part = textureLoad(partsTex, vec2i(c / P.size * pd), 0).r;
  if (!is_flesh(part)) { textureStore(outTex, id.xy, own); return; }
  let z = at(depthTex, c).r;
  let mmPx = 2000.0 * z * P.tanHalfFov.x / P.size.x;         // millimetres per pixel
  let s = 3.5 / (SSS_DMFP * max(P.scale, 1e-3));             // 1/mm; 3.5 is Burley's factor at mid albedo
  let n = i32(P.samples);
  // the centre pixel's own share is integrated exactly, so fine relief survives in blue and green
  let r0 = 0.5642 * mmPx;                                     // disc with the area of one pixel
  let w0 = 1.0 - 0.25 * exp(-s * r0) - 0.75 * exp(-s * r0 / 3.0);
  var sum = vec3f(0.0);
  var wsum = vec3f(0.0);
  let u0 = 1.0 - 0.25 * exp(-s.r * r0) - 0.75 * exp(-s.r * r0 / 3.0);
  for (var i = 0; i < n; i++) {
    // importance-sample the widest channel (red), outside the centre pixel
    let u = mix(u0, 0.985, (f32(i) + 0.5) / f32(n));
    let r = burley_radius(u) / s.r;                           // mm
    let phi = f32(i) * 2.39996323;
    let q = c + vec2f(cos(phi), sin(phi)) * r / mmPx;
    if (any(q < vec2f(0.0)) || any(q >= P.size)) { continue; }
    let dz = (at(depthTex, q).r - z) * 1000.0;
    let r3 = sqrt(r * r + dz * dz);
    // stops at edges: other materials do not feed skin
    let qp = textureLoad(partsTex, vec2i(q / P.size * pd), 0).r;
    let keep = f32(is_flesh(qp));
    let pdf = s.r * (exp(-s.r * r) + exp(-s.r * r / 3.0)) / r;
    let w = s * (exp(-s * r3) + exp(-s * r3 / 3.0)) / r3 / pdf * keep;
    sum += irr(q) * w;
    wsum += w;
  }
  // samples share what lies outside the centre pixel
  let side = select(own.rgb, sum / max(wsum, vec3f(1e-6)), wsum.r > 1e-6);
  textureStore(outTex, id.xy, vec4f(mix(side, own.rgb, w0), own.a));
}
