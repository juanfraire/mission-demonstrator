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
# # 01 · Probabilistic saturating counter under bit-level disturbance (D4.5 #1, D2.5)
#
# The bit level of the mission: an on-board k-bit saturating branch-prediction counter
# whose transitions are probabilistic, so that it resists prediction attacks and its
# behaviour under disturbances (e.g. radiation-induced errors) can be quantified
# (IISG, D2.5; Chi et al., ATVA 2026). The model is a PRISM MDP; here it is checked
# with Storm through `stormpy`.
#
# The property below is ours, for illustration: starting from the strong "taken"
# prediction, the maximum probability that an adversary choosing the branch outcomes
# flips the prediction within K evaluations. The defence parameter `p` and the counter
# width `kbits` should lower it.

# %%
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
while not (ROOT / "demonstrator").exists() and ROOT != ROOT.parent:
    ROOT = ROOT.parent

import pandas as pd
import stormpy

MODEL = ROOT / "models" / "d45" / "01-counter" / "counter.pm"
print(MODEL.read_text()[:600])

# %%
prog = stormpy.parse_prism_program(str(MODEL))


def value(result, state):
    for name in ("at", "get_value"):
        if hasattr(result, name):
            return getattr(result, name)(state)
    return result.get_values()[state]


def flip_probability(kbits: int, m: float, p: float, K: int) -> dict:
    props = stormpy.parse_properties(f"Pmax=? [ F<={K} !taken ]; Pmin=? [ F<={K} !taken ]", prog)
    pr, props = stormpy.instantiate_constants(
        prog, f"kbits={kbits},m={m},p={p},Itaken=true,Istate=0", props)
    model = stormpy.build_model(pr, props)
    s0 = model.initial_states[0]
    pmax, pmin = (value(stormpy.model_checking(model, ph), s0) for ph in props)
    return {"kbits": kbits, "m": m, "p": p, "K": K, "states": model.nr_states,
            "Pmax flip": round(pmax, 4), "Pmin flip": round(pmin, 4)}


# %%
rows = [flip_probability(k, 0.5, p, 10) for k in (2, 3, 4) for p in (0.0, 0.1, 0.25, 0.5)]
pd.DataFrame(rows).pivot(index="p", columns="kbits", values="Pmax flip")

# %% [markdown]
# Reading: rows are the defence parameter `p`, columns the counter width. A wider
# counter and a larger `p` both make a forced flip less likely within 10 evaluations.
