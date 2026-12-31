#!/usr/bin/env bash
# Recopie dans l'image les fichiers de l'analyse, puis note quelles journées elle a examinées.
#   ./reprendre-analyse.sh VERSION
# VERSION : data_processed des données examinées. L'instantané en service doit être de cette version.
set -euo pipefail
cd "$(dirname "$0")"
version=${1:?indiquer la version des données examinées}
export TAG=${TAG:-dev}
cp analyse/suspectes.csv analyse/regions.geojson api/app/
cp analyse/reference/{eco2mix,parc}.csv api/app/sample/
cp analyse/reference/{attendus.json,blocs.json,blocs.csv} api/tests/reference/
next=$(mktemp)
trap 'rm -f "$next"' EXIT
docker compose build jour-electrique-api
docker compose run --rm -T jour-electrique-job-import python -m app.importer --reviewed "$version" >"$next"
cat "$next" >api/app/reviewed.json
echo "Copies à jour. Lancer ./test.sh, puis livrer : la nouvelle liste s'applique sans nouvel import."
