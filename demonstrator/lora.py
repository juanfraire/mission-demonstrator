"""CPD -> multi-gateway LoRaWAN DtS-IoT throughput model (D4.5 #8).

The analytical model of Henn et al. (``scripts/lora_model.py`` in the LoRa simulator)
takes the coverage time series of a region of interest (ROI): column 0 the time in
ms, column s the percentage of the ROI covered by s satellites. Here the SARE
satellites act as LoRa gateways over Argentina's fishing area, and CPD supplies the
coverage: the area is sampled as a grid of points, each seen by a satellite above
the visibility threshold (20 deg, the simulator's default).

Assumption to confirm: column s is read as the share of the ROI covered by exactly
s satellites (a partition of the ROI), which is how the model sums the access areas.
"""
from __future__ import annotations

import importlib.util
import math
from pathlib import Path

import numpy as np

from . import plan as P
from . import sare

REPO = Path(__file__).resolve().parents[1]
LORA = REPO / "models" / "d45" / "08-lora" / "lora-simulator-main"


def model():
    """Import the analytical model module of the LoRa simulator."""
    spec = importlib.util.spec_from_file_location("lora_model", LORA / "scripts" / "lora_model.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def roi_area_m2() -> float:
    """Area of the area-of-interest polygon (equal-area projection about its mean latitude)."""
    lat0 = math.radians(sum(p[0] for p in sare.AOI_POLYGON) / len(sare.AOI_POLYGON))
    R = 6371.0088e3
    pts = [(R * math.radians(lon) * math.cos(lat0), R * math.radians(lat)) for lat, lon in sare.AOI_POLYGON]
    a = 0.0
    for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1]):
        a += x1 * y2 - x2 * y1
    return abs(a) / 2.0


def scenario_path(out: Path, formation: str = "ST", sep_deg: float = 2,
                  vt_deg: float = 20.0, grid_deg: float = 1.0, hours: float = 24) -> Path:
    """SARE scenario whose AOI points use the LoRa visibility threshold."""
    return sare.write(out / f"sare-{formation.lower()}{int(sep_deg)}-lora.yaml", formation=formation,
                      sep_deg=sep_deg, grid_deg=grid_deg, sar_min_elevation_deg=vt_deg,
                      duration_s=hours * 3600)


def coverage_series(run: P.Run, step_s: float = 15.0, max_sats: int = 3) -> np.ndarray:
    """ROI coverage time series in the simulator's layout: (T, 1 + max_sats)."""
    targets = sorted(n.id for n in run.scenario.nodes if sare.is_aoi(n.id))
    idx = {t: i for i, t in enumerate(targets)}
    times = np.arange(0.0, run.scenario.duration_s, step_s)
    count = np.zeros((len(times), len(targets)), dtype=np.int16)
    for c in run.plan.contacts:
        if sare.is_satellite(c.tx_node) and sare.is_aoi(c.rx_node):
            i0 = int(np.searchsorted(times, c.start_s, side="left"))
            i1 = int(np.searchsorted(times, c.end_s, side="right"))
            count[i0:i1, idx[c.rx_node]] += 1
    cov = np.zeros((len(times), 1 + max_sats))
    cov[:, 0] = times * 1000.0
    for s in range(1, max_sats + 1):
        cov[:, s] = 100.0 * (count == s).mean(axis=1)
    return cov
