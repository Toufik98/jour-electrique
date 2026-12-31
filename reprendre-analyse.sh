#!/usr/bin/env bash
# Recopie dans l'image les fichiers de l'analyse, puis note quelles journées elle a examinées.
#   ./reprendre-analyse.sh           les listes ont changé, pas les données examinées : aucun import nécessaire
#   ./reprendre-analyse.sh VERSION   nouvelle version des données (data_processed), déjà importée et en service
set -euo pipefail
cd "$(dirname "$0")"
version=${1:-}
export TAG=${TAG:-dev}
cp analyse/{suspectes.csv,sommes_masquees.csv,regions.geojson} api/app/
cp analyse/reference/{eco2mix,parc}.csv api/app/sample/
cp analyse/reference/{attendus.json,blocs.json,blocs.csv} api/tests/reference/
if [ -z "$version" ]; then
  python3 - <<'PY'
import hashlib
import json
from pathlib import Path

app = Path("api/app")
file = app / "reviewed.json"
hashes = {key: hashlib.sha256((app / name).read_bytes()).hexdigest()
          for key, name in (("suspects_sha256", "suspectes.csv"), ("masked_sums_sha256", "sommes_masquees.csv"))}
file.write_text(json.dumps(hashes | {key: value for key, value in json.loads(file.read_text()).items() if key not in hashes},
                           indent=1) + "\n")
PY
else
  next=$(mktemp)
  trap 'rm -f "$next"' EXIT
  docker compose build jour-electrique-api
  docker compose run --rm -T jour-electrique-job-import python -m app.importer --reviewed "$version" >"$next"
  cat "$next" >api/app/reviewed.json
fi
echo "Copies à jour. Lancer ./test.sh, puis livrer : les nouvelles listes s'appliquent sans nouvel import."
