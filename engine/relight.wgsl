// The camera's own picture with a lamp added. Every pixel stays the camera's pixel: it is only made brighter by as much light as falls there.
//!include common
struct Body { c: vec4f, x: vec4f, y: vec4f, z: vec4f }
struct Extra { head: Body, nose: Body, trunk: Body, far: f32, wall: f32, keep: f32, face: f32, eyes: array<vec4f, 2>, lids: array<vec4f, 2> }
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var<uniform> X: Extra;
@group(0) @binding(3) var color: texture_2d<f32>;
@group(0) @binding(4) var alpha: texture_2d<f32>;
@group(0) @binding(5) var geo: texture_2d<f32>;
@group(0) @binding(6) var kind: texture_2d<f32>;   // head, face mesh, hair, person
@group(0) @binding(7) var broad: texture_2d<f32>;  // outline and the person's brightness, very soft
@group(0) @binding(8) var meter: texture_2d<f32>;
@group(0) @binding(9) var props: texture_2d<f32>;
@group(0) @binding(10) var glow: texture_2d<f32>;
@group(0) @binding(11) var outC: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(12) var outR: texture_storage_2d<rgba16float, write>;
/// Share of a lamp that still reaches P past an ellipsoid; soft, because the lamp is a ball and not a point.
fn past(P: vec3f, L: vec3f, r: f32, B: Body, size: f32) -> f32 {
  if (B.c.w < 0.5) { return 1.0; } let M = transpose(mat3x3f(B.x.xyz, B.y.xyz, B.z.xyz)); let p = M * (P - B.c.xyz); let d = M * (L - B.c.xyz) - p; let t = clamp(-dot(p, d) / dot(d, d), 0.0, 1.0); let q = length(p + d * t);
  let s = clamp(0.16 + (r + 0.012) / size * t / max(1.0 - t, 0.15), 0.16, 0.9); return mix(1.0, smoothstep(1.0 - s, 1.0 + s, q), smoothstep(0.0, 0.12, t));
}
fn soft(v: vec3f) -> vec3f { let m = max(v.r, max(v.g, v.b)); let k = 0.62; if (m <= k) { return v; } let y = k + (1.0 - k) * (1.0 - exp(-(m - k) / (1.0 - k))); let c = v * y / m; return mix(c, vec3f(y), 0.55 * smoothstep(1.0, 5.0, m)); } // a sensor fills up gently, and very bright colours go pale
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let sz = textureDimensions(outC); if (any(id.xy >= sz)) { return; } let uv = (vec2f(id.xy) + 0.5) / vec2f(sz); let c = textureLoad(color, id.xy, 0).rgb; let a = textureLoad(alpha, id.xy, 0).x;
  if (F.nLights < 0.5) { textureStore(outC, id.xy, vec4f(linToSrgb(c * F.roomDim), 1)); return; }
  let g = textureSampleLevel(geo, smp, uv, 0); let n = normalize(g.xyz + vec3f(0, 0, 1e-5)); let k = textureSampleLevel(kind, smp, uv, 0); let P = viewPos(F, uv, g.w); let R = viewPos(F, uv, X.wall); let v = normalize(-P); let me = textureLoad(meter, vec2i(0), 0);
  let hair = clamp(k.z * 1.2, 0.0, 1.0); let wrap = mix(vec3f(0.24, 0.16, 0.12), vec3f(0.36), hair); var E = vec3f(0); var W = vec3f(0); var S = vec3f(0);
  for (var i = 0u; i < min(u32(F.nLights), 4u); i++) { let l = F.lights[i]; if (l.on < 0.5) { continue; }
    let d = l.pos - P; let q = dot(d, d) + l.radius * l.radius + 0.004; let u = d * inverseSqrt(dot(d, d) + 1e-6); let nl = dot(n, u); let wr = wrap + 0.8 * l.radius / sqrt(q); /* a wide lamp close by reaches round the edge */ let face = pow(max((vec3f(nl) + wr) / (1.0 + wr), vec3f(0)), vec3f(1.25)); // skin lets red light creep round the edge of a shadow
    var open = mix(past(P, l.pos, l.radius, X.head, 0.1), 1.0, smoothstep(0.2, 0.8, k.x)); open *= mix(1.0, past(P, l.pos, l.radius, X.nose, 0.016), k.y);
    E += l.rgb / q * face * open; let h = normalize(u + v); let nh = max(dot(n, h), 0.0); S += l.rgb / q * open * max(nl, 0.0) * mix(0.05 * pow(nh, 14.0) + 0.16 * pow(nh, 70.0), 0.03 * pow(nh, 8.0), hair) * (0.4 + 0.6 * max(k.x, 0.3)); 
    let e = l.pos - R; let w = dot(e, e) + 0.01; W += l.rgb / w * max(e.z, 0.0) * inverseSqrt(w) * past(R, l.pos, l.radius, X.head, 0.1) * past(R, l.pos, l.radius, X.trunk, 0.2);
    let back = l.rgb / (0.35 + dot(e, e)) * 0.10; E += back; W += back * 0.6; // what the rest of the room sends back
  }
  // The picture already has light and dark sides of its own; part of that is taken out where the lamp falls, or the new light would only repeat the old.
  let bro = textureSampleLevel(broad, smp, uv, 0); let old = clamp(bro.z / max(bro.x, 0.05) / max(me.x, 1e-3), 0.35, 2.2); let base = max(me.x, 0.035); let roomBase = max(me.y, 0.05);
  let onMe = c / base * pow(old, -0.45); let fine = clamp(lum(c) / max(bro.z / max(bro.x, 0.05), 1e-3), 0.0, 1.8); let onRoom = c / roomBase;
  // Where the outline is unsure a bright wall can lie inside it: such a pixel may not shine brighter than the person around it.
  let sure = smoothstep(0.75, 0.98, k.w); let calm = min(1.0, mix(0.8, 6.0, sure) * bro.z / max(bro.x, 0.05) / max(lum(c), 1e-3));
  let K = 0.085; var L = E * K; L = mix(vec3f(lum(L)), L, 0.78); /* the camera's own white balance takes some of the colour back */ L /= 1.0 + max(L.r, max(L.g, L.b)) * 0.4; // a lamp right at the skin: the camera closes down instead of burning the face away
  var add = mix(min(onRoom, vec3f(3.0)) * W * 0.09, onMe * calm * L + S * K * fine / (1.0 + max(E.r, max(E.g, E.b)) * K * 0.4), a);
  for (var i = 0; i < 2; i++) { let Y = X.eyes[i]; if (Y.w < 0.5) { continue; } let p = (uv - Y.xy) * F.full; let r = Y.z; if (dot(p, p) > 1.5 * r * r) { continue; } // the lamp mirrored in the eye
    let l = F.lights[0]; let C = viewPos(F, Y.xy, X.far); let h = normalize(normalize(l.pos - C) + normalize(-C)); if (l.pos.z < C.z) { continue; } let at = vec2f(h.x, -h.y) * r * 0.75; let s = r * clamp(0.10 + l.radius, 0.1, 0.24); let lid = smoothstep(X.lids[i].x, X.lids[i].x + 0.25 * r, uv.y * F.full.y) * smoothstep(X.lids[i].y, X.lids[i].y - 0.25 * r, uv.y * F.full.y);
    let m = max(l.rgb.r, max(l.rgb.g, l.rgb.b)); add += l.rgb / max(m, 1e-3) * smoothstep(0.02, 0.25, m) * 0.9 * exp(-dot(p - at, p - at) / (s * s)) * lid; }
  let t = textureSampleLevel(props, smp, uv, 0); let peak = max(c.r, max(c.g, c.b)); let real = c * (1.0 + 1.0 * pow(peak, 8.0) * (1.0 - F.roomDim)); // a burnt-out wall was brighter than white, so it stays bright in a darker room
  let lit = (real * F.roomDim + add) * (1.0 - t.a) + t.rgb + textureSampleLevel(glow, smp, uv, 0).rgb;
  textureStore(outC, id.xy, vec4f(linToSrgb(soft(lit)), 1));
}
