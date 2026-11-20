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
# # 02 · Transponder abstraction ⟨A, R, E, F, P⟩ (D4.5 #2, D3.4)
#
# One device description, three consumers: the availability part `A` becomes CPD link
# constraints (notebook 00), the power part `P` becomes the scheduler's power demand,
# attitude and slewing (notebook 03), and `E`/`F` feed the protocol-efficiency analysis
# of D3.4. This notebook shows the mapping on the reference instance shipped with the
# model and checks it against the values the demonstrator uses.

# %%
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
while not (ROOT / "demonstrator").exists() and ROOT != ROOT.parent:
    ROOT = ROOT.parent
sys.path.insert(0, str(ROOT))

import pandas as pd
import toml
import yaml

from demonstrator import sare

T = yaml.safe_load((ROOT / "models" / "d45" / "02-transponder" / "transponder-arefp.yaml").read_text())
print("schema", T.get("schema"), "version", T.get("version"))
[k for k in T if k not in ("fields",)]


# %% [markdown]
# ## The fields

# %%
pd.DataFrame([(part, k, v) for part, d in T["fields"].items() for k, v in d.items()],
             columns=["part", "field", "meaning"]).set_index(["part", "field"])

# %% [markdown]
# ## Families and reference instance
#
# The file holds the three device families of D3.4 (RF miniaturised, FSO, LPWAN
# direct-to-satellite IoT) and a reference 6U nanosatellite instance of `P`, with the
# same numbers as the D1.3 scheduler configuration.

# %%
def flatten(d, prefix=""):
    out = {}
    for k, v in (d or {}).items():
        key = f"{prefix}{k}"
        if isinstance(v, dict):
            out.update(flatten(v, key + "."))
        else:
            out[key] = v
    return out


for key in T:
    if key in ("schema", "version", "license", "fields"):
        continue
    print(f"--- {key}")
    val = T[key]
    if isinstance(val, dict):
        for kk, vv in list(flatten(val).items())[:25]:
            print(f"  {kk}: {vv}")
    else:
        print(" ", val)

# %% [markdown]
# ## A → CPD, P → scheduler
#
# The SARE scenario sets the satellites' `A` part (range limit for the ISL) and the
# ground stations' elevation mask. The scheduler takes `P` from the D1.3 configuration
# vendored with the model.

# %%
sc = sare.scenario()
a_rows = [{"node": n["name"], **n.get("constraints", {})} for n in sc["nodes"][:5]]
display_a = pd.DataFrame(a_rows).set_index("node")
display_a

# %%
d13 = toml.load(ROOT / "models" / "d45" / "03-scheduler" / "mission-resource-aware-scheduling"
                / "runner" / "config" / "defaults.toml")
pd.DataFrame([{"task": e["name"], "attitude": d13["attitudes"][e["attitude"]]["name"],
               "power_demand_mW": e["power_demand"],
               "slew_to_s": d13["attitudes"][e["attitude"]]["slewing_to"]}
              for e in d13["experiments"]]).set_index("task")
