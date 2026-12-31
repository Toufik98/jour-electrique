# Données de « Une journée électrique »

Extraction du 31 décembre 2026. Tous les chiffres viennent de `analyse/resultats.json`, produit par :

```sh
uv run analyse/explorer.py               # télécharge seulement si le producteur a republié
uv run analyse/explorer.py --hors-ligne  # rejoue sur les fichiers présents
uv run analyse/explorer.py --reference   # régénère aussi l'échantillon de contrôle
uv run analyse/contours.py               # contours simplifiés des 12 régions
```

## Sources

| Fichier | Producteur | URL | Ressource data.gouv.fr | Licence | Extrait le (UTC) | Octets | SHA-256 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eco2mix` | RTE | [export](https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets/eco2mix-regional-cons-def/exports/parquet) | 4c308634-d76e-40b0-a777-ab99a8871564 | Licence Ouverte v2.0 (Etalab) | 2026-12-31T10:54:45+00:00 | 76241177 | `863fb99042468fb3d67d1d8c38f2a2b38c7e9636ea0ef3e74f6be294ea5f8c79` |
| `parc` | RTE | [export](https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets/parc-region-annuel-production-filiere/exports/csv?select=exclude(geo_shape_region)) | 8d3d0209-3542-48f8-9d7d-247bfad26279 | Licence Ouverte v2.0 (Etalab) | 2026-12-31T10:54:46+00:00 | 20108 | `e267a0820a5ed9e22918a97bf3bc2eb68bb51fc453cd8eb44db6892099b0e79e` |
| `controle_conso` | NaTran, RTE, Teréga | [export](https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets/consommation-annuelle-brute-regionale/exports/csv?select=exclude(geo_shape_region)) | hors fiche | Licence Ouverte v2.0 (Etalab) | 2026-12-31T10:54:46+00:00 | 17285 | `c83ff3db651ec01bbd5984c46e36df1874d1bbfbdf98764418703bb71029a000` |
| `controle_prod` | NaTran, RTE, Teréga | [export](https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets/prod-region-annuelle-filiere/exports/csv?select=exclude(geo_shape_region)) | hors fiche | Licence Ouverte v2.0 (Etalab) | 2026-12-31T10:54:48+00:00 | 20489 | `87a4f39b40a366f8cbaa5aba059c0df576ac2c319356d6c3f3bae09fcff53e93` |

- Fiches : [éCO2mix régional](https://www.data.gouv.fr/datasets/donnees-eco2mix-regionales-consolidees-et-definitives), [parc régional annuel](https://www.data.gouv.fr/datasets/parc-regional-annuel-de-production-par-filiere). La ressource citée est le CSV de la fiche ; éCO2mix est pris dans l'export Parquet du même jeu.
- Les deux fichiers `controle_*` ne servent qu'à vérifier la conversion en énergie.
- Attribution à afficher : « RTE, Open Data Réseaux Énergies, Licence Ouverte v2.0 », avec la date de mise à jour.
- Aucune borne de période n'a été nécessaire : le jeu complet pèse 76 Mo.
- Le champ `modified` du producteur (7 octobre 2026) est antérieur à des données du 31 octobre 2026. La détection de nouveauté s'appuie donc sur `data_processed`.

## Contenu

- **Grain** : une ligne par région, date et heure locale affichée. Clé `(code_insee_region, date, heure)`, 2 880 672 lignes, aucun doublon.
- **Périmètre** : 12 régions continentales, sans la Corse. Du 1er janvier 2013 au 31 août 2026 pour dix régions, au 31 octobre 2026 pour Grand Est et Nouvelle-Aquitaine. La fiche annonce « depuis janvier 2012 » ; rien n'existe avant 2013.
- **Unités** : puissances en MW, taux (TCO, TCH) en %. `eolien` est livré en texte, avec les valeurs `ND` et `-` pour 120 lignes vides.
- **Signes** : `ech_physiques` négatif = région exportatrice ; `pompage` toujours négatif ou nul.
- **Parc** : 234 lignes, 13 régions, 2008 à 2025, MW au 31 décembre. Clé `(annee, code_insee_region)` unique.
- Le schéma complet, les vides par année et les distributions sont dans `resultats.json`.

## Points tranchés par la mesure

### Journées de 46, 48 et 50 demi-heures

Le producteur publie **toujours 48 lignes par jour**, y compris aux changements d'heure.

| Demi-heures réelles du jour | Lignes publiées | Utilisables | Jours x régions | Dates |
| --- | --- | --- | --- | --- |
| 46 | 48 | 46 | 168 | 14 |
| 48 | 48 | 47 | 24 | 2 |
| 48 | 48 | 48 | 59664 | 5022 |
| 50 | 48 | 48 | 158 | 14 |

- **Printemps** : 336 lignes fantômes (02:00 et 02:30, heures qui n'existent pas). 02:00 recopie 03:00 dans 166 cas sur 168. Elles se repèrent sans calendrier : l'heure affichée diffère de `date_heure` convertie en heure de Paris. À supprimer.
- **Automne** : 2 demi-heures manquent à chaque fois, 316 en tout. À montrer comme un trou, pas à inventer. `date_heure` place le trou juste avant 02:00. La consommation suggère autre chose : par rapport au dimanche précédent, elle ne change pas de niveau à 02:00 mais plus tard, entre 02:00 et 02:30 (2015 à 2019), 02:30 et 03:00 (2020 à 2024) ou 03:00 et 03:30 (2013, 2014, 2025). La valeur de 02:00 semble donc être celle du premier passage. C'est un indice, pas une preuve : les totaux ne changent pas, mais la position du trou sur un graphique est incertaine.
- **Trous** : hors changement d'heure, la consommation ne manque que sur 24 lignes, à 00:00 le 1er janvier 2013 et le 1er janvier 2026. L'éolien manque en plus sur 96 lignes de 2013 : 48 en Île-de-France, du 8 mai 00:30 au 9 mai 00:00, et 48 en Centre-Val de Loire, du 27 décembre 00:30 au 28 décembre 00:00.

### MW vers MWh

Une ligne vaut MW x 0,5 h. La somme annuelle retrouve la consommation publiée par le producteur à 0,4 % près au pire (2014), et à moins de 0,02 % en 2013, 2020, 2024 et 2025. Ces quatre années-là, le total publié colle encore mieux avec les 48 lignes, fantômes compris : les retirer abaisse l'année d'environ 0,01 %.

| Année | GWh calculés | GWh publiés | Écart % | Pire région % (48 lignes) |
| --- | --- | --- | --- | --- |
| 2013 | 492004,5 | 492067,0 | -0,013 | 0,0 |
| 2014 | 462300,1 | 460597,0 | 0,37 | 4,72 |
| 2015 | 473100,4 | 471823,0 | 0,271 | 3,47 |
| 2016 | 480263,7 | 480194,0 | 0,015 | 2,67 |
| 2017 | 478993,5 | 478488,0 | 0,106 | 2,96 |
| 2018 | 475463,8 | 474899,0 | 0,119 | 3,64 |
| 2019 | 470429,6 | 469640,0 | 0,168 | 3,75 |
| 2020 | 446230,2 | 446266,0 | -0,008 | 0,02 |
| 2021 | 468541,0 | 469140,0 | -0,128 | 0,9 |
| 2022 | 450106,2 | 451580,0 | -0,326 | 1,08 |
| 2023 | 435527,9 | 436192,0 | -0,152 | 0,57 |
| 2024 | 440039,4 | 440079,0 | -0,009 | 0,01 |
| 2025 | 443831,2 | 443881,0 | -0,011 | 0,15 |

Écarts de production supérieurs à 3 % : bioénergies 2013 et 2014 (-13,75 % et +6,0 %), thermique 2014 et 2015 (+5,1 % et +4,4 %), solaire 2018 et 2022 (+3,2 % et -3,5 %). L'écart solaire de 2018 vient du Grand Est : 964 GWh calculés pour 676 publiés, et de même en 2019 (998 pour 713). **C'est éCO2mix qui paraît faux** : la production y dépasse la puissance installée sur 800 demi-heures en 2018 et 419 en 2019, et le taux de charge annuel serait de 22,3 % et 20,7 %, contre 9,7 à 12,8 % les autres années. Avec les totaux annuels publiés, la part du solaire dans la somme des 12 régions passerait de 2,23 à 2,17 % en 2018 et de 2,57 à 2,51 % en 2019.

### Consolidées ou définitives

La colonne `nature` tranche net : définitives jusqu'au 31 décembre 2025, consolidées à partir du 1er janvier 2026. Aucune région n'a les deux natures pour une même date.

Le bilan (consommation = filières + pompage + échanges) ne dépend pas de cette nature. Il tient à 3 MW près sur toutes les lignes de 2015 à 2019, mais sur 65,4 % en 2013, 83,7 % en 2023 et 85,1 % en 2025, années pourtant définitives, et sur 75,8 % en 2026. Un écart de bilan ne signale donc pas une donnée provisoire.

### Filières et parc annuel

- Les six filières ont chacune une colonne de parc ; `thermique` correspond à `parc_thermique_fossile_mw`.
- **Jointure** : 156 couples région-année sur 168 trouvent leur parc (92,9 %). Les 12 échecs sont l'année 2026, dont le parc n'est pas publié. Côté parc, 78 couples restent sans mesures (2008-2012 et Corse).
- **Ne pas reprendre le TCH publié pour le solaire** : le parc qu'il suppose ne correspond au parc annuel de la même année dans aucune région, avec un rapport médian de 0,74 à 0,93. Pour le nucléaire, il correspond dans les 7 régions chaque année. Recalculer un taux unique avec le parc au 31 décembre, en le disant.
- Le parc est une photo de fin d'année : le taux de charge d'une filière en croissance est sous-estimé en début d'année. Le nucléaire dépasse son parc sur 23 394 demi-heures sur 2 121 159, jusqu'à 1,145 fois.

### Mesures suspectes

La liste est dans `analyse/suspectes.csv`, champ par champ, en intervalles de demi-heures consécutives (bornes comprises, UTC et heure affichée). Elle compte 708 intervalles et désigne 38918 mesures sur 1128 couples région-jour. La plupart viennent des deux années de solaire du Grand Est, nuits comprises. Hors solaire et thermique, il en reste 3340, dont 1737 consommations et 1490 échanges.

| Règle | Champ | Mesures | Jours x régions | Première | Dernière |
| --- | --- | --- | --- | --- | --- |
| `bloc_incoherent` | consommation | 811 | 69 | 2018-12-02 | 2024-05-11 |
| `bloc_incoherent` | ech_physiques | 718 | 61 | 2018-12-02 | 2024-04-16 |
| `consommation_nulle` | consommation | 1 | 1 | 2026-08-23 | 2026-08-23 |
| `consommation_nulle` | ech_physiques | 1 | 1 | 2026-08-23 | 2026-08-23 |
| `periode_incoherente` | consommation | 950 | 39 | 2018-12-02 | 2025-10-21 |
| `periode_incoherente` | ech_physiques | 812 | 31 | 2018-12-02 | 2025-10-21 |
| `periode_incoherente` | eolien | 4 | 1 | 2019-05-01 | 2019-05-01 |
| `periode_incoherente` | solaire | 35086 | 732 | 2018-01-01 | 2025-06-30 |
| `periode_incoherente` | thermique | 402 | 9 | 2016-01-18 | 2016-01-26 |
| `saut_de_consommation` | consommation | 194 | 164 | 2019-06-29 | 2026-08-23 |
| `saut_de_consommation` | ech_physiques | 126 | 108 | 2019-06-29 | 2026-08-23 |
| `solaire_impossible` | solaire | 89 | 50 | 2018-02-18 | 2021-12-28 |
| `superieure_au_parc` | bioenergies | 27 | 13 | 2018-07-10 | 2021-04-17 |
| `superieure_au_parc` | eolien | 6 | 1 | 2013-12-01 | 2013-12-01 |
| `superieure_au_parc` | hydraulique | 76 | 72 | 2018-01-03 | 2021-12-02 |
| `superieure_au_parc` | solaire | 238 | 47 | 2018-02-13 | 2025-06-30 |
| `superieure_au_parc` | thermique | 286 | 9 | 2016-01-18 | 2016-01-26 |

Une mesure peut relever de plusieurs règles : l'ensemble est donc inférieur à la somme.

- **`consommation_nulle`** : consommation nulle ou négative. Un seul cas, l'Île-de-France le 23 août 2026 à 18:00, avec -6 722 MW d'échanges entre +4 251 et +4 232 MW.
- **`superieure_au_parc`** : plus de 1,5 fois le parc de l'année (dernier parc publié pour 2026), et plus de 1,2 fois pour l'éolien et le solaire.
- **`periode_incoherente`** : périodes désignées à la main. Pour les filières, il y en a cinq. Thermique d'Occitanie, du 18 janvier 2016 06:00 au 26 janvier 14:30 (environ 50 MW avant et après, jusqu'à 755 MW pendant, pour 237 installés) ; solaire du Grand Est en 2018 et 2019 ; solaire du Grand Est le 30 juin 2025 (33 593 MWh, contre 14 162 la veille et 16 319 le lendemain) ; éolien de Normandie le 1er mai 2019, de 00:30 à 02:00 (683 à 689 MW entre 44 et 33) ; solaire des Hauts-de-France le 3 janvier 2025, à 12:30 et 13:00 (985 et 1 266 MW entre 319 et 440).
- **`saut_de_consommation`** : consommation à plus de 25 % de la médiane des 7 demi-heures centrées sur elle. Les échanges sont désignés aussi s'ils portent le même écart.
- **`solaire_impossible`** : solaire d'au moins 15 MW entre 23:00 et 03:30, ou pic d'une seule demi-heure, au moins 3 fois et 25 MW au-dessus de ses deux voisines. Exemple : Île-de-France, 100 MW à minuit le 30 mars 2018, entre deux zéros. Beaucoup de ces pics valent 100 MW, comme en Provence-Alpes-Côte d'Azur en mars 2019 à 19:00 ou 19:30. Ces seuils désignent 55 mesures. **34 autres sont ajoutées à la main**, relues une par une :
  - 23 mesures d'au moins 15 MW, soleil couché dans toute la région (hauteur calculée au point et à la minute les plus favorables) : Hauts-de-France du 18 au 20 février 2018 (5), Pays de la Loire le 1er septembre 2018 (6) et le 4 novembre 2018 (12). Trois tombent au crépuscule, soleil à 2 ou 3° sous l'horizon : la région publie alors 0 ou 1 MW les jours voisins, pour 20 à 28 MW ici.
  - 11 impulsions de jour, 98 à 121 MW au-dessus de la moyenne de leurs voisines pendant une seule demi-heure, dans une courbe sinon régulière : Bretagne, 5 novembre 2019 12:30, 1er et 29 août 2021 13:00, 2 décembre 2021 13:30, 4 et 5 décembre 2021 13:00 ; Hauts-de-France, 4 décembre 2019 13:30 et 10 janvier 2021 14:00 ; Normandie, 1er décembre 2021 15:00 et 28 décembre 14:00 ; Pays de la Loire, 19 décembre 2021 13:00.
  - **Deux cas ne sont pas confirmés et restent hors de la liste** : Grand Est, 1er juillet 2021 14:30 (435 MW entre 336 et 357), et Nouvelle-Aquitaine, 7 août 2021 15:00 (1 646 MW entre 1 532 et 1 542). Les deux valeurs restent sous le maximum des jours voisins à la même heure. Des pics d'au moins 85 MW existent ailleurs dans ces régions en 2021 : 5 en Grand Est, 155 en Nouvelle-Aquitaine.
- **`bloc_incoherent`** : pendant plusieurs heures, la part d'une région dans la somme des 12 fait un saut que l'habitude n'explique pas. Presque toujours, sa consommation a été attribuée à une autre région. Voir ci-dessous.

#### Blocs de plusieurs heures

La médiane de 7 demi-heures suit un bloc dès qu'il dure 4 demi-heures : elle ne le voit pas. Le 31 mai 2022, de 19:30 à minuit, le Centre-Val de Loire monte à 5 056 MW, pendant que les Pays de la Loire et la Bretagne s'effondrent. La somme des 12 régions reste continue (48 875 MW à 19:00, 48 847 à 19:30) : la consommation a changé de région, pas de niveau.

**Règle.** Pour chaque région, on calcule sa part dans la somme des 12, comparée à sa part habituelle : médiane à la même heure, le même type de jour (semaine, samedi, dimanche), sur 21 jours avant et après. Un bloc réunit trois conditions :

1. la part s'écarte de plus de 20 %, du même côté, pendant au moins 3 demi-heures ;
2. à l'entrée, à la sortie ou pendant le bloc, la consommation fait une marche de plus de 15 % que l'habitude n'explique pas ;
3. les autres régions compensent au moins la moitié de cette marche.

Un bloc ainsi ouvert **s'étend** ensuite de chaque côté, tant que l'écart dépasse 12 % dans le même sens. Puis on cherche **la région d'en face** : celle qui a le plus grand écart opposé en MW. Elle est désignée aussi si son écart moyen dépasse 12 % et si elle porte au moins les deux tiers de la plus forte marche du bloc, en sens inverse. Seules ses suites d'au moins 3 demi-heures au-delà de 12 % sont retenues.

Utiliser la part, et non les MW, évite de désigner une vague de froid ou un jour férié : tout le pays bouge alors ensemble. La règle ouvre 50 blocs, qui en font 48 une fois étendus : 2 en 2018, 5 en 2019, 8 en 2020, 5 en 2021, 6 en 2022, 2 en 2023 et 20 en 2024. S'y ajoutent 7 suites en face, en Île-de-France, dans les Hauts-de-France (4), en Occitanie et en Nouvelle-Aquitaine. Elle n'en trouve **aucun de 2013 à 2017 ni en 2025 et 2026** : cela vaut pour ces seuils, pas pour les données (voir « Ce qui reste non désigné »). Dans 19 blocs, une seule autre région porte la marche opposée, à 15 % près, presque toujours une voisine : Normandie et Hauts-de-France, Centre-Val de Loire et Île-de-France, Bourgogne-Franche-Comté et Auvergne-Rhône-Alpes. Dans les autres, l'écart se répartit entre plusieurs régions. Dans 48 des 55 suites, les échanges font la même marche que la consommation, à 25 % près : ils sont désignés aussi. Dans les autres, ils ne le sont que sur la partie où ils la suivent.

Sensibilité à l'ouverture, avant extension :

| Écart de part | Marche de 10 % | 15 % (retenue) | 20 % |
| --- | --- | --- | --- |
| 15 % | 103 blocs, 1 157 mesures | 73, 853 | 59, 749 |
| **20 %** | 55, 617 | **50, 508** | 41, 451 |
| 25 % | 36, 370 | 32, 295 | 30, 286 |

**Une exception : Provence-Alpes-Côte d'Azur, 17 avril 2021, de 11:00 à 12:30.** Ce n'est pas un échange entre régions. Les bioénergies publiées passent de 67 à 916 MW, y restent quatre demi-heures (916 à 953) et reviennent à 64. La consommation fait la même marche, les échanges non : une production fictive a été recopiée dans la consommation.

Cas le plus fragile : le Centre-Val de Loire le 11 mai 2024, de 17:30 à 18:30. Aucune région n'est en face et une vraie variation n'est pas exclue.

**Périodes ajoutées à la main.** La règle ne prend que les suites au-delà de 20 % qui contiennent une marche. Elle laisse des trous dans certains épisodes et ne voit pas ceux dont l'entrée ou la sortie est trop faible. Chaque période a été relue demi-heure par demi-heure :

| Période | Région | Preuve |
| --- | --- | --- |
| 2 décembre 2018, 00:30 à minuit | Île-de-France | -1 628 MW en moyenne (-19 %) ; -1 037 MW à l'entrée et +815 à la sortie, juste après minuit : c'est la plus grande contrepartie de la journée |
| 2 décembre 2018, 06:30 à minuit au plus | Bretagne (jusqu'à minuit), Pays de la Loire, Centre-Val de Loire ; Nouvelle-Aquitaine en sens inverse | Bretagne +862 MW et Pays de la Loire +878, Nouvelle-Aquitaine -1 208 ; la Bretagne perd 742 MW d'un coup à 00:30 |
| 1er mai 2019, 00:30 à 02:00 | Normandie, consommation et éolien | L'éolien fictif (+645 MW) est recopié dans la consommation : +675 MW à l'entrée, -680 à la sortie, échanges stables |
| 1er août 2019 23:30 au 6 août 08:00 | Bourgogne-Franche-Comté | 20 à 40 % trop bas pendant plus de quatre jours ; retour d'un coup le 6 à 08:30 (+628 MW), quand l'Auvergne-Rhône-Alpes perd autant |
| 5 septembre 2019 06:30 au 6 à 01:00 | Centre-Val de Loire, consommation seule | +13 % en moyenne ; retour d'un coup à 01:30 (-335 MW) |
| 6 septembre 2019 06:30 au 7 à 00:30 | Centre-Val de Loire | +15 % ; +312 MW à l'entrée, -277 puis -121 à la sortie |
| 29 avril 2020 04:30 au 1er mai 23:00 | Centre-Val de Loire | +353 MW (+21 %) pendant 134 demi-heures, +234 MW à l'entrée, Île-de-France à -303 MW ; sortie progressive |
| 11 décembre 2020 00:30 au 14 décembre 00:00 | Centre-Val de Loire | +718 MW à l'entrée et -1 280 à la sortie, juste après minuit |
| 3 juillet 2022, 00:30 à minuit | Normandie | -1 215 MW à l'entrée, +909 à la sortie, juste après minuit |
| 26 mars 2023, 05:30 à 14:30 | Centre-Val de Loire, consommation seule | **La période la moins sûre de la liste.** +12 à +30 % sans interruption, entre +1 % à 05:00 et +5 % à 15:00, mais la courbe est en dents de scie ce jour-là |
| 13 avril 2024, 16:00 à 18:30 | Bourgogne-Franche-Comté et Bretagne | Neuf régions ont un bloc ce jour-là ; ces suites-là, de +23 à +29 %, n'ont pas de marche assez forte |
| 15 avril 2024, 07:00 à 12:00 | Centre-Val de Loire ; Bourgogne-Franche-Comté à partir de 10:30 | 20 à 28 % trop bas, Hauts-de-France et Grand Est au-dessus |
| 15 avril 2024, 16:00 à minuit | Centre-Val de Loire | Jusqu'à 48 % trop bas, pendant que les Hauts-de-France sont 31 % trop haut |
| 18 mai 2025 03:30 au 19 à 03:30 | Centre-Val de Loire, consommation seule | +304 MW en moyenne (+20 %) ; +163 MW à l'entrée, -224 à la sortie |
| 20 octobre 2025 11:00 au 21 à 12:30 | Centre-Val de Loire | Jusqu'à +52 %. Sortie nette à 13:00 : -580 MW, quand l'Auvergne-Rhône-Alpes gagne 742 MW. L'écart retombe entre 5 et 19 % à partir de 07:30 |
| 25 mars 2021, 15:30 | Île-de-France, consommation seule | 10 791 MW entre 8 768 et 8 471 : les bioénergies fictives (2 300 MW entre 143 et 145) y sont recopiées, échanges stables |
| 3 janvier 2025, 12:30 et 13:00 | Hauts-de-France, consommation seule | 7 793 et 8 046 MW entre 7 140 et 7 143 : même cause, avec le solaire |
| 30 juin 2025, 08:00 à 20:00 | Grand Est, consommation seule | La consommation dépasse l'habitude, jusqu'à 1 600 MW, aux heures où le solaire publié est faux : elle semble en contenir une partie |

**Ce que la règle ne désigne pas, à raison**

| Cas | Ce qu'on voit |
| --- | --- |
| Vague de froid, 10 au 13 février 2021 | Pays à +25 %, jusqu'à +37 % ; Bretagne 25 % au-dessus de sa part le 11 février après-midi, sans marche |
| Froid des 9 et 10 janvier 2024 | Pays à +30 %, toutes les parts à moins de 19 % de l'habitude |
| Jours fériés | Noël 2019 : pays à -22 %, parts à moins de 12 %. Provence-Alpes-Côte d'Azur +25 % à Noël 2024, montée et descente lentes |
| Confinement, 16 au 31 mars 2020 | 44 mesures au-delà de 20 %, aucune désignée |
| 2 novembre 2023, Bretagne | -25 % de 03:30 à 12:00, baisse étalée et non compensée. C'est la nuit de la tempête Ciaran : ce rapprochement est le mien, pas une donnée du fichier |

**Les 272 consommations atypiques** relevées par le contrôle indépendant (sous 0,6 fois ou au-dessus de 1,6 fois la médiane de la même heure sur 15 jours) : 144 sont maintenant désignées. Les 128 autres sont gardées. 127 tombent un dimanche, presque toutes tôt le matin, et la dernière un lundi de Pâques : comparé à des jours de semaine, un dimanche matin paraît bas. Comparées aux jours du même type, 123 sont à moins de 20 % de la part habituelle. Les 5 dernières sont des points isolés de 2023, dont le lundi de Pâques. Liste : `consommations_atypiques` dans `resultats.json`.

**Ce qui reste non désigné.** La liste n'est pas exhaustive. Deux relevés, qui se recoupent en partie :

- **41 épisodes** sur les 49 relevés par le contrôle indépendant (niveau tenu au moins 3 demi-heures entre deux ruptures opposées, 10 % d'écart ou plus) restent désignés à moins de moitié. Les plus nets : Pays de la Loire, 30 juin 2015 de 23:00 à 01:00 (-24 %) ; Centre-Val de Loire, 31 mars 2023 de 02:00 à 08:00 (+21 %) ; Normandie, 5 décembre 2023 de 10:30 à 13:30 (+20 %), et 13 et 14 janvier 2021 (+18 à +19 %).
- **39 suites** de plus de 20 % durent au moins 4 heures sans marche compensée (`longs_ecarts_non_designes`) : 11 en Bretagne, 9 en Centre-Val de Loire, 19 ailleurs. Beaucoup suivent le froid ou un jour férié.

Le **10 octobre 2025**, la part du Centre-Val de Loire dans la somme des 12 régions est 26,5 % sous son habitude de 07:00 à 21:30 (30 demi-heures, de -20,5 à -34,4 %, environ -520 MW), et 24 % de 07:00 à 02:00 (relevé du contrôle). C'est aussi fort que des écarts désignés. L'Auvergne-Rhône-Alpes est au-dessus de sa part (+7 %, environ +510 MW), mais rien ne prouve le lien. L'entrée et la sortie sont progressives, sans marche nette : c'est signalé ici, pas désigné, et la page ne porte aucun avertissement ce jour-là. La cause n'est pas connue.

**Pour l'affichage**

- Pas de total si plus de deux demi-heures sont exclues : c'est le cas de 77 des 256 journées région touchées en consommation. Je conseille de ne pas donner non plus de pointe ni de creux ces jours-là : le 3 juillet 2022, il ne reste qu'une mesure en Normandie.
- La somme des 12 régions suit une autre règle : voir « Somme des 12 régions » ci-dessous.
- `analyse/reference/blocs.csv` et `blocs.json` donnent neuf journées touchées, avec les valeurs à montrer.

#### Somme des 12 régions

À nommer « somme des 12 régions », avec la mention « somme des valeurs publiées ». Ce n'est pas la consommation du pays : la Corse n'y est pas, et l'écart est parfois net (voir « Limites »).

**Règle, pour la consommation.** La somme garde toutes les valeurs publiées, même désignées dans `suspectes.csv` : un bloc ou un saut déplace surtout la consommation d'une région à l'autre, et retirer la région désignée fausserait le total. Elle est masquée dans deux cas :

- une consommation est absente, nulle ou négative : l'application le constate sur les données qu'elle importe, sans liste. Quand les 12 régions auront publié septembre 2026, la somme apparaîtra seule ;
- un examen a montré que la somme est fausse : ces 100 instants sont dans **`analyse/sommes_masquees.csv`** (`instant` en UTC, `raison`), à lire sans refaire de calcul.

| Raison | Demi-heures | Lesquelles |
| --- | --- | --- |
| `consommation_nulle`, constatée | 1 | 23 août 2026 à 18:00 |
| `consommation_manquante`, constatée | 2 958 | 1er janvier 2013 et 1er janvier 2026 à 00:00 ; 28 aux passages à l'heure d'hiver, sans aucune ligne ; 2 928 en septembre et octobre 2026, où deux régions seulement sont publiées |
| `production_fictive`, dans la liste | 52 | Voir ci-dessous |
| `consommation_incomplete`, dans la liste | 48 | 3 juillet 2022, de 00:30 à minuit, à la main : la Normandie perd 737 MW en moyenne et aucune région ne les gagne. C'est probable, pas certain |

Du 1er janvier 2013 au 31 août 2026, 129 demi-heures sur 239 566 sont masquées. Parmi les 239 437 affichées, 1 268 comptent au moins une consommation désignée.

**`production_fictive`.** Une production fausse recopiée dans la consommation gonfle la somme, car rien ne compense ailleurs. Une filière désignée fait masquer la somme si elle réunit trois conditions :

1. son excès sur l'habitude (médiane à la même heure, 7 jours avant et après) dépasse 0,5 % de la somme ;
2. la consommation de la région fait la même marche, à 30 % près ;
3. la consommation dépasse aussi son habitude, d'au moins la moitié de cet excès.

| Instants | Production | Excès maximal, en % de la somme |
| --- | --- | --- |
| 1er mai 2019, 00:30 à 02:00 | Éolien de Normandie | 1,31 |
| 7 octobre 2020, 13:00 à 15:00 et 22:00 ; 8 octobre, 02:30 et 16:00 ; 20 octobre, 03:30 ; 28 octobre, 03:30 et 11:30 à 13:00 | Bioénergies du Grand Est | 0,54 à 0,77 |
| 25 mars 2021, 15:30 | Bioénergies d'Île-de-France : 2 300 MW entre 143 et 145 | 3,81 |
| 17 avril 2021, 11:00 à 12:30 | Bioénergies de Provence-Alpes-Côte d'Azur | 1,58 |
| 3 janvier 2025, 12:30 et 13:00 | Solaire des Hauts-de-France | 1,62 |
| 30 juin 2025, 07:30 à 20:30 | Solaire du Grand Est | 4,15 |

La tolérance de 30 % ne change rien au résultat entre 27 % et 100 %. Deux productions lourdes sont écartées, car la consommation ne les suit pas : le thermique d'Occitanie de janvier 2016 et l'éolien du Centre-Val de Loire du 1er décembre 2013. Le solaire du Grand Est de 2018 et 2019 n'a pas d'habitude saine à laquelle se comparer ; ramené au total annuel publié, son excès ne dépasse pas 0,44 % de la somme en 2018 et 0,49 % en 2019.

**Filières et échanges** : `null` dès qu'une région manque ou est désignée. L'effet des mesures désignées sur ces sommes n'a pas été vérifié.

**Pourquoi garder les autres.** Écart entre la somme et la moyenne de ses deux voisines, pour les 1 268 demi-heures. À un instant sans mesure désignée, la médiane est de 0,44 %.

| Règles présentes | Demi-heures | Écart médian | Écart maximal |
| --- | --- | --- | --- |
| Bloc, avec ou sans saut ou période | 512 | 0,25 à 0,43 % | 3,65 % |
| Période ajoutée à la main, seule | 586 | 0,41 % | 3,59 % |
| Saut seul | 170 | 0,85 % | 4,88 % |

**Limites**, par comparaison avec la consommation que RTE publie pour tout le pays, hors instants masqués :

- De 2014 à 2019 et de 2021 à 2025, l'écart médian est de 0,002 %.
- **2020** : l'écart dépasse 1 % à 3 949 instants et 2 % à 279 ; il va de -3,0 à +9,9 %, le maximum tombant au changement d'heure du 25 octobre. Le contrôle indépendant en compte 3 952 avant masquage. La cause est inconnue.
- **Juin à août 2026** : la somme est trop basse en milieu de journée, jusqu'à 3,0 %, et de plus de 1 % à 924 instants. D'après le contrôle indépendant, il manque du solaire dans les données régionales.
- Une production fictive qu'aucune règle ne désigne reste dans la somme. Exemple possible : le solaire des Pays de la Loire, 23 février 2025 à 13:30 et 14:00.

Comptes et valeurs de contrôle : clé `sommes_masquees` de `resultats.json`.

**Pourquoi compléter la proposition de départ** (consommation nulle, 1,5 fois le parc, deux périodes). Le seuil de 1,5 retient bien 405 demi-heures, dont 286 pour le thermique d'Occitanie et 48 pour l'hydraulique des Hauts-de-France en 2020. Il laisse passer trois cas :

- Centre-Val de Loire, 23 août 2026, 18:00 : 12 354 MW consommés entre deux valeurs proches de 1 500, et des échanges de signe inversé. C'est la même demi-heure que l'aberration d'Île-de-France. Sans cette règle, le site afficherait la seule importation de la région depuis 2013.
- Normandie, 13 avril 2024, de 14:00 à 15:00 : 471, 388 puis 383 MW consommés, contre 2 720 à 18:00. Le nucléaire chute en même temps (3 858 MW, contre 5 278 à midi) et le bilan tient : l'erreur vient peut-être d'un autre champ. La règle signale une consommation peu crédible, elle ne dit pas quel champ est en cause.
- Grand Est, 30 juin 2025 : le solaire culmine à 1,47 fois le parc.

**Cas limites, pour juger les seuils**

| Cas | Rapport | Verdict |
| --- | --- | --- |
| Thermique, Île-de-France 2017 : 3 163 MW pour 2 175 au 31 décembre | 1,45 | Gardé : le parc valait 4 515 MW un an plus tôt |
| Thermique, Normandie 2021 : 1 126 MW pour 829 | 1,36 | Gardé : le parc valait 1 398 MW un an plus tôt |
| Hydraulique, Hauts-de-France 2019 : 6 MW pour 4 | 1,50 | Gardé : le seuil est strict, et l'écart est de 2 MW |
| Solaire, Grand Est, 16 octobre 2019 : 829 MW pour 551 | 1,505 | Suspect |
| Éolien, Île-de-France, janvier 2025 | 1,01 | Gardé |
| Éolien, Centre-Val de Loire, 1er décembre 2013 : 990 MW pour 781 | 1,27 | Suspect : 6 demi-heures désignées, mais la production dépasse le parc sur 43 demi-heures les 1er et 2 décembre |

Le seuil de 25 % sur la consommation ne désigne rien de 2013 à 2018, alors que la relance du soir (23:00, Pays de la Loire) atteint 22,6 % et paraît normale :

| Année | Au-delà de 10 % | 20 % | 25 % (retenu) | 30 % |
| --- | --- | --- | --- | --- |
| 2013 | 853 | 1 | 0 | 0 |
| 2014 | 1062 | 0 | 0 | 0 |
| 2015 | 890 | 5 | 0 | 0 |
| 2016 | 876 | 1 | 0 | 0 |
| 2017 | 944 | 0 | 0 | 0 |
| 2018 | 815 | 0 | 0 | 0 |
| 2019 | 620 | 3 | 2 | 1 |
| 2020 | 529 | 5 | 2 | 0 |
| 2021 | 331 | 11 | 4 | 3 |
| 2022 | 2683 | 248 | 97 | 34 |
| 2023 | 3613 | 264 | 79 | 39 |
| 2024 | 325 | 12 | 8 | 6 |
| 2025 | 203 | 2 | 1 | 0 |
| 2026 | 87 | 2 | 2 | 2 |

2022 et 2023 sont bruitées sans coupure nette : la règle ne retire que le pire, et des courbes en dents de scie resteront visibles. Le dire dans la méthode.

**Usage conseillé** : montrer la valeur publiée avec l'avertissement, et l'exclure des pointes, des comptes et des totaux de la région. C'est utile : 153 des 194 consommations désignées par un saut sont la pointe ou le creux publié de leur journée. Les constats de 2025 en dépendent peu : solaire 7,32 % sur l'année, 21,02 % entre 13 h et 15 h, et 101032 demi-heures exportatrices au lieu de 101084 (Centre-Val de Loire, 20 et 21 octobre).

### Autres anomalies, non désignées

- Pics isolés d'une filière sous le parc, comme l'éolien des Pays de la Loire le 23 août 2026 à 16:30 (1 172 MW entre 578 et 598). Aucune règle ne les cherche.
- Petites valeurs négatives (thermique 78 327, solaire 33 429) : les garder, les signaler dans la méthode.
- `eolien_terrestre` et `eolien_offshore` valent 0 de 2021 à 2023 alors que l'éolien total ne l'est pas : ventilation inutilisable sur ces années.
- Solaire positif entre minuit et 03:30 dans 10 159 lignes. À partir de 15 MW, il est désigné (`solaire_impossible`) ; en dessous, il est gardé. Le contrôle indépendant compte 253 mesures nocturnes de 8 à 14 MW, fausses elles aussi mais presque invisibles.
- Pics d'une demi-heure de la petite hydraulique, souvent de 33 ou 100 MW, en Normandie et en Hauts-de-France. Ils ne sont désignés qu'au-dessus de 1,5 fois le parc. Le 11 juillet 2020 à 15:30, la Normandie passe de 11 à 45 MW, juste au seuil : gardé. Une règle générale désignerait de vraies pointes d'ouvrages de montagne, comme en Bourgogne-Franche-Comté.

## Trois constats

### 1. Le creux de la demande restant à couvrir passe en plein jour

En 2025, la consommation moins l'éolien et le solaire atteint son minimum entre 11:00 et 17:30 **191 jours sur 365**, contre 19 sur 365 en 2015. La consommation seule n'y est au plus bas que 9 jours en 2025. Dénominateur : jours où les 12 régions sont renseignées.

| Année | Jours | Creux restant en journée | Creux de consommation en journée |
| --- | --- | --- | --- |
| 2013 | 365 | 16 | 11 |
| 2014 | 365 | 15 | 8 |
| 2015 | 365 | 19 | 10 |
| 2016 | 366 | 29 | 9 |
| 2017 | 365 | 31 | 11 |
| 2018 | 365 | 23 | 6 |
| 2019 | 365 | 42 | 17 |
| 2020 | 366 | 60 | 12 |
| 2021 | 365 | 82 | 23 |
| 2022 | 365 | 89 | 12 |
| 2023 | 365 | 128 | 11 |
| 2024 | 366 | 135 | 4 |
| 2025 | 365 | 191 | 9 |
| 2026 | 243 | 157 | 4 |

```sql
with france as (
  select date, heure, sum(consommation) as conso, sum(consommation - eolien - solaire) as residuelle
  from mesures where not fantome group by date, heure
  having count(consommation - eolien - solaire) = 12  -- les 12 régions, sinon la somme n'est pas comparable
), jour as (
  select date, arg_min(heure, (conso, heure)) as h_conso, arg_min(heure, (residuelle, heure)) as h_residuelle
  from france group by date
)
select left(date, 4) as annee, count(*) as jours,
       count(*) filter (where h_residuelle between '11:00' and '17:30') as creux_residuel_en_journee,
       count(*) filter (where h_conso between '11:00' and '17:30') as creux_conso_en_journee
from jour group by annee order by annee
```

**Question utilisateur** : à quelle heure, ce jour-là, le reste du système électrique était-il le moins sollicité, et pourquoi pas la nuit ?

### 2. Entre 13 h et 15 h, le solaire représente un cinquième de la consommation

En 2025, sa production vaut **21,03 %** de la consommation entre 13 h et 15 h et 7,32 % sur l'année, contre 4,61 % et 1,54 % en 2015. Dénominateur : 210 216 demi-heures x régions en 2025. L'année 2026 s'arrête au 31 août, sans l'automne ni décembre : ne pas la comparer aux autres. C'est un rapport entre production et consommation sur 12 régions, pas une preuve que cette énergie y a été consommée. 2018 et 2019 sont légèrement surestimées par le Grand Est.

| Année | Demi-heures x régions | Année % | 13 h - 15 h % | Solaire >= 50 % |
| --- | --- | --- | --- | --- |
| 2013 | 210204 | 0,92 | 2,76 | 0 |
| 2014 | 210216 | 1,26 | 3,74 | 0 |
| 2015 | 210216 | 1,54 | 4,61 | 0 |
| 2016 | 210792 | 1,72 | 5,16 | 0 |
| 2017 | 210216 | 1,88 | 5,6 | 0 |
| 2018 | 210216 | 2,23 | 6,53 | 0 |
| 2019 | 210216 | 2,57 | 7,6 | 10 |
| 2020 | 210792 | 2,78 | 8,17 | 34 |
| 2021 | 210216 | 2,98 | 8,84 | 132 |
| 2022 | 210216 | 4,05 | 11,94 | 1203 |
| 2023 | 210216 | 5,1 | 15,04 | 2754 |
| 2024 | 210792 | 5,56 | 16,24 | 3423 |
| 2025 | 210216 | 7,32 | 21,03 | 6320 |
| 2026 | 139932 | 10,18 | 27,34 | 8329 |

```sql
select left(date, 4) as annee, count(*) as demi_heures,
       round(100.0 * sum(solaire) / sum(consommation), 2) as part_solaire_annee_pct,
       round(100.0 * sum(solaire) filter (where heure between '13:00' and '14:30')
             / sum(consommation) filter (where heure between '13:00' and '14:30'), 2) as part_solaire_13h_15h_pct,
       count(*) filter (where solaire >= 0.5 * consommation) as demi_heures_region_solaire_sup_50pct
from mesures where not fantome and consommation is not null
  and date <= (select min(fin) from (select max(date) as fin from mesures group by region))  -- front commun aux 12 régions
group by annee order by annee
```

**Question utilisateur** : quelle place prend le solaire dans ma région à midi, et que reste-t-il à 20 h ?

### 3. En 2025, deux régions n'ont jamais exporté et deux ont toujours exporté

Sur les 17 518 demi-heures réelles de 2025, l'Île-de-France et la Bourgogne-Franche-Comté n'ont exporté à **aucune** ; le Centre-Val de Loire et la Normandie ont exporté à **toutes**. L'Occitanie bascule (22,7 %).

**Toujours citer l'année.** La Normandie descend à 98,6 % en 2019, et l'Occitanie va de 5,0 % (2023) à 54,7 % (2024). L'Île-de-France, la Bourgogne-Franche-Comté et le Centre-Val de Loire ne changent jamais de sens de 2013 à août 2026, hors les deux mesures suspectes du 23 août 2026.

| Région | Demi-heures | Exportatrices | % |
| --- | --- | --- | --- |
| Île-de-France | 17518 | 0 | 0,0 |
| Bourgogne-Franche-Comté | 17518 | 0 | 0,0 |
| Bretagne | 17518 | 6 | 0,0 |
| Provence-Alpes-Côte d'Azur | 17518 | 2 | 0,0 |
| Pays de la Loire | 17518 | 37 | 0,2 |
| Occitanie | 17518 | 3979 | 22,7 |
| Hauts-de-France | 17518 | 10231 | 58,4 |
| Nouvelle-Aquitaine | 17518 | 16831 | 96,1 |
| Grand Est | 17518 | 17459 | 99,7 |
| Auvergne-Rhône-Alpes | 17518 | 17503 | 99,9 |
| Centre-Val de Loire | 17518 | 17518 | 100,0 |
| Normandie | 17518 | 17518 | 100,0 |

```sql
select region, max(libelle_region) as libelle, count(*) as demi_heures,
       count(*) filter (where ech_physiques < 0) as exportatrices,
       round(100.0 * count(*) filter (where ech_physiques < 0) / count(*), 1) as pct_exportatrices
from mesures where not fantome and ech_physiques is not null and left(date, 4) = '2025'
group by region order by pct_exportatrices, region
```

**Question utilisateur** : ma région produit-elle ce qu'elle consomme, et à quelles heures dépend-elle de ses voisines ?

La vue `mesures` utilisée par ces requêtes est définie par `VUE_MESURES` dans `analyse/explorer.py`.

## Pour l'interface

- **Journée d'Occitanie : le 10 avril 2025.** 48 demi-heures renseignées, 31 exportatrices, bilan à 3 MW près, aucune mesure suspecte ce jour-là dans aucune région. La région importe jusqu'à 08:00, exporte de 08:30 à 23:30, avec un solaire à 3 399 MW à 13:30. En 2025, sept journées n'ont qu'une seule bascule (5, 9, 25 et 26 janvier, 10 et 30 avril, 8 novembre). Trois d'entre elles ont aussi de 12 à 36 demi-heures exportatrices, condition de la requête : le 10 avril, le 9 janvier et le 8 novembre, ces deux dernières devant moins au solaire. La requête est dans `resultats.json`, clé `journee_occitanie`. L'export du soir accompagne l'hydraulique, pas le soleil.
- **Journées proposées** : les 30 mars, 10 avril, 15 juin et 26 octobre 2025 n'ont aucune mesure suspecte, dans aucune des 12 régions (`journees_proposees`).
- **Contours : `analyse/regions.geojson`.** 12 régions sans la Corse, 1 575 points au lieu de 4 918, 26 Ko (7,6 Ko compressé). Les frontières communes sont simplifiées une seule fois : aucun recouvrement, aucun trou sauf l'enclave espagnole de Llívia, qui est réelle. Surface modifiée de 0,27 % au plus par région. `centre` donne un point toujours situé dans la région. Même source et même licence que le parc.
- **Échantillon : `analyse/reference/`** couvre 30 cas (5 régions, 6 jours). Dans `attendus.json`, un cas avec `affichable` à false contient une mesure suspecte : ses valeurs brutes testent la lecture, et `a_afficher` donne celles à montrer.

## Biais et limites

- Solde des échanges physiques, pas des contrats : il ne dit pas d'où vient l'électricité consommée.
- Une somme « France » exclut la Corse. En septembre et octobre 2026, elle ne contiendrait que deux régions : exiger les 12 (règle dans « Somme des 12 régions »).
- Les données sont élaborées à partir de comptages et complétées par des forfaits, selon la fiche.
- Consommation et parc solaire de 2022 à 2024 ont été révisés par le producteur pour l'autoconsommation.

## Recommandation

- **Périmètre** : 12 régions, 1er janvier 2013 au front commun (31 août 2026), au pas demi-heure. Mettre en avant 2014 et après ; signaler 2013. Laisser de côté TCO, TCH, ventilation de l'éolien et batteries (stockage et déstockage valent 0 ou sont vides sur tout le jeu).
- **Pas de raccord temps réel au lancement** : `eco2mix-regional-tr` commence le 1er novembre 2026, au pas de 15 minutes. Il laisserait un trou de deux mois pour dix régions.
- **Stockage** : un fichier Parquet versionné, trié par région et heure, sans fantômes. Mesuré : 38.4 Mo pour 2880336 lignes. Une journée des 12 régions se lit en 20 à 25 ms sur ce poste et pèse environ 7 Ko en JSON compressé.
- **Rythme** : une vérification par jour de `data_processed` (un appel), export complet seulement s'il change. La fiche annonce une mise à jour par jour, donc 76 Mo quotidiens au pire. Une vérification hebdomadaire suffit au produit : les données s'arrêtent au 31 août.
- **Quotas** : 50 000 appels par utilisateur et par mois sur éCO2mix selon la fiche, confirmés par l'en-tête du jeu (50 000). Un export complet a pris environ 4 minutes lors du téléchargement chronométré.
