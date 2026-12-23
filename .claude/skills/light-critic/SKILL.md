---
name: light-critic
description: Judge whether a relit photo or film looks like it was shot with a real lamp, and turn the faults into the next fixes. Use when asked to review, critique, compare or improve a Light mirror picture, film or live view.
---
# Light critic
Judge as a photographer who has never heard of this project. Never judge work you made yourself: hand steps 1 to 3 to a fresh agent with only the pictures.

1. **Look at the whole picture for two seconds.** Write the first thing that felt wrong. It is usually the real fault.
2. **Then crop at 200%, one at a time:** eye, nose shadow, hairline, ear, stubble or cheek, glasses, collar, wall. For each write *photo* or *computer-made*, and the one thing that gave it away.
3. **Check the light against physics:** the bright side faces the lamp; the nose shadow points away from it; the shadow is sharp where it touches and soft further on; both eyes carry a small highlight on the lamp's side; the wall is lit more near the lamp; nothing behind the head glows through it; hair edges light up when the lamp is behind; dark parts carry the same grain as the rest.
4. **Name the cause, not the symptom,** using this table, then fix the biggest one only and render the same view again beside the old one.

| Seen | Usual cause | Where |
| --- | --- | --- |
| Jagged, map-like patches on lit skin | old shine cut out too hard, compression blocks lit up | `engine/prep.wgsl` |
| Hair flat, tan or see-through, cut-out edge | hair direction unsure, matte too crisp | `engine/compose.wgsl`, `matte.wgsl` |
| Rainbow line on hair or outline | colours of the edge not separated from the old wall | `engine/matte.wgsl` |
| Lamp a flat white disc, or sharper than the room | no hot middle, no lens softness | `engine/compose.wgsl` (lamp body), `camera.wgsl`, `bloom.wgsl` |
| Dark parts smooth while the rest has grain | noise not put back | `engine/camera.wgsl`, `camera.ts` |
| Skin orange-red or ashy | skin colour read wrongly | `skinTone()` in `engine/prep.wgsl` |
| Skin like plastic | shine too wide, no scattering | `engine/material.wgsl`, `sss.wgsl` |
| Red patches | flesh thought too thin | `engine/thick.wgsl` |
| Shadow in the wrong place | face depth too flat | `tools/gbuffer.py`, look at `sheet.jpg` |
| Old light still on the wrong side | old shading not removed | `engine/prep.wgsl` |
| Bright or dark line round the person | outline or fill | `engine/fill.wgsl`, `compose.wgsl` |
| Pasted-on look | lamp too strong for the room, grain missing | `roomDim`, `engine/camera.wgsl` |
| Shimmer in video | shape changes frame to frame | temporal part of `gbuffer.py`, `denoise.wgsl` |

5. **Prove the fix:** keep it only when a fresh judge, shown both in random order without names, prefers the new one. Then run the matching check in `checks/`.
