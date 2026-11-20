"""Contact computation and summaries for the SARE scenario (CPD as the hub)."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
from cpd.access.compute import compute_contacts
from cpd.ephem.propagation import Ephemeris
from cpd.io import load_scenario
from cpd.model.contact import Contact, ContactPlan

from .sare import is_aoi, is_ground_station, is_satellite

_UNIX = datetime(1970, 1, 1, tzinfo=timezone.utc)


@dataclass
class Run:
    """A loaded scenario, its ephemeris and its raw (undesigned) contact plan."""
    path: Path
    scenario: object
    ephem: Ephemeris
    plan: ContactPlan

    @property
    def t0(self) -> datetime:
        return _UNIX + timedelta(seconds=self.scenario.epoch_s)

    @property
    def names(self) -> dict[int, str]:
        return {n.id: n.name for n in self.scenario.nodes}


def compute(path: str | Path) -> Run:
    """Load a scenario YAML and compute its geometric contact plan."""
    path = Path(path)
    sc = load_scenario(path)
    eph = Ephemeris.build(sc)
    plan = compute_contacts(sc, eph)
    return Run(path=path, scenario=sc, ephem=eph, plan=plan)


def link_class(c: Contact) -> str:
    a, b = c.tx_node, c.rx_node
    if is_satellite(a) and is_satellite(b):
        return "ISL"
    if is_aoi(a) or is_aoi(b):
        return "AOI"
    if is_ground_station(a) or is_ground_station(b):
        return "GSL"
    return "other"


def table(run: Run) -> pd.DataFrame:
    """One row per directed contact, with link class and absolute times."""
    nm = run.names
    rows = []
    for c in run.plan.contacts:
        rows.append({
            "tx": c.tx_node, "rx": c.rx_node,
            "tx_name": nm.get(c.tx_node), "rx_name": nm.get(c.rx_node),
            "class": link_class(c),
            "start_s": c.start_s, "end_s": c.end_s,
            "duration_s": c.end_s - c.start_s,
            "range_km": c.range_km,
            "start": run.t0 + timedelta(seconds=c.start_s),
            "end": run.t0 + timedelta(seconds=c.end_s),
        })
    return pd.DataFrame(rows)


def summary(run: Run) -> pd.DataFrame:
    """Contacts per link class (directed contacts, as CPD emits them)."""
    df = table(run)
    g = df.groupby("class")["duration_s"]
    out = pd.DataFrame({
        "contacts": g.count(),
        "total_h": g.sum() / 3600.0,
        "mean_min": g.mean() / 60.0,
        "max_min": g.max() / 60.0,
    })
    return out.round(2)


def merge(intervals: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Union of [start, end] intervals."""
    out: list[list[float]] = []
    for s, e in sorted(intervals):
        if out and s <= out[-1][1]:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return [(s, e) for s, e in out]


def aoi_windows(run: Run, sat_id: int) -> list[tuple[float, float]]:
    """Windows in which a satellite sees any area-of-interest target."""
    ivs = [(c.start_s, c.end_s) for c in run.plan.contacts
           if c.tx_node == sat_id and is_aoi(c.rx_node)]
    return merge(ivs)


def pair_windows(run: Run, a: int, b: int) -> list[tuple[float, float]]:
    """Windows of the directed contacts a -> b."""
    return merge([(c.start_s, c.end_s) for c in run.plan.contacts
                  if c.tx_node == a and c.rx_node == b])


def network_plan(run: Run) -> ContactPlan:
    """The communication plan: satellites and ground stations only (no AOI targets)."""
    cs = [c for c in run.plan.contacts if not is_aoi(c.tx_node) and not is_aoi(c.rx_node)]
    return run.plan.model_copy(update={"contacts": cs})
