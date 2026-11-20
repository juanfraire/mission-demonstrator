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
# * a SysML architecture annotated with failure modes, analysed with SAFEST (#4);
# * an AADL/SLIM nominal and error model with a top-level event, analysed with
#   COMPASS, which generates the fault tree automatically (#5).
#
# Both tools are not redistributable, so the container ships the model files and,
# once RWTH provides it, the generated fault tree in an open format with reference
# results. Storm's DFT module can then analyse it here.
#
# **Status:** waiting for the generated fault tree from RWTH (requested 20 Nov 2026).

# %%
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
while not (ROOT / "demonstrator").exists() and ROOT != ROOT.parent:
    ROOT = ROOT.parent

FT = ROOT / "models" / "d45"
for f in sorted((FT / "04-fault-tree").iterdir()) + sorted((FT / "05-error-model").iterdir()):
    print(f.relative_to(ROOT), f.stat().st_size, "bytes")

# %% [markdown]
# ## The SysML architecture (#4)

# %%
print((FT / "04-fault-tree" / "SAFEST-Code.sysml").read_text()[:1500])

# %% [markdown]
# ## The top-level event of the error model (#5)

# %%
print((FT / "05-error-model" / "COMPASS-Code.propxml").read_text())

# %% [markdown]
# ## From fault-tree results to routing (WP2 → WP3)
#
# Notebook 07 gives every contact a success probability. With the fault-tree basic
# events of a satellite's GSL and ISL components, and of the ground stations, those
# probabilities follow from the same reliability model:
#
# * ISL contact i–j succeeds when neither ISL terminal has failed;
# * GSL contact i–g succeeds when the satellite's GSL terminal and station g work.
#
# The function below is the hook; it takes component availabilities (to be read from
# the RWTH reference results) and returns the per-class probabilities notebook 07
# expects.

# %%
def contact_probabilities(isl_avail: float, gsl_avail: float, gs_avail: float) -> dict:
    return {"ISL": round(isl_avail ** 2, 4), "GSL": round(gsl_avail * gs_avail, 4)}


contact_probabilities(isl_avail=0.975, gsl_avail=0.97, gs_avail=0.99)
