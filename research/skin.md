# Skin, hair and the light that was already there

Files: engine/material.wgsl, thick.wgsl, sss.wgsl, prep.wgsl, oldlight.wgsl, `lit` in compose.wgsl.

## Method
- Light inside skin: normalised diffusion (Christensen & Burley 2015) with measured skin distances 3.67, 1.37, 0.68 mm (Jensen et al. 2001), one pass, real 3D distances. 20 samples live, 64 film.
- Light through flesh: walk towards each lamp and add up the flesh crossed. A round section is 2*sqrt(a*b) thick, so a head's outline is deep and only thin parts glow.
- Shine: two GGX lobes, strength by place on the face from Weyrich et al. 2006.
- Old light: 9 spherical harmonics of the normal, fitted to skin patches each frame, three robust rounds. Everything but skin is divided by it.
- Skin colour without old shadows: brightness is split by a guided filter (He et al. 2010, 9 mm) into fine detail, kept, and a smooth part, replaced by this person's well-lit skin tone. Where a face can truly be dark (brows, beard, lips, nostrils, lids, placed by the face frame) the smooth part is read on whichever side of the face the old light reached better. Colour, not brightness, is averaged over 9 mm.
- Shine is spread by how much the normals disagree within a pixel (Tokuyoshi & Kaplanyan 2019).
- White level: guessed from the brightest patches, held so skin albedo stays between 0.06 and 0.38. `ambient` > 0 sets it by hand.

## Checked against Cycles (scanned Lee Perry-Smith head, exact depth and normals)
`npx tsx research/skin-harness/compare.ts all` and `prep_check.ts`, with LM_STUBS=camera.
| test | result |
|---|---|
| scattered light, total engine/truth (mean error): side, front, below lamp | 0.957 (10.5%), 1.015 (9.1%), 0.981 (11.0%) |
| same, lamp behind | 0.628 (39.3%): too dark |
| albedo from a photo in room light | error 9.7% (11.9% before the shadow step); the photo itself 25.5% |
| albedo from a photo in hard light | error 9.4% (23.0% before); the photo itself 27.9% |
| guessed white level | 0.440, truth 0.466 |
| photo + our lamp, whole chain: side, below, front | shape error 12.6%, 14.2%, 12.5%; total 0-3% too bright |
| photo in hard light + our lamp: below, behind | shape error 16.6%, 42.7% (31.4%, 37.9% before) |

## Weak or unproven
- Relief from the photo hardly matches the true bumps (correlation 0.08 for fine detail) and does not improve the lit result: error 11.1% with none, 11.2% at 0.05 and 0.15 (side lamp). Default is 0.05, a taste choice.
- C10 (fine contrast kept, limit 3%) still fails on two of three faces: bald 16.0%, glasses 8.7% (measured just before the last limiter change), redhair passes with 1.9%. The lamp's lens glare is now put on both sides of the comparison, because exact renders without our engine "lose" 17-29% from glare alone (glare_truth.py). Even without glare an exact render "loses" 3-10%, so the limit may be stricter than the truth. Known real losses: the grain cleaner, and fine detail beside hard old shadow edges.
- Blocky islands on lit skin came from the old-shine subtraction in prep.wgsl: its hard start followed the camera's 8-pixel colour blocks. patches.ts switches off one step at a time and shows it. Old shine that is part of the photo itself still shows faintly (locs, p16).
- Blotches still seen at full room light are in the camera picture itself.
- An area wrongly labelled hair or cloth keeps its old shadow (bald: temple, left strap).
- One head with exact truth, one skin tone, perfect depth and normals. Three real faces judged by eye only: bald, glasses, redhair. No dark skin tested. Hair direction, hair edges, eyes and lips have no truth test.
- `sheet` and the 0.6 * deep floor in thick.wgsl need a second look on real faces.

## Traps
- Look at the truth picture before trusting its number: the glTF importer flips v, and the maps then land upside down.
- Depth filled in at the outline is about 1 cm too near. It may not shadow the body it was made from (shadow.wgsl, `trust`).
- A hard cutoff in a coarse map draws stepped bands. Fade it.
- Judge "too dark to trust" by the light, not the pixel, or eyebrows turn to skin.
- The mirrored point on the other half of the face must be checked for depth, or a neck picks up the beard in front of it.
