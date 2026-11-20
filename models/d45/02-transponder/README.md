# Transponder abstraction ⟨A, R, E, F, P⟩

A five-part parametric model of a space transponder, developed in MISSION
(H2020 MSCA-RISE, GA 101008233) for Deliverable D3.4 "Link Models for
Efficiency" and contributed to the MOTS Library (D4.5).

- **A**, availability: max range, antenna cone or field of regard, elevation
  mask, occluding bodies, acquisition time.
- **R**, rate and coding: nominal rate(s), modulation and coding set, code
  rate, rate adaptivity.
- **E**, error recovery: FEC family, frame check and discard policy, presence
  or absence of link-layer retransmission, shape of the residual error process.
- **F**, flow control: backpressure, duty-cycle or regulatory limiter, buffer
  depth.
- **P**, power states: transmit, receive, idle and off draw; warm-up,
  cool-down and slew transitions; the attitude the link requires.

The split matters because each part has a single consumer. A and R place a
contact on a timeline, which is all a geometric tool ever needed. E and F decide
how much of that timeline becomes delivered data. P decides what it costs in
joules. Keeping only A and R silently assumes the link delivers at its nominal
rate for the whole window at fixed power.

## Files

| File | Content |
|---|---|
| `transponder-arefp.yaml` | The model: field reference, the three transponder families, a worked instance of the P part on a reference 6U nanosatellite, and the recommended operating points per regime. |
| `README.md` | This file. |

## What the YAML contains

1. **`fields`**: the meaning and units of every key in the five parts. Keys
   under A use the same names as the `constraints:` block of a Contact Plan
   Designer node.
2. **`families`**: the three transponder families reviewed in D3.4, filled in
   at class level. Device-specific numbers are `null` and come from the
   datasheet.
   - `rf-miniaturised`: nano- and small-platform RF transponders. CCSDS-family
     coding with a frame check that discards on failure; no retransmission
     state; no flow control. The transponder is a bit pipe.
   - `fso`: small-platform optical terminals. Narrow beam, a pointing and
     acquisition window paid before data flows, bursty correlated outages.
   - `lpwan-dts-iot`: LoRa / LR-FHSS class direct-to-satellite IoT terminals.
     The one family with a real link-layer ARQ (confirmed uplinks) and a real
     flow limiter (regulatory duty cycle), both cheap in bits and expensive in
     energy.
3. **`instances.reference-nanosat-6u`**: the P part instantiated with the
   configuration that also drives the D1.3 resource-aware scheduler (platform
   background, two radios, two payloads, per-attitude solar charge and slew
   times). The two deliverables share these numbers by construction.
4. **`regimes`**: the recommended error-recovery and flow-control structure per
   regime, indexed by the round-trip budget N_rt = T_contact / RTT.

## How each part is consumed

**A into a contact plan.** Copy the A keys of a node into its `constraints:`
block in a CPD scenario:

```yaml
nodes:
  - id: 1
    name: LEO-Sat
    type: orbiter
    central-body: Earth
    elements: { altitude-km: 600, inclination-deg: 51.6, raan-deg: 0, true-anomaly-deg: 0 }
    data-rate-bps: 1000            # from R
    constraints: { max-range-km: 5000, boresight: nadir, half-cone-deg: 60 }   # from A
```

CPD then computes light-time-corrected, per-direction transmit windows and
exports them to ION (`.ionrc`), HDTN, IETF TVR, A-SABR and IPN-V.

**P into an energy-aware schedule.** The P keys map one to one onto the D1.3
scheduler configuration (`runner/config/defaults.toml`): `draw-mw.tx` is
`power_demand` of the activity, `warmup-s` and `cooldown-s` are `warmup` and
`cooldown`, `attitude` selects the `[[attitudes]]` entry, and `slew-s` is
its `slewing_to` and `slewing_from`. `platform.background-draw-mw` and
`platform.slew-draw-mw` are `[power]`.

**E and F into a protocol operating point.** Compute N_rt for the link from the
contact duration and the round-trip time, look up the matching entry in
`regimes`, and read off whether recovery can be reactive or must be proactive,
and whether flow control can be closed-loop or must be derived from the plan.
The family fixes the coding and the power model; the regime fixes the recovery
and flow-control structure.

## Composition

The tuple is shaped as a component signature. It sits alongside the D1.3
battery models in the same library and is expressible in the WP4 integration
formalism (IOModest / IO-JANI), so that a transponder, a battery and a schedule
compose into one mission-level model. D3.5 extends exactly one slot: the
dependable link models refine E without touching A, R, F or P.

## Provenance and references

- MISSION D3.4, "Link Models for Efficiency", Sections 8 (transponder link
  models, T3.5) and 9 (link protocol optimisation for efficiency, T3.6).
- MISSION D1.3, "Resource-Aware Scheduling", for the reference nanosatellite
  power configuration and the battery models.
- Contact Plan Designer: https://gitlab.inria.fr/jfraire/contact-plan-designer,
  hosted at https://contact-plan-designer.space/.
- S. M. Henn, J. A. Fraire, N. Accettura, S. Céspedes, H. Hermanns,
  "Multi-Gateway LoRaWAN Throughput Modeling in Direct-to-Satellite IoT
  Constellations", preprint, https://laas.hal.science/hal-04749023 (the
  measured basis of the LPWAN family).
- CCSDS 131.0-B, TM Synchronization and Channel Coding (the RF family's coding).

## License

MIT, as for Contact Plan Designer.
