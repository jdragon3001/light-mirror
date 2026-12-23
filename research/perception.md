# Perception: what was chosen, and what was measured

Date: 23 December 2026. Mac: M2 Max. "Fair" speeds were taken in the bench lane, with the GPU to ourselves and other jobs still on the processor (load average 90 to 150). "Busy" speeds were taken with the GPU shared as well. A fully quiet Mac has not been measured.

## The choice

| Job | Tool | Where it runs |
| --- | --- | --- |
| Person: normals, depth, matte | DAViD multi-task, large | Neural Engine, through the local Swift helper |
| Room: depth and normals | MoGe-2 small | Neural Engine, six looks at the start, then only when the view changes |
| Face points, eyes, body parts | MediaPipe | Two browser workers |
| Showing the newest picture | Optical flow at 256x144, then a matte fitted to the picture's own edges | The page, on the GPU |

The networks are slower than the camera. So each camera picture is shown at once, and the last finished shape is moved onto it by optical flow.

Why a local helper and not the networks in the browser: in the browser they would run on the same GPU that draws the mirror. On that GPU the person network takes 81 ms even with nothing else drawing, time the mirror needs for its own 60 frames a second. The Neural Engine is slower for this network (118 to 142 ms) but separate. onnxruntime-web itself was not run, so this rests on the GPU numbers, not on a direct comparison.

## Network speeds

| Network | Neural Engine, fair | Neural Engine, busy | GPU, fair | Mean difference from torch |
| --- | --- | --- | --- | --- |
| DAViD large, three outputs | 118 ms | 138 ms | 81 ms | 0.0015 or less |
| DAViD base, normals only | 47 ms | 52 ms | not run | 0.0034 |
| MODNet, matte only | 7.5 ms | 9 ms | not run | 0.0002 |
| MoGe-2 small | 96 ms | 81 to 191 ms | not run (58 ms busy) | 0.0022 or less |

DAViD base and MODNet are converted but not used. They are the way to fresher shapes if a third of a second proves too old.

## The live page, recorded clips as the camera, 1280x720

| | One shape per picture, busy (953c660) | Carried forward, busy (5a319b1) | Carried forward, fair (5a319b1) |
| --- | --- | --- | --- |
| Page frames a second | 50 to 60 | 24 to 43 | 62 |
| Camera pictures shown a second | 3 to 4 | about 16 | 30, all of them |
| Delay in our code | about 900 ms | 13 to 20 ms | 8 to 12 ms |
| New shapes a second | 3 to 4 | 1.2 to 1.6 | 7 to 8 |
| Age of the shape shown | same as the delay | 1.4 to 2.4 s | 0.28 to 0.34 s |

Pictures a second are counted from the picture numbers over time. Until 5a319b1 the page's own "fps" figure read too high when pictures came unevenly; it now averages the gaps.

The delay leaves out the camera itself and the time to draw and display.

Per shape, fair: reading the picture 13 to 21 ms, face 39 to 45 ms, parts 56 to 70 ms, person network 122 to 142 ms, all side by side; 233 to 268 ms in all, because two pictures queue for the network. Busy, the processor work grows about tenfold and the network hardly at all.

Stability: the longest run so far is about two minutes. Once, on a very busy Mac, the camera feed itself died: its track still said "live" but its count of pictures stood still for over a minute while the page drew at 52. This was Chrome without a window, playing a recorded clip as the camera; whether a real camera ever does it is not known. A plain page with only a video on the same fake camera ran four minutes at load 112 to 159 without a stall, so the cause is still open. The page now opens the camera again in that case, three times at most, and only while the person has it on. After a hidden page, lost permission or three failed tries it asks for a click. app/src/perception/camera.ts holds these rules; tools/check_controls.mjs checks them. In the full page, a feed frozen on purpose was replaced and showing pictures again within 4 seconds.

## Still pictures and clips

- Solver check on a head-like surface of known depth: shape error 1.40 mm before, 0.55 mm after. With a flipped normal it rises to 9.5 mm, so the check catches a wrong sign.
- 60-frame clip: the room is identical in every frame, the distance of the face jitters by 0.44 mm on average, normals by about 1 degree including real movement. It took about 30 minutes on the busy Mac.

## Known limits

- Hands: the network sees a full-height square, 56% of a wide picture. Hands held outside it are cut off along a straight line. A view that widens for hands was tried: the cut went away, but fast hands got torn red patches and the matte frayed along the bottom edge. It is NOT in the app.
- The live hand label is right in stills only. With hands moving at up to 40 cm/s it trails the hand by a finger's width or more and can land on the forehead.
- Clips with the new hand label have not been run again.
- Fast head movement (up to 40 cm/s, a still swung sideways, tested with the wider view): outline and glasses held in ten pictures in a row, with red blotches on the shoulder in the first four.
- With a shape about two seconds old, a collar edge was ragged in 3 of 10 frames of one run, and clean in the next run.
- Clear glasses frames are often not labelled as glasses; headphones are sometimes labelled as glasses or cloth.
- Hidden parts of the room are filled in smoothly and can keep a faint shape of the person.

## Traps

- DAViD wants blue-green-red colours from 0 to 1, and its normals already point right, up and to the viewer.
- coremltools 9 needs torch 2.7.0 (data/venv-coreml). Newer torch has no jit.trace. Prove a change first with helper/cut.py.
- On a busy Mac the page can draw only 2 to 6 frames a second for the first 20 seconds or so. Moving the room network off the GPU did not cure it: it came back in a later run. The cause is not known. It did not happen in the fair run.
- Test on a fixed build: the dev server seems to reload the page when anyone edits a file.
