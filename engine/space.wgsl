// The found room as a relief you can walk around: each layer is a sheet of points on its depth.
struct U { mvp: mat4x4f, focal: vec4f, opt: vec4f } // focal: focal px, w, h, grid width ; opt: layer, grid height, point size, dim
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var geo: texture_2d<f32>;
@group(0) @binding(2) var pic: texture_2d<f32>;
@group(0) @binding(3) var alpha: texture_2d<f32>;
@group(0) @binding(4) var lampOn: texture_2d<f32>;  // lamp light on the room, white-surface brightness
@group(0) @binding(5) var alb: texture_2d<f32>;
fn enc(c: vec3f) -> vec3f { let x = clamp(c, vec3f(0), vec3f(1)); return select(1.055 * pow(x, vec3f(1.0 / 2.4)) - 0.055, x * 12.92, x <= vec3f(0.0031308)); }
struct V { @builtin(position) p: vec4f, @location(0) c: vec3f, @location(1) q: vec2f }
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) i: u32) -> V {
  let gw = u32(u.focal.w); let gh = u32(u.opt.y); let c = vec2f(f32(i % gw) + 0.5, f32(i / gw) + 0.5) / vec2f(f32(gw), f32(gh));
  let gs = vec2f(textureDimensions(geo)); let g = textureLoad(geo, vec2i(c * gs), 0); let a = textureLoad(alpha, vec2i(c * vec2f(textureDimensions(alpha))), 0).x;
  let d = g.w; let p = (c - 0.5) * u.focal.yz / u.focal.x; let P = vec3f(p.x * d, -p.y * d, -d);
  var o: V; let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  // Each point is a small tile facing along its own surface.
  let n = normalize(g.xyz + vec3f(0, 0, 1e-4)); let t = normalize(cross(vec3f(0, 1, 0.01), n)); let b = cross(n, t);
  let size = d * u.focal.y / u.focal.x / f32(gw) * u.opt.z / max(abs(n.z), 0.3);
  let show = select(1.0, 0.0, d < 0.05 || (u.opt.x > 0.5 && a < 0.5));
  o.p = u.mvp * vec4f(P + (t * corner.x + b * corner.y) * size, 1) * show; o.q = corner;
  var col = textureLoad(pic, vec2i(c * vec2f(textureDimensions(pic))), 0).rgb;
  if (u.opt.x < 0.5) { let l = textureLoad(lampOn, vec2i(c * vec2f(textureDimensions(lampOn))), 0).rgb * textureLoad(alb, vec2i(c * vec2f(textureDimensions(alb))), 0).rgb;
    let x = col * u.opt.w + l; col = enc(x / (1.0 + 0.35 * x)); }
  o.c = col; return o;
}
@fragment fn fs(v: V) -> @location(0) vec4f { if (dot(v.q, v.q) > 1.0) { discard; } return vec4f(v.c, 1); }
