"""Bake data/height.bin and data/water.json from cached 3DEP elevation and OSM water."""
import json, collections, numpy as np, cv2, shapely
from scipy.optimize import isotonic_regression
from scipy.ndimage import map_coordinates, median_filter
from shapely.geometry import LineString, Polygon, Point, box
from shapely.ops import unary_union, polygonize, linemerge, split, substring
from geo import *
BED = 0.6            # terrain under water sits this far below the water surface (avoids z-fighting)
BOX = box(-EXT, -EXT, EXT, EXT)

# ---------- elevation: 7.8125 m samples whose tile edges coincide ----------
D = np.zeros((4097, 4097), np.float32)
for r in range(8):
    for c in range(8):
        D[r*512:r*512+513, c*512:c*512+513] = cv2.imread(str(CACHE/f'dem/d_{r}_{c}.tif'), -1)
bad = ~np.isfinite(D) | (D < -30) | (D > 1000)
for k in range(1, 8):      # neighbouring tiles must agree where they overlap
    a = [cv2.imread(str(CACHE/f'dem/d_3_{c}.tif'), -1) for c in (k-1, k)]; assert np.abs(a[0][:, -1]-a[1][:, 0]).max() < .5
    a = [cv2.imread(str(CACHE/f'dem/d_{c}_3.tif'), -1) for c in (k-1, k)]; assert np.abs(a[0][-1]-a[1][0]).max() < .5
print('dem range', D[~bad].min(), D[~bad].max(), 'bad', bad.sum()); D[bad] = 0
def dem(x, z, a=D, step=2*EXT/4096):
    return map_coordinates(a, [(np.asarray(z)+EXT)/step, (np.asarray(x)+EXT)/step], order=1, mode='nearest')
K = np.array([1, 2, 3, 2, 1], np.float32); K /= K.sum()
H = cv2.sepFilter2D(D, -1, K, K, borderType=cv2.BORDER_REPLICATE)[::4, ::4].copy()   # 1025 x 1025
g = np.linspace(-EXT, EXT, 1025); GX, GZ = np.meshgrid(g, g); GP = shapely.points(GX, GZ)

# ---------- OSM geometry ----------
def xy(gm): return [ll2xz(p['lon'], p['lat']) for p in gm if p]
def poly(e):
    if e['type'] == 'way':
        c = xy(e['geometry']); return Polygon(c).buffer(0) if len(c) > 3 and c[0] == c[-1] else None
    def rings(inner):
        l = [LineString(xy(m['geometry'])) for m in e['members'] if m['type'] == 'way' and m.get('geometry')
             and (m['role'] == 'inner') == inner and len(m['geometry']) > 1]
        return unary_union(list(polygonize(unary_union(l)))) if l else Polygon()
    return rings(False).difference(rings(True))
def polys(g): return [p for p in getattr(g, 'geoms', [g]) if p.geom_type == 'Polygon' and p.area > 1]

EL = json.load(open(CACHE/'osm/water.json', encoding='utf8'))['elements']
lines, areas = collections.defaultdict(list), []
for e in EL:
    t = e['tags']
    if e['type'] == 'way' and t.get('waterway') == 'river': lines[t.get('name')].append(LineString(xy(e['geometry'])))
    elif e['type'] != 'node' and t.get('waterway') not in ('dam', 'weir', 'river') and t.get('water') not in ('wastewater', 'intermittent', 'basin') and t.get('landuse') != 'basin':
        p = poly(e)
        if p is not None and p.intersects(BOX): areas.append((p.intersection(BOX), t))

def centreline(name):
    m = linemerge(lines[name]); parts = sorted(getattr(m, 'geoms', [m]), key=lambda l: -l.length)
    c = list(parts.pop(0).coords); grown = True
    while grown:
        grown = False
        for p in parts:
            q = list(p.coords)
            if Point(q[0]).distance(Point(c[-1])) < 2: c += q[1:]
            elif Point(q[-1]).distance(Point(c[0])) < 2: c = q[:-1]+c
            else: continue
            parts.remove(p); grown = True; break
    l = LineString(c).intersection(BOX)
    # the line may leave and re-enter the box: keep everything, in order, bridging along the edge
    return LineString([p for s in getattr(l, 'geoms', [l]) if s.geom_type == 'LineString' for p in s.coords])

# half width used only where OSM has no water polygon (estimate)
RIVERS = {'Passaic River': 17, 'Saddle River': 6, 'Hackensack River': 8, 'Pompton River': 15, 'Ramapo River': 9, 'Pequannock River': 9, 'Wanaque River': 7}
CREST = [(345, 296), (352, 325), (366, 352), (395, 410), (412, 450), (440, 510), (452, 560), (456, 610)]  # px on the 1000 px falls check image
CREST = [ll2xz(-74.1838+x*6e-6, 40.9184-y*5e-6) for x, y in CREST]
FALLS = LineString(CREST[1:5]); FC = FALLS.interpolate(.5, normalized=True)
FTOP, FBOT = 31.5, 14.0   # 3DEP water levels directly above / below the falls
out, burn, used, rivers = [], [], set(), []

def emit(name, kind, p, yf):
    for q in polys(p.simplify(0.5)):
        todo = [q]
        while todo:
            q = todo.pop()
            if kind == 'river' and q.interiors:      # rivers: cut through islands so that no holes remain
                o = Polygon(q.interiors[0]).representative_point(); a = q.bounds
                todo += [s for b in (box(a[0], a[1], a[2], o.y), box(a[0], o.y, a[2], a[3])) for s in polys(q.intersection(b))]; continue
            if q.area < 20: continue
            ring = list(q.exterior.coords)[:-1]
            y = yf(ring) if callable(yf) else round(float(yf), 2)
            out.append(dict(name=name, kind=kind, p=[round(v, 1) for c in ring for v in c],
                            holes=[[round(v, 1) for c in list(h.coords)[:-1] for v in c] for h in q.interiors], y=y))
            burn.append((q, ring, y))

rl = {n: centreline(n) for n in RIVERS}
own = collections.defaultdict(list)
for i, (p, t) in enumerate(areas):
    w = t.get('water')
    riverish = w in ('river', 'stream') or (w is None and (t.get('name') is None or 'River' in t['name'])) or t.get('waterway') == 'riverbank'
    if not riverish: continue
    L = {n: l.intersection(p).length for n, l in rl.items()}; n = max(L, key=L.get)
    if L[n] > 25 and (w or t.get('waterway') or 'River' in t.get('name', '') or p.area < 60*L[n]+3000): own[n].append(p); used.add(i)
still = unary_union([p for i, (p, t) in enumerate(areas) if i not in used])
taken = Polygon()
for n, l in rl.items():
    body = unary_union(own[n])
    gap = l.intersection(BOX.buffer(-2)).difference(unary_union([body, still])).buffer(RIVERS[n], cap_style='round')
    body = unary_union([body.buffer(.05), gap]).difference(still).difference(taken).intersection(BOX).buffer(0)
    taken = taken.union(body)
    S = np.arange(0, l.length, 10.); P = shapely.get_coordinates(shapely.line_interpolate_point(l, S))
    raw = np.min([dem(P[:, 0]+dx, P[:, 1]+dz) for dx, dz in ((0, 0), (6, 0), (-6, 0), (0, 6), (0, -6))], 0)
    if n == 'Passaic River':
        sf = l.project(Point(ll2xz(-74.18155, 40.91665)))
        raw[(S > sf-105) & (S <= sf)] = FTOP; raw[(S > sf) & (S < sf+200)] = FBOT
    sm = median_filter(raw, 9, mode='nearest')
    iso = isotonic_regression(sm, increasing=False).x
    # sharp drops (dams, falls) become steps between sections
    d = iso[:-4]-iso[4:]; cuts = []
    for i in np.argsort(-d):
        if d[i] < 1.3: break
        if all(abs(i-j) > 12 for j in cuts): cuts.append(int(i))
    cs = sorted(S[i+2] for i in cuts)
    if n == 'Passaic River': cs = sorted([c for c in cs if abs(c-sf) > 60]+[sf])
    bounds = [0]+cs+[l.length]
    print(f'{n}: {l.length/1000:.1f} km, y {iso[0]:.1f} -> {iso[-1]:.1f}, steps', [(round(c), [round(v) for v in l.interpolate(c).coords[0]], round(float(np.interp(c-40, S, iso)-np.interp(c+40, S, iso)), 1)) for c in cs])
    near = body
    vor = shapely.get_parts(shapely.voronoi_polygons(shapely.multipoints(P), extend_to=BOX.buffer(100), ordered=True))
    fallsU = fallsD = None
    if n == 'Passaic River':
        L_ = FC.buffer(150); loc = body.intersection(L_); fp = []
        for q in polys(loc): fp += [s for s in split(q, LineString(CREST)).geoms]
        up = [q for q in fp if np.median(dem(*np.array([(p.x, p.y) for p in shapely.points(shapely.get_coordinates(q.segmentize(8)))]).T)) > 24]
        fallsU = unary_union(up); fallsD = unary_union([q for q in fp if q not in up])
    for a, b in zip(bounds[:-1], bounds[1:]):
        k = (S >= a) & (S < b)
        if k.sum() < 2: continue
        s_, y_ = S[k], isotonic_regression(sm[k], increasing=False).x
        nb = max(1, round((b-a)/250)); e = np.linspace(a, b, nb+1)
        for i in range(nb):
            cell = unary_union(vor[(S >= e[i]) & (S < e[i+1])])
            pc = body.intersection(cell)
            if fallsU is not None:
                if e[i] < sf: pc = pc.difference(fallsD)
                else: pc = pc.difference(fallsU)
                if b == sf and i == nb-1: pc = pc.union(fallsU.difference(unary_union(vor[S < e[i]])))
                if a == sf and i == 0: pc = pc.union(fallsD.difference(unary_union(vor[S >= e[1]])))
            f = lambda ring: [round(float(v), 2) for v in np.interp(l.project(shapely.points(ring)), s_, y_)]
            emit(n, 'river', pc, f)
    rivers.append((n, l))

# ---------- lakes, ponds, other wide streams ----------
def level(p):
    x0, z0, x1, z1 = p.bounds; s = max(4, np.sqrt(p.area)/25)
    X, Z = np.meshgrid(np.arange(x0, x1, s), np.arange(z0, z1, s)); m = shapely.contains_xy(p, X, Z)
    return float(np.median(dem(X[m], Z[m]))) if m.any() else float(dem(*p.representative_point().coords[0]))
for i, (p, t) in enumerate(areas):
    if i in used or p.area < 1500: continue
    p = p.difference(taken)
    w = t.get('water')
    for q in polys(p):
        if q.area < 1500: continue
        kind = 'river' if w in ('river', 'stream') else 'lake' if (q.area > 40000 or w in ('lake', 'reservoir')) and q.area > 15000 else 'pond'
        if kind == 'river' or (kind != 'river' and q.area > 3e6 and 'Hudson' in t.get('name', '')): 
            emit(t.get('name', ''), 'river', q, level(q) if q.area < 40000 else max(level(q), 0)); continue
        emit(t.get('name', ''), kind, q, level(q))

# ---------- burn water into the terrain grid ----------
tree = shapely.STRtree(GP.ravel()); HF = H.ravel(); inside = {}
for q, ring, y in burn:
    ya = np.asarray(y) if isinstance(y, list) else None; R = np.asarray(ring)
    big = q.area > 6000
    for j in tree.query(q.buffer(16 if big else 6), predicate='contains'):
        v = (y if ya is None else ya[np.argmin(((R-(GX.ravel()[j], GZ.ravel()[j]))**2).sum(1))])-BED
        if q.contains(GP.ravel()[j]): inside[j] = v
        else: HF[j] = min(HF[j], v)
for j, v in inside.items(): HF[j] = v
H = HF.reshape(1025, 1025).astype('<f4'); H.tofile(DATA/'height.bin')
json.dump(out, open(DATA/'water.json', 'w', encoding='utf8'), separators=(',', ':'), ensure_ascii=False)
json.dump(dict(crest=[[round(v, 1) for v in p] for p in FALLS.coords], top=FTOP, bottom=FBOT), open(CACHE/'falls.json', 'w'))
print(collections.Counter(o['kind'] for o in out), 'height', H.min(), H.max(), 'verts', sum(len(o['p'])//2 for o in out))
