"""Bake data/imagery from tools/cache/img. NJ orthophoto; the parts of NY state it lacks are filled from
the USGS National Map 'Imagery Only' tiles (warped from Web Mercator, colour matched)."""
import math, requests, cv2, numpy as np
from concurrent.futures import ThreadPoolExecutor
from geo import *
OUT = DATA/'imagery'; OUT.mkdir(parents=True, exist_ok=True)
IMG = CACHE/'img'; Z = 14
rd = lambda f: cv2.imread(str(f))
# The survey was flown leaf-off under a low sun and is dark: one fixed brighten + slight warm, same for every tile.
lut = np.stack([np.clip(255*np.clip(np.arange(256)/255*g, 0, 1)**0.72, 0, 255) for g in (1.0, 1.06, 1.12)], 1).astype(np.uint8)
def grade(im):
    f = lut[im, np.arange(3)].astype(np.float32); g = f.mean(2, keepdims=True)
    return np.clip(g+(f-g)*1.3, 0, 255).astype(np.uint8)
# Existing outputs are kept; delete a file in data/imagery to bake it again.
def save(name, im, q): write(OUT/name, cv2.imencode('.jpg', im, [cv2.IMWRITE_JPEG_QUALITY, q, cv2.IMWRITE_JPEG_OPTIMIZE, 1])[1].tobytes())

def bake_far():
    far = np.vstack([np.hstack([rd(IMG/f'far_{r}_{c}.jpg') for c in range(4)]) for r in range(4)])
    far = cv2.resize(far, (4096, 4096), interpolation=cv2.INTER_AREA)
    white = (far.min(2) > 250).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(white)
    void = np.isin(lab, [i for i in range(1, n) if st[i, 4] > 20000]).astype(np.uint8)
    void = cv2.dilate(void, np.ones((7, 7)))
    print('void share', void.mean())
    # per output pixel -> fractional web mercator tile coordinates
    px = -EXT + (np.arange(4096)+.5)*2*EXT/4096
    lon, _ = xz2ll(px, 0); _, lat = xz2ll(0, px)
    tx = (lon+180)/360*2**Z; la = np.radians(lat); ty = (1-np.arcsinh(np.tan(la))/math.pi)/2*2**Z
    x0, y0 = int(tx[0]), int(ty[0]); W, H = int(tx[-1])-x0+1, int(ty[-1])-y0+1
    vy, vx = np.nonzero(cv2.dilate(void, np.ones((60, 60))))
    need = sorted(set(zip((tx[vx]).astype(int).tolist(), (ty[vy]).astype(int).tolist())))
    mos = np.zeros((H*256, W*256, 3), np.uint8); (CACHE/'usgs').mkdir(exist_ok=True)
    def tile(t):
        f = CACHE/f'usgs/{Z}_{t[0]}_{t[1]}.jpg'
        if not f.exists():
            r = requests.get(f'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{Z}/{t[1]}/{t[0]}',
                             headers={'User-Agent': 'geodata-bake/1.0'}, timeout=60); r.raise_for_status(); f.write_bytes(r.content)
        im = rd(f); mos[(t[1]-y0)*256:(t[1]-y0+1)*256, (t[0]-x0)*256:(t[0]-x0+1)*256] = im
    with ThreadPoolExecutor(3) as ex: list(ex.map(tile, need))
    print('usgs tiles', len(need))
    mx, my = np.meshgrid(((tx-x0)*256-.5).astype(np.float32), ((ty-y0)*256-.5).astype(np.float32))
    us = cv2.remap(mos, mx, my, cv2.INTER_LINEAR).astype(np.float32)
    # colour match on the ring of NJ imagery next to the void
    ring = (cv2.dilate(void, np.ones((55, 55))) > 0) & (cv2.dilate(void, np.ones((9, 9))) == 0) & (us.sum(2) > 0)
    a, b = us[ring], far[ring].astype(np.float32)
    us = np.clip((us-a.mean(0))*(b.std(0)/a.std(0))+b.mean(0), 0, 255)
    w = cv2.GaussianBlur(cv2.dilate(void, np.ones((9, 9))).astype(np.float32), (0, 0), 3)[..., None]
    w = np.where(void[..., None] > 0, 1, w)
    far = (us*w+far*(1-w)).astype(np.uint8)
    save('far.jpg', grade(far), 88)

if not (OUT/'far.jpg').exists(): bake_far()
for r, c in TILES:
    if (OUT/f'near_{r}_{c}_lo.jpg').exists(): continue
    q = np.vstack([np.hstack([rd(IMG/f'n_{2*r+i}_{2*c+j}.jpg') for j in (0, 1)]) for i in (0, 1)])
    im = grade(cv2.resize(q, (2048, 2048), interpolation=cv2.INTER_AREA))
    save(f'near_{r}_{c}.jpg', im, 82)
    save(f'near_{r}_{c}_lo.jpg', cv2.resize(im, (512, 512), interpolation=cv2.INTER_AREA), 82)
