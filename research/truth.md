# Exact truth data (Blender Cycles)
Files per subject in `data/truth/<subject>/`; read them with `tools/truth.py`.

## Units
- Camera space, metres, +x right, +y up, +z to the viewer. `meta.json` holds fovY, the exact desk, wall, floor and ceiling planes, desk corners, eye centres.
- `lamp_XX.exr`: linear Rec.709 radiance with only the lamp on, radiant intensity I = 1 W/sr per channel (Blender point light of 4*pi W), sphere radius 4 cm, position in `lamps.json`.
- Irradiance on a surface point: `E = I * max(n.l, 0) / d^2`. Light leaving a matte surface: `L = albedo / pi * E`. Sphere radiance `I / (pi r^2)`.
- Any exposure: `dim * ambient + sum(rgb_i * lamp_i)`. Ambient (window, ceiling light, laptop screen) has its own fixed scale.
- The room answers the lamp too: `lamp_XX` includes bounce from walls, desk and body.

## Maps
- `depth, normal, parts`: one ray through each pixel centre, so no blurred edges. `normal` is the smooth shape; `normal_fine` includes pore bump.
- `alpha, coverage (8 parts), albedo`: antialiased. Albedo at a half-covered pixel is a mix with the background.
- Eyes: part, albedo from the iris/white; depth and normal from the wet surface. Glass lenses are left out of every map, frames are part 6. Vellus hair is in the pictures, not in the maps.
- `bg_*`: the same room with nobody in it.
