"""CubeSat attack tree (D4.5 #10) in the attack-tree library of D4.5 #11.

D4.5 #10 is a Galileo-format attack tree (Falco et al., SMC-IT 2021, adapted by
UT/DTU); D4.5 notes that the Python attack-tree ADT of #11 (Nicoletti et al., TOSEM
2026) computes its metrics after a manual translation. This module does that
translation automatically: it parses the static Galileo subset used by the CubeSat
tree (``toplevel``, ``and``/``or`` gates, basic attack steps) and builds an
``AttackTree`` from the #11 library.

The #11 library is fetched from Zenodo record 14193936 into ``vendor/mitre-at``
(see ``fetch_library``); it is not committed to this repository.
"""
from __future__ import annotations

import io
import re
import sys
import tarfile
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
VENDOR = REPO / "vendor" / "mitre-at"
ZENODO = "https://zenodo.org/records/14193936/files/artifact.tar.xz?download=1"
LIB_FILES = ("artifact/src/AttackTree.py", "artifact/src/AttackTree_algorithms.py")

_LINE = re.compile(r'^\s*"([^"]+)"\s*(?:(and|or)\s+(.*))?;\s*$', re.IGNORECASE)
_TOP = re.compile(r'^\s*toplevel\s+"([^"]+)"\s*;\s*$', re.IGNORECASE)


@dataclass
class Galileo:
    root: str
    gates: dict[str, tuple[str, list[str]]] = field(default_factory=dict)
    leaves: list[str] = field(default_factory=list)


def parse_galileo(path: str | Path) -> Galileo:
    """Parse the static Galileo subset: toplevel, AND/OR gates and leaves."""
    root = None
    gates: dict[str, tuple[str, list[str]]] = {}
    leaves: list[str] = []
    for raw in Path(path).read_text().splitlines():
        line = raw.split("//")[0].strip()
        if not line:
            continue
        m = _TOP.match(line)
        if m:
            root = m.group(1)
            continue
        m = _LINE.match(line)
        if not m:
            raise ValueError(f"unsupported Galileo line: {raw!r}")
        name, gtype, rest = m.groups()
        if gtype:
            gates[name] = (gtype.upper(), re.findall(r'"([^"]+)"', rest))
        else:
            leaves.append(name)
    if root is None:
        raise ValueError("no toplevel declaration")
    return Galileo(root=root, gates=gates, leaves=leaves)


def fetch_library(dest: Path = VENDOR) -> Path:
    """Download the #11 artifact (163 MB) once and keep only the two ADT sources."""
    if all((dest / Path(f).name).exists() for f in LIB_FILES):
        return dest
    dest.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(ZENODO) as r:
        data = r.read()
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:xz") as tf:
        for name in LIB_FILES:
            member = tf.getmember(name)
            (dest / Path(name).name).write_bytes(tf.extractfile(member).read())
    return dest


def load_library(dest: Path = VENDOR):
    """Import the #11 ``AttackTree`` class."""
    fetch_library(dest)
    if str(dest) not in sys.path:
        sys.path.insert(0, str(dest))
    from AttackTree import AttackTree  # noqa: E402
    return AttackTree


def to_attack_tree(g: Galileo, prob: dict[str, float] | float = 0.5,
                   cost: dict[str, float] | float = 1.0):
    """Build a #11 ``AttackTree`` from a parsed Galileo tree."""
    AttackTree = load_library()
    at = AttackTree()
    for leaf in g.leaves:
        p = prob.get(leaf, 0.5) if isinstance(prob, dict) else prob
        c = cost.get(leaf, 1.0) if isinstance(cost, dict) else cost
        at.add_BAS(leaf, prob=p, cost=c)
    # gates must exist before they are referenced as children: add in dependency order
    added: set[str] = set()

    def add(name: str) -> None:
        if name in added or name not in g.gates:
            return
        gtype, children = g.gates[name]
        for ch in children:
            add(ch)
        at.add_gate_logic(name, gtype, children)
        added.add(name)

    add(g.root)
    return at
