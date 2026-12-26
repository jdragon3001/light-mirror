struct V { @builtin(position) p: vec4f, @location(0) n: vec3f, @location(1) d: f32, @location(2) w: f32 }
struct O { @location(0) g: vec4f, @location(1) w: vec4f }
@vertex fn vs(@location(0) uvd: vec3f, @location(1) nw: vec4f) -> V { var o: V; o.p = vec4f(uvd.x * 2.0 - 1.0, 1.0 - uvd.y * 2.0, clamp(uvd.z / 4.0, 0.0, 1.0), 1); o.n = nw.xyz; o.d = uvd.z; o.w = nw.w; return o; }
@fragment fn fs(v: V) -> O { return O(vec4f(normalize(v.n), v.d), vec4f(v.w, 0, 0, 1)); }
