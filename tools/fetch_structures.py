"""Download FEMA/ORNL USA Structures footprints: everything in the near grid, only large/tall ones elsewhere."""
import json, time, requests
from concurrent.futures import ThreadPoolExecutor
from geo import CACHE, TILES, xz2ll
OUT = CACHE/'fema'; OUT.mkdir(parents=True, exist_ok=True)
U = 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/USA_Structures_View/FeatureServer/0/query'
def job(j):
    name, x0, z0, x1, z1, where = j; f = OUT/f'{name}.json'
    if f.exists(): return
    a, b = xz2ll(x0, z1), xz2ll(x1, z0); feats, off = [], 0
    while True:
        for k in range(6):
            try:
                r = requests.get(U, params=dict(f='json', where=where, geometry=f'{a[0]},{a[1]},{b[0]},{b[1]}', geometryType='esriGeometryEnvelope', inSR=4326, outSR=4326,
                    outFields='BUILD_ID,OCC_CLS,PRIM_OCC,HEIGHT,SQMETERS', orderByFields='OBJECTID', resultOffset=off, resultRecordCount=2000, geometryPrecision=7),
                    headers={'User-Agent': 'geodata-bake/1.0'}, timeout=120).json()
                if 'features' in r: break
                print(name, r.get('error'), flush=True)
            except Exception as e: print(name, type(e).__name__, flush=True)
            time.sleep(5*(k+1))
        else: print('FAILED', name, flush=True); return
        feats += r['features']; off += len(r['features'])
        if not r.get('exceededTransferLimit'): break
    f.write_text(json.dumps(feats)); print('ok', name, len(feats), flush=True)
jobs = [(f'n_{r}_{c}', -8000+c*2000, -8000+r*2000, -6000+c*2000, -6000+r*2000, '1=1') for r, c in TILES]
jobs += [(f'f_{r}_{c}', -16000+c*4000, -16000+r*4000, -12000+c*4000, -12000+r*4000, 'SQMETERS>1200 OR HEIGHT>18') for r in range(8) for c in range(8) if not (2 <= r < 6 and 2 <= c < 6)]
with ThreadPoolExecutor(4) as ex: list(ex.map(job, jobs))
