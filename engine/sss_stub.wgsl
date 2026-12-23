// Stand-in for sss.wgsl: light stays where it lands (stone, not skin).
//!include common
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var src: texture_2d<f32>;
@group(0) @binding(3) var geo: texture_2d<f32>;
@group(0) @binding(4) var parts0: texture_2d<f32>;
@group(0) @binding(5) var parts1: texture_2d<f32>;
@group(0) @binding(6) var dst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var<uniform> S: vec4f;
@group(0) @binding(8) var glow: texture_2d<f32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) { if (all(id.xy < textureDimensions(dst))) { textureStore(dst, id.xy, textureLoad(src, id.xy, 0)); } }
