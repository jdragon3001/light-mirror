# What the checks measured
Measured on 23 and 24 December 2026 on an M2 Max. The live mirror was rebuilt on 26 December, so the live rows (C3, C4, C8 to C13) are about the version before; Film is unchanged. Eight of the 13 fail their limit.

| Check | Result |
| --- | --- |
| C1 nearer to an exact render than no lamp and plain shading | **Passes** on all 3 rendered people, with the exact shape given (picture score 0.086, 0.091, 0.104) and with the shape measured from the picture alone (0.115, 0.128, 0.103). Plain shading scores 0.138 to 0.257; lower is better |
| C2 bright side and nose shadow | **Fails.** One of six runs passes. Bright side right on 22 to 24 of 24 lamps; nose shadow on 13 of 16, 12 of 14 and 16 of 16 with the shape given, 15 of 16, 9 of 14 and 16 of 16 with the shape measured |
| C3 steady light, under 1% | Passes at 0.92% over 60 frames, by a changed rule: the light alone is now measured too, and the kinder number counts. By the first rule it fails (1.34%), but so does a perfectly steady lamp (1.06%) |
| C4 lamp hidden behind the head | Passes on 12 of 13 people at 98.7 to 100%, counted with the lamp's glow switched off, and for all five lamp bodies. **Fails** on one, with raised hands: the bright rim is 1.5 times the face and must be 2 |
| C5 room shape | Made-up rooms pass; the rendered room **fails** (7 degrees tilted). On three more rooms the walls were off by 8 to 38 cm |
| C6 bounce, C7 throws | Pass (97 to 98 of 100), with made-up hands only |
| C8 speed, 15 minutes | **Passes**: 60 frames a second on average, slowest five seconds 54 (limit 30), all 30 camera pictures a second shown. When other work fills the graphics chip it drops to 5 to 10 frames |
| C9 blind test | **Fails.** A strict judge caught every one of ours. Film: 0 of 14, 0 of 16, 1 of 12, 0 of 14, 0 of 14. Live: 0 of 13, four times, against 35% wanted. Named most: ragged or glowing edges where the new light stops, lamps that look too clean, light that does not agree across the scene |
| C10 detail kept, under 3% lost | **Fails.** 7 of 13 people pass. The others lose 5 to 31%, mostly where the lamp lifts dark places a lot. Hard-lit photographs relit exactly, without this app, lose 7 to 15% themselves |
| C11 grain | **Fails.** 14 of 22 readings are off, worst on clips with very faint noise. Wall, curve and reaction pass |
| C12 real light-stage faces | **Fails**, but close: 4 of 6 people pass, and all six clearly beat the best free relighter. No dark-skinned person is in that set |
| C13 zoomed crops judged alone | **Fails**: 5 of 24 of ours taken for real, 20 of 22 real ones named right |

The rebuilt live mirror, on recorded clips with another job filling the graphics chip: 27 to 28 pictures a second, shown 42 to 54 ms after the camera.

C1, C2 and C12 read their test photos without a camera curve since 23 December, because those photos never had one. It raises the scores a little; no limit changed.

## Weaker than hoped, in Film and the sample
- Zoomed in, skin can look waxy, hair and glasses cut out, and lens glare drawn a little too sharp.
- Against a very bright window or wall, light skin comes out too dark, and dark skin still somewhat too light.
- On a blown-out wall the glass of the bulb is only a faint outline.
- Brown and red hair glows with the lamp behind it; very dark hair hardly does.

## Which checks run without extra data
C5 (its rendered rooms count as failed when they are missing), C6, C7, the slow-hands part of C7, and the reaction and wall parts of C11. `npm test` runs all of them but C5.
