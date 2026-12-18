"""Fault trees of the SARE constellation (D4.5 #4-5, RWTH) and their use in routing.

RWTH generated the static fault tree of the SARE swarm twice: with SAFEST from the
SysML architecture (#4) and with COMPASS from the AADL/SLIM error model (#5). Both
trees ship next to their models in Storm's JSON format for fault trees (``toplevel``,
``nodes``, ``edges``); ``load`` also reads the earlier ``root``/``nodes``/``edges`` files.

This module loads them, computes their minimal cut sets, checks that the two trees
describe the same failure behaviour, quantifies the top event for given component
unavailabilities, exports the tree to the Galileo format for Storm, and derives the
per-contact success probabilities that the routing models use (WP2 -> WP3).

The system has 14 components (3 satellites x {Core, Data, GSL, ISL} and 2 ground
stations), so every analysis here enumerates the 2^14 component states exactly.
"""
from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass
from itertools import combinations
from pathlib import Path

import yaml

REPO = Path(__file__).resolve().parents[1]
SAFEST = REPO / "models" / "d45" / "04-fault-tree" / "SAFEST_FT.json"
COMPASS = REPO / "models" / "d45" / "05-error-model" / "COMPASS_FT.json"
RELIABILITY = REPO / "scenario" / "reliability.yaml"

SATS = ("Sat1", "Sat2", "Sat3")
PARTS = ("Core", "Data", "GSL", "ISL")
STATIONS = ("GS1", "GS2")
COMPONENTS = tuple(f"{s} {p}" for s in SATS for p in PARTS) + STATIONS


def component(label: str) -> str:
    """Canonical component name of a basic-event label.

    SAFEST writes ``GSLFailureSat1``, ``RestFailureSat1`` (the core) and
    ``FailureGS1``; COMPASS writes ``Sat1 GSL`` and ``GS1 error``. They map to
    ``Sat1 GSL``, ``Sat1 Core`` and ``GS1``.
    """
    sat = re.search(r"Sat\d", label)
    if sat is None:
        return re.search(r"GS\d", label).group(0)
    (part,) = [p for p in PARTS if p in label.replace("Rest", "Core")]
    return f"{sat.group(0)} {part}"


@dataclass
class FaultTree:
    name: str
    root: str
    kind: dict[str, str]             # node id -> or_gate | and_gate | basic_event
    label: dict[str, str]
    children: dict[str, list[str]]

    @property
    def gates(self) -> list[str]:
        return [n for n, k in self.kind.items() if k != "basic_event"]

    @property
    def basic_events(self) -> list[str]:
        return [n for n, k in self.kind.items() if k == "basic_event"]

    def depth(self) -> int:
        def d(n: str) -> int:
            return 1 + max((d(c) for c in self.children.get(n, [])), default=0)
        return d(self.root)

    def fails(self, failed: frozenset[str] | set[str]) -> bool:
        """Top event for a set of failed components (canonical names)."""
        memo: dict[str, bool] = {}

        def ev(n: str) -> bool:
            if n not in memo:
                k = self.kind[n]
                if k == "basic_event":
                    memo[n] = component(self.label[n]) in failed
                elif k == "and_gate":
                    memo[n] = all(ev(c) for c in self.children[n])
                else:
                    memo[n] = any(ev(c) for c in self.children[n])
            return memo[n]

        return ev(self.root)


STORM_KIND = {"or": "or_gate", "and": "and_gate", "be": "basic_event"}


def load(path: str | Path) -> FaultTree:
    path = Path(path)
    d = json.loads(path.read_text(encoding="utf-8"))
    if "toplevel" in d:                      # Storm JSON: {"data": {id, name, label?, type, children?}}
        nodes = [n["data"] for n in d["nodes"]]
        unknown = {n["type"] for n in nodes} - set(STORM_KIND)
        if unknown:
            raise ValueError(f"{path.name}: unsupported node types {sorted(unknown)}")
        kind = {n["id"]: STORM_KIND[n["type"]] for n in nodes}
        label = {n["id"]: n.get("label") or n["name"] for n in nodes}
        children = {n["id"]: list(n["children"]) for n in nodes if n.get("children")}
        return FaultTree(path.stem, d["toplevel"], kind, label, children)
    kind = {n["id"]: n["type"] for n in d["nodes"]}
    unknown = set(kind.values()) - {"or_gate", "and_gate", "basic_event"}
    if unknown:
        raise ValueError(f"{path.name}: unsupported node types {sorted(unknown)}")
    children: dict[str, list[str]] = {}
    for e in d["edges"]:
        children.setdefault(e["from"], []).append(e["to"])
    return FaultTree(path.stem, d["root"], kind, {n["id"]: n["label"] for n in d["nodes"]}, children)


def with_root(tree: FaultTree, kind: str) -> FaultTree:
    """A copy of the tree whose root gate has the given type (``and_gate``/``or_gate``)."""
    return FaultTree(tree.name, tree.root, {**tree.kind, tree.root: kind}, tree.label, tree.children)


def minimal_cut_sets(tree: FaultTree) -> list[frozenset[str]]:
    """Minimal sets of failed components that trigger the top event."""
    found: list[frozenset[str]] = []
    for size in range(1, len(COMPONENTS) + 1):
        for combo in combinations(COMPONENTS, size):
            s = frozenset(combo)
            if any(m <= s for m in found):
                continue
            if tree.fails(s):
                found.append(s)
    return found


def _states():
    n = len(COMPONENTS)
    for mask in range(1 << n):
        yield mask, frozenset(COMPONENTS[i] for i in range(n) if mask >> i & 1)


def structure_function(tree: FaultTree) -> list[bool]:
    """Top event for each of the 2^14 component states (index = bit mask)."""
    return [tree.fails(s) for _, s in _states()]


def equivalent(a: FaultTree, b: FaultTree) -> bool:
    """True when both trees fail in exactly the same component states."""
    return structure_function(a) == structure_function(b)


def top_probability(table: list[bool], q: dict[str, float]) -> float:
    """Exact probability of the top event for independent component unavailabilities."""
    qs = [q[c] for c in COMPONENTS]
    total = 0.0
    for mask, top in enumerate(table):
        if not top:
            continue
        p = 1.0
        for i, qi in enumerate(qs):
            p *= qi if mask >> i & 1 else 1.0 - qi
        total += p
    return total


def birnbaum(table: list[bool], q: dict[str, float]) -> dict[str, float]:
    """Birnbaum importance: P(top | component failed) - P(top | component working)."""
    return {c: top_probability(table, {**q, c: 1.0}) - top_probability(table, {**q, c: 0.0})
            for c in COMPONENTS}


def reliability(path: str | Path = RELIABILITY) -> dict:
    return yaml.safe_load(Path(path).read_text(encoding="utf-8"))


def unavailability(params: dict | None = None) -> dict[str, float]:
    """Unavailability of each of the 14 components from the per-class parameters."""
    u = (params or reliability())["unavailability"]
    q = {f"{s} {p}": float(u[p]) for s in SATS for p in PARTS}
    q.update({g: float(u["GS"]) for g in STATIONS})
    return q


def contact_probabilities(params: dict | None = None) -> dict[str, float]:
    """Success probability of a contact per link class, from the component model.

    An ISL contact needs the Core and the ISL of both satellites; a GSL contact
    needs the Core and the GSL of the satellite and the ground station.
    """
    u = (params or reliability())["unavailability"]
    ok = {k: 1.0 - float(v) for k, v in u.items()}
    return {"ISL": round((ok["Core"] * ok["ISL"]) ** 2, 4),
            "GSL": round(ok["Core"] * ok["GSL"] * ok["GS"], 4)}


def to_galileo(tree: FaultTree, rates: dict[str, float]) -> str:
    """The tree in the Galileo format, with exponential failure rates per component.

    Basic events of the same component are merged, so the tree becomes a DAG, which
    is what Storm's DFT analysis expects for shared events.
    """
    def name(n: str) -> str:
        if tree.kind[n] == "basic_event":
            return component(tree.label[n]).replace(" ", "_")
        return "g_" + re.sub(r"\W", "_", n)

    lines = [f'toplevel "{name(tree.root)}";']
    for g in tree.gates:
        kids = list(dict.fromkeys(name(c) for c in tree.children[g]))
        op = "and" if tree.kind[g] == "and_gate" else "or"
        lines.append(f'"{name(g)}" {op} ' + " ".join(f'"{k}"' for k in kids) + ";")
    for c in COMPONENTS:
        lines.append(f'"{c.replace(" ", "_")}" lambda={rates[c]:.12g} dorm=1;')
    return "\n".join(lines) + "\n"


def rates_for(q: dict[str, float], t: float) -> dict[str, float]:
    """Exponential rates whose failure probability at time ``t`` equals ``q``."""
    return {c: -math.log(1.0 - qi) / t for c, qi in q.items()}


def storm_unreliability(galileo_path: str | Path, times: list[float]) -> list[float]:
    """P(top event by time t) with Storm's DFT analysis, for each t."""
    import stormpy
    import stormpy.dft

    dft = stormpy.dft.load_dft_galileo_file(str(galileo_path))
    out = []
    for t in times:
        props = stormpy.parse_properties(f'Pmin=? [F<={t} "failed"]')
        out.append(float(stormpy.dft.analyze_dft(dft, [props[0].get_raw_formula()])[0]))
    return out
