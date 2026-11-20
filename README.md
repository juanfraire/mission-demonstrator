# MISSION D4.6 demonstrator

Artifact of Deliverable D4.6 "Artifact: Demonstrator" of the EU H2020 MSCA-RISE project
[MISSION](https://mission-project.eu/) (grant agreement 101008233).

The demonstrator runs the models of the MISSION MOTS library (Deliverable D4.5) on one
shared mission: the **SARE** maritime-surveillance swarm of Fraire et al.,
*Quantitative analysis of segmented satellite network architectures: A maritime
surveillance case study*, Computer Networks 255 (2024) 110874,
[doi:10.1016/j.comnet.2024.110874](https://doi.org/10.1016/j.comnet.2024.110874), built
with INVAP and CONAE. Three X-band SAR satellites on a 550 km sun-synchronous orbit, the
CETT (Córdoba) and Tolhuin ground stations, and Argentina's fishing area as the area
of interest.

[Contact Plan Designer](https://gitlab.inria.fr/jfraire/contact-plan-designer) (CPD,
D4.5 #6) is the hub: it turns the scenario into the contacts, access windows and
sunlight every other model consumes.

## Quick start

```bash
docker compose up --build
```

- http://localhost:7860: CPD web app; the SARE scenarios (`sare-st2`, `sare-st8`,
  `sare-ct8`) are in its scenario list.
- http://localhost:8888: JupyterLab with one notebook per model.

Building the `lab` image downloads the [Modest Toolset](https://www.modestchecker.net/),
which is free of charge but may not be redistributed: build the image locally and do
not push it to a public registry.

## Notebooks

| Notebook | D4.5 entry | What runs |
|---|---|---|
| `00-scenario-cpd` | #6 CPD | SARE scenario, contacts (ground, ISL, SAR access), exports (ION, STK, sunlight) |
| `01-counter` | #1 PRISM counter | Storm (stormpy) on the probabilistic saturating counter |
| `02-transponder` | #2 ⟨A,R,E,F,P⟩ | A part as CPD constraints, P part as scheduler power model |
| `03-scheduler` | #3 D1.3 scheduler | the unchanged D1.3 scheduler on CPD windows for one SARE satellite |
| `04-fault-trees` | #4–5 RWTH | model files; generated fault tree and results pending from RWTH |
| `07-routing` | #7 D3.3 routing | CPD plan with contact probabilities → `cp2modest` → Modest LSS and QL |
| `08-lora` | #8 LoRaWAN DtS-IoT | SARE as LoRa gateways: CPD coverage → analytical throughput model |
| `09-bpv7` | #9 BPv7 grammar | Fandango-generated BPv7 bundles, CBOR-encoded, for fuzzing µD3TN |
| `10-attack-trees` | #10–11 | CubeSat attack tree translated into the #11 library, metrics via BDD |

The notebooks are [jupytext](https://jupytext.readthedocs.io/) files (`.py`, percent
format); JupyterLab in the container opens them as notebooks.

## Repository

```
demonstrator/   SARE scenario generator and the adapters CPD -> each model
scenario/       generated SARE scenarios (ST2, ST8, CT8)
notebooks/      one notebook per model
models/d45/     the D4.5 model files used here, by entry number
docker/         images for CPD (web + API) and JupyterLab
deliverable/    the D4.6 report (LaTeX)
```

## Running without Docker

```bash
uv venv --python 3.13 && uv pip install -e ".[lab]"
python -m demonstrator.sare --formation ST --sep 2 -o scenario/sare-st2.yaml
python -m demonstrator.to_scheduler scenario/sare-st2.yaml --sat 1
jupytext --to ipynb --execute notebooks/00-scenario-cpd.py
```

Routing needs Modest: set `MODEST` to the `modest` executable.

## Licence

MIT for the code in this repository (see `LICENSE`). The model files under
`models/d45/` keep their authors' licences (`models/d45/README.md`).
