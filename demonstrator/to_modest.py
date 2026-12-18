"""CPD -> routing under uncertainty with Modest LSS and QL (D4.5 #7, D3.3).

Pipeline:
1. CPD designs a conflict-free contact plan for the SARE network (satellites and
   ground stations, one interface per node; FCP with periodic re-matching so the
   ISL alternates between the satellite pairs).
2. The plan is cropped to a time window, nodes are renumbered 1..N, and every
   contact gets a success probability (the sixth column of the D3.3 ION format).
   Defaults are per link class; the notebooks pass the values derived from the
   component model of the RWTH fault tree (``fault_trees.contact_probabilities``),
   which is the WP2 -> WP3 link.
3. ``cp2modest`` (D3.3) turns the plan into a Modest model whose property
   ``PmaxSuccess`` is the maximum probability that the bundle reaches its
   destination.
4. Modest ``modes`` estimates it with Lightweight Scheduler Sampling (LSS) and
   with Q-learning (QL).
"""
from __future__ import annotations

import copy
import importlib.util
import os
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

from cpd.design import design

from . import plan as P

REPO = Path(__file__).resolve().parents[1]
ROUTING = REPO / "models" / "d45" / "07-routing"

DEFAULT_PROB = {"ISL": 0.95, "GSL": 0.90}


def modest_binary() -> str:
    """Modest executable: $MODEST, then PATH, then the local D3.3 artifact copy."""
    cand = [os.environ.get("MODEST"), shutil.which("modest"),
            str(Path.home() / "Documents/Code/uncertain-dtn/artifact/modest/modest"),
            "/opt/modest/modest"]
    for c in cand:
        if c and Path(c).exists():
            return c
    raise FileNotFoundError("Modest not found; set MODEST to the modest executable")


def _cp2modest():
    spec = importlib.util.spec_from_file_location("cp2modest", ROUTING / "cp2modest.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.cp2modest


@dataclass
class RoutingCase:
    run: P.Run
    ion_path: Path
    modest_path: Path
    node_map: dict[int, int]      # CPD id -> model id (1..N)
    window: tuple[float, float]   # scenario seconds
    contacts: int


def designed_plan(run: P.Run, slice_s: float = 600.0, min_run_s: float = 120.0):
    """Conflict-free SARE network plan from CPD's FCP design (one interface per node).

    FCP shares each node's interface fairly among its links, so a short ground pass
    can lose its slot to the always-available ISLs. See ``gsl_first_plan``.
    """
    sc = copy.deepcopy(run.scenario)
    for n in sc.nodes:
        n.max_interfaces = 1
    return design(P.network_plan(run), sc, "fcp", slice_s=slice_s, min_run_s=min_run_s)


@dataclass
class Link:
    start_s: float
    end_s: float
    a: int
    b: int
    cls: str


def gsl_first_plan(run: P.Run, slot_s: float = 600.0, min_s: float = 30.0) -> list[Link]:
    """Conflict-free plan with ground passes first (one contact per node at a time).

    D3.3's ``cp2modest`` lets a node use one contact per time slot. Time is cut at
    every contact start and end and every ``slot_s`` seconds (the ISL rotation
    period), so availability is constant inside each segment. In each segment, every
    ground station takes a satellite that sees it (downlink is the mission priority),
    and the satellites left over are paired over the ISL, rotating the pair every
    ``slot_s``. Consecutive segments with the same pair are merged; segments shorter
    than ``min_s`` are dropped.
    """
    net = P.network_plan(run)
    avail: dict[tuple[int, int], list[tuple[float, float]]] = {}
    cuts = {0.0, run.scenario.duration_s}
    for c in net.contacts:
        key = tuple(sorted((c.tx_node, c.rx_node)))
        avail.setdefault(key, []).append((c.start_s, c.end_s))
        cuts.update((c.start_s, c.end_s))
    t = 0.0
    while t < run.scenario.duration_s:
        cuts.add(t)
        t += slot_s
    cuts = sorted(x for x in cuts if 0.0 <= x <= run.scenario.duration_s)

    def up(a: int, b: int, t0: float, t1: float) -> bool:
        return any(s <= t0 + 1e-6 and e >= t1 - 1e-6
                   for s, e in avail.get(tuple(sorted((a, b))), []))

    sats = [n.id for n in run.scenario.nodes if n.id < 100]
    gss = [n.id for n in run.scenario.nodes if 101 <= n.id < 200]
    pairs = [(sats[i], sats[j]) for i in range(len(sats)) for j in range(i + 1, len(sats))]
    links: list[Link] = []
    for t, t1 in zip(cuts[:-1], cuts[1:]):
        if t1 - t < min_s:
            continue
        k = int(t // slot_s)
        busy: set[int] = set()
        for g in gss:
            for s in sorted(sats, key=lambda s: (s + k) % len(sats)):
                if s not in busy and up(g, s, t, t1):
                    links.append(Link(t, t1, s, g, "GSL"))
                    busy.add(s)
                    break
        for i in range(len(pairs)):
            a, b = pairs[(k + i) % len(pairs)]
            if a not in busy and b not in busy and up(a, b, t, t1):
                links.append(Link(t, t1, a, b, "ISL"))
                busy.update((a, b))
    # merge consecutive slots of the same pair
    merged: list[Link] = []
    last: dict[tuple[int, int], Link] = {}
    for ln in sorted(links, key=lambda x: (x.start_s, x.a, x.b)):
        key = (ln.a, ln.b)
        prev = last.get(key)
        if prev is not None and abs(prev.end_s - ln.start_s) < 1e-6:
            prev.end_s = ln.end_s
        else:
            merged.append(ln)
            last[key] = ln
    return merged


def build(run: P.Run, out_dir: str | Path, src: str = "LEO2", dst: str = "CETT",
          offset_h: float = 6.0, hours: float = 6.0, prob: dict[str, float] | None = None,
          copies: int = 1, reliable: bool = False, method: str = "gsl-first",
          slot_s: float = 600.0) -> RoutingCase:
    """Write the ION plan with probabilities and the Modest model for one routing case.

    ``method`` is ``"gsl-first"`` (default, see ``gsl_first_plan``) or ``"fcp"``
    (CPD's fair contact plan design with ``slot_s`` as its re-matching period).
    """
    # cp2modest writes the failure weight of a contact as round(1 - p, 2), so only
    # probabilities with two decimals are encoded exactly: round them here.
    prob = {k: round(v, 2) for k, v in {**DEFAULT_PROB, **(prob or {})}.items()}
    out = Path(out_dir).resolve()
    out.mkdir(parents=True, exist_ok=True)
    rate = max(1, int(run.scenario.nodes[0].data_rate_bps // 8))
    if method == "fcp":
        links = [Link(c.start_s, c.end_s, c.tx_node, c.rx_node, P.link_class(c))
                 for c in designed_plan(run, slice_s=slot_s).contacts]
    else:
        links = gsl_first_plan(run, slot_s=slot_s)
    w0, w1 = offset_h * 3600.0, (offset_h + hours) * 3600.0

    names = run.names
    ids = sorted({n.id for n in run.scenario.nodes if n.id < 200})
    node_map = {cid: i + 1 for i, cid in enumerate(ids)}

    lines = [f"# SARE {run.scenario.name}: {method} plan, window +{offset_h}h for {hours}h",
             "# nodes: " + ", ".join(f"{node_map[i]}={names[i]}" for i in ids),
             "# a contact <start> <end> <from> <to> <rate> <success probability>"]
    seen: set[tuple] = set()
    n = 0
    for c in sorted(links, key=lambda c: (c.start_s, c.a, c.b)):
        s, e = max(c.start_s, w0), min(c.end_s, w1)
        if e - s < 1.0:
            continue
        s_i, e_i = int(round(s - w0)), int(round(e - w0))
        p = prob[c.cls]
        for a, b in ((c.a, c.b), (c.b, c.a)):
            key = (s_i, e_i, a, b)
            if key in seen:
                continue
            seen.add(key)
            lines.append(f"a contact {s_i} {e_i} {node_map[a]} {node_map[b]} {rate} {p}")
            n += 1
    ion = out / f"{run.scenario.name}-{src}-{dst}.cp"
    ion.write_text("\n".join(lines) + "\n", encoding="utf-8")

    inv = {v: k for k, v in names.items()}
    model = out / f"{run.scenario.name}-{src}-{dst}-c{copies}.modest"
    cwd = os.getcwd()
    try:  # cp2modest prints its slot table; keep it out of notebooks unless asked
        os.chdir(out)
        import contextlib
        import io
        with contextlib.redirect_stdout(io.StringIO()):
            _cp2modest()(str(ion), str(model), reliable, True, False, copies,
                         node_map[inv[src]], node_map[inv[dst]], -1, -1)
    finally:
        os.chdir(cwd)
    return RoutingCase(run=run, ion_path=ion, modest_path=model, node_map=node_map,
                       window=(w0, w1), contacts=n)


_PROB_RE = re.compile(r"Estimated (?:max\. )?probability:\s*([0-9.eE+-]+)")
_CI_RE = re.compile(r"(?i)confidence interval:\s*\[([0-9.eE+-]+),\s*([0-9.eE+-]+)\]")


def _parse(text: str) -> dict:
    m = _PROB_RE.search(text)
    ci = _CI_RE.search(text)
    return {"p": float(m.group(1)) if m else None,
            "ci": (float(ci.group(1)), float(ci.group(2))) if ci else None}


_EXACT_RE = re.compile(r"Probability:\s*([0-9.eE+-]+)")


def exact(case: RoutingCase, timeout: int = 600) -> float:
    """Exact maximum delivery probability with the Modest model checker ``mcsta``."""
    r = subprocess.run([modest_binary(), "mcsta", str(case.modest_path)],
                       capture_output=True, text=True, timeout=timeout)
    return float(_EXACT_RE.search(r.stdout + r.stderr).group(1))


def lss(case: RoutingCase, runs: int = 1000, schedulers: int = 1000,
        distributed: bool = False, seed: int | None = 1, timeout: int = 1800) -> dict:
    """Lightweight Scheduler Sampling with Modest modes.

    The estimate is the delivery probability of the best scheduler found among
    those sampled: a lower bound on the true maximum that varies from run to run.
    Modest's smart sampling rejects ``schedulers < runs``, so ``schedulers`` is
    raised to ``runs`` when needed. A fixed ``seed`` (simulation and scheduler
    sampling) makes the result reproducible; ``None`` draws fresh randomness.
    """
    schedulers = max(schedulers, runs)
    out = case.modest_path.with_suffix(f".lss{'-dist' if distributed else ''}.out")
    cmd = [modest_binary(), "modes", str(case.modest_path), "-L", str(runs),
           "--lss", "Smart", str(schedulers), "--unsafe", "-O", str(out), "-Y"]
    if distributed:
        cmd.insert(-3, "--distributed-schedulers")
    if seed is not None:
        cmd[-3:-3] = ["--seed", str(seed), "--schedulers-seed", str(seed)]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    text = out.read_text() if out.exists() else r.stdout + r.stderr
    return {"method": "LSS", "distributed": distributed, **_parse(text), "log": text}


def ql(case: RoutingCase, episodes: int = 10000, rate: float = 0.3, epsilon: float = 0.3,
       scheduler: str = "global", seed: int | None = 1, timeout: int = 1800) -> dict:
    """Tabular Q-learning with Modest modes (fixed ``seed`` for reproducibility)."""
    out = case.modest_path.with_suffix(f".ql-{scheduler}.out")
    learn = (f"episodes = {episodes}, rate = {rate}, final-rate = 0, "
             f"epsilon = {epsilon}, final-epsilon = 0, scheduler = {scheduler}")
    cmd = [modest_binary(), "modes", str(case.modest_path), "--unsafe",
           "--learn", "QLearning", learn, "-O", str(out), "-Y"]
    if seed is not None:
        cmd[-3:-3] = ["--seed", str(seed)]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    text = out.read_text() if out.exists() else r.stdout + r.stderr
    return {"method": "QL", "scheduler": scheduler, **_parse(text), "log": text}
