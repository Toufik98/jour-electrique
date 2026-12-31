# A day of electricity

[Français](README.md)

On a given day, when did your region produce more electricity than it used, and from which sources?
This repository holds the import of RTE data, the calculations and the API. The interface is still to be written.

## Start

Requires Docker with Compose.

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose run --rm jour-electrique-job-import
```

The full import receives about 65 MB and takes 5 to 10 minutes. For an immediate try on the reference extract, add `-e SOURCE_URL=sample` after `--rm`.

The API answers at http://localhost:18810/api/v1/meta. Stop with `docker compose --profile jobs down`; add `--volumes` to delete the data too.

## Test

`./test.sh` builds the image, runs its tests, then tries two imports and a rollback on the reference extract, without contacting the producer.
`./scan.sh` then looks for secrets and known vulnerabilities.

## Data

RTE, Open Data Réseaux Énergies, Open Licence v2.0. 12 regions, without Corsica. `null` means not published, never zero. The physical exchange balance does not show where the electricity used came from.

## Restore

`docker compose run --rm jour-electrique-job-import python -m app.importer --restore` puts the previous snapshot back in service. `data.snapshot` in `/health` shows the change.

Architecture, endpoints and data rules are described in [README.md](README.md).
