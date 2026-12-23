"""Cuts zoomed squares out of pictures for the blind crop test (C13). One face per picture; every picture gives the same places, so the place cannot give it away.
  .venv/bin/python tools/crops.py <folder of pictures> <out folder> [places per picture=2] [first place=0]     then: node tools/blind.mjs make crops <real crops> <our crops> 24"""
import sys, os, glob, cv2, numpy as np, mediapipe as mp
src, out, n, k0 = sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 2, int(sys.argv[4]) if len(sys.argv) > 4 else 0
v = mp.tasks.vision; B = mp.tasks.BaseOptions; net = v.FaceLandmarker.create_from_options(v.FaceLandmarkerOptions(base_options=B(model_asset_path='data/models/lite/face_landmarker.task')))
# place -> (landmark, shift in face widths right, down)
PLACES = dict(eye=(159, 0, 0), nose=(2, .1, 0), hairline=(10, 0, -.12), ear=(234, 0, 0), cheek=(425, 0, .1), collar=(152, 0, .4), eye2=(386, 0, 0), ear2=(454, 0, 0)); names = list(PLACES)
os.makedirs(out, exist_ok=True); k = k0
for f in sorted(glob.glob(src + '/*.png') + glob.glob(src + '/*.jpg')):
    im = cv2.imread(f); r = net.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(im, cv2.COLOR_BGR2RGB))); h, w = im.shape[:2]
    if not r.face_landmarks: print('no face found:', f); k += n; continue
    P = np.array([[p.x * w, p.y * h] for p in r.face_landmarks[0]]); fw = np.linalg.norm(P[454] - P[234]); s = int(max(.6 * fw, 48))
    for _ in range(n):
        name = names[k % len(names)]; k += 1; i, dx, dy = PLACES[name]; c = P[i] + fw * np.array([dx, dy]); x = int(np.clip(c[0] - s / 2, 0, max(w - s, 0))); y = int(np.clip(c[1] - s / 2, 0, max(h - s, 0)))
        cv2.imwrite(f'{out}/{os.path.splitext(os.path.basename(f))[0]}_{name}.png', cv2.resize(im[y:y + s, x:x + s], (512, 512), interpolation=cv2.INTER_CUBIC))
print(len(os.listdir(out)), 'crops in', out)
