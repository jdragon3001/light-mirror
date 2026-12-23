# Decisions
- 2026-12-22: Light is additive in linear space, so we synthesise only the lamp's contribution and leave the original pixels alone. This guarantees detail and grain survive (C10).
- 2026-12-22: One engine (TS + WGSL) for Film and Live, hosted by Node/Dawn and Chrome.

- 2026-12-23 Physical light plus learned shape. DAViD gives the person's normals and depth, MoGe-2 the room; light, shadow, skin and grain are computed. First real faces look right, so a learned relighter is kept only as the C12 baseline.
- 2026-12-23 The live shape network runs on the Neural Engine through a small local helper (Swift, 127.0.0.1:5132), because the graphics chip is needed for light. Not proven at speed yet.
