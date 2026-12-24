# Decisions
- 2026-12-22: Light is additive in linear space, so we synthesise only the lamp's contribution and leave the original pixels alone. This guarantees detail and grain survive (C10).
- 2026-12-22: One engine (TS + WGSL) for Film and Live, hosted by Node/Dawn and Chrome.

- 2026-12-23 Physical light plus learned shape. DAViD gives the person's normals and depth, MoGe-2 the room; light, shadow, skin and grain are computed. First real faces look right, so a learned relighter is kept only as the C12 baseline.
- 2026-12-23 The live shape network runs on the Neural Engine through a small local helper (Swift, 127.0.0.1:5132), because the graphics chip is needed for light. Not proven at speed yet.
- 2026-12-23 Live shows every camera picture at once and moves the last measured shape onto it, instead of waiting for a new shape. Shapes come 7-8 times a second; pictures 30 times.
- 2026-12-23 Lamps have bodies (bulb on a cord, candle, tube). A plain glowing ball was the first thing the blind judge named as fake.
- 2026-12-23 Light strengths were set from exact Blender renders (`tools/truth_ratio.py`), not by eye. Skin colour loses a 5% white haze and is held to real human colours.
- 2026-12-23 C1/C2 in "exact shape" mode smooth the depth of hair, since a single strand is finer than a pixel. The nose shadow is measured on bare skin only, in red minus blue, so shine and beard don't count as light or shadow. Limits unchanged.
- 2026-12-23 Declined: recolouring or reshaping scans of real people to get more skin tones. Invented people (MakeHuman) and real light-stage faces are used instead.
- 2026-12-23 C1, C2 and C12 now tell the engine that their photos have no camera curve. Their files are plain sRGB sums of exact light (checks/c01_c02_truth.py, tools/olat.py), while the engine undid a contrast of 1.35 that was never in them; plain shading and PIXLRelight already read them as plain sRGB. No limit changed. The report gives the old number beside the new one, because this changes how a check is run.
