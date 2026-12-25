"""Check data/ against the contract. `python check_data.py draw` also writes overlay images to tools/cache/check."""
import json, sys, numpy as np, cv2
from geo import *
J = lambda n: json.load(open(DATA/n, encoding='utf8'))
H = np.fromfile(DATA/'height.bin', '<f4'); assert H.size == 1025*1025 and np.isfinite(H).all() and -10 < H.min() and H.max() < 450
H = H.reshape(1025, 1025)
def ground(x, z):
    u, v = (x+EXT)/31.25, (z+EXT)/31.25; i, j = min(int(v), 1023), min(int(u), 1023); a, b = v-i, u-j
    return (H[i, j]*(1-b)+H[i, j+1]*b)*(1-a)+(H[i+1, j]*(1-b)+H[i+1, j+1]*b)*a
def near(lon, lat, r=300):
    x, z = ll2xz(lon, lat); i, j, k = int((z+EXT)/31.25), int((x+EXT)/31.25), int(r/31.25); return H[i-k:i+k+1, j-k:j+k+1]
g = near(-74.178, 40.898, 700).max(); t = np.median(near(-74.0608, 40.8501)); print(f'Garret Mountain max {g:.0f} m, Teterboro median {t:.1f} m')
assert 130 < g < 180 and 0 < t < 6
def size(n): im = cv2.imread(str(DATA/'imagery'/n)); assert im is not None and im.std() > 8, n; assert (im.min(2) > 252).mean() < .12, n+' blank'; return im.shape[:2]
assert size('far.jpg') == (4096, 4096)
M = [tuple(t) for t in J('meta.json')['nearTiles']]; assert sorted(M) == sorted(TILES)
for r, c in M: assert size(f'near_{r}_{c}.jpg') == (2048, 2048) and size(f'near_{r}_{c}_lo.jpg') == (512, 512)
T = {'house', 'apartment', 'commercial', 'industrial', 'church', 'school', 'other'}
def bld(o, tag):
    P = np.reshape(o['p'], (-1, 2)); assert len(P) >= 3 and tuple(P[0]) != tuple(P[-1]), (tag, 'ring'); assert o['t'] in T and 2 <= o['h'] <= 425 and -10 < o['b'] < 400, (tag, o)
    Q = P-P[0]; x, y = Q.T; X, Y = np.roll(x, -1), np.roll(y, -1); k = x*Y-X*y; a = k.sum()/2; assert abs(a) > 14, (tag, 'area', a)
    return P[0]+[((x+X)*k).sum()/6/a, ((y+Y)*k).sum()/6/a]
n = 0; off = 0; seen = set()
for r, c in M:
        for o in J(f'buildings/{r}_{c}.json'):
            x, z = bld(o, (r, c)); n += 1; seen.add(tuple(o['p']))
            assert -NEAR+c*2000-1 <= x <= -NEAR+c*2000+2001 and -NEAR+r*2000-1 <= z <= -NEAR+r*2000+2001, ('wrong tile', r, c, x, z)
            off += abs(ground(x, z)-o['b']) > 12
assert n > 80000 and off < n*.002, (n, off)
F = J('buildings_far.json'); assert 1000 < len(F) <= 6000
for o in F: x, z = bld(o, 'far'); assert max(abs(x), abs(z)) <= EXT+1 and tuple(o['p']) not in seen; assert all(tile_of(x+i, z+j) is None for i in (1, -1) for j in (1, -1)) or tile_of(x, z) is None, ('far building inside a near tile', x, z)
W = J('water.json'); ps = [w for w in W if w['name'] == 'Passaic River']; ys = []
for w in W:
    assert w['kind'] in ('river', 'lake', 'pond') and len(w['p']) >= 6 and np.abs(w['p']).max() <= EXT+1
    if isinstance(w['y'], list): assert len(w['y']) == len(w['p'])//2
from shapely.geometry import Polygon; from shapely.ops import unary_union
u = unary_union([Polygon(np.reshape(w['p'], (-1, 2))).buffer(.6) for w in ps]); parts = sorted((g.area for g in getattr(u, 'geoms', [u])), reverse=True)
print('Passaic pieces', len(ps), 'connected parts (m2)', [round(a) for a in parts[:5]])
def flat(o, cap): assert o['class'] and o['w'] > 0 and len(o['p']) >= 4 and np.abs(o['p']).max() <= EXT+.1, o['name']
R = J('roads.json'); L = J('rail.json'); [flat(o, 0) for o in R+L]
def has(pat): return sum(pat in o['ref'].split(';') for o in R)
print('road segments:', {k: has(k) for k in ('NJ 208', 'NJ 4', 'NJ 20', 'I 80')}, 'GSP', sum('Garden State Parkway' in o['name'] for o in R))
assert all(has(k) for k in ('NJ 208', 'NJ 4', 'NJ 20', 'I 80')) and any('Garden State Parkway' in o['name'] for o in R)
TR = np.reshape(J('trees.json'), (-1, 2)); assert 20000 < len(TR) <= 60000 and np.abs(TR).max() <= EXT and len(J('trees_h.json')) == len(TR)
A = J('airports.json'); teb = next(a for a in A if a['icao'] == 'KTEB'); assert len(teb['runways']) == 2
for q in teb['runways']: l = np.hypot(q['x2']-q['x1'], q['z2']-q['z1']); assert abs(l-{'01/19': 6997, '06/24': 6014}[q['ref']]*.3048) < 5 and abs(q['w']-45.7) < .1 and 0 < q['elev'] < 6, (q, l); assert tile_of(q['x1'], q['z1']) in SOUTH and tile_of(q['x2'], q['z2']) in SOUTH
P = {p['name']: p for p in J('places.json')}; gf = P['Great Falls']; assert 14 < gf['top']-gf['bottom'] < 25 and len(gf['crest']) == 4
print('falls', gf); J('meta.json')
up = [max(w['y']) for w in ps if isinstance(w['y'], list)]
print(f'OK: {n} near buildings, {len(F)} far, {len(W)} water, {len(R)} roads, {len(L)} rail, {len(TR)} trees, {len(P)} places, Passaic y {max(up)} to {min(min(w["y"]) for w in ps)}')
south = sum(len(J(f'buildings/{r}_{c}.json')) for r, c in SOUTH); ts = sum(tile_of(*t) in SOUTH for t in TR); print('Teterboro tiles:', south, 'buildings,', ts, 'trees'); assert south > 1000 and ts > 1000
print('total MB', round(sum(f.stat().st_size for f in DATA.rglob('*') if f.is_file())/1e6, 1))

if 'draw' in sys.argv:
    out = CACHE/'check'; out.mkdir(exist_ok=True)
    for name, cx, cz, half, s in (('falls', -4100, 2500, 350, 2.2), ('paterson', -3500, 2300, 1000, .8), ('fairlawn', 200, 0, 800, 1), ('teterboro', 6000, 10000, 1990, .5), ('teb_threshold', 5900, 10900, 700, 1.1)):
        N = int(2*half*s); ax = cx-half+(np.arange(N)+.5)/s; az = cz-half+(np.arange(N)+.5)/s; im = np.zeros((N, N, 3), np.uint8)
        if all(tile_of(x, z) for x in (ax[0], ax[-1]) for z in (az[0], az[-1])):
            for r, c in M:
                    x0, z0 = -NEAR+c*2000, -NEAR+r*2000; mx = (ax >= x0) & (ax < x0+2000); mz = (az >= z0) & (az < z0+2000)
                    if mx.any() and mz.any():
                        t = cv2.imread(str(DATA/f'imagery/near_{r}_{c}.jpg')); im[np.ix_(mz, mx)] = t[np.ix_(((az[mz]-z0)*1.024).astype(int), ((ax[mx]-x0)*1.024).astype(int))]
        else:
            t = cv2.imread(str(DATA/'imagery/far.jpg')); im = t[np.ix_(((az+EXT)*.128).astype(int), ((ax+EXT)*.128).astype(int))].copy()
        px = lambda p: np.round((np.reshape(p, (-1, 2))-[cx-half, cz-half])*s).astype(np.int32)
        vis = lambda p: (np.abs(np.reshape(p, (-1, 2))-[cx, cz]) < half+100).all(1).any()
        for r, c in M:
                for o in J(f'buildings/{r}_{c}.json'):
                    if vis(o['p']): cv2.polylines(im, [px(o['p'])], True, (0, 220, 255), 1)
        for o in F:
            if vis(o['p']): cv2.polylines(im, [px(o['p'])], True, (0, 220, 255), 1)
        for w in W:
            if vis(w['p']): cv2.polylines(im, [px(w['p'])], True, (255, 120, 0), 2)
        for o in R:
            if vis(o['p']): cv2.polylines(im, [px(o['p'])], False, (60, 60, 255), 1)
        for o in L:
            if vis(o['p']): cv2.polylines(im, [px(o['p'])], False, (255, 0, 255), 1)
        for q in teb['runways']: cv2.line(im, *[tuple(int(v) for v in px(k)[0]) for k in ((q['x1'], q['z1']), (q['x2'], q['z2']))], (0, 255, 0), 1); cv2.putText(im, q['ref'][:2], tuple(int(v) for v in px((q['x1'], q['z1']))[0]), 0, .7, (0, 255, 0), 2)
        cv2.line(im, *[tuple(int(v) for v in px(k)[0]) for k in (gf['crest'][:2], gf['crest'][2:])], (0, 0, 255), 3)
        if half < 900:
            for x, z in TR[(np.abs(TR-[cx, cz]) < half).all(1)]: cv2.circle(im, tuple(int(v) for v in px((x, z))[0]), 2, (0, 255, 0), -1)
        cv2.imwrite(str(out/f'{name}.png'), im)
    h = ((np.clip(H, 0, 200)/200)*255).astype(np.uint8); gy, gx = np.gradient(H); sh = np.clip(160+(gx+gy)*14, 0, 255).astype(np.uint8)
    cv2.imwrite(str(out/'height.png'), cv2.addWeighted(cv2.applyColorMap(h, cv2.COLORMAP_TURBO), .6, cv2.cvtColor(sh, cv2.COLOR_GRAY2BGR), .4, 0))
