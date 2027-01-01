# A day of electricity

[Français](README.md)

On a given day, when did your region produce more electricity than it used, and from which sources?
The site opens on 30 March 2025, then lets you choose another day and two regions: a 24-hour disc, a map of the 12 regions (flat, or in relief on request), charts by source, an exact table and a CSV file.

## Start

Requires Docker with Compose.

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose run --rm jour-electrique-job-import
```

The full import receives about 65 MB and takes 5 to 10 minutes. For an immediate try on the reference extract, add `-e SOURCE_URL=sample` after `--rm`.

Open http://localhost:18810/projects/jour-electrique/en/. Stop with `docker compose --profile jobs down`; add `--volumes` to delete the data too.

## Test

`./test.sh` builds the image, runs its tests, then tries two imports and a rollback on the reference extract, without contacting the producer.
With Node 24 or later, `cd web && npm ci && npx playwright install chromium`, then `E2E=1 ./test.sh` adds the full browser journey.
`./scan.sh` then looks for secrets and known vulnerabilities.

## Data

RTE, Open Data Réseaux Énergies, Open Licence v2.0. 12 regions, without Corsica. `null` means not published, never zero. The physical exchange balance does not show where the electricity used came from.

Typefaces: Spectral and IBM Plex Mono, SIL Open Font License 1.1.

## Accept a refused source

A source that lost too much is refused at every import, and the previous copy stays. If the publisher really changed it, `docker compose run --rm jour-electrique-job-import python -m app.importer --accept SOURCE` takes it for one import. `SOURCE` is `measures` or `capacity`.

Limit: capacity is compared by energy source over the 12 regions together. One region in the wrong unit, or a few wrong but filled values, can get through.

## Restore

`docker compose run --rm jour-electrique-job-import python -m app.importer --restore` puts the previous snapshot back in service. `data.snapshot` in `/health` shows the change.

Architecture, endpoints and data rules are described in [README.md](README.md).
