"""Bake the data the web demonstrator reads (web/data/*.json) from the real pipeline.

    .venv/bin/python tools/bake_web.py            # everything (about one minute)
    .venv/bin/python tools/bake_web.py --no-extras  # skip the LoRa and counter summaries

Every number the page shows comes from here:

  scenario.json     the SARE scenario and per-formation statistics (CPD, D4.5 #6)
  orbit-<f>.json    positions (Earth-fixed, one sample a minute), the Sun direction,
                    ground passes, SAR accesses, ISLs and sunlight for ST2, ST8, CT8
  schedule.json     the D1.3 scheduler (D4.5 #3) on LEO0: task windows from CPD, the
                    chosen schedule and battery trace, for the D1.3 starting charge
                    and for a low starting charge chosen for the game
  routing.json      the conflict-free plan with contact probabilities from the fault
                    tree, the exact optimum (Modest mcsta), and Modest LSS and QL (D4.5 #7)
  faulttree.json    the COMPASS fault tree of RWTH (D4.5 #5): components, the 38
                    minimal cut sets, top-event probability, Birnbaum importance
  attacktree.json   the CubeSat attack tree (D4.5 #10) with metrics from the #11 library
  extras.json       LoRa DtS-IoT throughput (D4.5 #8) and the probabilistic counter
                    (D4.5 #1); optional

Intermediate files go to out/web-bake/ (ignored by git). Modest is found by
demonstrator.to_modest.modest_binary(). Check the result with `node tools/check_web.mjs`.
"""
from __future__ import annotations

import argparse
import itertools
import json
import math
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))

from demonstrator import attack_trees as A  # noqa: E402
from demonstrator import fault_trees as F  # noqa: E402
from demonstrator import plan as P  # noqa: E402
from demonstrator import sare  # noqa: E402
from demonstrator import to_modest as M  # noqa: E402
from demonstrator import to_scheduler as S  # noqa: E402

DATA = REPO / "web" / "data"
WORK = REPO / "out" / "web-bake"

FORMATIONS = (("ST", 2), ("ST", 8), ("CT", 8))
SATS = (1, 2, 3)
STATIONS = (101, 102)

# Scheduler case (as in notebook 03 and the report): LEO0 in ST2, 12 h from +6 h.
SCHED_SAT, SCHED_HOURS, SCHED_OFFSET_H = 1, 12, 6
# Starting charge of the game's second case, as a fraction of the available-charge
# well. Chosen for the game: low enough that the battery limits the plan.
LOW_START = 0.58

# Routing case (as in notebook 07): one bundle LEO2 -> CETT, 6 h from +6 h.
ROUTE_SRC, ROUTE_DST, ROUTE_OFFSET_H, ROUTE_HOURS = "LEO2", "CETT", 6, 6
LSS_RUNS, QL_EPISODES = 1000, 100000

# Attack tree: every step at probability 0.5 and cost 1 (the file has no attributes);
# a hardened step drops to 0.01. Same values as notebook 10.
AT_P, AT_HARDENED = 0.5, 0.01


def code(f: str, s: int) -> str:
    return f"{f}{s}"


def r(x: float, n: int = 1) -> float:
    return round(float(x), n)


def dump(name: str, obj) -> int:
    DATA.mkdir(parents=True, exist_ok=True)
    path = DATA / name
    path.write_text(json.dumps(obj, separators=(",", ":")), encoding="utf-8")
    size = path.stat().st_size
    print(f"  {name:20s} {size / 1024:8.1f} KB")
    return size


# ---------------------------------------------------------------- CPD: geometry

def earth_fixed_rotation(ephem) -> np.ndarray:
    """Rotation stack (N, 3, 3) from the Earth-fixed frame to CPD's global frame."""
    from cpd.ephem.frames import bf_to_ecl, body_orientation, spin_angle

    earth = ephem.bodies["Earth"]
    model = body_orientation(earth)
    t = ephem.times + ephem.t0
    if earth.uses_iau_frames and model is not None:
        return bf_to_ecl(model, t)
    th = spin_angle(earth, t)
    c, s = np.cos(th), np.sin(th)
    rot = np.zeros((len(th), 3, 3))
    rot[:, 0, 0], rot[:, 0, 1], rot[:, 1, 0], rot[:, 1, 1], rot[:, 2, 2] = c, -s, s, c, 1.0
    return rot


def bake_formation(formation: str, sep: int) -> tuple[dict, dict, P.Run]:
    """One formation: CPD contacts, positions and sunlight. Returns (orbit, stats, run)."""
    from cpd.access.sunlight import compute_sun_windows

    path = sare.write(WORK / "scenario" / f"sare-{formation.lower()}{sep}.yaml",
                      formation=formation, sep_deg=sep)
    t0 = time.time()
    run = P.compute(path)
    cpd_s = time.time() - t0
    e = run.ephem
    rot = earth_fixed_rotation(e)

    def fixed(v: np.ndarray) -> np.ndarray:        # global -> Earth-fixed
        return np.einsum("nji,nj->ni", rot, v)

    # sanity: a station must sit still at its latitude and longitude
    for gid, _, lat, lon, _ in sare.GROUND_STATIONS:
        b = fixed(e.node_rel[gid])
        rr = np.linalg.norm(b, axis=1)
        assert np.allclose(np.degrees(np.arcsin(b[:, 2] / rr)), lat, atol=1e-6)
        assert np.allclose(np.degrees(np.arctan2(b[:, 1], b[:, 0])), lon, atol=1e-6)

    step = 2                                        # 30 s grid -> one sample a minute
    pos = {str(s): np.rint(fixed(e.node_rel[s])[::step] * 10).astype(int).ravel().tolist()
           for s in SATS}
    sun = fixed(-e.body_abs["Earth"])
    sun /= np.linalg.norm(sun, axis=1, keepdims=True)
    sun_step = 20                                   # every 10 minutes
    sun_ints = np.rint(sun[::sun_step] * 10000).astype(int).ravel().tolist()

    gsl = []
    for g in STATIONS:
        for s in SATS:
            for c in sorted((c for c in run.plan.contacts if c.tx_node == g and c.rx_node == s),
                            key=lambda c: c.start_s):
                gsl.append([s, g, r(c.start_s), r(c.end_s), round(c.range_km)])
    gsl.sort(key=lambda x: x[2])
    aoi = sorted(([c.tx_node, c.rx_node - 201, r(c.start_s), r(c.end_s)]
                  for c in run.plan.contacts if sare.is_satellite(c.tx_node) and sare.is_aoi(c.rx_node)),
                 key=lambda x: x[2])
    aoi_merged = {str(s): [[r(a), r(b)] for a, b in P.aoi_windows(run, s)] for s in SATS}
    isl = [[c.tx_node, c.rx_node, r(c.start_s), r(c.end_s), round(c.range_km)]
           for c in run.plan.contacts
           if sare.is_satellite(c.tx_node) and sare.is_satellite(c.rx_node) and c.tx_node < c.rx_node]
    sunw = compute_sun_windows(run.scenario, e)
    sun_windows = {str(s): [[r(a), r(b)] for a, b in sunw.get(s, [])] for s in SATS}

    orbit = {
        "formation": code(formation, sep),
        "step_s": float(e.times[step] - e.times[0]),
        "n": len(e.times[::step]),
        "pos_unit_km": 0.1,
        "pos": pos,                                 # per satellite: x, y, z, x, y, z, ... (Earth-fixed)
        "sun_step_s": float(e.times[sun_step] - e.times[0]),
        "sun": sun_ints,                            # unit vector x 10000, Earth-fixed
        "gsl": gsl,                                 # [sat, station, start_s, end_s, mean range km]
        "aoi": aoi,                                 # [sat, target index, start_s, end_s]
        "aoi_merged": aoi_merged,
        "isl": isl,                                 # [sat a, sat b, start_s, end_s, mean range km]
        "sun_windows": sun_windows,
    }

    df = P.table(run)
    by = {k: v for k, v in df.groupby("class")}
    g_, a_, i_ = by["GSL"], by["AOI"], by["ISL"]
    nm = run.names
    stats = {
        "cpd_seconds": r(cpd_s, 2),
        "gsl_directed": int(len(g_)), "gsl_passes": int(len(gsl)),
        "gsl_mean_min": r(g_.duration_s.mean() / 60, 2), "gsl_max_min": r(g_.duration_s.max() / 60, 2),
        "aoi_contacts": int(len(a_)), "aoi_mean_min": r(a_.duration_s.mean() / 60, 2),
        "isl_directed": int(len(i_)),
        "isl_all_day": bool((i_.duration_s >= run.scenario.duration_s - 1).all()),
        "isl_range_km": {f"{nm[a]}-{nm[b]}": rng for a, b, _, _, rng in isl},
        "isl_one_hop_mean_km": r(np.mean([rng for a, b, _, _, rng in isl if b - a == 1]), 0),
        "per_satellite": {
            nm[s]: {
                "cett_passes": len(P.pair_windows(run, 101, s)),
                "tolhuin_passes": len(P.pair_windows(run, 102, s)),
                "aoi_windows": len(P.aoi_windows(run, s)),
                "aoi_minutes": r(sum(b - a for a, b in P.aoi_windows(run, s)) / 60, 1),
                "sunlit_fraction": r(sum(b - a for a, b in sunw.get(s, [])) / run.scenario.duration_s, 3),
            } for s in SATS},
        "elements": {nm[n.id]: {"raan_deg": n.elements.raan_deg if hasattr(n.elements, "raan_deg") else None}
                     for n in run.scenario.nodes if n.id in SATS},
    }
    return orbit, stats, run


def bake_scenario(stats: dict, run: P.Run) -> dict:
    sc = sare.scenario()
    els = {}
    for f, s in FORMATIONS:
        els[code(f, s)] = [{"name": n["name"], "raan_deg": n["elements"]["raan-deg"],
                            "mean_anomaly_deg": n["elements"]["mean-anomaly-deg"]}
                           for n in sare.satellites(f, s, sare.raan_for_ltan(sc["epoch"], 6.0))]
    for k in stats:
        stats[k].pop("elements", None)
    return {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "epoch": sc["epoch"],
        "epoch_unix": int(run.scenario.epoch_s),
        "duration_s": sc["duration-s"],
        "earth_radius_km": float(run.ephem.bodies["Earth"].radius_km),
        "altitude_km": sare.ALTITUDE_KM,
        "inclination_deg": sare.INCLINATION_DEG,
        "ltan_h": 6.0,
        "isl_max_range_km": sare.ISL_MAX_RANGE_KM,
        "sats": [{"id": s, "name": f"LEO{s - 1}"} for s in SATS],
        "stations": [{"id": gid, "name": name, "lat": lat, "lon": lon, "alt_km": alt,
                      "min_elevation_deg": sare.GS_MIN_ELEVATION_DEG}
                     for gid, name, lat, lon, alt in sare.GROUND_STATIONS],
        "aoi": {"polygon": [list(p) for p in sare.AOI_POLYGON],
                "targets": [list(p) for p in sare.aoi_targets()],
                "grid_deg": 2.0, "sar_min_elevation_deg": 70.0},
        "formations": [code(f, s) for f, s in FORMATIONS],
        "elements": els,
        "stats": stats,
    }


# ------------------------------------------------------------ D1.3 scheduler

def _ts(text: str) -> int:
    """Seconds since 1970 of an STK UTCG string (milliseconds dropped, as the scheduler does)."""
    t = datetime.strptime(text.split(".")[0], "%d %b %Y %H:%M:%S").replace(tzinfo=timezone.utc)
    return int(t.timestamp())


def run_scheduler_case(run: P.Run, name: str, start_fraction: float | None) -> dict:
    import pandas as pd
    import toml

    rd = S.prepare(run.path, SCHED_SAT, out=WORK / "scheduler" / name, hours=SCHED_HOURS,
                   offset_h=SCHED_OFFSET_H, run=run)
    cfg_path = rd / "runner" / "config" / "defaults.toml"
    cfg = toml.load(cfg_path)
    if start_fraction is not None:
        a = int(cfg["battery"]["capacity"] * cfg["battery"]["c"] * start_fraction)
        b = int(cfg["battery"]["capacity"] * (1 - cfg["battery"]["c"]) * start_fraction)
        cfg["battery"]["init_soc_a"], cfg["battery"]["init_soc_b"] = a, b
        cfg_path.write_text(toml.dumps(cfg), encoding="utf-8")
    t0 = time.time()
    res = S.run_scheduler(rd)
    wall = time.time() - t0
    if res.returncode != 0:
        raise RuntimeError(f"scheduler failed ({name}):\n{res.stderr[-2000:]}")
    out = rd / "data" / "output"
    result = (out / "result.txt").read_text()
    solution = set(int(x) for x in re.search(r"Solution Set:\s*\n\s*\{(.*?)\}", result).group(1).split(","))
    value = int(re.search(r"Result Value:\s*(\d+)", result).group(1))
    dp_time = float(re.search(r"Time:\s*([0-9.]+) s", result).group(1))

    epoch = int(run.scenario.epoch_s)
    att = {a["idx"]: a for a in cfg["attitudes"]}
    tasks, chosen = [], []
    for exp in cfg["experiments"]:
        d = pd.read_csv(out / exp["fname"])
        a = att[exp["attitude"]]
        for _, row in d.iterrows():
            stop = _ts(row["Stop Time (UTCG)"]) - epoch
            dur = int(row["Duration (sec)"])
            # The scheduler's export shifts the start of task type 0 by 8 minutes (a
            # GomX-4A leftover in runner/dp/table.py), so the start is stop - duration.
            start = stop - dur
            tid = len(tasks)
            tasks.append({"id": tid, "type": exp["name"], "start": start, "stop": stop,
                          "slew_start": start - max(a["slewing_to"], exp["warmup"]),
                          "slew_stop": stop + max(a["slewing_from"], exp["cooldown"]),
                          "weight": exp["cost_rate"] * dur})
            if int(row["Scheduled"]) == 1:
                chosen.append(tid)
    assert set(chosen) == solution, (chosen, solution)
    assert sum(tasks[i]["weight"] for i in chosen) == value

    soc = pd.read_csv(out / "battery_trace_soc.csv")
    trace = [[int(t) - epoch, int(a), int(b)] for t, a, b in soc.itertuples(index=False)]
    sched = json.loads((out / "schedule.json").read_text())
    sun = [[x["start"] - epoch, x["stop"] - epoch] for x in sched["schedule"][-1]["accesses"]]
    return {"cfg": cfg, "tasks": tasks, "chosen": sorted(chosen), "value": value, "trace": trace,
            "sun": sun, "dp_seconds": dp_time, "wall_seconds": r(wall, 2)}


def bake_schedule(run: P.Run) -> dict:
    nominal = run_scheduler_case(run, "nominal", None)
    low = run_scheduler_case(run, "low", LOW_START)
    cfg = nominal["cfg"]
    assert nominal["tasks"] == low["tasks"] and nominal["sun"] == low["sun"]
    bat = cfg["battery"]
    max_a, max_b = int(bat["capacity"] * bat["c"]), int(bat["capacity"] * (1 - bat["c"]))
    tasks = nominal["tasks"]

    def case(c: dict, label: str, note: str) -> dict:
        a = [x[1] for x in c["trace"]]
        kinds = {}
        for i in c["chosen"]:
            kinds[tasks[i]["type"]] = kinds.get(tasks[i]["type"], 0) + 1
        return {"label": label, "note": note,
                "init_a": c["cfg"]["battery"]["init_soc_a"], "init_b": c["cfg"]["battery"]["init_soc_b"],
                "chosen": c["chosen"], "value": c["value"], "chosen_by_type": kinds,
                "trace": c["trace"],                 # [t_s, available charge mJ, bound charge mJ]
                "min_a_wh": r(min(a) / 3.6e6, 2), "max_a_wh": r(max(a) / 3.6e6, 2),
                "start_a_wh": r(a[0] / 3.6e6, 2), "end_a_wh": r(a[-1] / 3.6e6, 2),
                "dp_seconds": c["dp_seconds"]}

    offered = {}
    for t in tasks:
        offered[t["type"]] = offered.get(t["type"], 0) + 1
    exps = {e["name"]: e for e in cfg["experiments"]}
    return {
        "formation": "ST2", "satellite": run.names[SCHED_SAT],
        "start_s": SCHED_OFFSET_H * 3600, "end_s": (SCHED_OFFSET_H + SCHED_HOURS) * 3600,
        "types": [{"name": n, "power_mw": e["power_demand"], "attitude": e["attitude"],
                   "cost_rate": e["cost_rate"]} for n, e in exps.items()],
        "attitudes": {str(a["idx"]): {"name": a["name"], "solar_mw": a["solar_charge"],
                                      "slew_to_s": a["slewing_to"], "slew_from_s": a["slewing_from"]}
                      for a in cfg["attitudes"]},
        "slewless": cfg["schedule"]["slewless"],
        "power": {"background_mw": cfg["power"]["power_background"], "slewing_mw": cfg["power"]["power_slewing"]},
        "battery": {"kibam": bat["use_kibam"], "capacity_mj": bat["capacity"], "c": bat["c"], "p": bat["p"],
                    "max_a": max_a, "max_b": max_b,
                    "min_a": int(max_a * bat["safe_mode"]), "min_b": int(max_b * bat["safe_mode"]),
                    "end_a": int(max_a * bat["rem_soc"]), "end_b": int(max_b * bat["rem_soc"]),
                    "safe_mode": bat["safe_mode"], "rem_soc": bat["rem_soc"], "max_load_mw": bat["max_load"]},
        "sun": nominal["sun"],
        "tasks": tasks,
        "offered": offered,
        "cases": {
            "nominal": case(nominal, "D1.3 start (80 %)",
                            "Starting charge of the D1.3 reference configuration."),
            "low": case(low, f"Low battery ({round(LOW_START * 100)} %)",
                        "Starting charge chosen for the game, so that the battery limits the plan."),
        },
    }


# ------------------------------------------------------------------- routing

def read_ion(path: Path) -> list[tuple[int, int, int, int, float]]:
    rows = []
    for ln in path.read_text().splitlines():
        if ln.startswith("a contact"):
            f = ln.split()
            rows.append((int(f[2]), int(f[3]), int(f[4]), int(f[5]), float(f[7])))
    return rows


def slots_of(contacts: list) -> list[int]:
    return sorted({t for c in contacts for t in (c[0], c[1])})


def optimum(contacts: list, n_nodes: int, src: int, dst: int) -> tuple[float, list[int]]:
    """Exact maximum delivery probability of one unacknowledged copy, by dynamic programming.

    Time is cut at every contact boundary (the slots of cp2modest). In a slot the
    holder either keeps the bundle or sends it over a contact of that slot; a failed
    transmission loses it; a received bundle can move on from the next slot.
    Returns the probability and the contact indices of one best route.
    """
    cuts = slots_of(contacts)
    val = [[0.0] * (n_nodes + 1) for _ in range(len(cuts))]
    act: list[list[int | None]] = [[None] * (n_nodes + 1) for _ in range(len(cuts))]
    val[-1][dst] = 1.0
    for k in range(len(cuts) - 2, -1, -1):
        t0, t1 = cuts[k], cuts[k + 1]
        for n in range(1, n_nodes + 1):
            if n == dst:
                val[k][n] = 1.0
                continue
            best, how = val[k + 1][n], None
            for i, (s, e, a, b, p) in enumerate(contacts):
                if a == n and s <= t0 and e >= t1 and p * val[k + 1][b] > best + 1e-12:
                    best, how = p * val[k + 1][b], i
            val[k][n], act[k][n] = best, how
    route, n, k = [], src, 0
    while k < len(cuts) - 1 and n != dst:
        i = act[k][n]
        if i is not None:
            route.append(i)
            n = contacts[i][3]
        k += 1
    return val[0][src], route


_CI = re.compile(r"[Cc]onfidence interval:\s*\[([0-9.eE+-]+),\s*([0-9.eE+-]+)\]")


def _estimate(res: dict) -> dict:
    """Estimate and 95 % interval of an LSS or QL run (the interval is read from the log)."""
    ci = res.get("ci") or (lambda m: (float(m.group(1)), float(m.group(2))) if m else None)(
        _CI.search(res.get("log", "")))
    if res.get("p") is None:
        raise RuntimeError("no Modest result:\n" + res.get("log", "")[-1500:])
    return {"p": round(res["p"], 4), "ci": [round(ci[0], 4), round(ci[1], 4)] if ci else None}


def bake_routing(runs: dict[str, P.Run], derived: dict[str, float]) -> dict:
    """Routing cases. ``derived`` are the fault-tree contact probabilities; the adapter
    rounds them to two decimals (the D3.3 converter encodes only those exactly)."""
    prob = {k: round(v, 2) for k, v in derived.items()}
    per = {}
    game = None
    for f, s in FORMATIONS:
        c = code(f, s)
        run = runs[c]
        case = M.build(run, WORK / "routing" / c, src=ROUTE_SRC, dst=ROUTE_DST,
                       offset_h=ROUTE_OFFSET_H, hours=ROUTE_HOURS, prob=derived)
        directed = read_ion(case.ion_path)
        assert len(directed) == case.contacts
        assert {p for *_, p in directed} <= set(prob.values()), "the adapter no longer rounds as expected"
        inv = {v: k for k, v in case.node_map.items()}
        names = {m: run.names[cid] for m, cid in inv.items()}
        src = next(m for m, n in names.items() if n == ROUTE_SRC)
        dst = next(m for m, n in names.items() if n == ROUTE_DST)
        opt_p, route = optimum(directed, len(names), src, dst)
        exact = M.exact(case)
        assert abs(exact - opt_p) < 1e-9, (exact, opt_p)   # Modest mcsta against this file's DP
        lss = _estimate(M.lss(case, runs=LSS_RUNS, schedulers=LSS_RUNS))
        ql = _estimate(M.ql(case, episodes=QL_EPISODES))
        per[c] = {
            "contacts_directed": case.contacts,
            "exact": round(exact, 6),
            "optimum_route": [[names[directed[i][2]], names[directed[i][3]], directed[i][0], directed[i][1]]
                              for i in route],
            "direct_pass": any(a == src and b == dst for _, _, a, b, _ in directed),
            "lss": lss, "ql": ql,
        }
        print(f"    {c}: exact {exact:.4f}; LSS {lss['p']} {lss['ci']}, QL {ql['p']} {ql['ci']}")
        if c == "ST2":
            und = sorted({(s_, e_, min(a, b), max(a, b)) for s_, e_, a, b, _ in directed})
            game = {"nodes": [names[i] for i in sorted(names)],
                    "contacts": [[s_, e_, a - 1, b - 1, "GSL" if max(a, b) >= 4 else "ISL"]
                                 for s_, e_, a, b in und],        # window seconds, node indices
                    "src_index": src - 1, "dst_index": dst - 1}
    return {
        "formation": "ST2", "src": ROUTE_SRC, "dst": ROUTE_DST,
        "window_s": [ROUTE_OFFSET_H * 3600, (ROUTE_OFFSET_H + ROUTE_HOURS) * 3600],
        "prob": prob, "prob_derived": derived,
        "relay": round(prob["ISL"] * prob["GSL"], 6),
        "lss_settings": {"runs": LSS_RUNS, "schedulers": LSS_RUNS, "seed": 1},
        "ql_settings": {"episodes": QL_EPISODES, "rate": 0.3, "epsilon": 0.3, "seed": 1},
        **game,
        "formations": per,
    }


# ---------------------------------------------------------------- fault tree

def bake_fault_tree() -> dict:
    tree = F.load(F.COMPASS)
    mcs = F.minimal_cut_sets(tree)
    table = F.structure_function(tree)
    q = F.unavailability()
    params = F.reliability()
    idx = {c: i for i, c in enumerate(F.COMPONENTS)}
    gates = []
    for g in tree.children[tree.root]:
        assert tree.kind[g] == "and_gate"
        gates.append(sorted(idx[F.component(tree.label[c])] for c in tree.children[g]))
    assert tree.kind[tree.root] == "or_gate"
    bits = "".join("1" if x else "0" for x in table)
    by_size: dict[int, int] = {}
    for m in mcs:
        by_size[len(m)] = by_size.get(len(m), 0) + 1
    birn = F.birnbaum(table, q)
    return {
        "source": "COMPASS_FT.json (D4.5 #5, RWTH)",
        "top_event": tree.label[tree.root],
        "components": list(F.COMPONENTS),
        "gates": len(tree.gates), "basic_events": len(tree.basic_events), "depth": tree.depth(),
        "and_gates": gates,                         # the tree: OR over these AND gates (component indices)
        "cut_sets": sorted((sorted(idx[c] for c in m) for m in mcs), key=lambda m: (len(m), m)),
        "cut_sets_by_size": {str(k): v for k, v in sorted(by_size.items())},
        "failing_states": sum(table),
        "structure_hex": f"{int(bits[::-1], 2):x}",  # bit i = top event for component mask i
        "unavailability_class": params["unavailability"],
        "unavailability": [q[c] for c in F.COMPONENTS],
        "illustrative": True,
        "top_probability": round(F.top_probability(table, q), 8),
        "birnbaum": [round(birn[c], 8) for c in F.COMPONENTS],
        "contact_probabilities": F.contact_probabilities(),
    }


# --------------------------------------------------------------- attack tree

def minimal_attacks(g: A.Galileo) -> list[frozenset[str]]:
    """Minimal sets of basic steps that reach the top of an AND/OR tree with shared subtrees."""
    memo: dict[str, list[frozenset[str]]] = {}

    def minimise(sets):
        out: list[frozenset[str]] = []
        for s in sorted(set(sets), key=len):
            if not any(m <= s for m in out):
                out.append(s)
        return out

    def go(n: str):
        if n in memo:
            return memo[n]
        if n not in g.gates:
            memo[n] = [frozenset([n])]
        else:
            kind, kids = g.gates[n]
            parts = [go(k) for k in kids]
            if kind == "OR":
                memo[n] = minimise(s for p in parts for s in p)
            else:
                memo[n] = minimise(frozenset().union(*combo) for combo in itertools.product(*parts))
        return memo[n]

    return go(g.root)


def bake_attack_tree() -> dict:
    gal = REPO / "models" / "d45" / "10-cubesat-attack-tree" / "CubeSAT.galileo"
    g = A.parse_galileo(gal)
    attacks = minimal_attacks(g)

    def best(prob: dict[str, float]) -> float:
        return max(math.prod(prob[x] for x in a) for a in attacks)

    def lib(prob: dict[str, float], metric: str = "prob") -> float:
        return float(A.to_attack_tree(g, prob=prob, cost=1.0).compute_metric(metric))

    base = {x: AT_P for x in g.leaves}
    base_p = lib(base)
    assert abs(best(base) - base_p) < 1e-12
    min_cost = lib(base, "cost")
    assert min_cost == min(len(a) for a in attacks)
    single = {}
    for leaf in g.leaves:
        p = lib({**base, leaf: AT_HARDENED})
        assert abs(p - best({**base, leaf: AT_HARDENED})) < 1e-12
        single[leaf] = p
    budgets = {}
    for k in (1, 2, 3):
        scored = [(best({**base, **{x: AT_HARDENED for x in combo}}), combo)
                  for combo in itertools.combinations(g.leaves, k)]
        lo = min(s for s, _ in scored)
        winners = [list(c) for s, c in scored if abs(s - lo) < 1e-15]
        assert abs(lib({**base, **{x: AT_HARDENED for x in winners[0]}}) - lo) < 1e-15
        budgets[str(k)] = {"best": lo, "reduction": 1 - lo / base_p, "optimal_sets": len(winners),
                           "of": len(scored), "example": winners[0]}
    in_all = sorted(set.intersection(*(set(a) for a in attacks)), key=g.leaves.index)
    shared = [n for n in g.gates if sum(n in kids for _, kids in g.gates.values()) > 1]
    return {
        "source": "CubeSAT.galileo (D4.5 #10), metrics by the D4.5 #11 library",
        "root": g.root,
        "gates": {n: [t, kids] for n, (t, kids) in g.gates.items()},
        "leaves": g.leaves,
        "shared_subtrees": shared,
        "attacks": [sorted(a, key=g.leaves.index) for a in sorted(attacks, key=lambda a: (len(a), sorted(a)))],
        "steps_in_every_attack": in_all,
        "p": AT_P, "hardened_p": AT_HARDENED, "illustrative": True,
        "base_probability": base_p, "min_cost": min_cost,
        "by_p": {str(p): lib({x: p for x in g.leaves}) for p in (0.1, 0.3, 0.5, 0.9)},
        "single_hardening": single,
        "budgets": budgets,
    }


# -------------------------------------------------------------------- extras

def bake_extras() -> dict:
    out: dict = {}
    try:
        from demonstrator import lora as L

        run = P.compute(L.scenario_path(WORK / "scenario", formation="ST", sep_deg=2))
        cov = L.coverage_series(run, step_s=15)
        area = L.roi_area_m2()
        access = cov[:, 1:].sum(axis=1) > 0
        m = L.model()
        rows = []
        with np.errstate(divide="ignore", invalid="ignore"):
            for n in (100, 1000, 10000, 30000):
                dens = n / area
                _, s_pa = m.get_tput(cov, 1.0, 1, dens, 0.4, 600.0, area)
                s_ca = np.nan_to_num(np.asarray(m.get_tput_wca(cov, 1.0, 1, dens, 0.4, 600.0, area)))
                rows.append({"devices": n, "aloha": round(float(s_pa[access].mean()), 3),
                             "coverage_aware": round(float(s_ca[access].mean()), 3)})
        out["lora"] = {"area_km2": round(area / 1e6), "covered_fraction": round(float(access.mean()), 4),
                       "throughput": rows,
                       "settings": "time on air 0.4 s, duty cycle 1 %, one channel, one frame per 10 min"}
    except Exception as exc:  # optional: the page hides the card
        print("    LoRa summary skipped:", exc)
    try:
        import stormpy

        prog = stormpy.parse_prism_program(str(REPO / "models" / "d45" / "01-counter" / "counter.pm"))

        def flip(kbits: int, p: float) -> float:
            props = stormpy.parse_properties("Pmax=? [ F<=10 !taken ]", prog)
            pr, props = stormpy.instantiate_constants(
                prog, f"kbits={kbits},m=0.5,p={p},Itaken=true,Istate=0", props)
            model = stormpy.build_model(pr, props)
            res = stormpy.model_checking(model, props[0])
            s0 = model.initial_states[0]
            v = next(getattr(res, n)(s0) for n in ("at", "get_value") if hasattr(res, n))
            return round(float(v), 3)

        out["counter"] = {"K": 10, "m": 0.5,
                          "flip": [{"kbits": k, "p0": flip(k, 0.0), "p05": flip(k, 0.5)} for k in (2, 3, 4)]}
    except Exception as exc:
        print("    counter summary skipped:", exc)
    return out


# ---------------------------------------------------------------------- main

def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--no-extras", action="store_true", help="skip the LoRa and counter summaries")
    a = ap.parse_args()
    t0 = time.time()
    total = 0
    print("CPD: scenario, contacts, positions")
    stats, runs = {}, {}
    for f, s in FORMATIONS:
        orbit, st, run = bake_formation(f, s)
        stats[code(f, s)], runs[code(f, s)] = st, run
        total += dump(f"orbit-{code(f, s).lower()}.json", orbit)
    total += dump("scenario.json", bake_scenario(stats, runs["ST2"]))
    print("Fault tree (COMPASS)")
    ft = bake_fault_tree()
    total += dump("faulttree.json", ft)
    print("D1.3 scheduler")
    total += dump("schedule.json", bake_schedule(runs["ST2"]))
    print("Routing: plan, optimum, Modest mcsta, LSS, QL")
    total += dump("routing.json", bake_routing(runs, ft["contact_probabilities"]))
    print("Attack tree")
    total += dump("attacktree.json", bake_attack_tree())
    if not a.no_extras:
        print("Extras: LoRa, counter")
        total += dump("extras.json", bake_extras())
    print(f"done: {total / 1024:.0f} KB in {DATA}, {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
