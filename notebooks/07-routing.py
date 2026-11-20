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
# # 07 · Routing under uncertainty over the SARE plan (D4.5 #7, D3.3)
#
# A follower satellite holds a SAR product for the ground. Contacts may fail: each
# one succeeds with a given probability. Which forwarding decisions maximise the
# probability that the bundle reaches the ground station?
#
# Pipeline: the CPD contact plan is made conflict-free (one contact per node at a
# time, as D3.3's `cp2modest` requires), cropped to a time window, and every contact
# gets a success probability; `cp2modest` builds the Modest model, and Modest `modes`
# estimates the maximum delivery probability with Lightweight Scheduler Sampling (LSS)
# and with Q-learning (QL).
#
# The conflict-free plan gives ground passes priority (downlink is the mission's
# purpose) and pairs the remaining satellites over the ISL, rotating the pair every
# 10 minutes. CPD's own fair design (`method="fcp"`) is available too; it shares each
# interface fairly, so short ground passes can lose their slot to the ISLs.
#
# The success probabilities are per link class here. The RWTH fault tree and error
# model of the same system (D4.5 #4-5) are the natural source for them: this is
# where WP2 reliability feeds WP3 routing.

# %%
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
while not (ROOT / "demonstrator").exists() and ROOT != ROOT.parent:
    ROOT = ROOT.parent
sys.path.insert(0, str(ROOT))

import pandas as pd

from demonstrator import plan as P
from demonstrator import sare
from demonstrator import to_modest as M

print("Modest:", M.modest_binary())

# %%
SRC, DST = "LEO2", "CETT"
OFFSET_H, HOURS = 6, 6
PROB = {"ISL": 0.95, "GSL": 0.90}

path = sare.write(ROOT / "out" / "scenario" / "sare-st2.yaml", formation="ST", sep_deg=2)
run = P.compute(path)
case = M.build(run, ROOT / "out" / "routing", src=SRC, dst=DST, offset_h=OFFSET_H,
               hours=HOURS, prob=PROB)
print(case.contacts, "directed contacts; node ids", case.node_map)
print(case.ion_path.read_text()[:800])

# %% [markdown]
# ## LSS and QL
#
# LSS reports the delivery probability of the best scheduler among those it samples,
# with a 95% confidence interval: a lower bound on the true maximum. QL reports the
# value of the learned policy. Both use a fixed seed, so reruns agree to about 0.002.
#
# Sanity check: with a single copy a failed transmission loses the bundle, so the
# value of a route is the product of its contact probabilities. LEO2 gets its own
# pass over CETT in this window (at +5 h), so the optimum is to hold the bundle and
# downlink directly, p_GSL = 0.90. Relaying earlier over the ISL to another satellite
# passing over CETT gives p_ISL × p_GSL = 0.855.

# %%
direct = [ln for ln in case.ion_path.read_text().splitlines()
          if ln.startswith("a contact") and ln.split()[4:6] == [str(case.node_map[3]), str(case.node_map[101])]]
print("direct LEO2 -> CETT contacts in the window:", direct)

lss = M.lss(case, runs=1000, schedulers=1000)
ql = M.ql(case, episodes=30000)
pd.DataFrame([{k: v for k, v in r.items() if k != "log"} for r in (lss, ql)])

# %% [markdown]
# LSS settles on the relay policy (about 0.855), a valid but loose lower bound: the
# patient direct policy is one specific scheduler among very many. QL learns it and
# approaches 0.90.

# %% [markdown]
# ## Sensitivity to the ground-link success probability
#
# A lower GSL success probability stands for, e.g., ground-station or transponder
# unavailability. With fault-tree results these values would come from the RWTH
# model instead of being swept by hand.

# %%
rows = []
for p_gsl in (0.6, 0.75, 0.9, 0.99):
    c = M.build(run, ROOT / "out" / "routing" / f"gsl{p_gsl}", src=SRC, dst=DST,
                offset_h=OFFSET_H, hours=HOURS, prob={"ISL": 0.95, "GSL": p_gsl})
    r = M.lss(c, runs=1000, schedulers=1000)
    q = M.ql(c, episodes=30000)
    rows.append({"p_GSL": p_gsl, "LSS Pmax": r["p"], "LSS CI": r["ci"], "QL": q["p"],
                 "optimum (direct) p_GSL": p_gsl, "relay p_ISL·p_GSL": round(0.95 * p_gsl, 4)})
pd.DataFrame(rows)

# %% [markdown]
# ## Formations
#
# The same question for the three formations of the paper. The designed plan, and so
# the routing opportunities, change with the swarm geometry.

# %%
rows = []
for f, s in (("ST", 2), ("ST", 8), ("CT", 8)):
    pth = sare.write(ROOT / "out" / "scenario" / f"sare-{f.lower()}{s}.yaml", formation=f, sep_deg=s)
    r_ = P.compute(pth)
    c = M.build(r_, ROOT / "out" / "routing" / f"{f}{s}", src=SRC, dst=DST,
                offset_h=OFFSET_H, hours=HOURS, prob=PROB)
    r = M.lss(c, runs=1000, schedulers=1000)
    q = M.ql(c, episodes=30000)
    has_direct = any(ln.startswith("a contact") and ln.split()[4:6] == [str(c.node_map[3]), str(c.node_map[101])]
                     for ln in c.ion_path.read_text().splitlines())
    rows.append({"formation": f"{f}{s}", "contacts": c.contacts, "direct LEO2-CETT pass": has_direct,
                 "LSS Pmax": r["p"], "LSS CI": r["ci"], "QL": q["p"]})
pd.DataFrame(rows)
