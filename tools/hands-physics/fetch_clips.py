# Pull single clips out of the CC BY 4.0 Zenodo zip by range request. Args: class numbers, users, takes.
# uv run --no-project --with remotezip python tools/hands-physics/fetch_clips.py 1,2 3,4 1
import remotezip, sys, os
cl, us, tk = [[int(x) for x in a.split(',')] for a in sys.argv[1:4]]
out = os.path.join(os.path.dirname(__file__), '../../data/hand-gestures')
z = remotezip.RemoteZip('https://zenodo.org/api/records/16040322/files/hand_gesture_dataset_videos.zip/content')
for c in cl:
    for u in us:
        for t in tk:
            dst = f'{out}/c{c:02d}_u{u}_{t}.avi'
            if not os.path.exists(dst): open(dst, 'wb').write(z.read(f'hand_gesture_dataset_videos/class_{c:02d}/User{u}_/User{u}_{t}.avi')); print(dst, flush=True)
