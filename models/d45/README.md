# D4.5 MOTS library models used by the demonstrator

Files taken from the attachments of Deliverable D4.5 "Artifact: MOTS Library" (v1.0,
submitted 2026-11-20; sources in the USAAR `mission-deliverables` repository), by
D4.5 entry number. They keep the licences of their authors.

| Dir | D4.5 entry | Authors | Source / licence |
|---|---|---|---|
| `01-counter/` | #1 PRISM probabilistic counter | IISG (Zhang, Turrini) | D4.5 attachment `counter.pm` |
| `02-transponder/` | #2 transponder ⟨A,R,E,F,P⟩ | UNC (Fraire, Madoery) | D4.5 `transponder-model.zip`; MIT (stated in the YAML) |
| `03-scheduler/` | #3 GomX-4A resource-aware scheduler | USAAR, UNC | D4.5 `resource-aware-scheduling.zip`; MIT, agreed with G. Stock on 19 Dec 2026 (`LICENSE` added here, and the README's licence section updated to match) |
| `04-fault-tree/` | #4 constellation fault tree (SysML, SAFEST) | RWTH (Metzler, Noll) | D4.5 `SAFEST-Code.sysml`; `SAFEST_FT.json`, the generated fault tree in Storm JSON, from T. Noll (18 Dec 2026, regenerated with the AND root of the SysML source; first version 25 Nov 2026) |
| `05-error-model/` | #5 constellation error model (AADL/SLIM, COMPASS) | RWTH (Metzler, Noll) | D4.5 `COMPASS-Code.slim`, `.propxml`; `COMPASS_FT.json`, the generated fault tree in Storm JSON, from T. Noll (18 Dec 2026; first version 25 Nov 2026). One event corrected here: in AND gate `e38`, basic event `e38-2` read `Sat2 ISL`, which made the gate a superset of another cut set; it now reads `Sat1 ISL`, and the tree then matches the SAFEST tree in all 2^14 component states |
| `07-routing/` | #7 routing in uncertain DTNs (D3.3) | UNC, UT, USAAR | `cp2modest.py` and `ex_minimal.modest` from the D3.3 artifact, Zenodo 10.5281/zenodo.18507793 (MIT) |
| `08-lora/` | #8 multi-gateway LoRaWAN DtS-IoT | UNC (Henn et al.) | D4.5 `lora-simulator.zip`; MIT |
| `09-bpv7/` | #9 BPv7 grammar for Fandango | D4.5 contributors | D4.5 `bpv7.fan`, `bpv7_bytes.fan` |
| `10-cubesat-attack-tree/` | #10 CubeSat attack tree (Galileo) | UT / DTU | D4.5 `CubeSAT.galileo` |

Not stored here:

- #6 Contact Plan Designer: installed from https://gitlab.inria.fr/jfraire/contact-plan-designer (MIT).
- #11 MITRE ATT&CK attack-tree library: fetched at build time from Zenodo record
  14193936 into `vendor/mitre-at/` (the record is MIT; the Python sources carry a
  GPLv3 header).
- Modest Toolset: downloaded at image build time from https://www.modestchecker.net/
  (free, not redistributable).
