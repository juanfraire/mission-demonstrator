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
# # 00 · The SARE scenario in Contact Plan Designer (D4.5 #6)
#
# The demonstrator's shared mission model is the SARE maritime-surveillance swarm of
# Fraire et al., *Computer Networks* 255 (2024) 110874, built with INVAP and CONAE:
# three X-band SAR satellites on a 550 km sun-synchronous orbit, the CETT (Córdoba)
# and Tolhuin ground stations, and Argentina's fishing area as the area of interest.
#
# Contact Plan Designer (CPD) turns that scenario into the time-varying topology every
# other notebook consumes: ground passes, inter-satellite links, SAR access windows and
# sunlight. The same scenario is preloaded in the CPD web app of this container.

# %%
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
while not (ROOT / "demonstrator").exists() and ROOT != ROOT.parent:
    ROOT = ROOT.parent
sys.path.insert(0, str(ROOT))

import matplotlib.pyplot as plt
import pandas as pd

from demonstrator import plan as P
from demonstrator import sare

# %% [markdown]
# ## Parameters
#
# Formation codes follow the paper (Table 3): `AT` along-track, `CT` cross-track,
# `ST` stair, with a separation of 2, 4, 6 or 8 degrees. The paper studies ST2, ST8
# and CT8 in depth.

# %%
FORMATION = "ST"
SEP_DEG = 2
DURATION_H = 24

scenario_path = sare.write(ROOT / "out" / "scenario" / f"sare-{FORMATION.lower()}{SEP_DEG}.yaml",
                           formation=FORMATION, sep_deg=SEP_DEG, duration_s=DURATION_H * 3600)
print(scenario_path.read_text()[:1200])

# %% [markdown]
# ## Contacts
#
# CPD computes the geometric contacts (range, elevation and Earth occlusion). Links
# come in three classes: `GSL` (satellite and ground station), `ISL` (between
# satellites) and `AOI` (a satellite sees a target point of the area of interest
# within the SAR field of regard).

# %%
run = P.compute(scenario_path)
P.summary(run)

# %%
rows = []
for sat in (1, 2, 3):
    aoi = P.aoi_windows(run, sat)
    rows.append({
        "satellite": run.names[sat],
        "CETT passes": len(P.pair_windows(run, 101, sat)),
        "Tolhuin passes": len(P.pair_windows(run, 102, sat)),
        "AOI windows": len(aoi),
        "AOI minutes": round(sum(e - s for s, e in aoi) / 60, 1),
    })
pd.DataFrame(rows).set_index("satellite")

# %% [markdown]
# ## Timeline

# %%
df = P.table(run)
colors = {"GSL": "tab:blue", "ISL": "tab:gray", "AOI": "tab:orange"}
fig, ax = plt.subplots(figsize=(11, 3.5))
lanes = {}
for sat in (1, 2, 3):
    name = run.names[sat]
    for cls in ("ISL", "GSL", "AOI"):
        lanes[(name, cls)] = len(lanes)
for cls in ("ISL", "GSL", "AOI"):
    sub = df[(df["class"] == cls) & (df.tx <= 3)]
    for _, r in sub.iterrows():
        y = lanes[(r.tx_name, cls)]
        ax.barh(y, (r.end_s - r.start_s) / 3600, left=r.start_s / 3600, height=0.7,
                color=colors[cls], alpha=0.8 if cls != "ISL" else 0.25)
ax.set_yticks(range(len(lanes)), [f"{n} {c}" for n, c in lanes])
ax.set_xlabel("hours since epoch")
ax.set_xlim(0, DURATION_H)
ax.set_title(f"SARE {FORMATION}{SEP_DEG}: contacts per satellite")
plt.tight_layout()

# %% [markdown]
# ## ISL ranges
#
# The paper reports ISL ranges up to about 1250 km for ST8 and 1000 km for CT8
# (its Fig. 12). CPD reports the mean range of each window.

# %%
isl = df[df["class"] == "ISL"]
isl.groupby(["tx_name", "rx_name"])["range_km"].mean().round(0).unstack()

# %% [markdown]
# ## Exports for the other notebooks and tools
#
# The network plan (satellites and ground stations) goes out as an ION contact plan,
# the access windows as STK-style CSVs, and the sunlight windows in the STK UTCG
# layout the D1.3 scheduler reads.

# %%
from cpd.io import write_ion, write_stk_access
from cpd.io.sunlight import write_sun_exposure

exp = ROOT / "out" / "exports" / run.scenario.name
exp.mkdir(parents=True, exist_ok=True)
write_ion(P.network_plan(run), exp / f"{run.scenario.name}.ionrc")
write_stk_access(P.network_plan(run), exp / "stk", names=run.names)
write_sun_exposure(run.scenario, exp / "sun", ephem=run.ephem)
sorted(p.relative_to(exp).as_posix() for p in exp.rglob("*") if p.is_file())[:12]
