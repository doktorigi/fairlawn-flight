"""Shared constants: the simulator's local metre grid."""
import pathlib
LAT0, LON0, KX, KZ = 40.9404, -74.1318, 84210, 111053
EXT, NEAR = 16000, 8000
ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE, DATA = ROOT / 'tools/cache', ROOT / 'data'
def ll2xz(lon, lat): return (lon - LON0) * KX, -(lat - LAT0) * KZ
def xz2ll(x, z): return LON0 + x / KX, LAT0 - z / KZ
# detailed 2 km tiles: the 8x8 block around Fair Lawn plus Teterboro airport
SOUTH = [(r, c) for r in (8, 9) for c in (6, 7)]
TILES = [(r, c) for r in range(8) for c in range(8)] + SOUTH
def tile_of(x, z):
    t = (int((z + NEAR)//2000), int((x + NEAR)//2000)); return t if t in TILES else None
def write(path, data):
    """Write next to the target, then swap it in, so a reader never sees half a file."""
    import os, time
    tmp = path.with_name(path.name + '.tmp'); tmp.write_bytes(data)
    for a in range(40):
        try: os.replace(tmp, path); return
        except PermissionError: time.sleep(.25)
    raise PermissionError(path)
