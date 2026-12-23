---
name: relight
description: Make a picture or a film of a real person lit by virtual lamps, or add a new lamp look to the Light mirror. Use when asked to relight a photo or clip, put a lamp, candle, neon or storm around someone, or make a new lamp preset in this project.
---
# Relight
The original pixels stay; only lamp light is added. Metres, camera at 0,0,0: +x is picture right (his own left), +y up, -z away from the camera. A face sits near z = -0.6.

1. **Get the shape of the scene.** Photo or clip: `../../plans/tools/heavy --kind gpu --mem 10 -- .venv/bin/python tools/gbuffer.py <file> data/gbuf/<name>`. Look at `sheet.jpg` in the result before going on: a wrong outline or face there cannot be fixed later.
2. **Place the lamp from the face, not from zero.** Read `face.origin` in `meta.json` and add an offset. Good first tries: key light +0.25, +0.05, +0.15; behind the head 0, +0.02, -0.25; candle below 0.12, -0.16, +0.2.
3. **Render.** Several stills in one go (quickest, lamps come with their body): one line each in a list, `<gbuf name> <look> <right,up,forward of the head> <room> <file name> <power, 1 = usual>`, then `../../plans/tools/heavy --kind quick --max-min 3 --mem 4 -- npx tsx tools/stills.ts list.txt out/<folder>`; looks are in `app/src/lights.ts`. One still with exact lamps: `npx tsx tools/relight.ts data/gbuf/<name> out/x.png --lamp x,y,z,radius,power,kelvin --set roomDim=0.3`. Repeat `--lamp` up to four times. Clip: `npx tsx tools/film.ts <clip> out/x.mp4 --look <id> --path orbit|pass|still --room 0.3`.
   **A lamp that can be seen in the picture must have a body:** use a look with one (`bulb`, `candle`) through `stills.ts` or `film.ts`, never a bare `--lamp`, and keep the whole flame and some wax inside the frame (candle no lower than 0.12 below the face). Bare `--lamp` is for lamps outside the picture or hidden behind the head; behind hair keep power near 0.4, or the rim burns white.
4. **Choose numbers a lamp could have.** Radius 0.015 candle, 0.035 orb, 0.1 soft box. Kelvin 1800 candle, 2700 bulb, 4000 office, 6500 day. Power 0.3 to 1 at 25 cm; four times the power at twice the distance. Room 0.15 night, 0.35 evening, 0.7 lamp in daylight. A lamp only looks bright when the room is dim.
5. **Look at the result at full size**, then judge it with the `light-critic` skill. If skin is clipped to white, halve the power before anything else.

**A new live look** is one entry in `app/src/lights.ts`: id, name, dot, room, power, and `make(at, t, power, color, head)` that returns up to four lamps. Every flicker must come from time `t` alone, so that films repeat exactly. Then run `node tools/check_controls.mjs`.

People in test material: adults, clothed, not public figures. Only the light changes, never the face or body.
