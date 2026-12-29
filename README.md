# Light mirror

Your webcam becomes a mirror, and you carry a lamp round your head. It lights your face, hair, shirt and wall, casts shadows, and hides behind you. The camera picture stays as it is; only light is added.

![An invented man lit by a glowing orb beside his head](docs/picture.jpg)

A short film: [out/film.mp4](out/film.mp4).

**What you can do**
- Drag the lamp with the mouse, or pinch it with your fingers. Scroll moves it nearer or behind you.
- Pick another lamp: bulb, candle, neon, storm and more. Dim the room, change warmth and strength.
- Throw balls that bounce off your desk and carry the same light. V shows the room from outside, ? shows every key, R resets everything.
- "Say what you want" sets the lamps from plain words (needs the `claude` command).
- "Film" records a clip and renders it slowly at the best quality (needs its own setup, below).

Your camera picture never leaves the computer.

## What it needs
- A Mac with Apple silicon, Google Chrome and [Node](https://nodejs.org) 22 or newer. Made and measured on an M2 Max.
- About 500 MB on disk: npm packages and 28 MB of models, fetched on the first start.

## Start
Double-click `start.command`, or in a terminal:
```sh
npm run setup && npm start               # then open http://localhost:5130 in Chrome
PORT=5380 NO_OPEN=1 ./start.command      # another port, and no browser window
```
No camera? Press "Use the sample", or open `http://localhost:5130/?gbuf=sample`.

**Film** has a one-time setup: `tools/get-models.sh film`. It needs [`uv`](https://docs.astral.sh/uv/) and `ffmpeg`, and downloads about 3.5 GB. One of its two models, MoGe-2, is not for commercial use (CC BY-NC-SA 4.0). Each second of video takes minutes to measure, plus the rendering.

## Test
```sh
npm test                 # about two minutes, no window, no webcam, no microphone
./test.sh throws         # only the parts whose name holds a word
npm run test:camera      # two minutes more: when the page may and may not open the camera
```
The last part plays a made-up webcam clip of the sample man to the real page.

`checks/all.sh` runs the long measurements, which need gigabytes of recordings and exact renders that are not published here. [docs/CHECKS.md](docs/CHECKS.md) lists what they measured, and [CREDITS.md](CREDITS.md) where the data comes from.

## How the code is laid out
TypeScript and WGSL on WebGPU. The page is built with Vite; `server.mjs` serves it to this computer only.

| Folder | Job |
|---|---|
| `engine` | the light: shadows, skin, hair, lamp bodies, camera curve, grain. `mirror.ts` draws the live mirror, `engine.ts` the sample and films |
| `app/src/perception` | finds face, hair and outline in each camera picture |
| `app/src/hands`, `physics`, `room`, `sound` | hands in 3D, balls, the desk and walls, sounds ([notes](app/src/physics/README.md)) |
| `app/src/lights.ts` | the lamps; a new one is one entry |
| `tools` | film and still renderers, `gbuffer.py` (picture to 3D shape), Blender scenes, test helpers |
| `checks` | what must stay true, numbered C1 to C13 |
| `research` | what was measured and what went wrong, by subject |
| `samples` | the scene behind "Use the sample" |
| `helper` | large networks on the Neural Engine, from an earlier live version; not used now |

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for units and file formats, and [DECISIONS.md](DECISIONS.md) for why things are as they are. `.claude/skills` holds two guides, on relighting and on judging a picture, that people can follow too.

Long jobs go through `tools/heavy`. On a shared computer, set `HEAVY` to a queue program; otherwise they simply run.

## Known limits
- **You can tell.** In blind tests a strict judge named every whole picture of ours as computed (film and an earlier live version).
- **Few real hands.** Grabbing and throwing were measured on made-up hands and on other people's clips, and never with a person at the mirror.
- **Lights already in the room** cannot be switched off. They turn grey when you dim the room.
- **Hair and glasses** can look cut out; dark side hair beside a near lamp can turn into a tan patch (film and sample).
- **Speed:** all 30 camera pictures a second on a quiet M2 Max. When other programs fill the graphics chip it slows down. Not measured on smaller Macs.
- **Distances in the room** can be 8 to 38 cm off, so a ball may bounce beside your real desk.

## Licence
MIT, see [LICENSE](LICENSE). Some parts have other terms, listed in [CREDITS.md](CREDITS.md). The most important: **MoGe-2, which only Film uses, may not be used commercially**, and the people in the film come from Microsoft's VCD2 dataset.
