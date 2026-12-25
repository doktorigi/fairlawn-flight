"""Bake every street around Fair Lawn, with shared junction points kept, for the walking page (data/walk_roads.json)."""
import json
from geo import CACHE, LAT0, LON0, KX, KZ
BOX = (-5000, -4000, 5000, 5500)
W = dict(motorway=11, motorway_link=6, trunk=11, trunk_link=6, primary=11, primary_link=6, secondary=10.5, secondary_link=6, tertiary=9.5, tertiary_link=6, residential=8.2, unclassified=8, living_street=6)
out, seen = [], set()
for f in ('roads', 'minor'):
    for e in json.loads((CACHE / 'osm' / f'{f}.json').read_text(encoding='utf-8'))['elements']:
        t, g = e.get('tags', {}), e.get('geometry')
        if e['id'] in seen or not g or t.get('tunnel', 'no') != 'no': continue
        p = [(round((q['lon'] - LON0) * KX, 1), round((LAT0 - q['lat']) * KZ, 1)) for q in g]
        p = [q for i, q in enumerate(p) if i == 0 or q != p[i - 1]]
        if len(p) < 2 or not any(BOX[0] < x < BOX[2] and BOX[1] < z < BOX[3] for x, z in p): continue
        seen.add(e['id']); c = t['highway']; o = dict(name=t.get('name', ''), c=c, w=W.get(c, 8), p=[v for q in p for v in q])
        if t.get('bridge', 'no') != 'no': o['bridge'] = True
        if t.get('oneway') == 'yes' or c.startswith('motorway'): o['oneway'] = True
        out.append(o)
f = CACHE.parent.parent / 'data' / 'walk_roads.json'
f.write_text(json.dumps(out, separators=(',', ':'), ensure_ascii=False), encoding='utf-8')
print(len(out), 'streets', f.stat().st_size)
