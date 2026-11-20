# ---
# jupyter:
#   jupytext:
#     formats: py:percent
#     text_representation:
#       extension: .py
#       format_name: percent
#   kernelspec:
#     display_name: Python 3
#     language: python
#     name: python3
# ---

# %% [markdown]
# # 03 · Energy-aware scheduling of a SARE satellite (D4.5 #3, D1.3)
#
# The D1.3 resource-aware scheduler plans which tasks a satellite performs so that the
# mission value is maximal and the battery stays safe (kinetic battery model). In D1.3
# it ran on precomputed STK tables for GomX-4A. Here its inputs come from CPD for the
# SARE scenario: the ground passes at CETT and Tolhuin, the SAR area-of-interest
# windows, ISL sessions and the sunlight windows.
#
# The spacecraft power and battery model stays the D1.3 one (the GomX-4A reference
# instance, also the P part of the transponder model, D4.5 #2): SARE's own power
# budget is not public. The point is the integration, CPD windows driving the
# scheduler unchanged.

# %%
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
while not (ROOT / "demonstrator").exists() and ROOT != ROOT.parent:
    ROOT = ROOT.parent
sys.path.insert(0, str(ROOT))

import json

import matplotlib.pyplot as plt
import pandas as pd

from demonstrator import plan as P
from demonstrator import sare
from demonstrator import to_scheduler as S

# %%
FORMATION, SEP_DEG = "ST", 2
SATELLITE = 1          # 1 = LEO0, 2 = LEO1, 3 = LEO2
HORIZON_H = 12
OFFSET_H = 6           # start of the scheduling horizon after the scenario epoch

scenario_path = sare.write(ROOT / "out" / "scenario" / f"sare-{FORMATION.lower()}{SEP_DEG}.yaml",
                           formation=FORMATION, sep_deg=SEP_DEG)
run = P.compute(scenario_path)
rd = S.prepare(scenario_path, SATELLITE, hours=HORIZON_H, offset_h=OFFSET_H, run=run)
print("run directory:", rd)
print((rd / "runner" / "config" / "defaults.toml").read_text()[:900])

# %% [markdown]
# ## Run the D1.3 scheduler

# %%
res = S.run_scheduler(rd)
print(res.returncode)
print("\n".join(line for line in res.stderr.splitlines() if "Result" in line or "time" in line.lower())[-800:])

# %% [markdown]
# ## Scheduled tasks

# %%
out = rd / "data" / "output"
rows = []
for f in sorted(out.glob("*Access.csv")):
    d = pd.read_csv(f)
    task = f.stem
    for _, r in d.iterrows():
        rows.append({"task": task, "start": r["Start Time (UTCG)"], "stop": r["Stop Time (UTCG)"],
                     "duration_s": r["Duration (sec)"], "scheduled": bool(r["Scheduled"])})
tasks = pd.DataFrame(rows)
tasks["start"] = pd.to_datetime(tasks["start"], format="%d %b %Y %H:%M:%S.%f", utc=True)
tasks["stop"] = pd.to_datetime(tasks["stop"], format="%d %b %Y %H:%M:%S.%f", utc=True)
tasks.groupby("task")["scheduled"].agg(["count", "sum"]).rename(columns={"count": "offered", "sum": "scheduled"})

# %% [markdown]
# ## Battery state of charge

# %%
soc = pd.read_csv(out / "battery_trace_soc.csv")
soc["time"] = pd.to_datetime(soc["timestamp"], unit="s", utc=True)
cfg = json.loads((out / "schedule.json").read_text())

fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(11, 5), sharex=True,
                               gridspec_kw={"height_ratios": [1.2, 1]})
lanes = {t: i for i, t in enumerate(sorted(tasks.task.unique()))}
for _, r in tasks.iterrows():
    ax1.barh(lanes[r.task], (r.stop - r.start).total_seconds() / 3600,
             left=(r.start - soc.time.iloc[0]).total_seconds() / 3600,
             color="tab:green" if r.scheduled else "lightgray", height=0.7)
ax1.set_yticks(list(lanes.values()), [t.replace("-Access", "") for t in lanes])
ax1.set_title("offered (gray) and scheduled (green) task windows")
hours = (soc.time - soc.time.iloc[0]).dt.total_seconds() / 3600
ax2.plot(hours, soc.soc / 3.6e6, label="available charge")
ax2.plot(hours, soc.soc_b / 3.6e6, label="bound charge", alpha=0.6)
ax2.set_ylabel("Wh")
ax2.set_xlabel(f"hours since horizon start (+{OFFSET_H} h after epoch)")
ax2.legend()
plt.tight_layout()
