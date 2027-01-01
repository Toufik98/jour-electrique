# Une journée électrique

[English](README.en.md)

Ce jour-là, à quelles heures votre région produisait-elle plus d'électricité qu'elle n'en consommait, et avec quelles filières ?
Le site répond dès l'ouverture avec le 30 mars 2025, puis laisse choisir un autre jour et deux régions : disque de 24 heures, carte des 12 régions (à plat, ou en relief à la demande), courbes par filière, tableau exact et CSV.

## Démarrer

Prérequis : Docker avec Compose.

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose run --rm jour-electrique-job-import
```

L'import complet reçoit environ 65 Mo et dure 5 à 10 minutes, surtout à cause du producteur. Pour un essai immédiat sur l'extrait de référence, ajouter `-e SOURCE_URL=sample` après `--rm`.

Ouvrir http://localhost:18810/projects/jour-electrique/. Arrêter : `docker compose --profile jobs down`, avec `--volumes` pour effacer aussi les données.

## Tester

`./test.sh` construit l'image, lance ses tests, puis essaie deux imports et un retour en arrière sur l'extrait de référence, sans contacter le producteur.
Avec Node 24 ou plus, `cd web && npm ci && npx playwright install chromium`, puis `E2E=1 ./test.sh` ajoute le parcours complet dans un navigateur.
`./scan.sh` cherche ensuite des secrets et des failles connues.
Avec un import complet sous la main, `FULL_DATA=<dossier> python -m pytest` dans `api/` vérifie aussi les constats annuels.

## Fonctionnement

```mermaid
flowchart LR
  S[Open Data Réseaux Énergies : exports CSV] -->|chaque semaine| J[jour-electrique-job-import]
  J -->|nouvel instantané| D[(data)]
  D -->|lecture seule| A[jour-electrique-api : FastAPI] --> P[Caddy partagé]
  W[jour-electrique-web : pages statiques] --> P
  L[suspectes.csv, sommes_masquees.csv, reviewed.json] -->|dans l'image| A
```

- **Import** (`api/app/importer.py`) : lit l'export au fil de l'eau, le contrôle, écrit une ligne SQLite par jour, puis bascule le lien `current`. Si la version du producteur n'a pas changé, les mesures en service sont reprises. Une erreur laisse l'instantané précédent en service ; les deux derniers sont gardés.
- **Calcul** (`api/app/day.py`) : grille réelle du jour, exclusions, totaux, somme des régions. Il se fait à la demande, sur les valeurs publiées.
- **API** (`api/app/features.py`) : points d'entrée ci-dessous, exemples réels dans [docs/api.md](docs/api.md), schéma sous `/api/openapi.json`.

- **Interface** (`web/`) : TypeScript compilé par `tsc`, HTML et SVG, aucune bibliothèque dans le navigateur. `src/day.ts` lit la réponse de l'API, `src/view.ts` écrit le HTML, `src/app.ts` réagit.
- **Première réponse** : `build.ts` appelle les mêmes fonctions que le navigateur. Le HTML contient la journée du 30 mars 2025, lisible sans JavaScript et sans API.
- **Réponses de référence** : `web/reference/` garde des réponses réelles de l'API, pour les pages et les tests. Le parcours vérifie qu'elles valent encore ce que l'API répond. Après un changement voulu : `curl` de la même adresse vers le même fichier.
- **Liens partagés et moteurs** : `web/share.ts` écrit les balises, les données structurées et `sitemap.xml`. `cd web && npm run apercu`, après un build, redessine les deux images d'aperçu ; à relancer si le disque ou la phrase change.
- **Carte en relief** (`web/src/relief.ts`) : vue facultative en WebGL2, chargée au premier clic ou par un lien `v=relief`. La hauteur est le solde de la région, à une échelle fixe pour la journée ; elle ne montre ni l'altitude, ni la production, ni les échanges entre régions. Sans WebGL2, la carte à plat reste affichée. Son contrat est dans `web/src/relief-contract.ts`.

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
- Taux de charge calculé avec le parc au 31 décembre de l'année, `null` si ce parc n'est pas publié ou pas encore lu.

### Mesures suspectes

`suspectes.csv` les liste ; l'analyse décide, l'application applique. La valeur publiée reste dans la réponse, citée dans `flags`, et sort des totaux, pointes et comptes. Au-delà de deux demi-heures exclues dans la journée, une grandeur n'a plus ni total, ni pointe, ni creux. `retained` donne toujours le nombre retenu.

La somme des 12 régions n'est jamais partielle. Pour la consommation, elle garde les valeurs publiées, même suspectes, et cite alors les régions en cause dans `flags`. Elle vaut `null` aux instants de `sommes_masquees.csv` et quand une région est absente ou nulle, avec la raison dans `masked`. Pour les filières et les échanges, elle vaut `null` dès qu'une région est suspecte ou manque ; une région qui n'a jamais publié que vide ou 0 pour une filière (nucléaire, pompage) y compte pour 0. `/meta` les cite dans `always_empty`.

Quand le producteur révise ou ajoute des valeurs, l'application les sert avec `reviewed: false` : elles n'ont pas été examinées, une mesure suspecte a pu passer, y compris dans la somme. `reviewed.json` garde pour cela l'empreinte de chaque journée et région examinée.

Un lien copié porte l'empreinte de sa journée, `fingerprint` : elle ne change que si cette journée change, pas à chaque import.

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

Polices : [Spectral](https://github.com/productiontype/Spectral) et [IBM Plex Mono](https://github.com/IBM/plex), SIL Open Font License 1.1, servies depuis `web/public/fonts` avec leurs licences.

## Restaurer

Les données se reconstruisent : le plus simple est de relancer l'import. Pour revenir à l'instantané précédent :

```sh
curl -s http://localhost:18810/projects/jour-electrique/health      # noter data.snapshot
docker compose run --rm jour-electrique-job-import python -m app.importer --restore
curl -s http://localhost:18810/projects/jour-electrique/health      # data.snapshot a changé
```

La commande vérifie d'abord l'empreinte de la base gardée. L'import suivant publie de nouveau les données du producteur.

## Diagnostiquer

`docker compose ps`, puis `docker compose logs`. `stale` passe à vrai 14 jours après la dernière vérification réussie. L'import affiche une ligne de bilan, ou l'erreur qui l'a arrêté.

Le parc annuel en panne ou incomplet n'arrête pas l'import : celui en service est repris et les mesures avancent. Le journal le dit, « parc annuel du producteur inutilisable », et `capacity_checked_at` donne dans le bilan la date de sa dernière lecture réussie. `stale` reste faux : c'est `sources.capacity.checked_at`, dans `/api/v1/meta`, qui donne l'âge du parc.

Un parc est refusé dans trois cas, filière par filière et depuis 2013, première année des mesures : une année déjà publiée manque, plus de 5 % des puissances remplies sont vidées, ou le total d'une année change du simple au double, signe d'une autre unité. Une année nouvelle se compare à la dernière connue. Une panne brève a trois essais. Une année publiée pour une partie des régions attend les autres ; le journal le dit. Sans parc en service, ou si les mesures sont mauvaises, l'import échoue.

### Prendre une source refusée

Un parc ou des mesures refusés pour leur perte le sont à chaque import, jusqu'à ce que RTE se corrige. S'il a vraiment changé, l'erreur ou le journal donne la commande, à lancer après avoir regardé le fichier :

```sh
docker compose run --rm jour-electrique-job-import python -m app.importer --accept capacity   # le parc, ou measures
```

Elle ne vaut que pour cette source et cet import ; la source acceptée sert ensuite de référence. Un fichier illisible, plus court qu'annoncé ou avec une puissance négative reste refusé. Pour les mesures, des journées absentes ou trop de consommations vides demandent la commande à chaque nouvelle version de RTE qui les garde. Un seul import à la fois : pendant un autre, la commande s'arrête aussitôt sans rien changer, et il faut la relancer. Pour revenir en arrière : [Restaurer](#restaurer).

Limite : le parc est comparé filière par filière, sur les 12 régions ensemble. Une seule région dans une mauvaise unité, ou quelques puissances fausses mais remplies, peuvent passer. Une année ancienne retirée, acceptée, puis remise par RTE peut demander une seconde fois la commande.
