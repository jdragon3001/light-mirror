"""Proves the lamp formula: radiance of a white-ish matte plane = albedo/pi * I * cos/d^2 (I = 1 W/sr) and the camera axes/depth sign."""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *; import OpenImageIO as oi
s = reset(); s.cycles.device = 'CPU'; s.render.resolution_x, s.render.resolution_y = 128, 72; cam = camera(1.0, 0.0); m = plain('matte', (.5, .5, .5), 1, 0, 0); plane('p', (0, 1.0, 1.0), (2, 0, 0), (0, 0, 2), m); L = lamp()
for pos in ((0, .6, 1.0), (.25, .7, 1.1)):
    L.location = pos; p = '/tmp/lm_calib.exr'; still(p, 256, denoise=False, adaptive=0, depth='32'); a = oi.ImageBuf(p).get_pixels(oi.FLOAT)[..., :3]
    f = 36 / math.tan(math.radians(FOVY / 2)); y, x = np.mgrid[:72, :128]; P = np.stack([(x + .5 - 64) / f, -(y + .5 - 36) / f, -np.ones((72, 128))], -1); v = np.array(to_cam(pos)) - P; d2 = (v * v).sum(-1); E = v[..., 2] / d2 ** 1.5
    r = a[..., 1] / (.5 / math.pi * E); print('CALIB lamp', pos, 'rendered/formula mean %.4f p5 %.4f p95 %.4f' % (r.mean(), *np.percentile(r, [5, 95])))
