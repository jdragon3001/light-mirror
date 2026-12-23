// The found room as a relief you can walk around: each layer is a sheet of triangles on its depth, torn where the depth jumps.
struct U { mvp: mat4x4f, focal: vec4f, opt: vec4f } // focal: focal px, w, h, grid width ; opt: layer, grid height, largest depth ratio in one triangle, dim
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var geo: texture_2d<f32>;
@group(0) @binding(2) var pic: texture_2d<f32>;
@group(0) @binding(3) var alpha: texture_2d<f32>;
@group(0) @binding(4) var lampOn: texture_2d<f32>;  // lamp light on the room, white-surface brightness
@group(0) @binding(5) var alb: texture_2d<f32>;
fn enc(c: vec3f) -> vec3f { let x = clamp(c, vec3f(0), vec3f(1)); return select(1.055 * pow(x, vec3f(1.0 / 2.4)) - 0.055, x * 12.92, x <= vec3f(0.0031308)); }
struct V { @builtin(position) p: vec4f, @location(0) c: vec3f }
fn spot(c: vec2f) -> vec4f { // place in camera space, w = depth (0 where this layer has nothing)
  let d = textureLoad(geo, vec2i(c * vec2f(textureDimensions(geo))), 0).w; let a = textureLoad(alpha, vec2i(c * vec2f(textureDimensions(alpha))), 0).x;
  let p = (c - 0.5) * u.focal.yz / u.focal.x; return vec4f(p.x * d, -p.y * d, -d, select(d, 0.0, d < 0.05 || (u.opt.x > 0.5 && a < 0.5)));
}
@vertex fn vs(@builtin(vertex_index) vi: u32) -> V {
  let gw = u32(u.focal.w); let gh = u32(u.opt.y); let q = vi / 6u; let cell = vec2u(q % (gw - 1u), q / (gw - 1u)); let size = vec2f(f32(gw), f32(gh));
  var corner = array<vec2u, 6>(vec2u(0, 0), vec2u(0, 1), vec2u(1, 0), vec2u(1, 0), vec2u(0, 1), vec2u(1, 1));
  let k = (vi % 6u) / 3u * 3u; var near = 1e9; var far = 0.0; // a triangle that spans a depth jump is a tear, not a surface
  for (var i = 0u; i < 3u; i++) { let d = spot((vec2f(cell + corner[k + i]) + 0.5) / size).w; near = min(near, d); far = max(far, d); }
  let c = (vec2f(cell + corner[vi % 6u]) + 0.5) / size; let P = spot(c); var o: V;
  o.p = u.mvp * vec4f(P.xyz, 1); if (near < 0.05 || far > near * u.opt.z) { o.p = vec4f(0, 0, 2, 1); }
  var col = textureLoad(pic, vec2i(c * vec2f(textureDimensions(pic))), 0).rgb;
  if (u.opt.x < 0.5) { let l = textureLoad(lampOn, vec2i(c * vec2f(textureDimensions(lampOn))), 0).rgb * textureLoad(alb, vec2i(c * vec2f(textureDimensions(alb))), 0).rgb;
    let x = (col * u.opt.w + l) * 1.6; col = enc(x / (1.0 + 0.35 * x)); }
  o.c = col; return o;
}
@fragment fn fs(v: V) -> @location(0) vec4f { return vec4f(v.c, 1); }
