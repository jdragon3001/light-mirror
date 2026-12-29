# Decisions
- 2026-12-22: Light is additive in linear space, so we synthesise only the lamp's contribution and leave the original pixels alone. This guarantees detail and grain survive (C10).
- 2026-12-22: One engine (TS + WGSL) for Film and Live, hosted by Node/Dawn and Chrome.

- 2026-12-23 Physical light plus learned shape. DAViD gives the person's normals and depth, MoGe-2 the room; light, shadow, skin and grain are computed. First real faces look right, so a learned relighter is kept only as the C12 baseline.
- 2026-12-23 The live shape network runs on the Neural Engine through a small local helper (Swift, 127.0.0.1:5132), because the graphics chip is needed for light. Replaced on 2026-12-26.
- 2026-12-23 Live shows every camera picture at once and moves the last measured shape onto it, instead of waiting for a new shape. Shapes come 7-8 times a second; pictures 30 times. Replaced on 2026-12-26.
- 2026-12-23 Lamps have bodies (bulb on a cord, candle, tube). A plain glowing ball was the first thing the blind judge named as fake.
- 2026-12-23 Light strengths were set from exact Blender renders (`tools/truth_ratio.py`), not by eye. Skin colour loses a 5% white haze and is held to real human colours.
- 2026-12-23 C1/C2 in "exact shape" mode smooth the depth of hair, since a single strand is finer than a pixel. The nose shadow is measured on bare skin only, in red minus blue, so shine and beard don't count as light or shadow. Limits unchanged.
- 2026-12-23 Declined: recolouring or reshaping scans of real people to get more skin tones. Invented people (MakeHuman) and real light-stage faces are used instead.
- 2026-12-23 C1, C2 and C12 now tell the engine that their photos have no camera curve. Their files are plain sRGB sums of exact light (checks/c01_c02_truth.py, tools/olat.py), while the engine undid a contrast of 1.35 that was never in them; plain shading and PIXLRelight already read them as plain sRGB. No limit changed. The report gives the old number beside the new one, because this changes how a check is run.
- 2026-12-24 No measuring network with a research-only licence goes in. Apple's Depth Pro 2 put the wall within 2.3 cm in one room, but 13 to 31 cm off in three others, and its licence rules out product use. MoGe-2 (CC BY-NC-SA 4.0) stays for Film only and is fetched by the user, not shipped; replace it before any commercial use.
- 2026-12-26 The live mirror was rebuilt, because a shape from an older picture moved onto a new one looked late and warped the face. Now `perception/instant.ts` shows a picture only with the face and outline found in that same picture, and `engine/mirror.ts` only brightens the camera's own pixels: no optical flow, no denoising, no native helper. Film and the sample still use `engine/engine.ts`.
- 2026-12-29 The sample is a rendered, invented man, so that nothing in the app needs a real person's picture.
