// How much body is there behind a pixel, and how much must lamp light cross to reach it?
//
// main: thickness along the view. Only the front is seen, so the back is guessed from the outline: along
// every axis in the picture find how far the surface runs each way (a, b). A round section has a chord of
// 2*sqrt(a*b) there, whatever its size, so 2 mm inside the edge of a head is still 3.5 cm of flesh, while
// a finger is 1.6 cm at most. The thinnest axis wins. Heads are a third deeper than wide. Ears are sheets, not tubes, so they get a plate factor.
//
// thru: metres of flesh between the pixel and each lamp, walked towards the lamp (never along the view),
// and the light that comes through it: ears, fingers, nostril wings.
//!include common
//!include material
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var geo: texture_2d<f32>;
@group(0) @binding(3) var alpha: texture_2d<f32>;
@group(0) @binding(4) var parts0: texture_2d<f32>; // skin, hair, eye, lips
@group(0) @binding(5) var thick: texture_2d<f32>;
@group(0) @binding(6) var outT: texture_storage_2d<r32float, write>;
@group(0) @binding(7) var outL: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var outG: texture_storage_2d<rgba16float, write>; // E/pi before albedo; sss.wgsl spreads it
@group(0) @binding(9) var parts1: texture_2d<f32>; // cloth, glasses, mouth, hand

// 1 where the same body goes on at q. Something nearer hides the body but does not end it.
fn same(q: vec2f, d: f32, rad: f32) -> f32 {
  let dq = textureSampleLevel(geo, smp, q, 0).w;
  let g = max(0.5 * rad + 0.010, 0.035); let gap = smoothstep(g, g * 1.5, dq - d); // cheek 2 cm behind a nose is the same flesh
  return textureSampleLevel(alpha, smp, q, 0).x * (1.0 - gap);
}
fn reach(uv: vec2f, dir: vec2f, d: f32, own: f32) -> f32 {
  var last = own; var r0 = 0.0; var r = 0.0015;
  for (var i = 0; i < 11; i++) { // 1.5 mm .. 87 mm
    let now = same(uv + dir * r * F.focal / d / F.full, d, r);
    if (now < 0.5) { return mix(r0, r, clamp((last - 0.5) / max(last - now, 1e-3), 0.0, 1.0)); }
    last = now; r0 = r; r *= 1.5;
  }
  return r0;
}
/// Is this place an ear? In the picture an ear runs on into the head, so its outline does not show it is a sheet; its place does:
/// 6 to 9 cm behind the eyes, 6 cm or more to the side, from the brow to the bottom of the nose.
fn earAt(P: vec3f) -> f32 {
  if (F.faceO.w <= 0.0) { return 0.0; } let q = P - F.faceO.xyz; let k = 0.063 / F.faceO.w; let x = abs(dot(q, F.faceX.xyz)) * k; let y = dot(q, F.faceY.xyz) * k; let z = dot(q, cross(F.faceX.xyz, F.faceY.xyz)) * k;
  return smoothstep(0.056, 0.064, x) * smoothstep(-0.050, -0.062, z) * smoothstep(0.050, 0.035, y) * smoothstep(-0.080, -0.065, y);
}
/// Thickness of an ear x metres inside its outline: a rolled rim, then the thinnest part, then steadily thicker to the bowl.
fn earSheet(x: f32) -> f32 { return 0.0024 + 0.0014 * exp(-pow((x - 0.0012) / 0.0014, 2.0)) + 0.42 * max(x - 0.004, 0.0) + 40.0 * pow(max(x - 0.010, 0.0), 2.0); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outT); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  let d = max(textureSampleLevel(geo, smp, uv, 0).w, 0.1);
  let own = max(textureSampleLevel(alpha, smp, uv, 0).x, 0.5);
  var t = 0.2; var half = 0.1; var x = 0.1;
  for (var k = 0; k < 8; k++) {
    let a = (f32(k) + 0.5) * PI / 8.0; let dir = vec2f(cos(a), sin(a));
    let p = reach(uv, dir, d, own); let q = reach(uv, -dir, d, own);
    t = min(t, 2.0 * sqrt((p + 5e-4) * (q + 5e-4))); half = min(half, 0.5 * (p + q)); x = min(x, min(p, q));
  }
  let skin = textureSampleLevel(parts0, smp, uv, 0).x;
  let plate = mix(1.0, mix(0.32, 1.0, smoothstep(0.013, 0.024, half)), skin);
  let body = t * plate * mix(1.0, 1.3, smoothstep(0.08, 0.13, t));
  textureStore(outT, id.xy, vec4f(clamp(mix(body, min(body, earSheet(x)), earAt(viewPos(F, uv, d)) * skin), 0.0015, 0.2)));
}

@compute @workgroup_size(8, 8) fn thru(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outL); if (any(id.xy >= sz)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz);
  var o = vec4f(0.06); var glow = vec3f(0);
  if (textureSampleLevel(alpha, smp, uv, 0).x > 0.02) {
    let g = textureSampleLevel(geo, smp, uv, 0); let P = viewPos(F, uv, g.w); let n = normalize(g.xyz); let deep = textureSampleLevel(thick, smp, uv, 0).x;
    let p0 = textureSampleLevel(parts0, smp, uv, 0); let flesh = min(p0.x + p0.w + textureSampleLevel(parts1, smp, uv, 0).w, 1.0);
    for (var i = 0u; i < min(u32(F.nLights), 4u); i++) {
      let l = F.lights[i]; let to = l.pos - P; let dist = length(to); let w = to / dist;
      if (l.on < 0.5 || dot(n, w) > 0.1) { continue; } // lit from the front: nothing to cross
      let far = min(dist, 0.32); var path = 0.0; var s0 = 0.0; var hf = g.w; var ht = deep; var pf = g.w;
      for (var k = 1.0; k <= 26.0; k += 1.0) {
        let s = far * (k / 26.0) * (k / 26.0); let m = 0.5 * (s + s0); let ds = s - s0; s0 = s;
        let Q = P + w * m; if (Q.z > -0.05) { break; }
        let q = projUV(F, Q); if (any(q < vec2f(0)) || any(q > vec2f(1))) { break; }
        let front = textureSampleLevel(geo, smp, q, 0).w; let th = textureSampleLevel(thick, smp, q, 0).x;
        // Something nearer now hides the body we are in: it still goes on behind (neck behind jaw).
        if (front > pf - 0.008 - 1.5 * ds) { hf = front; ht = th; pf = front; }
        let soft = 0.25 * ds + 0.0005; let into = -Q.z - front; let held = -Q.z - hf;
        let here = smoothstep(-0.0008, 0.0008, into) * (1.0 - smoothstep(th, th + soft, into));
        let behind = smoothstep(-0.0008, 0.0008, held) * (1.0 - smoothstep(ht, ht + soft, held));
        path += ds * smoothstep(0.3, 0.7, textureSampleLevel(alpha, smp, q, 0).x) * max(here, behind);
        if (path > 0.05) { break; }
      }
      // Measured depth and normals disagree by a few degrees on real faces: a ray can leave at once from a side that
      // faces away. Light still has to cross the body there, so a thick part never counts as thin.
      path = max(path, 0.6 * deep);
      // Fades out towards the lit side: a hard end here draws a stepped line on the skin.
      o[i] = mix(min(path, 0.06), 0.06, smoothstep(-0.1, 0.1, dot(n, w)));
      if (flesh > 0.02 && path < 0.03) {
        let sheet = 1.0 - smoothstep(0.012, 0.024, deep); // by thickness alone: one wrong normal must not light up a nose
        glow += flesh * sheet * flesh_glow(P, n, path, Light(l.pos, l.radius, l.rgb));
      }
    }
  }
  textureStore(outL, id.xy, o); textureStore(outG, id.xy, vec4f(glow, 1));
}
