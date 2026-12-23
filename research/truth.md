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

## Proof of units
`tools/blender/calib.py`: a matte plane under the lamp measures 1.000 times the formula (5th-95th percentile 0.9996-1.0003, two lamp places). In `emily_fair` the back wall's depth meets its known plane within 0.001 mm.

## Subjects
| set | source | trust it for | do not trust it for |
|---|---|---|---|
| `emily_fair` | Digital Emily 2 scan; face and skin colour as captured, hair, eyes and clothes added | light side, shadows, skin light, hair glow | fine hair (48 samples, denoised); `albedo` is 0 on shelf, picture and chair |
| `man_deep_beard` | MakeHuman, invented person | light side, shadows, exposure of dark skin | skin gloss and pores: looks waxy |
| `woman_brown` | MakeHuman, invented person, light-to-middle brown skin, head turned 14 degrees | light side, shadows, middle skin exposure | eyes and lid edges (orange rim in `lamp_02`), brows |
| `room_desk` | nobody in it, camera tilted down 16 degrees | desk and wall planes, edges | |

Rule from the lead: a scan of a real person is never recoloured or reshaped. Other skin tones come from invented people.

## Known simplifications
- The wet eye surface is a mirror film without refraction, so there is no bright caustic on the iris opposite the lamp. Shadow rays pass through it and through glasses.
- No light focusing (caustics), indirect light clamped at 8.
- Hair and vellus strands are thicker or fewer than real ones.

## Run
`tools/blender/run.sh <subject> truth+ambient+room+lamps 48 50` (subject, passes, samples, size %). Add `clip:0-20` for head-motion frames. `raw/` keeps Blender's own multi-part files.

## Head-motion clip: 11 of 60 frames
`data/truth/emily_fair/clip/{ambient,lamp}_NNN.exr`, `depth, normal` (.f32), `parts` (.u8), frames 020-030, 640x360, 32 samples; lamp place per frame in `clip_lamps_20.json`. The still wall changes 0.1-0.2% per frame: that is the noise floor for a flicker check. Hair is denoised per frame and may shimmer more. Stopped for the final film's GPU place. To finish: `tools/blender/run.sh emily_fair clip:0-20 32 50`, then `clip:31-60` (about 20 s to 1 min a frame, plus the wait in line).

## Not done
Full size (1280x720), the rest of the clip, the bearded man with corrected skin (code ready, never rendered right; version 2 was pale and rejected), and `woman_glasses` and `old_man_grey` (written, never run). So no set has glasses, and there are three people, not the six asked for.
