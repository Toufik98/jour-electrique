# Une journée électrique

[English](README.en.md)

Ce jour-là, à quelles heures votre région produisait-elle plus d'électricité qu'elle n'en consommait, et avec quelles filières ?
Ce dépôt contient l'import des données de RTE, les calculs et l'API. L'interface reste à écrire.

## Démarrer

Prérequis : Docker avec Compose.

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose run --rm jour-electrique-job-import
```

L'import complet reçoit environ 65 Mo et dure 5 à 10 minutes, surtout à cause du producteur. Pour un essai immédiat sur l'extrait de référence, ajouter `-e SOURCE_URL=sample` après `--rm`.

L'API répond sur http://localhost:18810/api/v1/meta. Arrêter : `docker compose --profile jobs down`, avec `--volumes` pour effacer aussi les données.

## Tester

`./test.sh` construit l'image, lance ses tests, puis essaie deux imports et un retour en arrière sur l'extrait de référence, sans contacter le producteur.
`./scan.sh` cherche ensuite des secrets et des failles connues.
Avec un import complet sous la main, `FULL_DATA=<dossier> python -m pytest` dans `api/` vérifie aussi les constats annuels.

## Fonctionnement

```mermaid
flowchart LR
  S[Open Data Réseaux Énergies : exports CSV] -->|chaque semaine| J[jour-electrique-job-import]
  J -->|nouvel instantané| D[(data)]
  D -->|lecture seule| A[jour-electrique-api : FastAPI] --> P[Caddy partagé]
  L[suspectes.csv, sommes_masquees.csv, reviewed.json] -->|dans l'image| A
```

- **Import** (`api/app/importer.py`) : lit l'export au fil de l'eau, le contrôle, écrit une ligne SQLite par jour, puis bascule le lien `current`. Si la version du producteur n'a pas changé, les mesures en service sont reprises. Une erreur laisse l'instantané précédent en service ; les deux derniers sont gardés.
- **Calcul** (`api/app/day.py`) : grille réelle du jour, exclusions, totaux, somme des régions. Il se fait à la demande, sur les valeurs publiées.
- **API** (`api/app/features.py`) : points d'entrée ci-dessous, exemples réels dans [docs/api.md](docs/api.md), schéma sous `/api/openapi.json`.

| Accès | Contenu | Cache |
| --- | --- | --- |
| `/health` | état, version, instantané, retard | aucun en-tête |
| `/api/v1/meta` | période, régions, grandeurs, journées proposées, retard, portée de l'examen | `no-cache` |
| `/api/v1/regions` | contours simplifiés, GeoJSON | 5 min, puis ETag |
| `/api/v1/days/{date}?regions=75,11` | une journée ; les 12 régions si omis | 5 min, puis ETag |
| `/api/v1/days/{date}/export.csv?regions=` | les mêmes valeurs, trous et états compris | 5 min, puis ETag |
| `/api/v1/years/{année}` | demi-heures exportatrices, part solaire | 5 min, puis ETag |

## Données

[éCO2mix régional](https://www.data.gouv.fr/datasets/donnees-eco2mix-regionales-consolidees-et-definitives) et [parc annuel](https://www.data.gouv.fr/datasets/parc-regional-annuel-de-production-par-filiere), RTE, Open Data Réseaux Énergies, [Licence Ouverte v2.0](https://www.etalab.gouv.fr/wp-content/uploads/2017/04/ETALAB-Licence-Ouverte-v2.0.pdf). Mesures et biais : [docs/donnees.md](docs/donnees.md).

- 12 régions, sans la Corse, du 1er janvier 2013 au dernier jour publié par toutes.
- Une journée compte 46, 48 ou 50 demi-heures. Au printemps, les lignes d'heures inexistantes sont retirées. À l'automne, deux demi-heures ne sont pas publiées : la réponse les cite dans `gaps`, sans valeur.
- `null` est une absence, jamais un zéro. `ech_physiques` négatif est un export ; il ne dit pas d'où vient l'électricité consommée.
- Taux de charge calculé avec le parc au 31 décembre de l'année, `null` si ce parc n'est pas publié.

### Mesures suspectes

`suspectes.csv` les liste ; l'analyse décide, l'application applique. La valeur publiée reste dans la réponse, citée dans `flags`, et sort des totaux, pointes et comptes. Au-delà de deux demi-heures exclues dans la journée, une grandeur n'a plus ni total, ni pointe, ni creux. `retained` donne toujours le nombre retenu.

La somme des 12 régions n'est jamais partielle. Pour la consommation, elle garde les valeurs publiées, même suspectes, et cite alors les régions en cause dans `flags`. Elle vaut `null` aux instants de `sommes_masquees.csv`, avec la raison dans `masked`. Pour les filières et les échanges, elle vaut `null` dès qu'une région est suspecte ou manque ; une région qui n'a jamais publié que vide ou 0 pour une filière (nucléaire, pompage) y compte pour 0. `/meta` les cite dans `always_empty`.

Quand le producteur révise ou ajoute des valeurs, l'application les sert avec `reviewed: false` : elles n'ont pas été examinées, une mesure suspecte a pu passer, y compris dans la somme. `reviewed.json` garde pour cela l'empreinte de chaque journée et région examinée.

Si seules les listes changent, sur les mêmes données :

```sh
./reprendre-analyse.sh
./test.sh
```

Si l'analyse porte sur une nouvelle version des données :

```sh
docker compose run --rm jour-electrique-job-import   # même version des données que l'analyse
./reprendre-analyse.sh 2026-12-30T23:01:46+00:00     # version examinée
./test.sh
```

## Restaurer

Les données se reconstruisent : le plus simple est de relancer l'import. Pour revenir à l'instantané précédent :

```sh
curl -s http://localhost:18810/health      # noter data.snapshot
docker compose run --rm jour-electrique-job-import python -m app.importer --restore
curl -s http://localhost:18810/health      # data.snapshot a changé
```

La commande vérifie d'abord l'empreinte de la base gardée. L'import suivant publie de nouveau les données du producteur.

## Diagnostiquer

`docker compose ps`, puis `docker compose logs`. `stale` passe à vrai 14 jours après la dernière vérification réussie. L'import affiche une ligne de bilan, ou l'erreur qui l'a arrêté.
