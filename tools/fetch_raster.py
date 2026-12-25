"""Download NJ 2020 orthophoto (NJOGIS WMS) and USGS 3DEP bare-earth elevation into tools/cache.
Requests use EPSG:4326, which is linear in lon/lat exactly like the local grid, so no warping is needed."""
import time, sys, requests, cv2, numpy as np
from concurrent.futures import ThreadPoolExecutor
from geo import CACHE, TILES, xz2ll
IMG, DEM = CACHE/'img', CACHE/'dem'
for d in (IMG, DEM): d.mkdir(parents=True, exist_ok=True)
UA = {'User-Agent': 'geodata-bake/1.0'}

def bb(x0, z0, x1, z1):
    w, n = xz2ll(x0, z0); e, s = xz2ll(x1, z1)
    return f'{w:.9f},{s:.9f},{e:.9f},{n:.9f}'

def get(f, url, params, check):
    if f.exists(): return
    for a in range(7):
        try:
            r = requests.get(url, params=params, headers=UA, timeout=150)
            if r.status_code == 200:
                im = cv2.imdecode(np.frombuffer(r.content, np.uint8), cv2.IMREAD_UNCHANGED)
                if im is not None and check(im): f.write_bytes(r.content); print('ok', f.name, flush=True); return
            print('retry', f.name, r.status_code, r.content[:120], flush=True)
        except requests.RequestException as e: print('retry', f.name, type(e).__name__, flush=True)
        time.sleep(8*(a+1))
    print('FAILED', f.name, flush=True)

def img(name, x, z, s):
    get(IMG/f'{name}.jpg', 'https://img.nj.gov/imagerywms/Natural2020',
        dict(service='WMS', version='1.1.1', request='GetMap', layers='Natural2020', styles='', srs='EPSG:4326',
             bbox=bb(x, z, x+s, z+s), width=2048, height=2048, format='image/jpeg'), lambda i: i.shape[0] == 2048)

def dem(name, x, z, s, n):
    # n intervals over s metres; ask for n+1 pixels whose centres sit exactly on the tile edges
    h = s/n/2
    get(DEM/f'{name}.tif', 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage',
        dict(bbox=bb(x-h, z-h, x+s+h, z+s+h), bboxSR=4326, imageSR=4326, size=f'{n+1},{n+1}', format='tiff', pixelType='F32',
             interpolation='RSP_BilinearInterpolation', adjustAspectRatio='false', f='image'), lambda i: i.shape == (n+1, n+1) and i.dtype == np.float32)

if sys.argv[1] == 'img':
    jobs = [(f'far_{r}_{c}', -16000+c*8000, -16000+r*8000, 8000) for r in range(4) for c in range(4)]
    jobs += [(f'n_{r}_{c}', -8000+c*1000, -8000+r*1000, 1000) for R, C in TILES for r in (2*R, 2*R+1) for c in (2*C, 2*C+1)]
    f = img
else:  # 7.8125 m spacing: 4 samples per output cell for averaging
    jobs = [(f'd_{r}_{c}', -16000+c*4000, -16000+r*4000, 4000, 512) for r in range(8) for c in range(8)]
    f = dem
with ThreadPoolExecutor(3) as ex: list(ex.map(lambda j: f(*j), jobs))
