# Pull single clips out of the CC BY 4.0 Zenodo zip by range request, and store them as small mp4. Args: classes, users, takes.
# Shared Mac: run only through ../../plans/tools/heavy --kind cpu --mem 2 -- (one clip at a time, first 12 s, 4 threads).
# uv run --no-project --with remotezip python tools/hands-physics/fetch_clips.py 1,2 3,4 1
import remotezip, sys, os, subprocess
from concurrent.futures import ThreadPoolExecutor
cl, us, tk = [[int(x) for x in a.split(',')] for a in sys.argv[1:4]]
out = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../data/hand-gestures'))
def get(j):
    c, u, t = j; dst = f'{out}/c{c:02d}_u{u}_{t}.mp4'
    if os.path.exists(dst): return
    z = remotezip.RemoteZip('https://zenodo.org/api/records/16040322/files/hand_gesture_dataset_videos.zip/content')
    avi = dst + '.part.avi'
    with open(avi, 'wb') as f: f.write(z.read(f'hand_gesture_dataset_videos/class_{c:02d}/User{u}_/User{u}_{t}.avi'))
    subprocess.run(['nice', '-n', '10', 'ffmpeg', '-v', 'error', '-y', '-threads', '4', '-i', avi, '-t', '12', '-an', '-threads', '4', '-c:v', 'libx264', '-crf', '14', '-preset', 'fast', '-pix_fmt', 'yuv420p', dst + '.tmp.mp4'], check=True)
    os.rename(dst + '.tmp.mp4', dst); os.remove(avi); print(dst, flush=True)
with ThreadPoolExecutor(1) as ex:
    for f in [ex.submit(get, (c, u, t)) for c in cl for u in us for t in tk]:
        try: f.result()
        except Exception as e: print('failed', repr(e)[:200], flush=True)
