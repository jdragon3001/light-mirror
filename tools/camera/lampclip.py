"""What real cameras do with a lamp in shot: exposure over time and the halo round the clipped disc. python tools/camera/lampclip.py"""
import cv2, numpy as np, sys
def dec(e, c=1.35, k=.4, W=2.0):
    v = np.where(e <= .04045, e/12.92, ((e+.055)/1.055)**2.4); T = (W-k)/(1-k); u = np.clip((v-k)/(1-k), 0, 1)
    t = 2*u/((1-u)+np.sqrt((1-u)**2+4*u/T**2)); return .2140411*(np.where(v > k, k+(1-k)*t, v)/.2140411)**(1/c)
def halo(img, box):
    x0, y0, x1, y1 = box; a = dec(img[y0:y1, x0:x1, ::-1]/255.); lum = a@[.2126, .7152, .0722]; clip = (img[y0:y1, x0:x1].min(2) >= 250).astype(np.uint8)
    n, lab, st, cen = cv2.connectedComponentsWithStats(clip); 
    if n < 2: print('nothing clipped'); return
    i = 1+np.argmax(st[1:, 4]); area = st[i, 4]; R = np.sqrt(area/np.pi); d = cv2.distanceTransform((lab != i).astype(np.uint8), cv2.DIST_L2, 5); prev = 0
    print(f'  clipped disc radius {R:.0f} px of {img.shape[1]} wide; darkest fifth of light by distance from its rim:', end=' ')
    for r in (1, 2, 4, 8, 16, 32, 64, 128, 256):
        m = (d > prev) & (d <= r); prev = r
        if m.sum() > 20: print(f'{r}:{np.percentile(lum[m], 20):.3f}', end=' ')
    print()
c = cv2.VideoCapture('data/vcd2/fb4c83172331.mkv'); f = [c.read()[1] for _ in range(20)]; print('VCD2 fb4c, small LED lamp'); halo(np.mean(f, 0), (980, 260, 1280, 620)); cv2.imwrite('/tmp/led.png', cv2.resize(f[0][330:560, 1000:1280], None, fx=3, fy=3))
c = cv2.VideoCapture('data/camera/yt/Zdk9C8hkDPc.mp4'); t = []; k = 0
while True:
    ok, f = c.read()
    if not ok: break
    s = f[::6, ::6]
    if 960 <= k <= 1140 and k % 4 == 0: t.append((k/30, dec(s[..., ::-1]/255.).mean(), np.median(s), (s.min(2) >= 250).mean()))
    if k in (1035, 1050): print('frame', k); halo(f, (0, 0, f.shape[1], f.shape[0]))
    k += 1
print('time s | mean light | median value | clipped share'); [print(f'{a:.2f} {b:.3f} {m:.0f} {q:.4f}') for a, b, m, q in t]
