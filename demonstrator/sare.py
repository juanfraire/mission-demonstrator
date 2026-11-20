"""SARE maritime-surveillance swarm as a Contact Plan Designer scenario.

Source: J. A. Fraire et al., "Quantitative analysis of segmented satellite network
architectures: A maritime surveillance case study", Computer Networks 255 (2024)
110874, doi:10.1016/j.comnet.2024.110874 (preprint hal-04762695).

What is taken from the paper:
  * Space segment (Table 3): three satellites on circular sun-synchronous orbits,
    altitude 550 km, inclination 97.0356 deg, eccentricity 0, argument of perigee 0.
    Formations: along-track (AT, mean-anomaly separation), cross-track (CT, RAAN
    separation) and stair (ST, both), with separations of 2, 4, 6 or 8 deg.
  * Ground segment (Table 2): CETT (Cordoba) and Tolhuin (Tierra del Fuego),
    5 deg minimum elevation.
  * Area of interest (Table 1): Argentina's fishing area polygon.
  * ISL range: the paper bounds the ISL data rate at 2000 and 3000 km; we cap
    every satellite link at 3000 km.

Modelling choices of the demonstrator (documented, not in the paper):
  * The area of interest is sampled as a grid of target points (lander nodes)
    inside the polygon; a satellite "accesses" the area when it sees any target.
  * The SAR field of regard (paper Table 4: up to 100 km, about 15 deg) is
    approximated by a minimum elevation at the targets (default 70 deg).
  * The epoch is a free choice (the paper reports year-long statistics).
  * The orbit plane is set by its local time of ascending node (LTAN). The paper
    gives no absolute RAAN; the default LTAN of 06:00 is a dawn-dusk orbit, in
    line with its "consistent solar illumination". RAAN separations of the
    formation are added on top.
"""
from __future__ import annotations

import argparse
import math
from datetime import datetime, timezone
from pathlib import Path

import yaml

ALTITUDE_KM = 550.0
INCLINATION_DEG = 97.0356
SAT_RATE_BPS = 7_500_000          # paper Sec. 3.4: up to 7.5 Mbps on the ISL
ISL_MAX_RANGE_KM = 3000.0         # paper: ISL rate bounds at 2000 and 3000 km

GROUND_STATIONS = [
    # id, name, lat, lon, alt_km (paper Table 2)
    (101, "CETT", -31.524986, -64.462739, 0.730),
    (102, "Tolhuin", -54.510448, -67.115565, 0.140),
]
GS_MIN_ELEVATION_DEG = 5.0

# Paper Table 1, traced as a closed polygon (lat, lon).
AOI_POLYGON = [
    (-52.1, -67.8), (-47.8, -64.5), (-45.9, -65.1), (-43.3, -62.7),
    (-41.8, -62.4), (-40.0, -60.9), (-39.4, -58.2), (-37.7, -55.7),
    (-36.1, -55.6), (-36.1, -46.7), (-43.3, -48.9), (-49.2, -56.3),
]

FORMATIONS = ("AT", "CT", "ST")
SEPARATIONS = (2, 4, 6, 8)


def _inside(lat: float, lon: float, poly: list[tuple[float, float]]) -> bool:
    """Ray casting point-in-polygon test in (lat, lon) degrees."""
    inside = False
    n = len(poly)
    for i in range(n):
        y1, x1 = poly[i]
        y2, x2 = poly[(i + 1) % n]
        if (y1 > lat) != (y2 > lat):
            x_cross = x1 + (lat - y1) * (x2 - x1) / (y2 - y1)
            if lon < x_cross:
                inside = not inside
    return inside


def aoi_targets(grid_deg: float = 2.0) -> list[tuple[float, float]]:
    """Grid points (lat, lon) inside the area-of-interest polygon."""
    lats = [p[0] for p in AOI_POLYGON]
    lons = [p[1] for p in AOI_POLYGON]
    pts = []
    lat = min(lats) + grid_deg / 2
    while lat < max(lats):
        lon = min(lons) + grid_deg / 2
        while lon < max(lons):
            if _inside(lat, lon, AOI_POLYGON):
                pts.append((round(lat, 3), round(lon, 3)))
            lon += grid_deg
        lat += grid_deg
    return pts


def sun_right_ascension_deg(epoch: str) -> float:
    """Low-precision apparent right ascension of the Sun (Astronomical Almanac)."""
    t = datetime.fromisoformat(epoch.replace("Z", "+00:00")).astimezone(timezone.utc)
    jd = t.timestamp() / 86400.0 + 2440587.5
    n = jd - 2451545.0
    L = math.radians((280.460 + 0.9856474 * n) % 360.0)
    g = math.radians((357.528 + 0.9856003 * n) % 360.0)
    lam = L + math.radians(1.915) * math.sin(g) + math.radians(0.020) * math.sin(2 * g)
    eps = math.radians(23.439 - 0.0000004 * n)
    return math.degrees(math.atan2(math.cos(eps) * math.sin(lam), math.cos(lam))) % 360.0


def raan_for_ltan(epoch: str, ltan_h: float) -> float:
    """RAAN (deg, Earth mean equator) giving a local time of ascending node."""
    return (sun_right_ascension_deg(epoch) + (ltan_h - 12.0) * 15.0) % 360.0


def satellites(formation: str, sep_deg: float, raan0_deg: float = 0.0) -> list[dict]:
    """The three swarm satellites for a formation code (paper Table 3)."""
    formation = formation.upper()
    if formation not in FORMATIONS:
        raise ValueError(f"formation must be one of {FORMATIONS}")
    sats = []
    for k in range(3):
        ma = k * sep_deg if formation in ("AT", "ST") else 0.0
        raan = raan0_deg + (k * sep_deg if formation in ("CT", "ST") else 0.0)
        sats.append({
            "id": k + 1,
            "name": f"LEO{k}",
            "type": "orbiter",
            "central-body": "Earth",
            "elements": {
                "altitude-km": ALTITUDE_KM,
                "inclination-deg": INCLINATION_DEG,
                "eccentricity": 0.0,
                "arg-periapsis-deg": 0.0,
                "raan-deg": round(float(raan) % 360.0, 4),
                "mean-anomaly-deg": float(ma),
            },
            "data-rate-bps": SAT_RATE_BPS,
            "max-interfaces": 3,
            "constraints": {"max-range-km": ISL_MAX_RANGE_KM},
        })
    return sats


def scenario(formation: str = "ST", sep_deg: float = 2, duration_s: float = 86400.0,
             step_s: float = 30.0, epoch: str = "2024-01-01T00:00:00Z",
             grid_deg: float = 2.0, sar_min_elevation_deg: float = 70.0,
             ltan_h: float = 6.0, with_aoi: bool = True) -> dict:
    """Build the SARE scenario as a CPD scenario dict (kebab-case keys)."""
    code = f"{formation.upper()}{int(sep_deg)}"
    nodes = satellites(formation, sep_deg, raan_for_ltan(epoch, ltan_h))
    for gid, name, lat, lon, alt_km in GROUND_STATIONS:
        nodes.append({
            "id": gid, "name": name, "type": "lander", "central-body": "Earth",
            "latitude-deg": lat, "longitude-deg": lon, "altitude-m": alt_km * 1000.0,
            "data-rate-bps": SAT_RATE_BPS, "max-interfaces": 1,
            "constraints": {"min-elevation-deg": GS_MIN_ELEVATION_DEG},
        })
    if with_aoi:
        for i, (lat, lon) in enumerate(aoi_targets(grid_deg)):
            nodes.append({
                "id": 201 + i, "name": f"AOI-{i:02d}", "type": "lander",
                "central-body": "Earth", "latitude-deg": lat, "longitude-deg": lon,
                "data-rate-bps": 1, "max-interfaces": 3,
                "constraints": {"min-elevation-deg": sar_min_elevation_deg},
            })
    return {
        "name": f"sare-{code.lower()}",
        "epoch": epoch,
        "duration-s": float(duration_s),
        "step-s": float(step_s),
        "nodes": nodes,
    }


def is_aoi(node_id: int) -> bool:
    return node_id >= 201


def is_ground_station(node_id: int) -> bool:
    return 101 <= node_id < 200


def is_satellite(node_id: int) -> bool:
    return node_id < 100


HEADER = """\
# SARE maritime-surveillance swarm, formation {code}.
# Generated by demonstrator/sare.py; do not edit by hand.
# Source: Fraire et al., Computer Networks 255 (2024) 110874,
# doi:10.1016/j.comnet.2024.110874 (Tables 1-3). Node ids: 1-3 satellites
# (LEO0-LEO2), 101 CETT, 102 Tolhuin, 201+ area-of-interest grid targets.
"""


def write(path: str | Path, **kwargs) -> Path:
    sc = scenario(**kwargs)
    code = sc["name"].split("-", 1)[1].upper()
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(HEADER.format(code=code) + yaml.safe_dump(sc, sort_keys=False),
                    encoding="utf-8")
    return path


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--formation", default="ST", choices=FORMATIONS)
    ap.add_argument("--sep", type=float, default=2)
    ap.add_argument("--duration-s", type=float, default=86400.0)
    ap.add_argument("--step-s", type=float, default=30.0)
    ap.add_argument("--grid-deg", type=float, default=2.0)
    ap.add_argument("--ltan-h", type=float, default=6.0,
                    help="local time of ascending node, hours (default 6: dawn-dusk)")
    ap.add_argument("--no-aoi", action="store_true")
    ap.add_argument("-o", "--out", required=True)
    a = ap.parse_args()
    p = write(a.out, formation=a.formation, sep_deg=a.sep, duration_s=a.duration_s,
              step_s=a.step_s, grid_deg=a.grid_deg, ltan_h=a.ltan_h, with_aoi=not a.no_aoi)
    print(p)


if __name__ == "__main__":
    main()
