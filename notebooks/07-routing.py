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
# The success probabilities come from the component model of the RWTH fault tree
# (D4.5 #4-5, notebook 04) with the unavailabilities of `scenario/reliability.yaml`:
# this is where WP2 reliability feeds WP3 routing.

# %%
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
while not (ROOT / "demonstrator").exists() and ROOT != ROOT.parent:
    ROOT = ROOT.parent
sys.path.insert(0, str(ROOT))

import pandas as pd

from demonstrator import fault_trees as F
from demonstrator import plan as P
from demonstrator import sare
from demonstrator import to_modest as M

print("Modest:", M.modest_binary())

# %%
SRC, DST = "LEO2", "CETT"
OFFSET_H, HOURS = 6, 6
# two decimals: the resolution of the D3.3 converter
PROB = {k: round(v, 2) for k, v in F.contact_probabilities().items()}
print("contact success probabilities:", F.contact_probabilities(), "->", PROB)

path = sare.write(ROOT / "out" / "scenario" / "sare-st2.yaml", formation="ST", sep_deg=2)
run = P.compute(path)
case = M.build(run, ROOT / "out" / "routing", src=SRC, dst=DST, offset_h=OFFSET_H,
               hours=HOURS, prob=PROB)
print(case.contacts, "directed contacts; node ids", case.node_map)
print(case.ion_path.read_text()[:800])

# %% [markdown]
# ## LSS and QL
#
# The Modest model checker `mcsta` gives the exact maximum for this small model. LSS
# reports the delivery probability of the best scheduler among those it samples, with
# a 95% confidence interval: a lower bound on the true maximum. QL reports the
# estimated value of the learned policy (9702 evaluation runs, half-width 0.006).
# Results vary a little between runs, and at smaller learning budgets QL sometimes
# stops at the relay policy.
#
# Sanity check: with a single copy a failed transmission loses the bundle, so the
# value of a route is the product of its contact probabilities. LEO2 gets its own
# pass over CETT in this window (at +5 h), so the optimum is to hold the bundle and
# downlink directly, with probability p_GSL. Relaying earlier over the ISL to another
# satellite passing over CETT gives p_ISL × p_GSL.

# %%
direct = [ln for ln in case.ion_path.read_text().splitlines()
          if ln.startswith("a contact") and ln.split()[4:6] == [str(case.node_map[3]), str(case.node_map[101])]]
print("direct LEO2 -> CETT contacts in the window:", direct)

print("optimum (direct):", PROB["GSL"], "| relay:", round(PROB["ISL"] * PROB["GSL"], 4),
      "| exact (mcsta):", round(M.exact(case), 4))
lss = M.lss(case, runs=1000, schedulers=1000)
ql = M.ql(case, episodes=100000)
pd.DataFrame([{k: v for k, v in r.items() if k != "log"} for r in (lss, ql)])

# %% [markdown]
# LSS settles on the relay policy, a valid but loose lower bound: the patient direct
# policy is one specific scheduler among very many. QL learns it and approaches the
# optimum.

# %% [markdown]
# ## Sensitivity to the ground-link success probability
#
# A lower GSL success probability stands for a less available ground station or
# S-band transponder in `scenario/reliability.yaml`.

# %%
rows = []
for p_gsl in (0.6, 0.75, 0.9, 0.99):
    c = M.build(run, ROOT / "out" / "routing" / f"gsl{p_gsl}", src=SRC, dst=DST,
                offset_h=OFFSET_H, hours=HOURS, prob={"ISL": PROB["ISL"], "GSL": p_gsl})
    r = M.lss(c, runs=1000, schedulers=1000)
    q = M.ql(c, episodes=100000)
    rows.append({"p_GSL": p_gsl, "LSS Pmax": r["p"], "LSS CI": r["ci"], "QL": q["p"],
                 "optimum (direct) p_GSL": p_gsl, "relay p_ISL·p_GSL": round(PROB["ISL"] * p_gsl, 4)})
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
    q = M.ql(c, episodes=100000)
    has_direct = any(ln.startswith("a contact") and ln.split()[4:6] == [str(c.node_map[3]), str(c.node_map[101])]
                     for ln in c.ion_path.read_text().splitlines())
    rows.append({"formation": f"{f}{s}", "contacts": c.contacts, "direct LEO2-CETT pass": has_direct,
                 "exact": round(M.exact(c), 4), "LSS Pmax": r["p"], "LSS CI": r["ci"], "QL": q["p"]})
pd.DataFrame(rows)
