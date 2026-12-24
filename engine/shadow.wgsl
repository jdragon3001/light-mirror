// Soft shadows from sphere lights: rays from each visible point to random points on the orb,
// marched through two stacked height fields (person in front, room behind).
//!include common
//!include lens
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var geoP: texture_2d<f32>;
@group(0) @binding(3) var geoR: texture_2d<f32>;
@group(0) @binding(4) var alpha: texture_2d<f32>;
@group(0) @binding(5) var thick: texture_2d<f32>;
@group(0) @binding(6) var outP: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var outR: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var<uniform> props: Props;
@group(0) @binding(9) var trust: texture_2d<f32>; // 1 where the person's depth was seen, 0 where fill.wgsl made it up
@group(0) @binding(10) var parts1: texture_2d<f32>;
@group(0) @binding(11) var specs: texture_2d<f32>; // specs.wgsl

/// Spectacle frames are not in the depth map: where the ray meets the plane of the lenses, look up what is seen there.
fn frameBlock(pl: LensPlane, P: vec3f, L: vec3f) -> f32 {
  let h = dot(P - pl.o, pl.n); let g = dot(L - pl.o, pl.n); if (h > -0.002 || g < 0.004 || h < -0.09) { return 1.0; }
  let X = P + (L - P) * (h / (h - g)); let q = X - pl.o; if (abs(dot(q, pl.x)) > 0.075 || abs(dot(q, pl.y)) > 0.035) { return 1.0; }
  return 1.0 - textureLoad(specs, vec2i(16, 0), 0).y * smoothstep(0.15, 0.6, textureSampleLevel(parts1, smp, projUV(F, X), 0).y);
}
fn propBlock(P: vec3f, L: vec3f) -> f32 {
  var t = 1.0; let d = L - P; let len = length(d); let w = d / len;
  for (var i = 0u; i < u32(props.n.x); i++) {
    let c = props.s[i].xyz - P; let b = dot(c, w); if (b <= 0.0 || b >= len) { continue; }
    if (dot(c, c) < props.s[i].w * props.s[i].w * 1.02) { continue; }
    if (dot(c, c) - b * b < props.s[i].w * props.s[i].w) { t *= 1.0 - props.c[i].w; }
  }
  return t;
}

fn march(P: vec3f, L: vec3f, jitter: f32, person: bool, steps: f32, slope: f32) -> f32 {
  // Clip the ray at the camera's near side.
  var E = L; let nearZ = -0.06;
  if (E.z > nearZ) { E = P + (L - P) * ((nearZ - P.z) / (L.z - P.z)); }
  let a = projUV(F, P); let b = projUV(F, E);
  let ia = 1.0 / -P.z; let ib = 1.0 / -E.z;
  // Clip to the picture: outside it nothing is known, so nothing blocks.
  var tmax = 1.0; let dir = b - a;
  if (dir.x > 0) { tmax = min(tmax, (1.0 - a.x) / dir.x); } else if (dir.x < 0) { tmax = min(tmax, -a.x / dir.x); }
  if (dir.y > 0) { tmax = min(tmax, (1.0 - a.y) / dir.y); } else if (dir.y < 0) { tmax = min(tmax, -a.y / dir.y); }
  tmax = clamp(tmax, 0.0, 1.0);
  let lenPx = length(dir * F.geo) * tmax;
  let n = clamp(lenPx, 8.0, steps);
  var tr = 1.0; var prevT = 0.0;
  for (var i = 0.0; i < n; i += 1.0) {
    // Finer steps close to the surface, where contact shadows live.
    let s = (i + jitter) / n; let t = tmax * s * mix(s, 1.0, 0.45);
    let uv = a + dir * t; let d = 1.0 / mix(ia, ib, t); let dPrev = 1.0 / mix(ia, ib, prevT);
    prevT = t;
    let span = abs(d - dPrev);
    let travelled = length(viewPos(F, uv, d) - P);
    // Person layer
    var al = textureSampleLevel(alpha, smp, uv, 0).x;
    // Made-up depth at the outline sits too near: it must not shadow the body it was made from.
    if (person && travelled < 0.04) { al *= mix(textureSampleLevel(trust, smp, uv, 0).x, 1.0, smoothstep(0.02, 0.04, travelled)); }
    if (al > 0.02) {
      let dp = textureSampleLevel(geoP, smp, uv, 0).w; let th = textureSampleLevel(thick, smp, uv, 0).x;
      // The slope only blurs the depth a few pixels round the start. Kept all along the ray it ate the nose's shadow: that is cast by a mere 5 to 20 mm.
      let bias = select(0.004, 0.0015 + slope * (1.0 - smoothstep(0.004, 0.016, travelled)), person); let full = select(bias * 2.0 + 0.001, bias + 0.004, person);
      let into = d - dp;
      if (into > bias && into - span < th) {
        // Soft entry hides the grid; wisps of hair block only in part.
        tr *= 1.0 - al * smoothstep(bias, full, into) * smoothstep(th + span, th * 0.7, into);
      }
    }
    // Room layer
    let dr = textureSampleLevel(geoR, smp, uv, 0).w;
    let bR = select(0.012 + 0.03 * min(travelled, 0.3), 0.03, person);
    let intoR = d - dr;
    if (dr > 0.05 && intoR > bR && intoR < 0.35 + span) { tr *= 1.0 - smoothstep(bR, bR * 1.6, intoR); }
    if (tr < 0.01) { return 0.0; }
  }
  return tr;
}
fn vis(P: vec3f, n: vec3f, px: vec2f, person: bool, li: u32) -> f32 {
  let l = F.lights[li]; if (l.on < 0.5) { return 1.0; }
  let toL = l.pos - P; let dist = length(toL); let w = toL / dist;
  if (dot(n, w) < -0.35 - l.radius / dist) { return 0.0; }
  // A steep surface jumps in depth from one texel to the next: allow for that jump.
  let nv = max(dot(n, normalize(-P)), 0.08); let slope = min(sqrt(1.0 - nv * nv) / nv * -P.z / F.focal * F.full.x / F.geo.x, 0.008);
  let B = basis(w); let N = F.rays; var v = 0.0;
  let r0 = ign(px, fract(F.frame * 0.618) * 64.0); let r1 = ign(px + 37.0, fract(F.frame * 0.754) * 64.0 + f32(li) * 11.0);
  let pl = lensPlane(F); let glasses = person && pl.on && textureLoad(specs, vec2i(16, 0), 0).x > 0.3 && distance(P, pl.o) < 0.16 && textureSampleLevel(parts1, smp, projUV(F, P), 0).y < 0.4;
  for (var i = 0.0; i < N; i += 1.0) {
    let u = fract(r2(i) + vec2f(r0, r1)); let r = sqrt((i + u.x) / N); let phi = 2.0 * PI * u.y;
    let Lp = l.pos + (B[0] * cos(phi) + B[1] * sin(phi)) * r * l.radius;
    v += select(1.0, frameBlock(pl, P, Lp), glasses) * propBlock(P, Lp) * march(P + n * 0.0015, Lp, fract(r1 + i * 0.61803), person, F.steps, slope);
  }
  return v / N;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outP); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let px = vec2f(id.xy);
  let a = textureSampleLevel(alpha, smp, uv, 0).x;
  let n = u32(F.nLights); var vp = vec4f(1); var vr = vec4f(1);
  let gp = textureLoad(geoP, id.xy, 0); let gr = textureLoad(geoR, id.xy, 0);
  // A network draws the step from a near thing to the wall behind it as a slope a few pixels wide. Nothing is there, and it lies
  // just behind the near thing, which would shade it black: ask from the near side instead.
  var near = gr.w; if (a < 0.996) { var far = near; for (var i = 0; i < 4; i++) { let q = textureLoad(geoR, clamp(vec2i(id.xy) + vec2i(vec2f(3.0 * f32(sz.x) / 1280.0) * vec2f(f32(i % 2) * 2.0 - 1.0, f32(i / 2) * 2.0 - 1.0)), vec2i(0), vec2i(sz) - 1), 0).w; if (q > 0.05) { near = min(near, q); far = max(far, q); } } if (far < 1.06 * near) { near = gr.w; } }
  for (var i = 0u; i < min(n, 4u); i++) {
    if (a > 0.004) { vp[i] = vis(viewPos(F, uv, gp.w), normalize(gp.xyz), px, true, i); }
    if (a < 0.996 && gr.w > 0.05) { vr[i] = vis(viewPos(F, uv, near), normalize(gr.xyz), px + 91.0, false, i); }
  }
  textureStore(outP, id.xy, vp); textureStore(outR, id.xy, vr);
}
