# JupyterLab with one notebook per D4.5 model, all reading the SARE scenario from CPD.
#
# Modest Toolset: free of charge, but its licence does not permit redistribution.
# It is therefore downloaded from modestchecker.net when the image is BUILT, and the
# built image must not be pushed to a public registry. Building it means accepting
# the Modest licence (https://www.modestchecker.net/downloads/).
FROM python:3.13-slim

ARG CPD_REPO=https://gitlab.inria.fr/jfraire/contact-plan-designer.git
ARG CPD_REF=main
# Version this artifact was last tested with. modestchecker.net keeps only its latest
# release, so when this one is gone the build takes the release the page offers.
ARG MODEST_VERSION=v3.1.316-g4eb76c5d9
ARG TARGETARCH

ENV DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 \
    PIP_NO_CACHE_DIR=1 \
    MPLBACKEND=Agg

RUN apt-get update \
 && apt-get install -y --no-install-recommends git curl unzip ca-certificates libgomp1 build-essential \
 && rm -rf /var/lib/apt/lists/*

# Modest (LSS and QL for routing under uncertainty, D3.3 / D4.5 #7)
RUN case "${TARGETARCH}" in arm64) arch=linux-arm64 ;; *) arch=linux-x64 ;; esac \
 && page=https://www.modestchecker.net/downloads/ \
 && zip="Modest-Toolset-${MODEST_VERSION}-${arch}.zip" \
 && if ! curl -fsSL -o /tmp/modest.zip "${page}${zip}"; then \
      zip="$(curl -fsSL "${page}" | grep -oE "Modest-Toolset-v[^\"]*-${arch}\.zip" | head -n 1)" \
      && test -n "${zip}" \
      && echo "Modest ${MODEST_VERSION} is no longer offered, using ${zip}" \
      && curl -fsSL -o /tmp/modest.zip "${page}${zip}"; \
    fi \
 && mkdir -p /opt/modest && unzip -q /tmp/modest.zip -d /opt/modest && rm /tmp/modest.zip \
 && bin="$(find /opt/modest -type f -name modest | head -n 1)" \
 && chmod +x "${bin}" && ln -s "${bin}" /usr/local/bin/modest \
 && modest --version | head -n 1
ENV MODEST=/usr/local/bin/modest

# Contact Plan Designer as a library
RUN pip install "contact-plan-designer @ git+${CPD_REPO}@${CPD_REF}"

WORKDIR /work

# D4.5 #11 attack-tree library (GPLv3 sources inside the MIT Zenodo record 14193936):
# fetched at build time into vendor/, not part of this repository. This step comes
# before the rest of the code so that code changes do not repeat the 163 MB download.
COPY demonstrator/__init__.py demonstrator/attack_trees.py ./demonstrator/
RUN python -c "from demonstrator.attack_trees import fetch_library; print(fetch_library())"

COPY pyproject.toml README.md ./
COPY demonstrator ./demonstrator
RUN pip install -e ".[lab]"

COPY models ./models
COPY scenario ./scenario
COPY notebooks ./notebooks
COPY scripts ./scripts

# Open the jupytext notebooks (notebooks/*.py) as notebooks by default.
COPY docker/lab/jupyter-settings.json /usr/local/share/jupyter/lab/settings/overrides.json

EXPOSE 8888
CMD ["jupyter", "lab", "--ip=0.0.0.0", "--port=8888", "--no-browser", "--allow-root", \
     "--IdentityProvider.token=", "--ServerApp.root_dir=/work/notebooks"]
