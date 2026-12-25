"""Download FAA (Aeronautical Information Services open data) runway outlines and airport records."""
import json, requests
from geo import CACHE
S = 'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/%s/FeatureServer/0/query'
def q(n, **k): r = requests.get(S % n, params=dict(f='json', outFields='*', outSR=4326, geometryPrecision=8, **k), headers={'User-Agent': 'geodata-bake/1.0'}, timeout=60).json(); return r['features']
ap = {f['attributes']['GLOBAL_ID']: f['attributes'] for f in q('US_Airport', where="IDENT IN ('TEB','CDW','N07')", returnGeometry='false')}
rw = q('Runways', where='AIRPORT_ID IN (%s)' % ','.join(f"'{k}'" for k in ap))
(CACHE/'faa.json').write_text(json.dumps([dict(ident=ap[f['attributes']['AIRPORT_ID']]['IDENT'], elevFt=ap[f['attributes']['AIRPORT_ID']]['ELEVATION'], ref=f['attributes']['DESIGNATOR'],
    lengthFt=f['attributes']['LENGTH'], widthFt=f['attributes']['WIDTH'], ring=f['geometry']['rings'][0]) for f in rw])); print(len(rw), 'runways')
