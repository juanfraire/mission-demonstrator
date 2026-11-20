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
# # 09 · Grammar-based BPv7 bundles for testing the DTN stack (D4.5 #9)
#
# The Bundle Protocol v7 (RFC 9171) grammar of the MOTS library drives the Fandango
# fuzzer, which generates bundles for testing standards-conformant DTN implementations.
# In the demonstrator the target is µD3TN running over the SARE contact plan from CPD
# (notebook 00); this notebook generates and encodes the bundles.
#
# The library ships two grammars: `bpv7.fan` (text form) and `bpv7_bytes.fan` (CBOR
# bytes). With Fandango 1.3.1 the bytes grammar fails on a conversion, so we generate
# with the text grammar and encode to CBOR in Python, following the structure of
# `bpv7_bytes.fan`.

# %%
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
while not (ROOT / "demonstrator").exists() and ROOT != ROOT.parent:
    ROOT = ROOT.parent

import shutil
import subprocess

import cbor2
import pandas as pd

GRAMMAR = ROOT / "models" / "d45" / "09-bpv7"
FANDANGO = shutil.which("fandango") or str(Path(sys.executable).parent / "fandango")
N = 20

# %%
r = subprocess.run([FANDANGO, "fuzz", "-f", "bpv7.fan", "-n", str(N)], cwd=GRAMMAR,
                   capture_output=True, timeout=600)
# EIDs may hold arbitrary bytes; latin-1 maps every byte to one character
bundles = [line for line in r.stdout.decode("latin-1").splitlines() if line.startswith("{")]
print(len(bundles), "bundles")
print("\n".join(bundles[:3]))


# %% [markdown]
# ## CBOR encoding (RFC 9171 layout)

# %%
def eid(text: str) -> list:
    scheme, uri = text.strip().split(" ", 1)
    return [int(scheme), uri]


def encode(bundle: str) -> bytes:
    blocks = bundle.strip()[1:-1].split("} {")   # keep empty trailing fields
    primary = blocks[0].split(" | ")
    version, flags, crc, dest, src, report, ts, lifetime = primary[:8]
    t, seq = ts.split()
    payload = blocks[-1].split(" | ")
    ptype, pnum, pflags = (int(x) for x in payload[:3])
    data = payload[3].encode("latin-1") if len(payload) > 3 else b""
    prim = cbor2.dumps([int(version), int(flags), int(crc), eid(dest), eid(src), eid(report),
                        [int(t), int(seq)], int(lifetime)])
    pay = cbor2.dumps([ptype, pnum, pflags, int(crc), data])
    return b"\x9f" + prim + pay + b"\xff"   # indefinite-length CBOR array of blocks


rows = []
for b in bundles:
    raw = encode(b)
    decoded = cbor2.loads(raw)
    rows.append({"bytes": len(raw), "blocks": len(decoded), "version": decoded[0][0],
                 "dest": decoded[0][3], "lifetime": decoded[0][7]})
df = pd.DataFrame(rows)
df.head(10)

# %%
out = ROOT / "out" / "bpv7"
out.mkdir(parents=True, exist_ok=True)
for i, b in enumerate(bundles):
    (out / f"bundle-{i:03d}.cbor").write_bytes(encode(b))
print(f"{len(bundles)} bundles written to {out.relative_to(ROOT)}")

# %% [markdown]
# **Next (on our side):** a µD3TN container fed with the SARE contact plan, and a
# harness that injects these bundles and records crashes or protocol violations.
