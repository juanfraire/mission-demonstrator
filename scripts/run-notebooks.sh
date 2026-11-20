#!/usr/bin/env bash
# Execute every notebook headlessly (smoke test of the whole chain).
# Executed copies go to out/nb/<name>.ipynb; the source .py files are not modified.
set -euo pipefail
cd "$(dirname "$0")/../notebooks"
mkdir -p ../out/nb
status=0
for nb in [0-9][0-9]-*.py; do
  name="${nb%.py}"
  if jupytext --to ipynb --execute "$nb" -o "../out/nb/${name}.ipynb" > "../out/nb/${name}.log" 2>&1; then
    echo "ok    ${name}"
  else
    echo "FAIL  ${name} (see out/nb/${name}.log)"
    status=1
  fi
done
exit $status
