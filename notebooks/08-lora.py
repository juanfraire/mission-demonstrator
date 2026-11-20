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
# # 08 · The SARE swarm as LoRaWAN gateways for maritime IoT (D4.5 #8)
#
# A what-if on the same constellation: could the SARE satellites also collect LoRa
# uplinks from buoys and vessels in the fishing area (direct-to-satellite IoT)? The
# multi-gateway throughput model of Henn et al. (HAL hal-04749023) answers it from the
# coverage time series of the region; CPD provides that series for SARE.
#
# Settings: visibility threshold 20 deg (the simulator's default), time on air 0.4 s,
# 1 % duty cycle, one channel, one frame every 10 minutes per device. These are
# typical values for illustration; the simulator's own experiment parameters are not
# shipped with the library entry.
#
# Assumption to confirm: coverage column s is read as the share of the region covered
# by exactly s satellites.

# %%
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
while not (ROOT / "demonstrator").exists() and ROOT != ROOT.parent:
    ROOT = ROOT.parent
sys.path.insert(0, str(ROOT))

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from demonstrator import lora as L
from demonstrator import plan as P

TOA_S, DC_PCT, N_CH, IAT_S = 0.4, 1.0, 1, 600.0

path = L.scenario_path(ROOT / "out" / "scenario", formation="ST", sep_deg=2)
run = P.compute(path)
cov = L.coverage_series(run, step_s=15)
area = L.roi_area_m2()
access = cov[:, 1:].sum(axis=1) > 0
print(f"region {area / 1e6:,.0f} km², covered {100 * access.mean():.1f} % of the day")
pd.Series(cov[access, 1:].mean(axis=0), index=["1 sat %", "2 sats %", "3 sats %"]).round(2)

# %% [markdown]
# ## Throughput: pure ALOHA against coverage-aware back-off

# %%
m = L.model()
rows = []
with np.errstate(divide="ignore", invalid="ignore"):
    for n in (100, 300, 1000, 3000, 10000, 30000):
        dens = n / area
        _, s_pa = m.get_tput(cov, DC_PCT, N_CH, dens, TOA_S, IAT_S, area)
        s_ca = np.nan_to_num(np.asarray(m.get_tput_wca(cov, DC_PCT, N_CH, dens, TOA_S, IAT_S, area)))
        rows.append({"devices": n, "S pure ALOHA": s_pa[access].mean(), "S coverage-aware": s_ca[access].mean()})
tp = pd.DataFrame(rows).set_index("devices")
tp.round(4)

# %%
ax = tp.plot(marker="o", logx=True, figsize=(6, 3.5))
ax.set_ylabel("normalised throughput S (in coverage)")
ax.set_title("SARE as DtS-IoT gateways over the fishing area")
plt.tight_layout()

# %% [markdown]
# Reading: with few devices both policies coincide; as the load grows, the
# coverage-aware back-off keeps the throughput up where pure ALOHA saturates, the
# qualitative result of the paper, here on the SARE geometry. The close swarm covers
# the region only a few percent of the day, which bounds what a three-satellite
# formation can offer as an IoT service.
