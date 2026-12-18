"""Write web/js/stars.js: the stars of the Yale Bright Star Catalogue to V 5.5, whole sky.

    python3 tools/stars_web.py [path/to/bsc5.dat.gz]

Source: Yale Bright Star Catalogue, 5th revised edition (Hoffleit and Warren 1991),
the copy in ~/Documents/Code/odc-brightness/data/bsc5.dat.gz by default. The parser
follows light-minutes/tools/textures.py. Output: RA (deg, J2000), dec (deg), V, B-V,
brightest first. The page turns the sky with the Earth (Greenwich sidereal time).
"""
import gzip
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
BSC = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path.home() / "Documents/Code/odc-brightness/data/bsc5.dat.gz"
MAG = 5.5

rows = []
for line in gzip.open(BSC, "rt", encoding="latin-1"):
    if len(line) < 107 or not line[75:77].strip() or not line[102:107].strip():
        continue
    ra = (int(line[75:77]) + int(line[77:79]) / 60 + float(line[79:83]) / 3600) * 15
    dec = int(line[84:86]) + int(line[86:88]) / 60 + int(line[88:90]) / 3600
    if line[83] == "-":
        dec = -dec
    vmag = float(line[102:107])
    bv = line[109:114].strip()
    bv = float(bv) if bv else 0.6
    if vmag <= MAG:
        rows.append((round(ra, 2), round(dec, 2), round(vmag, 2), round(bv, 2)))
rows.sort(key=lambda r: r[2])
flat = [x for r in rows for x in r]
dst = ROOT / "web/js/stars.js"
dst.write_text(
    f"// Stars of the Yale Bright Star Catalogue (5th revised edition) to V {MAG}, whole sky,\n"
    "// brightest first, written by tools/stars_web.py: RA [deg, J2000], dec [deg], V, B-V.\n"
    "export const STARS = " + json.dumps(flat, separators=(",", ":")) + ";\n")
print(f"{len(rows)} stars to V {MAG}, {dst.stat().st_size // 1024} KB")
