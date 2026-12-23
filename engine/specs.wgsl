// Spectacles. The depth map does not hold them, so they are rebuilt: two lenses in a plane in front of the eyes, their
// outline read from the parts map along 16 spokes from each eye. A spoke that meets no frame (rimless) takes an ordinary lens.
//!include common
//!include lens
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var parts1: texture_2d<f32>;
@group(0) @binding(3) var old: texture_2d<f32>;
@group(0) @binding(4) var outP: texture_storage_2d<rgba16float, write>; // x = radius of lens in metres; column 16: how sure spectacles are worn, y = how much light the frame stops
@group(0) @binding(5) var own: texture_2d<f32>;    // the person's own colour
@compute @workgroup_size(1) fn main() {
  let pl = lensPlane(F); var found = 0.0; var R: array<f32, 32>; var rimY = vec2f(1e-4); var skinY = vec2f(1e-4);
  if (pl.on) { for (var e = 0; e < 2; e++) { let c = F.iris[e].xyz + pl.n * EYE_TO_LENS; for (var k = 0; k < 16; k++) {
    let a = f32(k) * PI / 8.0; let d = pl.x * cos(a) + pl.y * sin(a); var s = 0.0; var w = 0.0; var top = 0.0;
    for (var r = 0.012; r < 0.036; r += 0.0012) { let v = textureSampleLevel(parts1, smp, projUV(F, c + d * r), 0).y * (1.0 - 0.8 * smoothstep(0.35, 0.65, top) * step(w, 0.0)); s += v * r; w += v; top = max(top, v);
      let u = projUV(F, c + d * r); let k2 = max(v - 0.4, 0.0); rimY += vec2f(lum(textureSampleLevel(own, smp, u, 0).rgb), 1.0) * k2; }
    if (k > 8) { let u = projUV(F, c + d * 0.04); skinY += vec2f(lum(textureSampleLevel(own, smp, u, 0).rgb), 1.0) * (1.0 - textureSampleLevel(parts1, smp, u, 0).y); }
    found += min(w, 1.0) / 32.0; let plain = 1.0 / pow(pow(abs(cos(a)) / 0.026, 3.0) + pow(abs(sin(a)) / 0.019, 3.0), 1.0 / 3.0);
    R[e * 16 + k] = mix(plain, s / max(w, 1e-4), smoothstep(0.3, 1.0, w)); } } }
  let keep = select(0.0, 0.8, F.temporal > 0.0); let was = textureLoad(old, vec2i(16, 0), 0); let worn = mix(smoothstep(0.55, 0.75, found) /* measured: faces with spectacles 0.92 to 1, bare faces up to 0.48 */, was.x, keep * step(0.5, was.w));
  // Dark metal and horn stop light; clear plastic as bright as the cheek under it lets nearly all of it through.
  let stops = mix(0.96, 0.08, smoothstep(0.3, 0.75, rimY.x / rimY.y / max(skinY.x / skinY.y, 1e-3)));
  for (var e = 0; e < 2; e++) { for (var k = 0; k < 16; k++) { let o = textureLoad(old, vec2i(k, e), 0); textureStore(outP, vec2i(k, e), vec4f(mix(R[e * 16 + k], o.x, keep * step(0.5, o.w)), 0, 0, 1)); } }
  textureStore(outP, vec2i(16, 0), vec4f(worn, mix(stops, was.y, keep * step(0.5, was.w)), 0, 1));
}
