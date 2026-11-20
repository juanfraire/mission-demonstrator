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
# # 10 · Attack trees: the CubeSat tree analysed with the MITRE attack-tree library (D4.5 #10, #11)
#
# Security enters the demonstrator through two library entries:
#
# * #10, an attack tree for compromising the availability of a CubeSat (after Falco et
#   al., SMC-IT 2021), in Galileo format;
# * #11, the Python attack-tree library and MITRE ATT&CK templates of Nicoletti et al.
#   (TOSEM 2026), which computes attack metrics on tree- and DAG-shaped attack trees.
#
# D4.5 notes that #11 can analyse #10 after a manual translation. Here the translation
# is automatic (`demonstrator.attack_trees`), and the metrics are computed with the #11
# library fetched from its Zenodo record.

# %%
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
while not (ROOT / "demonstrator").exists() and ROOT != ROOT.parent:
    ROOT = ROOT.parent
sys.path.insert(0, str(ROOT))

import pandas as pd

from demonstrator import attack_trees as A

GAL = ROOT / "models" / "d45" / "10-cubesat-attack-tree" / "CubeSAT.galileo"
print(GAL.read_text())

# %%
g = A.parse_galileo(GAL)
print(f"root {g.root}: {len(g.gates)} gates, {len(g.leaves)} basic attack steps")
pd.DataFrame([(n, t, ", ".join(ch)) for n, (t, ch) in g.gates.items()],
             columns=["gate", "type", "children"]).set_index("gate")

# %% [markdown]
# ## Metrics
#
# The Galileo file carries the structure only. With every basic step at probability
# `p` and cost 1, the library returns the probability of the most likely attack and
# the minimal number of steps of a successful attack. The tree is a DAG (shared
# subtrees `IGP` and `ADA`), so the library goes through a BDD.

# %%
rows = []
for p in (0.1, 0.3, 0.5, 0.9):
    at = A.to_attack_tree(g, prob=p, cost=1.0)
    rows.append({"p per step": p, "max attack probability": at.compute_metric("prob"),
                 "min attack cost (steps)": at.compute_metric("cost")})
pd.DataFrame(rows)

# %% [markdown]
# ## Hardening one step
#
# Making one basic step much harder (probability 0.01) shows which steps the most
# likely attack depends on.

# %%
base = A.to_attack_tree(g, prob=0.5).compute_metric("prob")
rows = []
for leaf in g.leaves:
    at = A.to_attack_tree(g, prob={**{x: 0.5 for x in g.leaves}, leaf: 0.01})
    rows.append({"hardened step": leaf, "max attack probability": at.compute_metric("prob")})
df = pd.DataFrame(rows).sort_values("max attack probability")
df["reduction"] = (1 - df["max attack probability"] / base).round(3)
df.set_index("hardened step").head(10)
