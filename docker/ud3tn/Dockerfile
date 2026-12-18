# µD3TN DTN node for the BPv7 fuzzing campaign (notebook 09, demonstrator/fuzz_ud3tn.py).
# Official image of D3TN GmbH, built for linux/amd64 only (emulated on arm64 hosts).
FROM registry.gitlab.com/d3tn/ud3tn-docker-images/ud3tn:v0.15.2
COPY docker/ud3tn/run.sh /run.sh
EXPOSE 4224 4242
ENTRYPOINT ["sh", "/run.sh"]
