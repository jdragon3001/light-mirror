# Hands, room and ball: choices and evidence

Marked **run** (we measured it), **read** (from a source), or **choice** (our judgement, not measured).

## Engine: Rapier, not Jolt (run, `tools/hands-physics/engine-bakeoff.ts`)
| | worst bounce error 60 / 120 / 240 steps/s | fell through, of 300 slab + 300 mesh |
|---|---|---|
| Rapier 0.21 | 3.0 / 2.2 / 1.5 % | 0 |
| Jolt 1.1 | 15.9 / 7.4 / 2.5 % | 0 |

That test used bounciness 0.4-0.9. Weak bounces were far worse in the real world module: a water balloon (0.28) lost up to 39% of its height, because a fast ball sinks up to 1 cm within one step and loses speed climbing out. We now put the ball back at the point of touch and set its speed from just before the step. Rapier's free fall runs an eighth of a step of gravity ahead of the exact path (measured); that is corrected at the bounce.

Trap: big fixed slabs must reach further than a ball can fly while it still exists. An 8 m floor let 30 of 200 throws "fall through" sideways past its end.

## Hands
- MediaPipe Hand Landmarker (tasks-vision 1.5). In a module worker it needs the `vision_wasm_module_internal` files and a `self.import`.
- Its left/right label is right for an UNMIRRORED picture (run: seen by eye on one clip, and the finger bend agrees). Older advice says the opposite.
- Size: hand depth comes from an average adult palm (mean of five palm bones 8.58 cm, choice). A hand 8% larger is placed 8% too near.
- Shake on three real clips of one person (run, `tools/hands-physics/noise.ts`): 1-4 mm sideways, 2-13 mm in depth per look, at 0.40-0.55 m. Part of that is real movement.
- Speed on this overloaded Mac (run): 18-47 ms per look, 18-25 looks/s. Not a clean measurement.
- Release: speed is taken from the knuckles, which do not move when fingers open; the moment is put back to the last look with the hand still shut; the fastest three looks around it win, times 1.1. Valve's SteamVR plugin has the same ideas (read: `Throwable.cs` time offset -11 ms, scale 1.1, "AdvancedEstimation" peak speed).
- Taking the average around the release instead gave 81 of 100 in C7; the peak gave 97.

## Balls (choice, from ordinary densities)
Rubber 1100 kg/m3, steel 7850, ping-pong 2.7 g and 40 mm (the official ball), water balloon full of water, glass and filament hollow. Bounce values are for a wooden desk and were picked as typical, not measured. Drag 0.45-0.47 (sphere). Curve of a spinning ball: lift = 1 / (2 + 1/S), S = spin speed / flight speed.

## Room
Looks are lined up in scale, averaged, then flat surfaces are found by random sampling and least squares. Small patches that do not stand square to a much larger wall are treated as bumps, because one such patch once tipped the whole room by 24 degrees. A constant scale fault in the depth cannot be seen from the depth alone: 3% too far stays 3 cm at 1 m.

## Results (run, 2026-12-23)
| Check | Result | With `--sabotage` |
|---|---|---|
| C5, made-up rooms, 3 seeds | typical 0.55 cm and 0.5-0.7 deg; 127 of 128 surfaces inside 3 cm / 3 deg | 39 of 41 outside |
| C6 | bounce at most 1.2% off; 0 of 200 throws through; all six balls fall off the edge | fails all three parts |
| C7, made-up hands, 3 seeds | 97, 97, 98 of 100 | 56 of 100 |

- The one C5 miss (3.3 cm) had a lasting 3.9% scale fault in its depth. So C5 holds only if perception gets scale right to about 3%.
- C5 leaves out surfaces under 6% of the picture (16 of 144). First tried at 3%: a desk three pixel rows high cannot be measured, and three such surfaces failed. Below that the model should guess a desk instead.
- Seeds 5 (C5) and 11 (C7) were used while tuning; 101 and 202 were not. Seed 101 of C7 ran before the ghost-hand fixes.

Traps from real clips: MediaPipe sometimes shows a ghost hand for one or two looks, reports one hand twice with a weak score, or gives a wrong first left/right label. The tracker handles all three. Dropping hands that are half out of the picture is wrong: throws leave the picture (C7 fell to 60).

## Not proved yet
- C5 on rendered rooms or on real depth-model output: `data/truth/room_*` does not exist yet.
- C7 with a real person grabbing: the hands in the check are made up, with measured shake.
