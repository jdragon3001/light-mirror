# Real faces under known lights

## Used
| set | people | lights | picture | licence |
|---|---|---|---|---|
| USC ICT Facial Reflectance Field Demo (2000) | 8, colour, one brown-skinned | 512 directions (32 x 16 grid); we export 80 | up to 384x576, linear | free download, no licence text: local tests only |
| POLAR (2025), camera C12 | 7 used of 10, all East or Southeast Asian by eye | 149 single LEDs | 750x1024, linear | CC BY-NC-SA 4.0 |

`tools/olat.py` makes data/olat/<set>/<person>/; `tools/olat_calib.py` adds camera-space light directions; `checks/c12_real.py` judges.

## Checked
- ICT files decode with tools/facedemo_decode.c, written from the demo's own source. Seen by eye: cast shadows move with the light column.
- In six ICT people the lamp straight behind the head shines into the lens (column 3-4, row 5-7 of the grid). That puts the camera near column 19-20, slightly below the face. Use it to check any solved camera direction.
- POLAR files are linear: the sum of the 156 single-light pictures matches the all-lights picture best with no curve (on skin, spread 0.083 and 0.087 in two people, growing with every gamma tried), at the same ratio 0.027-0.028 on skin and dark parts.

## Traps
- POLAR files 000001 are all lights on, not a single light. One of them (028, camera C11) is already turned and squashed.
- POLAR pictures lie on their side; the turn differs per camera (list in tools/olat.py).
- A first camera solve from smooth-surface rules alone (data/scratch_data/calib.json) was unreliable: its mask lost the front of most faces. Do not use it.
- Black hair looks grey in base.png. That is sheen from light on all sides, not a curve fault.

## Looked at, not used
Goliath-4 (email request), HumanOLAT (account and email), ZJU_OLAT on Hugging Face (gated), Extended Yale B (grey only). MIT Multi-Illumination: rooms, not faces.

## Gap
No dark-skinned person under many known lights was found without an account or a request. ICT's Jessica is the darkest. Dark skin is covered only by single-lamp photos (data/stock/lamp) with no known light direction.

## C12 so far (2026-12-23, engine frozen at ff3b111): fails

Ours / plain normal shading / PIXLRelight, lower is better. Face = chin up.

| Person | Skin, by eye | Lamps | LPIPS | Face light error | With the neck |
|---|---|---|---|---|---|
| polar/053 | light-medium | 9 | 0.266 / 0.288 / 0.338 | 0.295 / 0.277 / 0.483 | 0.303 / 0.299 / 0.482 |
| ict/jessica | tan | 8 | 0.436 / 0.423 / 0.524 | 0.396 / 0.405 / 0.599 | 0.383 / 0.394 / 0.586 |
| ict/westley | light | 8 | 0.400 / 0.390 / 0.481 | 0.308 / 0.358 / 0.553 | 0.304 / 0.354 / 0.555 |
| all 25 pictures | | | 0.363 / 0.364 / 0.443 | 0.331 / 0.344 / 0.543 | 0.329 / 0.347 / 0.539 |

- 12 of 15 people are not scored. Nobody in the set has dark skin. The sabotage run has not been done.
- Plain shading uses the even-light photo as skin colour, so it gets real creases and soft shadows for free.
- The guessed room of gbuffer.py is false on these tight crops and blocks lamps. The check puts the person in an empty black room with no room fill; without that our face error on polar/053 was 0.78.
- Keeping more of the photo's own soft shading in the skin colour (0.8, now 0.5, in engine/prep.wgsl) looked better on all three people in an offline estimate: 0.314 against 0.329. Not rendered.
- Skin groups are by eye: with no colour chart in either set, ITA has no fixed reference.
- Camera directions: a synthetic head gives them back within 0.4 degrees when the guessed normals are perfect, and 5 to 7 when those are 12 degrees off. Six ICT faces are pooled (220 around, 8 below; the lens flare says about 219). Seven POLAR faces are pooled. ict/andrew and ict/emily are solved alone and are the least certain.
