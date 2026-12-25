"""Small synthetic stand-in for data/, used only by tests through ?data=test/fixtures/out/. Not real geography."""
import json, math, pathlib, random, numpy as np
from PIL import Image
random.seed(4); O = pathlib.Path(__file__).parent/'out'; (O/'imagery').mkdir(parents=True, exist_ok=True); (O/'buildings').mkdir(exist_ok=True)
def dump(n, d): (O/n).write_text(json.dumps(d, separators=(',', ':')))
g = np.linspace(-16000, 16000, 1025); X, Z = np.meshgrid(g, g)
H = 35 + 22*np.sin(X/2900)*np.cos(Z/3500) + 8*np.sin(X/700+Z/900)
river = 1500*np.sin(Z/2500) - 1500; d = np.abs(X-river); wy = 6.0; H = np.where(d < 200, wy-1.5+(H-wy+1.5)*np.clip((d-35)/165, 0, 1), H)
H.astype('<f4').tofile(O/'height.bin')
def img(x0, z0, size, px):
    a = np.linspace(x0, x0+size, px, endpoint=False); x, z = np.meshgrid(a, a); n = np.random.default_rng(1).normal(0, 9, x.shape)
    c = np.stack([70+n, 92+n, 52+n], -1); r = (np.abs(x % 160) < 7) | (np.abs(z % 110) < 6); c[r] = 120; c[np.abs(x-(1500*np.sin(z/2500)-1500)) < 35] = (45, 60, 50); return Image.fromarray(np.clip(c, 0, 255).astype('u1'))
img(-16000, -16000, 32000, 2048).save(O/'imagery/far.jpg', quality=80)
T = {(r, c): [] for r in range(8) for c in range(8)}
for r in range(8):
    for c in range(8):
        x0, z0 = -8000+c*2000, -8000+r*2000; im = img(x0, z0, 2000, 1024); im.save(O/f'imagery/near_{r}_{c}.jpg', quality=75); im.resize((512, 512)).save(O/f'imagery/near_{r}_{c}_lo.jpg', quality=75); L = T[r, c]
        for i in range(12):
            for j in range(18):
                for k in range(4):
                    x, z = x0+i*160+35+k*28, z0+j*110+25
                    if abs(x-(1500*math.sin(z/2500)-1500)) < 70 or (4200 < x < 6600 and 7000 < z): continue
                    w, l = random.uniform(8, 11), random.uniform(10, 15); t = random.choices(['house', 'apartment', 'commercial', 'industrial', 'church', 'school'], [90, 3, 4, 2, .4, .3])[0]
                    if t != 'house': w *= 1.8; l *= 1.7
                    q = math.floor(random.random()*4)*.0; p = [x-w/2, z-l/2, x+w/2, z-l/2, x+w/2, z+l/2, x, z+l/2, x, z+l/4, x-w/2, z+l/4]
                    L.append(dict(p=[round(v, 1) for v in p], h=round(random.uniform(6, 9) if t == 'house' else random.uniform(8, 25), 1), b=round(float(H[int((z+16000)/31.25), int((x+16000)/31.25)]), 1), t=t))
        dump(f'buildings/{r}_{c}.json', L)
dump('buildings_far.json', [dict(p=[x, z, x+60, z, x+60, z+40, x, z+40], h=20, b=float(H[int((z+16000)/31.25), int((x+16000)/31.25)]), t='commercial') for x, z in ((random.choice([-1, 1])*random.uniform(9000, 15000), random.uniform(-15000, 15000)) for _ in range(500))])
zs = np.arange(-16000, 16001, 100.); cx = 1500*np.sin(zs/2500)-1500
ring = [v for x, z in zip(cx-35, zs) for v in (float(x), float(z))]+[v for x, z in zip(cx[::-1]+35, zs[::-1]) for v in (float(x), float(z))]
dump('water.json', [dict(name='Test River', kind='river', p=ring, holes=[], y=wy)])
roads = [dict(name=f'Road {i}', ref='', **{'class': 'motorway' if i % 8 == 0 else 'secondary' if i % 4 == 0 else 'residential'}, w=22 if i % 8 == 0 else 9, p=[v for x in range(-8000, 8001, 200) for v in (x, -7990+i*110)]) for i in range(145)]
dump('roads.json', roads); dump('rail.json', []); dump('trees.json', [round(random.uniform(-9000, 9000), 1) for _ in range(60000)]); dump('trees_h.json', [round(random.uniform(6, 25), 1) for _ in range(30000)])
dump('airports.json', [dict(name='Teterboro', icao='KTEB', runways=[dict(ref='1/19', x1=5300, z1=9600, x2=5700, z2=7500, w=46, elev=3), dict(ref='6/24', x1=4700, z1=9200, x2=6400, z2=8200, w=46, elev=3)])])
dump('places.json', [dict(name='Test Town', x=0, z=0, kind='town'), dict(name='Test Great Falls', x=-1500, z=0, kind='waterfall', crest=[-1535, 0, -1465, 8], top=26, bottom=6)])
dump('meta.json', dict(attribution='SYNTHETIC TEST FIXTURE, NOT REAL MAP DATA'))
