"""Rasterise public USGS LiDAR (EPT on AWS) into tools/cache/lidar.npz: highest last return and highest first return.
Run with tools/venv (needs laspy + lazrs). Near grid 2 m cells, full extent 4 m cells.
`fetch_lidar.py south` fetches only the Teterboro tiles (x 4000..8000, z 8000..12000, 2 m cells) into lidar_south.npz."""
import io, sys, math, time, threading, requests, numpy as np, laspy
from concurrent.futures import ThreadPoolExecutor
from geo import *
B = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/'
R = 6378137.0; tl = threading.local()
def get(u):
    s = tl.__dict__.setdefault('s', requests.Session())
    for a in range(6):
        try:
            r = s.get(u, timeout=90)
            if r.status_code == 200: return r
        except requests.RequestException: pass
        time.sleep(2*(a+1))
    print('FAILED', u, flush=True)
def merc(x, z): lon, lat = xz2ll(x, z); return R*math.radians(lon), R*math.asinh(math.tan(math.radians(lat)))
def rect(e): a, b = merc(-e, e), merc(e, -e); return a[0], a[1], b[0], b[1]
RN, RF = rect(NEAR), rect(EXT); N = 8000
near = np.full((2, N*N), -99, np.float32); far = np.full((2, N*N), -99, np.float32); lock = threading.Lock(); tot = [0, 0]
SOUTH_ONLY = 'south' in sys.argv; RS = (*merc(4000, 12000), *merc(8000, 8000)); south = np.full((2, 2000*2000), -99, np.float32)
def hit(b, r): return b[0] < r[2] and b[2] > r[0] and b[1] < r[3] and b[3] > r[1]
def job(j):
    r = get(j)
    if r is None: return
    las = laspy.read(io.BytesIO(r.content)); X, Y, Z = (np.asarray(v, float) for v in (las.x, las.y, las.z))
    cl = np.asarray(las.classification); ok = ~np.isin(cl, (7, 18)) & (Z > -10) & (Z < 700)
    x, z = ll2xz(np.degrees(X/R), np.degrees(np.arctan(np.sinh(Y/R)))); last = np.asarray(las.return_number) >= np.asarray(las.number_of_returns); first = np.asarray(las.return_number) == 1
    with lock:
        tot[0] += len(r.content); tot[1] += len(X)
        if SOUTH_ONLY:
            c, w = np.floor((x-4000)/2).astype(int), np.floor((z-8000)/2).astype(int); k = ok & (c >= 0) & (c < 2000) & (w >= 0) & (w < 2000); i = w*2000+c
            np.maximum.at(south[0], i[k & last], Z[k & last]); np.maximum.at(south[1], i[k & first], Z[k & first]); return
        for arr, e in ((near, NEAR), (far, EXT)):
            c, w = np.floor((x+e)*N/2/e).astype(int), np.floor((z+e)*N/2/e).astype(int); k = ok & (c >= 0) & (c < N) & (w >= 0) & (w < N); i = w*N+c
            np.maximum.at(arr[0], i[k & last], Z[k & last]); np.maximum.at(arr[1], i[k & first], Z[k & first])
for name, dn, df in (('NJ_NW6Co_2017', 9, 8), ('USGS_Lidar_Point_Cloud_NJ_SdL5_2014_LAS_2015', 8, 7)):
    b = get(B+name+'/ept.json').json()['bounds']; side = b[3]-b[0]; keys = []; todo = ['0-0-0-0']
    while todo:
        k0 = todo.pop(); h = get(f'{B}{name}/ept-hierarchy/{k0}.json').json()
        for k, n in h.items():
            d, x, y, _ = map(int, k.split('-')); s = side/2**d; bb = (b[0]+x*s, b[1]+y*s, b[0]+x*s+s, b[1]+y*s+s)
            if SOUTH_ONLY and not (d <= dn and hit(bb, RS)): continue
            if not SOUTH_ONLY and not (d <= dn and hit(bb, RN) or d <= df and hit(bb, RF)): continue
            if n == -1: todo.append(k)
            elif n > 0: keys.append(k)
    keys = sorted(set(keys)); print(name, len(keys), 'nodes', flush=True)
    with ThreadPoolExecutor(8) as ex: list(ex.map(job, [f'{B}{name}/ept-data/{k}.laz' for k in keys]))
    print('done', name, f'{tot[0]/1e6:.0f} MB, {tot[1]/1e6:.0f} M points; south filled {(south[1] > -90).mean():.2f}, near filled {(near[1] > -90).mean():.2f}, far {(far[1] > -90).mean():.2f}', flush=True)
if SOUTH_ONLY: np.savez_compressed(CACHE/'lidar_south.npz', south=south.reshape(2, 2000, 2000)); print('saved'); sys.exit()
np.savez_compressed(CACHE/'lidar.npz', near=near.reshape(2, N, N), far=far.reshape(2, N, N)); print('saved')
