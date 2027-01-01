# Accès de l'API

Exemples réels, relevés sur l'import complet du 31 décembre 2026 (données publiées par RTE du 1er janvier 2013 au 31 août 2026). Les listes longues sont coupées et le disent. Le schéma complet est sous `/api/openapi.json`.

- Toutes les puissances sont en MW, les énergies en MWh. `null` est une absence, jamais un zéro.
- `snapshot`, dans `/meta` et `/years`, est une empreinte de toutes les données servies (16 caractères hexadécimaux). Un import qui n'a rien changé garde la même valeur ; une révision, un nouveau mois ou un nouveau parc la change. Un instantané importé avant ce choix garde l'ancien identifiant, l'heure d'import, jusqu'à l'import suivant.
- `fingerprint`, dans `/days`, est l'empreinte de cette seule journée : c'est elle qu'un lien doit porter. Voir « Empreinte d'une journée ».
- Dans `/health`, `snapshot` nomme le dossier en service : il change à chaque import.
- Les journées, les années et les contours portent un `ETag` et `Cache-Control: public, max-age=300`. `/meta` est en `no-cache`.
- Sans données importées, tous les accès sauf `/health` et `/regions` répondent 503.

## `GET /health`

```json
{
  "status": "ok",
  "version": "dev",
  "data": { "snapshot": "20261231T132541087221Z", "extracted_at": "2026-12-31T13:25:41+00:00", "stale": false }
}
```

## `GET /api/v1/meta`

```json
{
  "snapshot": "d4b3f95c8036d1cc",
  "start": "2013-01-01",
  "end": "2026-08-31",
  "checked_at": "2026-12-31T13:25:41Z",
  "sources": {
    "measures": { "checked_at": "2026-12-31T13:25:41Z" },
    "capacity": { "checked_at": "2026-12-31T13:25:41Z" }
  },
  "processed_at": "2026-12-30T23:01:46+00:00",
  "stale": false,
  "sample": false,
  "last_capacity_year": 2025,
  "max_excluded": 2,
  "regions": [
    {
      "code": "11",
      "name": "Île-de-France",
      "always_empty": [ "nucleaire", "pompage" ]
    },
    {
      "code": "24",
      "name": "Centre-Val de Loire",
      "always_empty": [ "pompage" ]
    },
    "… 12 éléments en tout"
  ],
  "fields": [
    { "key": "consommation", "unit": "MW", "kind": "demand" },
    { "key": "nucleaire", "unit": "MW", "kind": "source" },
    "… 9 éléments en tout"
  ],
  "featured": [
    { "date": "2025-03-30", "region": "75", "compare": "11" },
    { "date": "2025-06-15", "region": "75", "compare": "11" },
    "… 4 éléments en tout"
  ],
  "review": { "end": "2026-08-31", "unreviewed_region_days": 0, "first_unreviewed": null, "last_unreviewed": null },
  "attribution": "RTE, Open Data Réseaux Énergies, Licence Ouverte v2.0"
}
```

- `always_empty` : filières où la région n'a jamais publié que vide ou 0. Elle y compte pour 0 dans la somme des 12 régions.
- `checked_at` : dernière vérification réussie des mesures. `stale` : vrai 14 jours après elle.
- `sources` : la même date pour chaque source. Celle de `capacity` n'avance pas quand le parc annuel est en panne et que le dernier reçu est gardé.
- `review` : portée du dernier examen des mesures suspectes. Des valeurs publiées ou révisées depuis sont servies avec `reviewed: false` : voir « Journée non examinée ».

## `GET /api/v1/regions`

Contours simplifiés des 12 régions, en GeoJSON.

```json
{
  "type": "FeatureCollection",
  "attribution": "RTE, Open Data Réseaux Énergies, Licence Ouverte v2.0",
  "features": [
    {
      "type": "Feature",
      "id": "11",
      "properties": {
        "code": "11",
        "nom": "Île-de-France",
        "centre": [ 2.534, 48.677 ]
      },
      "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
          [
            [
              [ 3.485, 48.852 ],
              "… 55 éléments en tout"
            ]
          ]
        ]
      }
    },
    "… 12 éléments en tout"
  ]
}
```

## `GET /api/v1/days/{date}?regions=75,11`

Sans `regions`, les 12 régions. `sum_of_regions` porte toujours sur les 12. Passage à l'heure d'été : 46 demi-heures. `mw` et `summary` contiennent les neuf grandeurs ; l'exemple en garde trois.

`/api/v1/days/2025-03-30?regions=75,11`

```json
{
  "fingerprint": "eab8a26366cc45fc76ee",
  "date": "2025-03-30",
  "expected": 46,
  "published": 46,
  "instants": [
    { "utc": "2025-03-29T23:00:00Z", "local": "00:00" },
    { "utc": "2025-03-29T23:30:00Z", "local": "00:30" },
    "… 46 éléments en tout"
  ],
  "gaps": [],
  "gap_position_uncertain": false,
  "capacity_year": 2025,
  "regions": [
    {
      "code": "75",
      "nature": "definitive",
      "reviewed": true,
      "mw": {
        "consommation": [ 4875, 4965, "… 46 éléments en tout" ],
        "solaire": [ 0, 0, "… 46 éléments en tout" ],
        "ech_physiques": [ -1238, -528, "… 46 éléments en tout" ]
      },
      "flags": [],
      "summary": {
        "usable": 46,
        "retained": { "consommation": 46, "solaire": 46, "ech_physiques": 46 },
        "excluded": { "consommation": 0, "solaire": 0, "ech_physiques": 0 },
        "mwh": { "consommation": 106196.0, "solaire": 21198.5, "ech_physiques": -22797.5 },
        "min": {
          "consommation": { "utc": "2025-03-30T15:30:00Z", "local": "17:30", "mw": 3940 },
          "solaire": { "utc": "2025-03-29T23:00:00Z", "local": "00:00", "mw": 0 },
          "ech_physiques": { "utc": "2025-03-30T13:00:00Z", "local": "15:00", "mw": -2117 }
        },
        "max": {
          "consommation": { "utc": "2025-03-30T11:00:00Z", "local": "13:00", "mw": 5169 },
          "solaire": { "utc": "2025-03-30T11:00:00Z", "local": "13:00", "mw": 2701 },
          "ech_physiques": { "utc": "2025-03-30T06:00:00Z", "local": "08:00", "mw": 728 }
        },
        "load_factor_pct": { "solaire": 13.59 },
        "exporting": 36
      }
    },
    "… 2 éléments en tout"
  ],
  "sum_of_regions": {
    "regions": 12,
    "reviewed": true,
    "unreviewed": [],
    "mw": {
      "consommation": [ 52142, 51361, "… 46 éléments en tout" ],
      "solaire": [ 1, 1, "… 46 éléments en tout" ],
      "ech_physiques": [ -4686, -3272, "… 46 éléments en tout" ]
    },
    "masked": [],
    "flags": []
  }
}
```

`usable` est le nombre de consommations retenues. Un `ech_physiques` négatif est un export. `load_factor_pct` utilise le parc au 31 décembre de l'année, `null` s'il n'est pas publié.

### Journée avec exclusions

`/api/v1/days/2024-04-13?regions=28`, extrait de `regions[0]`. La valeur publiée reste dans `mw` et l'instant est cité dans `flags`, avec la règle de `suspectes.csv`. Au-delà de deux demi-heures exclues (`max_excluded` dans `/meta`), la grandeur n'a ni total, ni pointe, ni creux ; `retained` donne le nombre retenu.

```json
{
  "code": "28",
  "reviewed": true,
  "flags": [
    {
      "utc": "2024-04-13T09:00:00Z",
      "local": "11:00",
      "fields": [ "consommation" ],
      "reason": "bloc_incoherent"
    },
    {
      "utc": "2024-04-13T09:30:00Z",
      "local": "11:30",
      "fields": [ "consommation" ],
      "reason": "bloc_incoherent"
    },
    "… 16 éléments en tout"
  ],
  "summary": {
    "usable": 35,
    "retained": { "consommation": 35, "solaire": 48, "ech_physiques": 48 },
    "excluded": { "consommation": 13, "solaire": 0, "ech_physiques": 0 },
    "mwh": { "consommation": null, "solaire": 1829.5, "ech_physiques": -119249.5 },
    "min": {
      "consommation": null,
      "solaire": { "utc": "2024-04-12T22:00:00Z", "local": "00:00", "mw": 0 },
      "ech_physiques": { "utc": "2024-04-13T03:30:00Z", "local": "05:30", "mw": -6180 }
    },
    "max": {
      "consommation": null,
      "solaire": { "utc": "2024-04-13T12:00:00Z", "local": "14:00", "mw": 246 },
      "ech_physiques": { "utc": "2024-04-13T14:00:00Z", "local": "16:00", "mw": -3813 }
    },
    "load_factor_pct": { "solaire": 17.36 },
    "exporting": 48
  }
}
```

### Somme masquée

`/api/v1/days/2026-08-23?regions=11`, extrait de `sum_of_regions`, de 17:30 à 18:30. `masked` cite les instants sans somme des consommations. `flags` cite les instants où une consommation est suspecte, que la somme soit donnée ou non.

| `reason` | D'où elle vient |
| --- | --- |
| `consommation_nulle` | Constatée sur les données importées : une région publie 0 ou moins |
| `consommation_manquante` | Constatée sur les données importées : une région au moins n'a pas de valeur |
| `production_fictive`, `consommation_incomplete` | `sommes_masquees.csv`, après examen ; d'autres raisons peuvent s'y ajouter |

Quand plusieurs raisons valent au même instant, la première du tableau est donnée.

```json
{
  "regions": 12,
  "reviewed": true,
  "unreviewed": [],
  "mw": {
    "consommation": [ 39017, null, 40017 ],
    "solaire": [ 10776, 9593, 8155 ],
    "ech_physiques": [ -11818, null, -12118 ]
  },
  "masked": [
    { "utc": "2026-08-23T16:00:00Z", "local": "18:00", "reason": "consommation_nulle" }
  ],
  "flags": [
    {
      "utc": "2026-08-23T16:00:00Z",
      "local": "18:00",
      "regions": [ "11", "24" ]
    }
  ]
}
```

### Somme donnée malgré des régions suspectes

`/api/v1/days/2022-05-31?regions=24`, de 19:00 à 20:00. Un bloc de consommation a changé de région : la somme des valeurs publiées reste donnée. Pour les filières et les échanges, une région suspecte ou manquante annule la somme.

```json
{
  "mw": {
    "consommation": [ 48875, 48847, 48025 ],
    "solaire": [ 3246, 2188, 1331 ],
    "ech_physiques": [ -1966, null, null ]
  },
  "masked": [],
  "flags": [
    {
      "utc": "2022-05-31T17:30:00Z",
      "local": "19:30",
      "regions": [ "24", "52", "… 3 éléments en tout" ]
    },
    {
      "utc": "2022-05-31T18:00:00Z",
      "local": "20:00",
      "regions": [ "24", "52", "… 3 éléments en tout" ]
    },
    "… 9 éléments en tout"
  ]
}
```

À nommer « somme des 12 régions » : la Corse n'y est pas.

### Empreinte d'une journée

`fingerprint` (20 caractères hexadécimaux) porte sur les 12 régions, quel que soit `regions` : une journée a une seule empreinte.

- Elle change si, ce jour-là, change une valeur, la nature d'une région, un trou, une exclusion, un masque de la somme, ou l'état examiné ou non d'une région.
- Elle ne change pas quand RTE publie ou corrige le parc installé : seul le taux de charge apparaît ou bouge, aucune mesure n'est révisée.
- Elle ne change ni avec un nouvel import, ni avec une autre journée ajoutée ou révisée, ni avec un nouveau champ dans la réponse.
- Seule exception : si une région publie pour la première fois une filière de son `always_empty`, les sommes des journées où elle publiait du vide deviennent `null`, et leur empreinte change avec elles.
- La version 1.0.0 donnait 16 caractères et comptait le parc. La page ne compare que des empreintes de même longueur : un lien copié avec la 1.0.0 s'ouvre normalement, sans avis de révision.

### Journée non examinée

RTE a publié ou révisé des valeurs après le dernier examen des mesures suspectes. Exemple construit, la consommation de Provence-Alpes-Côte d'Azur passant à 0 le 15 juin 2025 à 12:00 : `/api/v1/days/2025-06-15?regions=93,11`, extraits.

```json
{
  "regions": [
    { "code": "93", "reviewed": false, "flags": [] },
    { "code": "11", "reviewed": true, "flags": [] }
  ],
  "sum_of_regions": {
    "reviewed": false,
    "unreviewed": [ "93" ],
    "masked": [
      { "utc": "2025-06-15T10:00:00Z", "local": "12:00", "reason": "consommation_nulle" }
    ]
  }
}
```

- `regions[].reviewed` dit quelle région affichée est concernée. `sum_of_regions.unreviewed` cite celles des 12 qui le sont, même si `regions` n'en demande qu'une ; `sum_of_regions.reviewed` est vrai quand cette liste est vide.
- `flags` non vide avec `reviewed: false` : ces exclusions viennent de l'examen précédent et **s'appliquent encore** aux totaux, pointes, creux et comptes. `flags` vide : rien n'est exclu.
- Dans les deux cas, aucune nouvelle mesure suspecte n'a été cherchée : une valeur fausse peut se trouver dans un total, une pointe, un creux ou un compte.
- Date après `review.end` de `/meta` : journée jamais examinée. Sinon, journée examinée puis révisée.
- Dans le CSV, `etat` vaut « non publiée » quand la région n'a aucune valeur à cette demi-heure, que la ligne manque ou qu'elle soit entièrement vide chez le producteur.
- Une région sans aucune ligne ce jour-là est absente, pas « non examinée » : `nature` vaut `null`, `reviewed` vaut `true`, elle ne figure pas dans `unreviewed` et le CSV donne `etat` à « non publiée » et `journee_examinee` vide. L'import refuse un fichier du producteur où cela arrive avant le dernier jour commun ; l'extrait de test en contient.

## `GET /api/v1/days/{date}/export.csv?regions=11`

Mêmes valeurs, une ligne par région et demi-heure, en UTF-8 avec BOM. Passage à l'heure d'hiver : deux demi-heures n'ont jamais été publiées.

`/api/v1/days/2025-10-26/export.csv?regions=11`, en-tête et lignes 4 à 7 sur 50 :

```csv
code_insee_region,region,instant_utc,heure_paris,etat,nature,consommation_mw,nucleaire_mw,thermique_mw,hydraulique_mw,eolien_mw,solaire_mw,bioenergies_mw,pompage_mw,ech_physiques_mw,mesures_suspectes,regles,journee_examinee
11,Île-de-France,2025-10-25T23:30:00Z,01:30,publiée,definitive,6456,0,0,10,71,0,131,0,6251,,,oui
11,Île-de-France,2025-10-26T00:00:00Z,02:00,non publiée,definitive,,,,,,,,,,,,oui
11,Île-de-France,2025-10-26T00:30:00Z,02:30,non publiée,definitive,,,,,,,,,,,,oui
11,Île-de-France,2025-10-26T01:00:00Z,02:00,publiée,definitive,6255,0,0,10,67,0,129,0,6059,,,oui
```

## `GET /api/v1/years/{année}`

`/api/v1/years/2025`. `exporting` compte les demi-heures exportatrices parmi `retained`. `solar_share` rapporte le solaire à la consommation sur les couples région et demi-heure où les deux sont publiés et non suspects ; `midday_pct` va de 13 h à 15 h, heure de Paris. `unreviewed_days` compte, par région, les journées non examinées de l'année ; `unreviewed_region_days` en est le total.

```json
{
  "snapshot": "d4b3f95c8036d1cc",
  "unreviewed_region_days": 0,
  "year": 2025,
  "start": "2025-01-01",
  "end": "2025-12-31",
  "complete": true,
  "expected": 17520,
  "published": 17518,
  "regions": [
    { "code": "11", "exporting": 0, "retained": 17518, "excluded": 0, "exporting_pct": 0.0, "unreviewed_days": 0 },
    { "code": "24", "exporting": 17466, "retained": 17466, "excluded": 52, "exporting_pct": 100.0, "unreviewed_days": 0 },
    "… 12 éléments en tout"
  ],
  "solar_share": {
    "year_pct": 7.32,
    "midday_pct": 21.02,
    "retained": 210064,
    "missing_regions": []
  }
}
```

## Erreurs

Hors période, `nearest` donne la valeur valide la plus proche.

| Demande | Code | Réponse |
| --- | --- | --- |
| `/api/v1/days/2026-09-15` | 404 | `{"detail": {"message": "Pas de données à cette date", "nearest": "2026-08-31", "start": "2013-01-01", "end": "2026-08-31"}}` |
| `/api/v1/years/2027` | 404 | `{"detail": {"message": "Pas de données pour cette année", "nearest": "2026", "start": "2013-01-01", "end": "2026-08-31"}}` |
| `/api/v1/days/2025-02-30` | 422 | `{"detail": "Date invalide"}` |
| `/api/v1/days/2025-03-30?regions=94` | 422 | `{"detail": "Région inconnue. Codes admis : 11, 24, 27, 28, 32, 44, 52, 53, 75, 76, 84, 93"}` |
