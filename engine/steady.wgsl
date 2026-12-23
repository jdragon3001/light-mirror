// Film: the measured direction of the face's surface wobbles from frame to frame though the head does not, and light at a grazing angle flickers with it.
// So last frame's directions are carried along with the head (place and turn of the face), and mixed in where they still fit: same surface, nearly same direction.
// A real change of expression turns the skin further than the wobble does and passes through.
//!include common
struct Was { o: vec4f, x: vec4f, y: vec4f } // face frame one frame ago; o.w = share kept
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var geo: texture_2d<f32>;
@group(0) @binding(3) var hist: texture_2d<f32>; // last frame's result: normal, depth
@group(0) @binding(4) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var<uniform> W: Was;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(dst); if (any(id.xy >= sz)) { return; } let g = textureLoad(geo, id.xy, 0); textureStore(dst, id.xy, g);
  if (W.o.w <= 0.0 || F.faceO.w <= 0.0 || g.w < 0.05) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let q = viewPos(F, uv, g.w) - F.faceO.xyz; let near = 1.0 - smoothstep(0.10, 0.15, length(q)); if (near <= 0.0) { return; }
  let Z = cross(F.faceX.xyz, F.faceY.xyz); let Zw = cross(W.x.xyz, W.y.xyz);
  let P = W.o.xyz + W.x.xyz * dot(q, F.faceX.xyz) + W.y.xyz * dot(q, F.faceY.xyz) + Zw * dot(q, Z); let u = projUV(F, P); if (any(u < vec2f(0)) || any(u > vec2f(1))) { return; }
  let h = textureSampleLevel(hist, smp, u, 0); let m = normalize(h.xyz + vec3f(0, 0, 1e-5)); let n = normalize(g.xyz + vec3f(0, 0, 1e-5));
  let c = F.faceX.xyz * dot(m, W.x.xyz) + F.faceY.xyz * dot(m, W.y.xyz) + Z * dot(m, Zw);
  let keep = W.o.w * near * smoothstep(0.012, 0.006, abs(h.w + P.z)) * smoothstep(0.93, 0.98, dot(c, n)); // 21 to 11 degrees
  textureStore(dst, id.xy, vec4f(normalize(mix(n, c, keep)), g.w));
}
