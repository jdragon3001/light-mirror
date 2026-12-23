# Decisions
- 2026-12-22: Light is additive in linear space, so we synthesise only the lamp's contribution and leave the original pixels alone. This guarantees detail and grain survive (C10).
- 2026-12-22: One engine (TS + WGSL) for Film and Live, hosted by Node/Dawn and Chrome.
