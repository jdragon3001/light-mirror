"""Fetch CC0 Poly Haven models (glTF) and textures into data/src/polyhaven/<id>/."""
import json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'data', 'src', 'polyhaven'))
MODELS = dict(steel_frame_shelves_01='2k', decorative_book_set_01='2k', book_encyclopedia_set_01='1k', desk_lamp_arm_01='2k',
              round_spectacles='1k', potted_plant_04='2k', mid_century_lounge_chair='2k', dining_chair_02='2k',
              standing_picture_frame_01='1k', hanging_picture_frame_01='1k', modern_ceiling_lamp_01='1k',
              binder_notebook='1k', planter_pot_clay='1k', wooden_bookshelf_worn='2k')
TEX = sys.argv[1:]
def curl(u, p=None):
    if p:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        if os.path.exists(p) and os.path.getsize(p): return
        subprocess.run(['curl', '-sfL', '--retry', '3', '-o', p, u], check=True)
    else: return json.loads(subprocess.run(['curl', '-sfL', u], check=True, capture_output=True).stdout)
jobs = []
def safe(base, rel):
    p = os.path.abspath(os.path.join(base, rel)); assert p.startswith(base + os.sep), rel; return p
for m, r in MODELS.items():
    f = curl(f'https://api.polyhaven.com/files/{m}').get('gltf', {}).get(r)
    if not f: print('no glTF at', r, 'for', m); continue
    f = f['gltf']; b = os.path.join(ROOT, m)
    jobs.append((f['url'], safe(b, m + '.gltf')))
    jobs += [(v['url'], safe(b, k)) for k, v in f['include'].items()]
for t in TEX:
    f = curl(f'https://api.polyhaven.com/files/{t}'); b = os.path.join(ROOT, t)
    for k, n in (('Diffuse', 'diff'), ('Rough', 'rough'), ('nor_gl', 'nor'), ('Displacement', 'disp')):
        if k in f:
            r = '4k' if '4k' in f[k] else '2k'; e = f[k][r]; e = e.get('jpg') or e.get('png'); jobs.append((e['url'], safe(b, n + os.path.splitext(e['url'])[1])))
with ThreadPoolExecutor(12) as ex: list(ex.map(lambda j: curl(*j), jobs))
print(len(jobs), 'files')
