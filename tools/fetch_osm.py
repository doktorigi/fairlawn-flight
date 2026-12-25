"""Download OSM data through Overpass into tools/cache/osm. Re-run safe (skips finished files)."""
import json, time, pathlib, requests
from geo import CACHE, LAT0, LON0, KX, KZ
OUT = CACHE / 'osm'; OUT.mkdir(parents=True, exist_ok=True)
URL = 'https://overpass-api.de/api/interpreter'

def bbox(x0, z0, x1, z1):
    return f'{LAT0 - z1/KZ:.6f},{LON0 + x0/KX:.6f},{LAT0 - z0/KZ:.6f},{LON0 + x1/KX:.6f}'

def q(name, body, bb, out='geom'):
    f = OUT / f'{name}.json'
    if f.exists(): return
    ql = f'[out:json][timeout:180][maxsize:536870912][bbox:{bb}];({body};);out body {out};'
    for attempt in range(8):
        try:
            r = requests.post(URL, data={'data': ql}, timeout=240, headers={'User-Agent': 'geodata-bake/1.0'})
            if r.status_code == 200:
                d = r.json()
                if 'error' not in str(d.get('remark', '')):
                    f.write_text(json.dumps(d), encoding='utf-8')
                    print(name, len(d['elements']), flush=True); time.sleep(2); return
            print(name, 'retry', r.status_code, flush=True)
        except (requests.RequestException, ValueError) as e:
            print(name, 'retry', type(e).__name__, flush=True)
        time.sleep(20 * (attempt + 1))
    print('FAILED', name, '- run again later', flush=True)

full = bbox(-16300, -16300, 16300, 16300)
q('water', 'way[natural=water];rel[natural=water];way[waterway=riverbank];rel[waterway=riverbank];way[landuse~"^(reservoir|basin)$"];way[waterway~"^(river|dam|weir|waterfall)$"];node[waterway=waterfall]', full)
q('roads', 'way[highway~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"]', full)
q('rail', 'way[railway~"^(rail|light_rail|subway)$"]', full)
q('aero', 'way[aeroway];rel[aeroway];node[aeroway~"^(aerodrome|heliport|helipad)$"]', full)
q('green', 'way[natural=wood];rel[natural=wood];way[landuse~"^(forest|residential|cemetery)$"];rel[landuse~"^(forest|residential)$"];way[leisure~"^(park|nature_reserve|golf_course|pitch)$"];rel[leisure~"^(park|nature_reserve|golf_course)$"];node[natural=tree]', full)
q('minor', 'way[highway~"^(residential|unclassified|living_street)$"]', bbox(-9000, -9000, 9000, 9000))
q('places', 'node[place~"^(city|town|village|borough|suburb|neighbourhood|hamlet)$"];node[railway~"^(station|halt)$"];nwr[historic][name];nwr[tourism~"^(attraction|museum|viewpoint)$"][name];nwr[amenity~"^(townhall|university|hospital)$"][name];nwr[leisure=stadium][name];nwr[natural~"^(peak|cliff)$"][name];nwr[shop=mall][name]', full, 'center')
q('zones', 'way[landuse~"^(industrial|commercial|retail)$"];rel[landuse~"^(industrial|commercial|retail)$"];way[amenity~"^(school|college|university|place_of_worship)$"];rel[amenity~"^(school|college|university|place_of_worship)$"];node[amenity=place_of_worship]', full)
# buildings: 4 km cells inside the near grid
for r in range(4):
    for c in range(4):
        x, z = -8000 + c*4000, -8000 + r*4000
        q(f'bld_near_{r}_{c}', 'way[building];rel[building]', bbox(x, z, x+4000, z+4000))
q('minor_south', 'way[highway~"^(residential|unclassified|living_street)$"]', bbox(3500, 9000, 8500, 12500))
q('bld_south', 'way[building];rel[building]', bbox(4000, 8000, 8000, 12000))
# outside the near grid only tagged tall buildings and stadiums; FEMA footprints + LiDAR cover the rest
q('bld_far', 'way[building]["building:levels"](if:number(t["building:levels"])>7);way[building][height](if:number(t["height"])>25);way[building=stadium];rel[building=stadium]', full)
