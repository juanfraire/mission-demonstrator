#!/bin/sh
# µD3TN as the SARE CETT ground station (node 101 of the ION export): MTCP on 4224,
# AAP 2.0 over TCP on 4242 (the harness loads the contacts through it), debug log
# (level 4, needed to read per-bundle verdicts) mirrored to /log/ud3tn.log.
mkdir -p /log
exec /ud3tn \
  -e "${UD3TN_EID:-dtn://cett.sare/}" \
  -c "mtcp:*,4224" \
  -A 0.0.0.0 -P 4242 \
  -L 4 \
  2>&1 | tee /log/ud3tn.log
