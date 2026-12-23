"""Makes a hard camera clip out of a still: the person swings sideways and tilts in front of the still, empty room.
moving_clip.py <gbuffer folder> <out.mjpeg> [top speed in cm/s = 40] [degrees = 12]. 2.5 s that loop, 1280x720, 30 a second."""
import sys, json, subprocess, numpy as np, cv2
src, out = sys.argv[1:3]; speed = float(sys.argv[3]) if len(sys.argv) > 3 else 40; deg = float(sys.argv[4]) if len(sys.argv) > 4 else 12
m = json.load(open(f'{src}/meta.json')); W, H = m['width'], m['height']; im = cv2.imread(f'{src}/color.png').astype('f4'); a = np.fromfile(f'{src}/alpha.f32', '<f4').reshape(H, W); bg = cv2.resize(cv2.imread(f'{src}/bg_color.png'), (W, H)).astype('f4')
z = -np.mean([p[2] for p in m['face']['irises']]); T = 2.5; ppm = H / 2 / np.tan(m['fovY'] / 2) / z; A = speed / 100 * T / (2 * np.pi) * ppm; ys, xs = np.nonzero(a > .5); cx, cy = xs.mean(), H   # turns about the middle of the lower edge
p = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', '1280x720', '-r', '30', '-i', '-', '-c:v', 'mjpeg', '-q:v', '2', '-pix_fmt', 'yuvj420p', out], stdin=subprocess.PIPE)
fg = np.dstack([im * a[..., None], a * 255])
for k in range(75):
    t = 2 * np.pi * k / 75; M = cv2.getRotationMatrix2D((cx, cy), deg * np.sin(2 * t), 1); M[0, 2] += A * np.sin(t); q = np.stack([cv2.warpAffine(fg[..., c], M, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) for c in range(4)], -1)
    p.stdin.write(cv2.resize(q[..., :3] + bg * (1 - q[..., 3:] / 255), (1280, 720), interpolation=cv2.INTER_AREA).clip(0, 255).astype('u1').tobytes())
p.stdin.close(); p.wait(); print(out, 'eyes at', round(z, 2), 'm, swing', round(A / H * 720), 'px each way at 720p')
