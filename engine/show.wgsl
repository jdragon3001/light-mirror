// Puts the finished picture on the screen: mirrored, filling the window.
struct S { scale: vec2f, mirror: f32, fade: f32 }
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) var pic: texture_2d<f32>;
@group(0) @binding(2) var<uniform> s: S;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> V { let q = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); var o: V; o.p = vec4f(q * 2.0 - 1.0, 0, 1); o.uv = vec2f(q.x, 1.0 - q.y); return o; }
@fragment fn fs(v: V) -> @location(0) vec4f {
  var uv = (v.uv - 0.5) * s.scale + 0.5; if (s.mirror > 0.5) { uv.x = 1.0 - uv.x; }
  return vec4f(textureSampleLevel(pic, smp, uv, 0).rgb * s.fade, 1);
}
