# What came from others

The code is MIT (LICENSE). These parts keep their own terms.

## In this repository
| What | Where | Author and source | Licence |
|---|---|---|---|
| The people in the film | `out/film.mp4` | Microsoft Video Conferencing Dataset 2 (VCD2), [github.com/microsoft/VCD](https://github.com/microsoft/VCD). Five recordings, changed here: new light, cropped, captions added | Community Data License Agreement, Permissive 2.0 ([docs/CDLA-Permissive-2.0.txt](docs/CDLA-Permissive-2.0.txt)) |
| The sample scene and the README picture | `samples/gbuf/sample`, `docs/picture.jpg` | rendered here with `tools/blender`. The man is invented (MakeHuman, CC0); the furniture is from Poly Haven (CC0) | CC0 parts, the rest MIT |

The film shows real people who recorded themselves for that dataset. The sample and the picture show nobody real.

## Fetched by `tools/get-models.sh`, not stored here
| What | Used by | Licence |
|---|---|---|
| MediaPipe face, hand and body-part models (Google) | the live mirror | Apache 2.0 |
| DAViD multi-task, large (Microsoft) | Film | MIT |
| MoGe-2 small (Microsoft) | Film | **CC BY-NC-SA 4.0: not for commercial use** |
| npm packages: MediaPipe tasks-vision, Rapier, Jolt, webgpu (Dawn), Vite, playwright-core and others | everything | each package's own |

## Only for the long checks, never fetched for you and not stored here
| What | Used by | Licence |
|---|---|---|
| POLAR light-stage faces | `tools/olat.py`, `checks/c12_real.py` | CC BY-NC-SA 4.0, not for commercial use |
| USC ICT Facial Reflectance Field Demo | the same | free download without a licence text: private tests only |
| Digital Emily 2 (Wikihuman, USC ICT) | `tools/blender` | credit asked, no licence text found: private tests only |
| Lee Perry-Smith head (Infinite-Realities) | `research/skin-harness` | CC BY 3.0 |
| DoRF camera curves (Columbia CAVE) | `tools/camera/fit_curves.py`, `checks/c11_curve.ts` | no licence text found: private tests only |
| Dynamic hand gestures (University of Cagliari, Zenodo 16040322) | `tools/hands-physics` | CC BY 4.0 |
| VCD2 webcam clips (Microsoft) | the noise, detail and steadiness checks | CDLA-Permissive-2.0 |
| PIXLRelight (Oxford) | `tools/baseline_relight.py` | MIT |
