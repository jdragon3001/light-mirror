# Light mirror: architecture (lead's contract, v1)

One light engine, written once in TypeScript + WGSL under `engine/`, runs in two hosts:
- **Live**: Chrome with WebGPU (or a native shell if the bake-off says so).
- **Film**: Node with the `webgpu` npm package (Dawn), the same engine files, better inputs, more samples.
So Film and Live cannot drift apart in look. If Dawn-in-Node fails, Film drives headless Chrome instead.

## The physics
Light adds. `with_lamp = without_lamp * room_dim + lamp_only`, all in linear light.
The original picture is never blurred or repainted: only `lamp_only` is synthesised.
`lamp_only = albedo_detail * SSS(irradiance * shadow) + specular + hair + eyes/glass + bounce`, then
camera: exposure/white-balance reaction -> bloom -> camera curve -> grain for the added photons.

## Units and axes
Camera space, metres, +x right in the image, +y up, +z towards the viewer (the camera looks along -z).
Images are unmirrored inside the engine; mirroring happens only at display.

## G-buffer (one frame). Files for Film/tests live in one folder per frame:
| file | what |
|---|---|
| `color.png` | full-resolution sRGB picture as the camera gave it |
| `depth.f32` | metres, positive distance along the view axis, float32 row-major |
| `normal.f32` | camera-space unit normal xyz, float32 interleaved |
| `alpha.f32` | person matte 0..1 |
| `parts.u8` | 0 background, 1 skin, 2 hair, 3 eye, 4 lips, 5 cloth, 6 glasses, 7 teeth/mouth, 8 hand |
| `albedo.f32` | optional, linear RGB |
| `bg_depth.f32`, `bg_normal.f32`, `bg_color.png` | room behind the person, holes filled |
| `meta.json` | `{width,height,maps:{depth:[w,h],...},fovY,lights?:[{pos,radius,rgb}],irises?,source}` |
Maps may be lower resolution than color; sizes are in meta.

## Light
`{pos:[x,y,z] m, radius m, rgb linear intensity, on}`; up to 8.
