# Hands, room, balls, sound: how to use them

All pure TypeScript, camera space, metres. Contracts: `app/src/types.ts`; the extras below are on top of it.

| Module | Call | Notes |
|---|---|---|
| `hands/index.ts` | `createHands()` | MediaPipe in a worker. `start(video, fovY)`, then `update(t)` every drawn frame. |
| `physics/index.ts` | `createWorld()` | Rapier at 240 steps/s. `step(dt, hands)` every drawn frame, then `props()`. |
| `sound/index.ts` | `createSound()` | Made live, no files. Needs `resume()` from a click; the first key press also does it. |
| `room/index.ts` | used by the world | `RoomModel` can run alone in Node. |

## Worth wiring in `main.ts`
1. `hands.update(seen.time || now)` instead of `update(now)`. The picture is older than now; asking for the hand at the picture's own time keeps a held ball stuck to the hand on screen. For a moment that has passed it reads between looks, for a moment ahead it predicts up to 70 ms.
2. `world.setBody(seen)` on every new `seen.id`. Without it the body that balls bump into is only as fresh as the last `setRoom` (1.5 s).
3. Surfaces can be corrected by hand: `world.correctPlane(name, point)` moves that surface along its normal through the point and keeps it there; `null` undoes it. Names come from `planes()`.
4. `hands.start(video, fovY)`: pass the same angle the perception uses. A wrong angle moves hands and room apart.

## What the user can do
- Pinch or make a fist within about 9 cm of a ball (13 cm for the light). Depth counts a third, so lining up in the picture is enough.
- The second hand takes it over by closing on it. Opening throws it with the speed the hand had just before the fingers opened.
- The light stays where it is let go. It moves 2.2 times as far in depth as the hand, so it can go behind the head.
- Throws within 14 degrees of the other open hand or a resting ball are bent halfway towards it.
- Water bursts above 3.4 m/s straight in, glass breaks above 3.6 m/s. A fall of 60 cm does it.

## Behaviour to expect
- No desk in the picture: a desk is guessed just under the picture's edge, and a floor 73 cm below it (`guessed` in `room()`).
- There is a pane at z = -6 cm, so balls thrown at the camera bounce off the mirror.
- Balls out of view for 3 s are removed; at most 24 balls. Glass splinters go after 14 s, drops after 2.6 s.
- A hand lost while moving faster than 1.3 m/s counts as a throw; a slow lost hand keeps its ball for 0.6 s.

## Checks
`node checks/c05-room.ts`, `c06-bounce.ts`, `c07-throw.ts`; add `--sabotage` to see each one fail. Reasons and sources: `research/physics.md`.
