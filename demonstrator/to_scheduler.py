"""CPD -> D1.3 resource-aware scheduler (D4.5 #3).

The scheduler consumes STK-style access reports (one CSV per task) plus a sun
exposure CSV, and reads its configuration from ``runner/config/defaults.toml``
inside its own package. This adapter:

1. writes the access CSVs for one SARE satellite from the CPD contact plan
   (both ground-station passes, the SAR area-of-interest windows and the ISL),
   and the satellite's sun CSV from CPD's sunlight export, which already uses
   the scheduler's UTCG format;
2. writes a config that keeps the D1.3 spacecraft power and battery model
   (the GomX-4A reference instance, also the P part of the transponder model,
   D4.5 #2) and replaces the GomX-4A tasks with the SARE ones;
3. copies the scheduler into a run directory, installs the config there and
   runs it unchanged.

SARE's own power budget is not public, so the power numbers are the D1.3 ones:
the run shows the integration (CPD windows driving the energy-aware schedule),
not a SARE power analysis.
"""
from __future__ import annotations

import shutil
import subprocess
import sys
from datetime import timedelta
from pathlib import Path

import toml
from cpd.io.sunlight import write_sun_exposure

from . import plan as P

REPO = Path(__file__).resolve().parents[1]
SCHEDULER_SRC = REPO / "models" / "d45" / "03-scheduler" / "mission-resource-aware-scheduling"

ACCESS_HEADER = "Access,Start Time (UTCG),Stop Time (UTCG),Duration (sec)"
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun",
           "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def utcg(t) -> str:
    """STK UTCG time, e.g. ``10 May 2021 06:46:33.000``."""
    return (f"{t.day:02d} {_MONTHS[t.month - 1]} {t.year:04d} "
            f"{t.hour:02d}:{t.minute:02d}:{t.second:02d}.{t.microsecond // 1000:03d}")


def utcg_s(t) -> str:
    """Scheduler config time (no milliseconds), e.g. ``10 May 2021 00:57:38``."""
    return utcg(t)[:-4]


def _write_access(path: Path, run: P.Run, windows: list[tuple[float, float]]) -> Path:
    rows = [ACCESS_HEADER]
    for i, (s, e) in enumerate(windows, 1):
        a = run.t0 + timedelta(seconds=s)
        b = run.t0 + timedelta(seconds=e)
        rows.append(f"{i},{utcg(a)},{utcg(b)},{e - s:.3f}")
    path.write_text("\n".join(rows) + "\n", encoding="utf-8")
    return path


def sessions(windows: list[tuple[float, float]], length_s: float = 600.0,
             period_s: float = 1800.0) -> list[tuple[float, float]]:
    """Cut long windows into ISL sessions of ``length_s`` every ``period_s``.

    In a close formation the ISL is available all day. The scheduler only keeps
    task windows that fit entirely inside its horizon, so a day-long window would
    never be scheduled; sessions turn the availability into schedulable tasks.
    """
    out = []
    for s, e in windows:
        t = s
        while t + length_s <= e:
            out.append((t, t + length_s))
            t += period_s
    return out


def write_tables(run: P.Run, sat_id: int, out_dir: Path) -> dict[str, str]:
    """Write the scheduler input tables for one satellite. Returns task -> file name."""
    out_dir.mkdir(parents=True, exist_ok=True)
    nm = run.names
    sat = nm[sat_id]
    files: dict[str, str] = {}
    for gs_id in (101, 102):
        fn = f"Facility-{nm[gs_id]}-To-Satellite-{sat}-GSL-Access.csv"
        _write_access(out_dir / fn, run, P.pair_windows(run, gs_id, sat_id))
        files[f"GSL_{nm[gs_id]}"] = fn
    fn = f"Satellite-{sat}-Payload-SAR-Access.csv"
    _write_access(out_dir / fn, run, P.aoi_windows(run, sat_id))
    files["SAR"] = fn
    peer = 2 if sat_id != 2 else 1
    fn = f"Satellite-{sat}-To-Satellite-{nm[peer]}-ISL-Access.csv"
    _write_access(out_dir / fn, run, sessions(P.pair_windows(run, sat_id, peer)))
    files["ISL"] = fn
    # Sun windows: CPD writes <node>-Sun.csv for every node; keep this satellite's.
    tmp = out_dir / "_sun"
    write_sun_exposure(run.scenario, tmp, ephem=run.ephem)
    shutil.move(str(tmp / f"{sat}-Sun.csv"), out_dir / f"{sat}-Sun.csv")
    shutil.rmtree(tmp)
    files["Sun"] = f"{sat}-Sun.csv"
    return files


def config(run: P.Run, files: dict[str, str], tables: Path, output: Path, logs: Path,
           hours: float = 12.0, offset_h: float = 0.0) -> dict:
    """Scheduler config: D1.3 spacecraft model, SARE tasks."""
    base = toml.load(SCHEDULER_SRC / "runner" / "config" / "defaults.toml")
    start = run.t0 + timedelta(hours=offset_h)
    end = start + timedelta(hours=hours)
    gsl = [k for k in files if k.startswith("GSL_")]
    # Task power and cost: the D1.3 values for the matching GomX-4A task
    # (HSL downlink for the GSL passes, the payload for SAR, the ISL for the ISL).
    experiments = []
    for k in gsl:
        experiments.append({"name": k, "fname": files[k], "attitude": 2, "warmup": 0,
                            "cooldown": 0, "power_demand": 6446, "cost_rate": 100000000})
    experiments.append({"name": "SAR", "fname": files["SAR"], "attitude": 3, "warmup": 0,
                        "cooldown": 0, "power_demand": 403, "cost_rate": 10})
    experiments.append({"name": "ISL", "fname": files["ISL"], "attitude": 4, "warmup": 0,
                        "cooldown": 0, "power_demand": 6430, "cost_rate": 2})
    for i, e in enumerate(experiments):
        e["idx"] = i
    isl_idx = [e["idx"] for e in experiments if e["name"] == "ISL"]
    base["schedule"] = {"start": utcg_s(start), "end": utcg_s(end),
                        "weightless": [], "slewless": isl_idx}
    base["paths"] = {"tables": str(tables), "output": str(output), "logs": str(logs)}
    base["experiments"] = experiments
    base["sun"] = {"name": "Sun", "fname": files["Sun"]}
    return base


def prepare(scenario_path: str | Path, sat_id: int = 1, out: str | Path | None = None,
            hours: float = 12.0, offset_h: float = 6.0, run: P.Run | None = None) -> Path:
    """Build a self-contained scheduler run directory. Returns its path."""
    run = run or P.compute(scenario_path)
    name = f"{run.scenario.name}-{run.names[sat_id]}"
    rd = Path(out) if out else REPO / "out" / "scheduler" / name
    if rd.exists():
        shutil.rmtree(rd)
    shutil.copytree(SCHEDULER_SRC, rd, ignore=shutil.ignore_patterns("data"))
    tables = rd / "data" / "input"
    output = rd / "data" / "output"
    logs = rd / "data" / "logs"
    for d in (output, logs):
        d.mkdir(parents=True, exist_ok=True)
    files = write_tables(run, sat_id, tables)
    cfg = config(run, files, tables, output, logs, hours=hours, offset_h=offset_h)
    (rd / "runner" / "config" / "defaults.toml").write_text(toml.dumps(cfg), encoding="utf-8")
    return rd


def run_scheduler(rd: Path, python: str = sys.executable, timeout: int = 3600) -> subprocess.CompletedProcess:
    """Run the unchanged D1.3 scheduler in a prepared run directory."""
    return subprocess.run([python, "main.py"], cwd=rd, capture_output=True, text=True,
                          timeout=timeout)


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="Run the D1.3 scheduler on a CPD scenario.")
    ap.add_argument("scenario")
    ap.add_argument("--sat", type=int, default=1)
    ap.add_argument("--hours", type=float, default=12.0)
    ap.add_argument("--offset-h", type=float, default=6.0)
    ap.add_argument("--no-run", action="store_true")
    a = ap.parse_args()
    rd = prepare(a.scenario, a.sat, hours=a.hours, offset_h=a.offset_h)
    print(rd)
    if not a.no_run:
        r = run_scheduler(rd)
        print(r.stdout[-2000:], r.stderr[-2000:])
        sys.exit(r.returncode)
