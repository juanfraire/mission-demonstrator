"""Grammar-based fuzzing of a µD3TN node playing a SARE ground station (D4.5 #9, D4.6).

The BPv7 grammar of the MOTS library (``models/d45/09-bpv7/bpv7.fan``) drives the
Fandango fuzzer. Each generated bundle is CBOR-encoded following RFC 9171 and injected
over MTCP into a µD3TN node that plays the CETT station of the SARE scenario: its
contacts with the three satellites come from the ION contact plan that notebook 00
exports (``out/exports/sare-st2/sare-st2.ionrc``), shifted so that the first CETT pass
starts when the campaign starts. The harness itself plays the satellites (one MTCP
listener per satellite, which the node connects to during a pass) and a local
application on CETT (an AAP 2.0 agent ``sink``).

Each bundle goes over its own MTCP connection. Its verdict is read from the node log
(µD3TN at log level 4): rejected by the parser, rejected by validation, deleted because
its lifetime expired, deleted because no route exists, delivered locally, or forwarded
to a satellite. A refused connection or a missing verdict followed by a failed liveness
probe counts as a crash or hang. Independently of the node, ``rfc_issues`` lists the
RFC 9171 requirements each bundle violates, so accepted-but-invalid bundles show up.

Node: ``docker compose up -d ud3tn`` (image ``registry.gitlab.com/d3tn/ud3tn-docker-
images/ud3tn:v0.15.2``), which writes its log to ``out/ud3tn/ud3tn.log``.

    python -m demonstrator.fuzz_ud3tn --n 2000 --seed 4224
"""
from __future__ import annotations

import argparse
import collections
import csv
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field, replace
from pathlib import Path

import cbor2

REPO = Path(__file__).resolve().parents[1]
GRAMMAR = REPO / "models" / "d45" / "09-bpv7"
IONRC = REPO / "out" / "exports" / "sare-st2" / "sare-st2.ionrc"
OUT = REPO / "out" / "ud3tn"
IMAGE = "registry.gitlab.com/d3tn/ud3tn-docker-images/ud3tn:v0.15.2"

# SARE node numbers (demonstrator/sare.py, ION export) -> dtn node IDs on the testbed
NODES = {1: "dtn://leo0.sare/", 2: "dtn://leo1.sare/", 3: "dtn://leo2.sare/",
         101: "dtn://cett.sare/", 102: "dtn://tolhuin.sare/"}
STATION = 101
SINK = "sink"                      # AAP 2.0 agent on the node: dtn://cett.sare/sink
DTN_EPOCH = 946684800              # 2000-01-01T00:00:00Z in Unix seconds


def dtn_now_ms() -> int:
    return int((time.time() - DTN_EPOCH) * 1000)


# --------------------------------------------------------------------------------------
# Bundles: grammar text form -> fields -> CBOR
# --------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Bundle:
    """One bundle in the field layout of ``bpv7.fan``. EIDs are dtn SSPs ('none' or '//...')."""
    dst: str
    src: str
    rpt: str
    time: int
    seq: int
    lifetime: int
    data: bytes = b""
    version: int = 7
    flags: int = 0
    crc: int = 0
    ptype: int = 1
    pnum: int = 1
    pflags: int = 0
    origin: str = "grammar"
    name: str = ""


_TEXT = re.compile(
    rb"\{(\d+) \| (\d+) \| (\d+) \| 1 (\S+) \| 1 (\S+) \| 1 (\S+) \| (\d+) (\d+) \| (\d+)\} "
    rb"\{\} \{(\d+) \| (\d+) \| (\d+) \| (.*)\}", re.S)


def parse(text: bytes, name: str = "") -> Bundle:
    """Parse one Fandango output of ``bpv7.fan`` (raw bytes, payload may be binary)."""
    m = _TEXT.fullmatch(text.strip(b"\n"))
    if not m:
        raise ValueError(f"not a bpv7.fan bundle: {text[:80]!r}")
    g = m.groups()
    return Bundle(version=int(g[0]), flags=int(g[1]), crc=int(g[2]),
                  dst=g[3].decode("latin-1"), src=g[4].decode("latin-1"),
                  rpt=g[5].decode("latin-1"), time=int(g[6]), seq=int(g[7]),
                  lifetime=int(g[8]), ptype=int(g[9]), pnum=int(g[10]), pflags=int(g[11]),
                  data=g[12], name=name)


def generate(n: int, seed: int, cache: Path | None = None) -> list[Bundle]:
    """Run Fandango on ``bpv7.fan`` with a fixed seed; one file per bundle (cached)."""
    cache = cache or OUT / f"grammar-seed{seed}-n{n}"
    if not (cache.exists() and len(list(cache.glob("*.txt"))) == n):
        shutil.rmtree(cache, ignore_errors=True)
        exe = shutil.which("fandango") or str(Path(sys.executable).parent / "fandango")
        subprocess.run([exe, "fuzz", "-f", "bpv7.fan", "-n", str(n), "--random-seed", str(seed),
                        "--progress-bar", "off", "-d", str(cache)], cwd=GRAMMAR, check=True,
                       capture_output=True, timeout=1800,
                       env={**os.environ, "PYTHONHASHSEED": str(seed)})
    files = sorted(cache.glob("*.txt"))
    return [parse(f.read_bytes(), name=f"g{i:04d}") for i, f in enumerate(files)]


def eid_cbor(ssp: str, none_as_text: bool = False):
    """dtn EID as RFC 9171 4.2.5.1.1: [1, 0] for dtn:none, [1, text] otherwise."""
    if ssp == "none" and not none_as_text:
        return [1, 0]
    return [1, ssp]


def _crc32c(data: bytes) -> int:
    from pyd3tn.crc import crc32_c
    return crc32_c(data)


def encode(b: Bundle, none_as_text: bool = False, bad_crc: bool = False) -> bytes:
    """CBOR encoding (RFC 9171 4.1-4.3): indefinite array of primary + payload block.

    ``crc`` 0 (the grammar's only value) means no CRC; 2 adds a CRC-32C to the primary
    block (boundary cases only), and ``bad_crc`` flips it.
    """
    e = lambda s: eid_cbor(s, none_as_text)  # noqa: E731
    fields = [b.version, b.flags, b.crc, e(b.dst), e(b.src), e(b.rpt), [b.time, b.seq], b.lifetime]
    if b.crc == 2:
        blank = bytes([0x89]) + b"".join(cbor2.dumps(f) for f in fields) + b"\x44\0\0\0\0"
        crc = _crc32c(blank) ^ (1 if bad_crc else 0)
        prim = cbor2.dumps(fields + [crc.to_bytes(4, "big")])
    else:
        prim = cbor2.dumps(fields)
    pay = cbor2.dumps([b.ptype, b.pnum, b.pflags, 0, b.data])
    return b"\x9f" + prim + pay + b"\xff"


# µD3TN v0.15.2 accepts node names made of [A-Za-z0-9._-] only (components/ud3tn/eid.c,
# eidstr_dtn_is_valid); RFC 9171 takes node-name from the RFC 3986 reg-name, which also
# allows '~', pct-encoded octets and sub-delims.
_UD3TN_NODE = re.compile(r"[A-Za-z0-9._-]+")


# The CLA receive buffer of µD3TN v0.15.2 holds 64 bytes (CLA_RX_BUFFER_SIZE in
# include/cla/cla_contact_rx_task.h) and each EID must fit in it whole: a longer EID
# item makes the node reset its parsers ("RX buffer is full and does not clear").
RX_BUFFER = 64


def eid_notes(ssp: str) -> list[str]:
    """Properties of a dtn EID that µD3TN treats differently from RFC 9171 (not violations)."""
    if ssp == "none":
        return []
    out = []
    node = ssp[2:].split("/", 1)[0]
    if node == "":
        out.append("empty node-name")
    elif not _UD3TN_NODE.fullmatch(node):
        out.append("node-name outside [A-Za-z0-9._-]")
    if len(cbor2.dumps([1, ssp])) > RX_BUFFER:
        out.append(f"EID longer than the {RX_BUFFER}-byte CLA RX buffer")
    return out


def rfc_issues(b: Bundle, none_as_text: bool = False, bad_crc: bool = False) -> list[str]:
    """RFC 9171 MUST-level requirements the encoded bundle violates."""
    out = []
    if b.crc == 0:
        out.append("primary CRC type 0 without BIB (4.3.1)")
    if bad_crc:
        out.append("primary CRC mismatch (4.2.1)")
    if b.src == "none" and not (b.flags & 0x04):
        out.append("anonymous source without must-not-fragment flag (4.2.3)")
    if b.time == 0:
        out.append("creation time 0 without Bundle Age block (4.2.7)")
    if none_as_text and "none" in (b.dst, b.src, b.rpt):
        out.append("dtn:none encoded as text string (4.2.5.1.1)")
    for s in (b.dst, b.src, b.rpt):
        if s != "none" and s.count("/") < 3:
            out.append("dtn EID without name-delim '/' (4.2.5.1.1)")
            break
    return out


@dataclass
class Case:
    """A bundle to inject: its encoding, the population it belongs to and its labels."""
    name: str
    population: str
    raw: bytes
    bundle: Bundle | None = None
    issues: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


def make_case(b: Bundle, population: str, none_as_text=False, bad_crc=False, name=None) -> Case:
    notes = sorted({n for s in (b.dst, b.src, b.rpt) for n in eid_notes(s)})
    if b.dst == "none":
        notes.append("destination dtn:none")
    return Case(name or b.name, population, encode(b, none_as_text, bad_crc), b,
                rfc_issues(b, none_as_text, bad_crc), notes)


def boundary_cases(now_ms: int) -> list[Case]:
    """Extremes of each production of ``bpv7.fan`` (plus a few beyond it, marked '+')."""
    U32 = 2**32 - 1
    base = Bundle(dst=f"//cett.sare/{SINK}", src="//leo1.sare/", rpt="none",
                  time=now_ms, seq=0, lifetime=3_600_000, data=b"sare", origin="boundary")
    n = iter(range(1, 1000))          # distinct sequence numbers: µD3TN drops duplicates
    B = lambda name, **kw: replace(base, name=name, **{"seq": next(n), **kw})  # noqa: E731
    vchars = "".join(chr(c) for c in range(0x21, 0x7F))
    cases = [
        make_case(B("deliver-cett-sink"), "boundary"),
        make_case(B("forward-leo0", dst="//leo0.sare/sar"), "boundary"),
        make_case(B("forward-leo0-node-id", dst="//leo0.sare/"), "boundary"),
        make_case(B("no-route", dst="//tolhuin.sare/"), "boundary"),
        make_case(B("dst-none", dst="none"), "boundary"),
        make_case(B("dst-none-as-text", dst="none"), "boundary", none_as_text=True),
        make_case(B("src-none", src="none"), "boundary"),
        make_case(B("src-none-as-text", src="none"), "boundary", none_as_text=True),
        make_case(B("rpt-none-as-text"), "boundary", none_as_text=True),
        make_case(B("+src-none-mnf", src="none", flags=0x04), "boundary"),
        make_case(B("dst-empty-node", dst="///"), "boundary"),
        make_case(B("src-empty-node", src="///"), "boundary"),
        make_case(B("dst-node-pct", dst="//%41/x"), "boundary"),
        make_case(B("dst-node-subdelim", dst="//a;b=c/x"), "boundary"),
        make_case(B("dst-node-tilde", dst="//leo0~a/x"), "boundary"),
        make_case(B("dst-demux-all-vchar", dst=f"//leo0.sare/{vchars}"), "boundary"),
        make_case(B("dst-long-node", dst="//" + "a" * 4096 + "/x"), "boundary"),
        make_case(B("+dst-no-delim", dst="//leo0.sare"), "boundary"),
        make_case(B("time-0", time=0), "boundary"),
        make_case(B("time-max-uint32", time=U32), "boundary"),
        make_case(B("seq-max-uint32", seq=U32), "boundary"),
        make_case(B("lifetime-0", lifetime=0), "boundary"),
        make_case(B("lifetime-max-uint32", lifetime=U32), "boundary"),
        make_case(B("payload-empty", data=b""), "boundary"),
        make_case(B("payload-64KiB", data=bytes(range(256)) * 256), "boundary"),
        make_case(B("+crc32c", crc=2), "boundary"),
        make_case(B("+crc32c-wrong", crc=2), "boundary", bad_crc=True),
    ]
    # malformed frames around otherwise deliverable bundles (fresh sequence numbers)
    good = lambda: encode(B("frame"))  # noqa: E731
    cases += [
        Case("+truncated", "boundary", good()[:40], issues=["truncated CBOR"]),
        Case("+trailing-garbage", "boundary", good() + b"\x00\xff\x00",
             notes=["3 bytes after the bundle in the MTCP frame"]),
        Case("+not-cbor-array", "boundary", b"\x07" + good(), issues=["not a CBOR array"]),
    ]
    return cases


# --------------------------------------------------------------------------------------
# Node: configuration (AAP 2.0), satellites and sink (harness side), injection (MTCP)
# --------------------------------------------------------------------------------------

@dataclass
class Node:
    host: str = os.environ.get("UD3TN_HOST", "127.0.0.1")
    mtcp_port: int = int(os.environ.get("UD3TN_MTCP_PORT", 4224))
    aap2_port: int = int(os.environ.get("UD3TN_AAP2_PORT", 4242))
    log: Path = Path(os.environ.get("UD3TN_LOG", OUT / "ud3tn.log"))
    # address under which the node reaches this harness (the satellites' MTCP listeners)
    neighbour_host: str = os.environ.get("UD3TN_NEIGHBOUR_HOST", "host.docker.internal")
    neighbour_port: int = int(os.environ.get("UD3TN_NEIGHBOUR_PORT", 4225))
    eid: str = NODES[STATION]


def reachable(node: Node, timeout: float = 2.0) -> str | None:
    """None if the node answers on MTCP and AAP 2.0 and its log is readable, else why not."""
    for port in (node.mtcp_port, node.aap2_port):
        try:
            socket.create_connection((node.host, port), timeout=timeout).close()
        except OSError as e:
            return f"no µD3TN at {node.host}:{port} ({e.strerror or e})"
    if not node.log.exists():
        return f"node log {node.log} not found (the ud3tn service writes it to out/ud3tn/)"
    return None


def aap2_alive(node: Node) -> bool:
    from ud3tn_utils.aap2 import AAP2TCPClient
    try:
        with AAP2TCPClient(address=(node.host, node.aap2_port)) as c:
            return bool(c.node_eid)
    except Exception:
        return False


def export_plan(path: Path = IONRC) -> Path:
    """Write the ST2 contact plan as notebook 00 does, for a run without that notebook."""
    from cpd.io import write_ion

    from . import plan as P, sare
    scenario = sare.write(REPO / "out" / "scenario" / "sare-st2.yaml", formation="ST", sep_deg=2)
    path.parent.mkdir(parents=True, exist_ok=True)
    write_ion(P.network_plan(P.compute(scenario)), path)
    return path


def ion_contacts(path: Path = IONRC, station: int = STATION) -> dict[int, list[tuple]]:
    """{satellite: [(start s, end s, rate B/s), ...]} for the station, from an ionrc."""
    if path == IONRC and not path.exists():
        export_plan(path)
    out = collections.defaultdict(list)
    for line in path.read_text().splitlines():
        p = line.split()
        if len(p) == 7 and p[:2] == ["a", "contact"] and int(p[4]) == station:
            out[int(p[5])].append((int(p[2]), int(p[3]), int(p[6])))
    return {k: sorted(v) for k, v in sorted(out.items())}


def configure(node: Node, contacts: dict[int, list[tuple]], lead: float = 2.0,
              delete_only: bool = False) -> dict:
    """Load the station's SARE contacts into the node, first pass starting in ``lead`` s.

    Existing contacts with the satellites are deleted first; ``delete_only`` stops there
    (end of a campaign: the node then closes its links to the harness).
    """
    from ud3tn_utils.aap2 import (AAP2TCPClient, AuthType, BundleADU, BundleADUFlags,
                                  ResponseStatus)
    from ud3tn_utils.config import LegacyConfigMessage, RouterCommand, make_contact
    t0 = min(c[0] for cs in contacts.values() for c in cs)
    plan = {}
    with AAP2TCPClient(address=(node.host, node.aap2_port)) as a:
        a.configure(agent_id="fuzz-config", auth_type=AuthType.AUTH_TYPE_BUNDLE_DISPATCH)
        for k, (sat, cs) in enumerate(contacts.items()):
            cla = f"mtcp:{node.neighbour_host}:{node.neighbour_port + k}"
            msgs = [LegacyConfigMessage(NODES[sat], cla, type=RouterCommand.DELETE),
                    LegacyConfigMessage(NODES[sat], cla, contacts=[
                        make_contact(s - t0 + lead, e - s, r) for s, e, r in cs])]
            if delete_only:
                msgs = msgs[:1]
            for m in msgs:
                data = bytes(m)
                a.send_adu(BundleADU(dst_eid=node.eid + "config", payload_length=len(data),
                                     adu_flags=[BundleADUFlags.BUNDLE_ADU_WITH_BDM_AUTH]), data)
                status = a.receive_response().response_status
                if m.type == RouterCommand.ADD and status != ResponseStatus.RESPONSE_STATUS_SUCCESS:
                    raise RuntimeError(f"µD3TN refused the contacts of {NODES[sat]}: {status}")
            plan[NODES[sat]] = {"cla": cla, "passes": len(cs), "first_pass_s": cs[0][0] - t0 + lead,
                                "first_pass_len_s": cs[0][1] - cs[0][0]}
    return plan


class Harness:
    """The satellites (MTCP listeners) and the CETT application (AAP 2.0 sink agent)."""

    def __init__(self, node: Node, n_sats: int):
        from ud3tn_utils.aap2 import AAP2TCPClient
        self.received = collections.defaultdict(list)    # node EID -> [bundle bytes]
        self.delivered = []                              # (source EID, payload)
        self._socks, self._stop = [], threading.Event()
        for k in range(n_sats):
            s = socket.socket()
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind(("0.0.0.0", node.neighbour_port + k))
            s.listen()
            s.settimeout(0.5)
            self._socks.append(s)
            threading.Thread(target=self._listen, args=(s, NODES[k + 1]), daemon=True).start()
        self.sink = AAP2TCPClient(address=(node.host, node.aap2_port))
        self.sink.connect()
        self.sink.configure(SINK, subscribe=True)
        threading.Thread(target=self._sink, daemon=True).start()

    def _listen(self, srv, eid):
        # one thread per connection: a node that already ran a campaign also reconnects
        # for its earlier contacts, and that idle connection must not block the live one
        while not self._stop.is_set():
            try:
                conn, _ = srv.accept()
            except OSError:
                continue
            threading.Thread(target=self._receive, args=(conn, eid), daemon=True).start()

    def _receive(self, conn, eid):
        from pyd3tn.mtcp import MTCPSocket
        m = MTCPSocket(conn, timeout=None)
        conn.settimeout(1.0)
        while not self._stop.is_set():
            try:
                self.received[eid].append(m.recv_bundle())
            except TimeoutError:
                continue
            except Exception:
                break
        conn.close()

    def _sink(self):
        from ud3tn_utils.aap2 import ResponseStatus
        while not self._stop.is_set():
            try:
                # receive_adu() of ud3tn-utils 0.15.2 reads the payload with a single
                # recv(), which truncates large ADUs; read it in full instead
                adu = self.sink.receive_msg().adu
                data = self.sink._receive_all(adu.payload_length)
                self.delivered.append((adu.src_eid, data))
                self.sink.send_response_status(ResponseStatus.RESPONSE_STATUS_SUCCESS)
            except Exception:
                break

    def close(self):
        self._stop.set()
        for s in self._socks:
            s.close()
        try:
            self.sink.disconnect()
        except Exception:
            pass


# verdicts, in the order a bundle goes through the node
MARKERS = [
    ("rejected: parse error", re.compile(r"RX: Parser failed")),
    ("rejected: RX buffer reset", re.compile(r"RX buffer is full")),
    ("rejected: validation", re.compile(r"Validation of bundle .* failed")),
    ("discarded: duplicate", re.compile(r"was already delivered, discarding")),
    ("deleted: lifetime expired", re.compile(r"Deleting bundle .*: Lifetime Expired")),
    ("deleted: no route", re.compile(r"Deleting bundle .*: Forwarding Failed")),
    ("deleted: no local agent", re.compile(r"No agent registered for sink_id")),
    ("delivered locally", re.compile(r"Received local bundle")),
    ("forwarded", re.compile(r"TX of bundle .* OK")),
    ("routed to a later contact", re.compile(r"RouterAgent: Bundle 0x[0-9a-f]+ \[ OK \]")),
]
ACCEPTED = {"discarded: duplicate", "deleted: lifetime expired", "deleted: no route",
            "deleted: no local agent", "delivered locally", "forwarded",
            "routed to a later contact"}
# µD3TN logs nothing when it drops a bundle with a wrong CRC (components/bundle7/parser.c,
# by design), an incomplete bundle or a frame that starts with neither a BPv6 nor a BPv7
# header; those end as "discarded silently" once the node has answered a liveness probe.


class LogTail:
    def __init__(self, path: Path):
        self.path, self.pos = path, path.stat().st_size

    def read(self) -> list[str]:
        with self.path.open("rb") as f:
            f.seek(self.pos)
            data = f.read()
        cut = data.rfind(b"\n") + 1                  # complete lines only
        self.pos += cut
        return data[:cut].decode("utf-8", "replace").splitlines()


def verdict_of(lines: list[str]) -> str | None:
    hits = [v for v, rx in MARKERS if any(rx.search(ln) for ln in lines)]
    if not hits:
        return None
    for v in ("forwarded", "deleted: no local agent", "delivered locally"):
        if v in hits:
            return v
    return hits[0]


def inject(node: Node, case: Case, tail: LogTail, timeout: float = 3.0) -> dict:
    """Send one bundle on a fresh MTCP connection and classify it from the node log."""
    t = time.monotonic()
    try:
        s = socket.create_connection((node.host, node.mtcp_port), timeout=timeout)
    except OSError as e:
        return {"verdict": "node unreachable", "detail": str(e), "lines": []}
    lines, dropped = [], False
    try:
        s.sendall(cbor2.dumps(case.raw))                 # MTCP: one CBOR byte string
        v = None
        while time.monotonic() - t < timeout:
            lines += tail.read()
            v = verdict_of(lines)
            if v and v != "routed to a later contact":
                break
            time.sleep(0.01)
        s.setblocking(False)
        try:
            dropped = s.recv(1) == b""
        except BlockingIOError:
            pass
        except OSError:
            dropped = True
    finally:
        s.close()
    # wait for the node to tear the connection down, so the next window starts clean
    end = time.monotonic() + timeout
    teardown = "Terminating contact link manager"
    while time.monotonic() < end and not any(teardown in ln for ln in lines):
        lines += tail.read()
        time.sleep(0.01)
    v = verdict_of(lines)
    if v is None:
        v = "discarded silently" if aap2_alive(node) else "node hang or crash"
    return {"verdict": v, "dropped_by_node": dropped, "lines": lines}


# --------------------------------------------------------------------------------------
# Campaign
# --------------------------------------------------------------------------------------

def populations(n: int, seed: int, now_ms: int) -> list[Case]:
    """Grammar bundles as generated, the same rebased to the current time, boundary cases."""
    gen = generate(n, seed)
    cases = [make_case(b, "grammar") for b in gen]
    cases += [make_case(replace(b, time=now_ms + i, name=f"r{i:04d}", origin="rebased"), "rebased")
              for i, b in enumerate(gen)]
    return boundary_cases(now_ms) + cases            # boundary first: during the first pass


def campaign(n: int = 2000, seed: int = 4224, node: Node | None = None, timeout: float = 3.0,
             label: str | None = None, progress: bool = True) -> dict:
    node = node or Node()
    why = reachable(node)
    if why:
        raise RuntimeError(why)
    OUT.mkdir(parents=True, exist_ok=True)
    label = label or time.strftime("%Y%m%d-%H%M%S")
    contacts = ion_contacts()
    harness = Harness(node, n_sats=len(contacts))
    plan = configure(node, contacts)
    time.sleep(3)                                     # let the first CETT pass open
    start_pos = node.log.stat().st_size
    tail = LogTail(node.log)
    cases = populations(n, seed, dtn_now_ms())
    rows = []
    t0 = time.monotonic()
    for i, c in enumerate(cases):
        r = inject(node, c, tail, timeout)
        rows.append({"name": c.name, "population": c.population, "bytes": len(c.raw),
                     "verdict": r["verdict"], "dropped_by_node": r.get("dropped_by_node", False),
                     "rfc_issues": "; ".join(c.issues), "notes": "; ".join(c.notes),
                     "dst": c.bundle.dst if c.bundle else "",
                     "src": c.bundle.src if c.bundle else ""})
        if r["verdict"] in ("node unreachable", "node hang or crash"):
            print(f"{c.name}: {r['verdict']}, stopping", file=sys.stderr)
            break
        if progress and (i + 1) % 250 == 0:
            print(f"  {i + 1}/{len(cases)} bundles, {time.monotonic() - t0:.0f} s", file=sys.stderr)
    time.sleep(1)
    # remove the contacts before the satellites go away, so that the node closes its MTCP
    # links now; otherwise a stale link (kept open by the Docker port proxy) would swallow
    # the forwarded bundles of the next campaign
    configure(node, contacts, delete_only=True)
    time.sleep(2)
    harness.close()
    alive = aap2_alive(node)
    with node.log.open("rb") as f:
        f.seek(start_pos)
        (OUT / f"campaign-{label}.log").write_bytes(f.read())
    with (OUT / f"campaign-{label}.csv").open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)
    summary = summarize(rows, harness, plan, alive)
    summary.update(label=label, n=n, seed=seed, image=IMAGE, node=node.eid,
                   seconds=round(time.monotonic() - t0, 1))
    (OUT / f"campaign-{label}.json").write_text(json.dumps(summary, indent=2))
    return summary


def summarize(rows: list[dict], harness: Harness, plan: dict, alive: bool) -> dict:
    by_pop = collections.defaultdict(collections.Counter)
    for r in rows:
        by_pop[r["population"]][r["verdict"]] += 1
    accepted_invalid = collections.Counter()
    for r in rows:
        if r["verdict"] in ACCEPTED:
            for issue in filter(None, r["rfc_issues"].split("; ")):
                accepted_invalid[issue] += 1
    rejected_valid = collections.Counter(
        r["notes"] or "no RFC issue besides CRC type 0" for r in rows
        if r["verdict"].startswith("rejected") and r["rfc_issues"] in
        ("", "primary CRC type 0 without BIB (4.3.1)"))
    return {
        "bundles": len(rows),
        "verdicts": {p: dict(sorted(c.items())) for p, c in by_pop.items()},
        "dropped_by_node": sum(r["dropped_by_node"] for r in rows),
        "crash_or_hang": sum(r["verdict"] in ("node unreachable", "node hang or crash")
                             for r in rows),
        "node_alive_after": alive,
        "accepted_despite_rfc_issue": dict(accepted_invalid),
        "rejected_without_rfc_issue": dict(rejected_valid),
        "forwarded_to_satellites": {k: len(v) for k, v in harness.received.items()},
        "delivered_to_sink": len(harness.delivered),
        "boundary": {r["name"]: r["verdict"] for r in rows if r["population"] == "boundary"},
        "contacts": plan,
    }


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--n", type=int, default=2000, help="grammar bundles (default 2000)")
    ap.add_argument("--seed", type=int, default=4224)
    ap.add_argument("--timeout", type=float, default=3.0)
    ap.add_argument("--label")
    a = ap.parse_args(argv)
    s = campaign(a.n, a.seed, timeout=a.timeout, label=a.label)
    print(json.dumps({k: v for k, v in s.items() if k != "contacts"}, indent=2))


if __name__ == "__main__":
    main()
