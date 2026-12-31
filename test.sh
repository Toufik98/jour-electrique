#!/usr/bin/env bash
# Tests de l'image, puis essai de l'ensemble sur l'extrait de référence. Identique sur le poste et en CI.
# Remplace l'instance locale si elle tourne, avec ses données.
set -euo pipefail
cd "$(dirname "$0")"
export TAG=${TAG:-dev} PORT=${PORT:-18810}
# L'image embarque des copies des fichiers de l'analyse : elles doivent rester identiques.
for name in suspectes.csv sommes_masquees.csv regions.geojson; do cmp "analyse/$name" "api/app/$name"; done
for name in eco2mix.csv parc.csv; do cmp "analyse/reference/$name" "api/app/sample/$name"; done
for name in attendus.json blocs.json blocs.csv; do cmp "analyse/reference/$name" "api/tests/reference/$name"; done
for file in */Dockerfile; do
  part=${file%/*}
  docker build --target test -t "ghcr.io/toufik98/jour-electrique-$part:test" "$part"
  docker build -t "ghcr.io/toufik98/jour-electrique-$part:$TAG" "$part"
done
trap 'docker compose --profile jobs down --volumes' EXIT
docker compose --profile jobs down --volumes
docker compose up -d --wait
get() { curl -fsS --retry 5 --retry-connrefused --retry-delay 1 "http://127.0.0.1:${PORT}$1"; }
job() { docker compose run --rm -T -e SOURCE_URL=sample jour-electrique-job-import "$@"; }
day() { get "/api/v1/days/2025-03-30?regions=75,11" | sed 's/"snapshot":"[^"]*"//'; }

get /health | grep -q "\"version\":\"$TAG\",\"data\":null"
# Réponse lue en entier d'abord : un grep qui s'arrête tôt ferait échouer curl.
[[ $(get /api/openapi.json) == *'"openapi"'* ]]
# Deux imports de suite donnent la même journée.
job; first=$(day); one=$(get /health)
job; second=$(day); two=$(get /health)
[ "$first" = "$second" ] && [ "$one" != "$two" ]
grep -q '"exporting":36' <<<"$first"
grep -q '"stale":false' <<<"$two"
# Retour à l'instantané précédent, visible dans /health.
job python -m app.importer --restore
[ "$(get /health)" = "$one" ]
echo "Tests réussis"
