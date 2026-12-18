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
# # 04 · Fault trees of the SARE constellation (D4.5 #4-5, D2.3)
#
# RWTH modelled the same system as this demonstrator: three LEO satellites with X-band
# SAR payloads, leader/follower roles and two redundant ground stations (Metzler and
# Noll, MISSION workshop at ETAPS 2026, which cites the SARE paper). Two models exist:
#
# * a SysML architecture annotated with a fault tree, for SAFEST (#4);
# * an AADL/SLIM nominal and error model with a top-level event, from which COMPASS
#   generates the fault tree by model checking (#5).
#
# SAFEST and COMPASS cannot be redistributed, so the container ships the model files
# together with the two fault trees RWTH generated from them (Storm JSON, received on
# 18 December 2026). This notebook analyses those trees with open tools: an exact
# enumeration of the 2^14 component states, cross-checked with Storm's DFT analysis.
# One event of the COMPASS file is corrected (see `models/d45/README.md`).
#
# Each satellite has four components (Core, Data sensor, GSL, ISL). The mission is in
# a non-operational configuration (NOC) when no satellite can act as leader with a
# ground link and obtain SAR data, on its own or over the ISL.

# %%
import sys
from collections import Counter
from pathlib import Path

ROOT = Path.cwd().resolve()
while not (ROOT / "demonstrator").exists() and ROOT != ROOT.parent:
    ROOT = ROOT.parent
sys.path.insert(0, str(ROOT))

import matplotlib.pyplot as plt
import pandas as pd

from demonstrator import fault_trees as F

compass = F.load(F.COMPASS)
safest = F.load(F.SAFEST)
pd.DataFrame([{"tree": t.name, "gates": len(t.gates), "basic events": len(t.basic_events),
               "depth": t.depth(), "root gate": t.kind[t.root]} for t in (compass, safest)])

# %% [markdown]
# ## Minimal cut sets
#
# The COMPASS tree is flat: one AND gate per minimal cut set under an OR root. The
# SAFEST tree follows the component hierarchy of the SysML model.

# %%
mcs_c = F.minimal_cut_sets(compass)
print(len(mcs_c), "minimal cut sets (COMPASS); by size:", dict(sorted(Counter(map(len, mcs_c)).items())))
for m in sorted(mcs_c, key=lambda m: (len(m), sorted(m)))[:8]:
    print("  ", sorted(m))

# %% [markdown]
# The smallest cut is the loss of both ground stations. Every other cut needs a
# failure on each of the three satellites, as reported by RWTH.
#
# ### The SAFEST tree
#
# In the SysML source the top event is an AND over the three "satellite i cannot
# lead" subtrees (`operationalConfig:AND`), and the tree follows the component
# hierarchy. It should describe the same failure behaviour as the COMPASS tree.

# %%
mcs_s = F.minimal_cut_sets(safest)
print(len(mcs_s), "minimal cut sets (SAFEST); by size:", dict(sorted(Counter(map(len, mcs_s)).items())))
print("same cut sets as COMPASS:", set(mcs_s) == set(mcs_c),
      "| same structure function (all 2^14 states):", F.equivalent(safest, compass))

# %% [markdown]
# The two trees agree on every component state. The COMPASS tree lists the cut sets
# directly, is symmetric in satellites 1 and 3, and is the reference for the rest of
# the demonstrator.

# %%
freq = Counter(c for m in mcs_c for c in m)
pd.DataFrame([[freq[f"{s} {p}"] for s in F.SATS] for p in F.PARTS], index=F.PARTS, columns=F.SATS)

# %% [markdown]
# ## Quantitative analysis
#
# The RWTH models carry no failure rates. `scenario/reliability.yaml` holds one
# illustrative unavailability per component class; it is the only source of
# reliability numbers in the demonstrator.

# %%
params = F.reliability()
q = F.unavailability(params)
table = F.structure_function(compass)
p_noc = F.top_probability(table, q)
print(params["unavailability"])
print(f"P(NOC) = {p_noc:.5f}   of which both ground stations down: {q['GS1'] * q['GS2']:.5f}")

# %% [markdown]
# Storm analyses the same tree as a fault tree with exponential failure rates. The
# rates are chosen so that each component's failure probability at t = 1 equals its
# unavailability; the two computations then agree at t = 1.

# %%
out = ROOT / "out" / "faulttree"
out.mkdir(parents=True, exist_ok=True)
dft = out / "COMPASS_FT.dft"
dft.write_text(F.to_galileo(compass, F.rates_for(q, 1.0)))
times = [0.25, 0.5, 0.75, 1.0, 1.5, 2.0]
storm = F.storm_unreliability(dft, times)
print(f"Storm at t = 1: {storm[3]:.12f}   enumeration: {p_noc:.12f}")
fig, ax = plt.subplots(figsize=(6, 3))
ax.plot(times, storm, marker="o")
ax.set_xlabel("time (1 = reference point)"); ax.set_ylabel("P(NOC by t)"); ax.grid(alpha=.3)
plt.show()

# %% [markdown]
# ### Importance
#
# Birnbaum importance: how much the top-event probability rises when a component goes
# from working to failed.

# %%
b = F.birnbaum(table, q)
pd.Series(b).sort_values(ascending=False).round(4).to_frame("Birnbaum importance")

# %% [markdown]
# With two stations at 5% unavailability each, the ground segment dominates: its
# cut accounts for more than 90% of P(NOC). On the space segment the Core of the
# middle satellite matters most, then the GSLs.

# %% [markdown]
# ## From the fault tree to routing (WP2 → WP3)
#
# Notebook 07 gives every contact a success probability. The same component model
# provides it: an ISL contact needs the Core and ISL of both satellites, and a GSL
# contact needs the Core and GSL of the satellite and the ground station.

# %%
F.contact_probabilities(params)
