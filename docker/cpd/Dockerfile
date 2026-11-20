# Contact Plan Designer: web app and API in one container, with the SARE scenarios.
#
# CPD's own Dockerfile serves the API only (its public frontend lives on Vercel).
# Here the source checkout keeps web/, which the API mounts at "/" when present, so
# one process serves both. A single worker is required: the API keeps the loaded
# scenario in an in-memory session.
FROM python:3.13-slim

ARG CPD_REPO=https://gitlab.inria.fr/jfraire/contact-plan-designer.git
ARG CPD_REF=main

RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN git clone --depth 1 --branch "${CPD_REF}" "${CPD_REPO}" /app
WORKDIR /app
RUN pip install --no-cache-dir -e ".[web]"

# The SARE scenarios appear in the web app's scenario list next to CPD's examples.
COPY scenario/*.yaml /app/examples/

EXPOSE 7860
CMD ["uvicorn", "cpd_api.app:app", "--host", "0.0.0.0", "--port", "7860", "--workers", "1"]
