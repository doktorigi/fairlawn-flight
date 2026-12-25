"""Bake buildings, roads, rail, trees, airports, places and meta. Run after bake_terrain_water.py."""
import json, collections, zlib, re, datetime, numpy as np, cv2, shapely
from shapely.geometry import LineString, Polygon, Point, box
from shapely.ops import unary_union, polygonize
from scipy.ndimage import map_coordinates
from geo import *
OSM = CACHE/'osm'; BOX = box(-EXT, -EXT, EXT, EXT)
H = np.fromfile(DATA/'height.bin', '<f4').reshape(1025, 1025)
def ground(x, z): return map_coordinates(H, [(np.asarray(z, float)+EXT)/31.25, (np.asarray(x, float)+EXT)/31.25], order=1, mode='nearest')
load = lambda n: json.load(open(OSM/f'{n}.json', encoding='utf8'))['elements']
def dump(o, n): (DATA/n).parent.mkdir(exist_ok=True); write(DATA/n, json.dumps(o, separators=(',', ':'), ensure_ascii=False).encode('utf8'))
def xy(gm): return [ll2xz(p['lon'], p['lat']) for p in gm if p]
def poly(e):
    if e['type'] == 'way':
        c = xy(e.get('geometry', [])); return Polygon(c).buffer(0) if len(c) > 3 and c[0] == c[-1] else None
    if e['type'] == 'node': return None
    l = [LineString(xy(m['geometry'])) for m in e['members'] if m['type'] == 'way' and m.get('geometry') and m['role'] != 'inner' and len(m['geometry']) > 1]
    return unary_union(list(polygonize(unary_union(l)))) if l else None
def biggest(p):
    g = [q for q in getattr(p, 'geoms', [p]) if q.geom_type == 'Polygon'] if p is not None else []
    return max(g, key=lambda q: q.area) if g else None
def num(s):
    m = re.match(r"\s*([\d.]+)\s*('|ft|feet)?", str(s or ''))
    try: return float(m[1])*(.3048 if m[2] else 1)
    except (TypeError, ValueError): return None
rnd = lambda k: (zlib.crc32(str(k).encode()) % 10007)/10007     # repeatable 0..1 jitter

# ---------- LiDAR (2014 / 2017): highest last return and highest first return per cell ----------
LD = np.load(CACHE/'lidar.npz'); LF = LD['far']
LN = np.full((2, 10000, 8000), -99, np.float32); LN[:, :8000] = LD['near']     # x -8000..8000, z -8000..12000
LN[:, 8000:, 6000:] = np.load(CACHE/'lidar_south.npz')['south']                # only the Teterboro tiles are filled there
def roof(p):
    """Measured roof elevation (m above sea level) or None."""
    c = p.centroid; e, a = (NEAR, LN[0]) if max(abs(c.x), abs(c.y)) < NEAR-150 or tile_of(c.x, c.y) in SOUTH else (EXT, LF[0]); s = 2*e/8000
    x0, z0, x1, z1 = p.bounds; i0, i1, j0, j1 = [int(v) for v in ((z0+e)//s, (z1+e)//s+1, (x0+e)//s, (x1+e)//s+1)]
    i0, j0 = max(i0, 0), max(j0, 0); v = a[i0:i1, j0:j1]
    if not v.size: return None
    Z, X = np.mgrid[i0:i0+v.shape[0], j0:j0+v.shape[1]]; q = p.buffer(-s/3); q = p if q.is_empty else q
    m = shapely.contains_xy(q, (X+.5)*s-e, (Z+.5)*s-e) & (v > -90)
    return float(np.percentile(v[m], 80 if p.area < 600 else 55)) if m.sum() >= 3 else None

# ---------- buildings ----------
KIND = {}
for t, s in dict(house='house detached semidetached_house residential bungalow terrace garage garages farm cabin duplex static_caravan', apartment='apartments dormitory hotel',
    commercial='commercial retail office supermarket kiosk shop bank restaurant parking theatre', industrial='industrial warehouse manufacture factory hangar storage_tank depot',
    church='church cathedral chapel synagogue mosque temple religious monastery', school='school university college kindergarten',
    other='hospital public civic government train_station transportation stadium grandstand fire_station library museum').items():
    for w in s.split(): KIND[w] = t
SKIP = {'shed', 'roof', 'ruins', 'construction', 'carport', 'greenhouse', 'hut', 'tent', 'no', 'demolished'}
AM = dict(place_of_worship='church', school='school', college='school', university='school', kindergarten='school', hospital='other', townhall='other', library='other', fire_station='other', police='other')
zones = [(biggest(poly(e)), e['tags']) for e in load('zones') if e['type'] != 'node']; zones = [z for z in zones if z[0] is not None]
ztree = shapely.STRtree([z[0] for z in zones])
worship = shapely.STRtree([Point(ll2xz(e['lon'], e['lat'])) for e in load('zones') if e['type'] == 'node'])
def fema_kind(a):
    o, p = a['OCC_CLS'] or '', a['PRIM_OCC'] or ''
    if p.startswith('Multi') or 'Lodging' in p or 'Dormitory' in p: return 'apartment'
    if 'Religious' in p: return 'church'
    return {'Residential': 'house', 'Commercial': 'commercial', 'Industrial': 'industrial', 'Education': 'school', 'Assembly': 'other', 'Government': 'other', 'Agriculture': 'industrial'}.get(o)
def guess(p):
    c = p.representative_point(); z = {}
    for i in ztree.query(c, predicate='intersects'): z.update(zones[i][1])
    if z.get('amenity') == 'place_of_worship' and p.area > 150 or len(worship.query(p, predicate='intersects')): return 'church'
    if z.get('amenity') in ('school', 'college', 'university') and p.area > 250: return 'school'
    if z.get('landuse') == 'industrial' and p.area > 180: return 'industrial'
    if z.get('landuse') in ('commercial', 'retail') and p.area > 120: return 'commercial'
    return 'house' if p.area < 330 else 'commercial'
def est(kind, a, k, tag=''):
    j = rnd(k)
    if tag in ('garage', 'garages') or (kind == 'house' and a < 45): return 3+j*.6
    if kind == 'house': return (5.2 if a < 80 else 7.0 if a < 220 else 8.0)+j*2
    if kind == 'apartment': return 9+j*3 if a < 900 else 11+j*6
    if kind == 'commercial': return 5+j*3 if a < 600 else 6+j*4 if a < 4000 else 8+j*4
    if kind == 'industrial': return 5+j*3 if a < 1000 else 8+j*4
    if kind == 'church': return 9+min(a, 1200)/150+j*3
    if kind == 'school': return 8+j*4
    return 7+j*5

osm, seen = [], set()
files = sorted(OSM.glob('bld_*.json'))
for f in files:
    for e in json.load(open(f, encoding='utf8'))['elements']:
        if (e['type'], e['id']) in seen: continue
        seen.add((e['type'], e['id'])); t = e['tags']; b = t.get('building')
        if b in SKIP or t.get('location') == 'underground': continue
        p = biggest(poly(e))
        if p is None or p.area < 20: continue
        kind = AM.get(t.get('amenity')) or KIND.get(b) or ('commercial' if t.get('shop') or t.get('office') else None)
        lv = num(t.get('building:levels')); h = num(t.get('height'))
        if not h and lv: h = lv*(3.0 if kind in ('house', 'apartment', None) else 3.6)+1.5
        osm.append([p, kind, h if h and 2 <= h <= 420 else None, f"{e['type']}{e['id']}", b, 'osm', None])
print('osm buildings', len(osm), 'with height/levels', sum(o[2] is not None for o in osm))
ot = shapely.STRtree([o[0] for o in osm])
fema, ids, nh = [], set(), 0
for f in sorted((CACHE/'fema').glob('*.json')):
    for ft in json.load(open(f)):
        a = ft['attributes']
        if a['BUILD_ID'] in ids or not ft.get('geometry', {}).get('rings'): continue
        ids.add(a['BUILD_ID'])
        p = biggest(unary_union([Polygon([ll2xz(*c[:2]) for c in r]).buffer(0) for r in ft['geometry']['rings'] if len(r) > 3]))
        if p is None or p.area < 20: continue
        h = a['HEIGHT']; h = h if h and 2.5 <= h <= 420 else None; nh += h is not None
        hit = [i for i in ot.query(p, predicate='intersects') if osm[i][0].intersection(p).area > .1*min(p.area, osm[i][0].area)]
        if hit:                                   # OSM footprint wins; borrow missing attributes
            i = max(hit, key=lambda i: osm[i][0].intersection(p).area)
            osm[i][1] = osm[i][1] or fema_kind(a); osm[i][6] = osm[i][6] or h
            continue
        fema.append([p, fema_kind(a), None, a['BUILD_ID'], '', 'fema', h])
print('extra FEMA footprints', len(fema), 'FEMA heights', nh)
W = [Polygon(np.reshape(w['p'], (-1, 2))).buffer(0) for w in json.load(open(DATA/'water.json', encoding='utf8'))]
wt = shapely.STRtree(W)
lanes = [LineString(xy(e['geometry'])).buffer(5) for e in load('roads')+load('minor')+load('minor_south') if len(e.get('geometry', [])) > 1 and e['tags'].get('tunnel', 'no') == 'no']
lt = shapely.STRtree(lanes)      # machine-made FEMA outlines are sometimes just traffic or road surface: drop those
def on_road(p): return sum(lanes[i].intersection(p).area for i in lt.query(p, predicate='intersects')) > .25*p.area
cells = {t: [] for t in TILES}; far, stats, solid = [], collections.Counter(), []
for p, kind, h, k, tag, src, fh in osm+fema:      # height: OSM tag, else LiDAR, else FEMA, else estimate
    if src == 'fema' and (any(W[i].contains(p.centroid) for i in wt.query(p.centroid)) or on_road(p)): stats['fema_dropped'] += 1; continue
    area = p.area; q = p.simplify(.4)
    q = biggest(q.buffer(0)) or p; c = q.centroid
    if not (abs(c.x) < EXT and abs(c.y) < EXT): continue
    if kind == 'house' and area > 700 and tag not in ('house', 'detached'): kind = 'apartment'
    kind = kind or guess(p); ring = list(shapely.orient_polygons(q).exterior.coords)[:-1]; g = ground(*np.array(ring).T); b = float(g.min()); rz = roof(p); mh = rz-float(g.mean()) if rz is not None else None
    if mh is not None and mh < 2 and src == 'fema' and area < 400: stats['fema_not_in_lidar'] += 1; continue
    how = 'tag' if h else 'lidar' if mh is not None and mh >= 2.4 else 'fema' if fh else 'estimate'
    if how == 'lidar': h = min(mh, 14) if kind == 'house' else min(mh, 60) if kind in ('church', 'school', 'industrial') else mh
    h = h or (fh if how == 'fema' else None) or est(kind, area, k, tag)
    o = dict(p=[round(v, 1) for xz in ring for v in xz], h=round(h+min(float(g.mean())-b, 3), 1), b=round(b, 1), t=kind)
    x, z = c.x, c.y
    if tile_of(x, z):
        cells[tile_of(x, z)].append(o); solid.append(q); stats['near_'+src] += 1
        stats['height_'+how] += 1; stats['t_'+kind] += 1
    elif area > 1200 or h > 18: far.append((area*max(h, 8)*(3 if h > 30 else 1), o))
for (r, c), v in cells.items(): dump(v, f'buildings/{r}_{c}.json')
far.sort(key=lambda t: -t[0]); print('far candidates', len(far)); dump([o for _, o in far[:6000]], 'buildings_far.json')
print(dict(stats))

# ---------- roads and rail ----------
def segs(name, conv):
    o = []
    for e in load(name):
        if len(e.get('geometry', [])) < 2: continue
        l = LineString(xy(e['geometry'])).intersection(BOX).simplify(.7)
        for s in getattr(l, 'geoms', [l]):
            if s.geom_type == 'LineString' and s.length > 3: o.append(conv(e['tags'], s))
    return o
WD = dict(motorway=14.5, trunk=13, primary=12, secondary=11, tertiary=9.5)
def road(t, s):
    c = t['highway']; base = c.replace('_link', ''); n = num(t.get('lanes'))
    w = num(t.get('width')) or (n*3.6+(4 if base == 'motorway' and '_link' not in c else 1.5) if n else 6 if '_link' in c else WD[base] if base not in ('motorway', 'trunk') or t.get('oneway') == 'yes' else 16)
    d = {'name': t.get('name', ''), 'ref': t.get('ref', ''), 'class': c, 'w': round(w, 1), 'p': [round(v, 1) for q in s.coords for v in q]}
    if t.get('oneway') == 'yes': d['oneway'] = True
    if t.get('bridge', 'no') != 'no': d['bridge'] = True
    if t.get('tunnel', 'no') != 'no': d['tunnel'] = True
    return d
roads = segs('roads', road); dump(roads, 'roads.json')
def railf(t, s):
    d = {'name': t.get('name', ''), 'ref': t.get('ref', ''), 'class': t['railway'], 'w': 3.0, 'p': [round(v, 1) for q in s.coords for v in q]}
    if t.get('bridge', 'no') != 'no': d['bridge'] = True
    if t.get('tunnel', 'no') != 'no': d['tunnel'] = True
    return d
rail = segs('rail', railf); dump(rail, 'rail.json')

# ---------- airports ----------
# runway designators, widths and ends come from the FAA; the position comes from the OSM aerodrome outline
aero = load('aero'); faa = json.load(open(CACHE/'faa.json')); airports = []
for e in aero:
    t = e['tags']
    if t.get('aeroway') != 'aerodrome' or e['type'] == 'node': continue
    p = poly(e); ic = t.get('icao') or t.get('ref'); rws = []; mine = [f for f in faa if f['ident'] == ic[-3:]]
    for f in mine:
        q = np.array([ll2xz(*v) for v in f['ring'][:4]]); d = np.roll(q, -1, 0)-q; k = int(np.hypot(*d[0]) > np.hypot(*d[1]))
        a, b = (q[k]+q[(k+1) % 4])/2, (q[(k+2) % 4]+q[(k+3) % 4])/2     # middles of the two short sides
        hd = np.radians(int(f['ref'][:2])*10-12.5)                       # magnetic -> true; end 1 is the lower number
        if np.dot(b-a, [np.sin(hd), -np.cos(hd)]) < 0: a, b = b, a
        y = ground(*np.linspace(a, b, 60).T)
        rws.append(dict(ref=f['ref'], x1=round(a[0], 1), z1=round(a[1], 1), x2=round(b[0], 1), z2=round(b[1], 1), w=round(f['widthFt']*.3048, 1), elev=round(float(y.mean()), 1), elev1=round(float(y[0]), 1), elev2=round(float(y[-1]), 1)))
        print(ic, rws[-1], 'length', round(float(np.hypot(*(b-a))), 1), 'FAA', round(f['lengthFt']*.3048, 1))
    c = p.centroid
    airports.append(dict(icao=ic, name=t['name'], x=round(c.x, 1), z=round(c.y, 1), elev=round(float(np.mean([r['elev'] for r in rws])), 1), faaElev=round(mine[0]['elevFt']*.3048, 1), runways=rws))
dump(airports, 'airports.json')

# ---------- trees ----------
S = 2; N = 2*NEAR//S; NZ = 10000; avoid = np.zeros((NZ, N), np.uint8)
P_ = lambda c: np.round((np.asarray(c)+NEAR)/S).astype(np.int32)
cv2.fillPoly(avoid, [P_(q.exterior.coords) for q in solid], 1); avoid = cv2.dilate(avoid, np.ones((3, 3), np.uint8))
for w in W: cv2.fillPoly(avoid, [P_(w.exterior.coords)], 1)
for o in roads: cv2.polylines(avoid, [P_(np.reshape(o['p'], (-1, 2)))], False, 1, int(o['w']/S)+3)
for o in rail: cv2.polylines(avoid, [P_(np.reshape(o['p'], (-1, 2)))], False, 1, 5)
minor = [np.array(xy(e['geometry'])) for e in load('minor')+load('minor_south') if e.get('geometry')]
for m in minor: cv2.polylines(avoid, [P_(m)], False, 1, 5)
weight = np.full((NZ, N), .5, np.float32); green = load('green')
def paint(test, v):
    for e in green:
        if e['type'] != 'node' and test(e['tags']):
            p = poly(e)
            for q in getattr(p, 'geoms', [p]) if p is not None else []:
                if q.geom_type == 'Polygon' and not q.is_empty: cv2.fillPoly(weight, [P_(q.exterior.coords)], v)
near_street = np.zeros((NZ, N), np.uint8)
for m in minor: cv2.polylines(near_street, [P_(m)], False, 1, 22)       # 22 m each side: street and yard trees
weight[near_street > 0] = 1
paint(lambda t: t.get('landuse') == 'residential', .7); weight[(near_street > 0)] = 1.1
paint(lambda t: t.get('leisure') in ('park', 'nature_reserve'), .9); paint(lambda t: t.get('landuse') == 'cemetery' or t.get('leisure') == 'golf_course', .5)
paint(lambda t: t.get('natural') == 'wood' or t.get('landuse') == 'forest', 4.0); paint(lambda t: t.get('leisure') == 'pitch', 0)
for e in aero:                                       # keep runways, taxiways and aprons clear; real airfield woods stay
    k = e['tags'].get('aeroway')
    if e['type'] == 'way' and k in ('runway', 'taxiway'): cv2.polylines(avoid, [P_(xy(e['geometry']))], False, 1, 90 if k == 'runway' else 25)
    elif k in ('apron', 'helipad'):
        q = biggest(poly(e))
        if q is not None: cv2.fillPoly(avoid, [P_(q.exterior.coords)], 1)
weight[avoid > 0] = 0
rng = np.random.default_rng(53)
# real canopy: local maxima of (highest first return - ground), thinned to 60000, denser near Fair Lawn and Teterboro
c8 = ((np.arange(NZ, dtype=np.float32)+.5)*S+NEAR)/31.25; mx, mz = np.meshgrid(c8[:N], c8)
G = cv2.remap(H, mx, mz, cv2.INTER_LINEAR)
chm = np.where(LN[1] > -90, LN[1]-G, 0).astype(np.float32); chm[(chm > 42) | (weight <= 0)] = 0
hard = np.where(LN[0] > -90, LN[0]-G, 9).astype(np.float32)      # solid even in last returns = roof without a footprint
hard = cv2.dilate((cv2.erode(hard, np.ones((5, 5))) > 2.5).astype(np.uint8), np.ones((7, 7), np.uint8)); chm[hard > 0] = 0
dens = cv2.blur((chm > 3).astype(np.float32), (3, 3)); top = (chm >= 4.5) & (chm == cv2.dilate(chm, np.ones((5, 5)))) & (dens > .4)
ii, jj = np.nonzero(top); r_ = np.hypot((jj-N/2)*S, (ii-N/2)*S)
pr = np.where(ii >= N, 1.2, np.clip(1.6-r_/7000, .35, 1.6))*np.where(weight[ii, jj] >= 3.5, .55, 1); print('tree tops found', len(ii))
pick = np.argsort(-pr/rng.exponential(1, len(ii)))[:60000]; pick = pick[rng.permutation(len(pick))]
T = np.c_[jj[pick], ii[pick]]*S-NEAR+S/2+rng.uniform(-.9, .9, (len(pick), 2))
dump([round(float(v), 1) for v in T.ravel()], 'trees.json'); dump([round(float(v), 1) for v in chm[ii[pick], jj[pick]]], 'trees_h.json'); print('trees', len(T))

# ---------- places ----------
pl = load('places'); places = []; have = set()
def pos(e): c = e.get('center', e); return ll2xz(c['lon'], c['lat'])
def add(name, x, z, kind, **k):
    if abs(x) < EXT and abs(z) < EXT and (name, kind) not in have:
        have.add((name, kind)); places.append(dict(name=name, x=round(x, 1), z=round(z, 1), kind=kind, **k))
fl = json.load(open(CACHE/'falls.json')); (ax, az), (bx, bz) = fl['crest'][0], fl['crest'][-1]
add('Great Falls', (ax+bx)/2, (az+bz)/2, 'waterfall', crest=[ax, az, bx, bz], crestLine=[v for p in fl['crest'] for v in p], top=fl['top'], bottom=fl['bottom'])
WANT = r'lambert castle|garret mountain|hinchliffe|paterson city hall|city hall|borough hall|municipal building|radburn|paterson museum|danforth|st\.? joseph.*(hospital|medical)|valley hospital|hackensack university|garden state plaza|bergen town|willowbrook|metlife|high mountain|goffle|george washington bridge|william paterson|fairleigh|william carlos|courthouse|art factory|naval museum|preakness|american dream|meadowlands'
for e in pl:
    t = e['tags']; n = t.get('name')
    if not n: continue
    if e['type'] == 'node' and t.get('place'): add(n, *pos(e), 'town' if t['place'] in ('city', 'town', 'village', 'borough') else 'neighbourhood')
    elif t.get('railway'): add(n, *pos(e), 'station')
    elif re.search(WANT, n, re.I): add(n, *pos(e), 'landmark')
dump(places, 'places.json'); print('places', collections.Counter(p['kind'] for p in places)); print([p['name'] for p in places if p['kind'] == 'landmark'])

dump(dict(lat0=LAT0, lon0=LON0, metresPerDegLon=KX, metresPerDegLat=KZ, extent=[-EXT, EXT], nearExtent=[-NEAR, NEAR], tileSize=2000, tiles=8,
    nearTiles=[[r, c] for r, c in TILES if all((DATA/f).exists() for f in (f'imagery/near_{r}_{c}.jpg', f'imagery/near_{r}_{c}_lo.jpg', f'buildings/{r}_{c}.json'))],
    height=dict(file='height.bin', size=1025, spacing=31.25, min=round(float(H.min()), 2), max=round(float(H.max()), 2)),
    waterBedOffset=0.6, bakeDate=datetime.date.today().isoformat(),
    sources=[
      dict(what='Aerial imagery', name='New Jersey 2020 Natural Color Orthoimagery, NJ Office of GIS (NJOGIS)', url='https://img.nj.gov/imagerywms/Natural2020', licence='Public, no access constraints; credit requested'),
      dict(what='Aerial imagery, New York corners of far.jpg', name='USGS The National Map: Orthoimagery', url='https://basemap.nationalmap.gov/', licence='US public domain'),
      dict(what='Elevation', name='USGS 3D Elevation Program (3DEP) bare-earth DEM', url='https://elevation.nationalmap.gov/', licence='US public domain'),
      dict(what='Building heights and tree positions', name='USGS 3DEP LiDAR point clouds (NJ SdL5 2014, NJ NW6Co 2017)', url='https://registry.opendata.aws/usgs-lidar/', licence='US public domain'),
      dict(what='Buildings, roads, rail, water, airports, places', name='OpenStreetMap contributors', url='https://www.openstreetmap.org/copyright', licence='ODbL 1.0'),
      dict(what='Runways', name='FAA Aeronautical Information Services open data', url='https://adds-faa.opendata.arcgis.com/', licence='US public domain'),
      dict(what='Additional building footprints and occupancy', name='USA Structures, FEMA / Oak Ridge National Laboratory', url='https://gis-fema.hub.arcgis.com/pages/usa-structures', licence='CC BY 4.0')],
    attribution='© OpenStreetMap contributors (ODbL) · Imagery: NJ Office of GIS 2020, USGS The National Map · Elevation: USGS 3DEP · Buildings: OpenStreetMap, FEMA/ORNL USA Structures (CC BY 4.0)',
    estimated='Building heights where neither OSM nor LiDAR has a value, building types without OSM/FEMA class, road widths without lane tags, river width where OSM has no water polygon'), 'meta.json')
