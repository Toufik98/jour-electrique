# Changements

## 1.0.5
- Parc annuel vidé, ou donné dans une autre unité pour tout le pays : il ne remplace plus le bon. Les taux de charge restent.
- Parc annuel avec une puissance négative ou illisible : refusé, même avec `--accept`.
- Parc d'une nouvelle année : il attend que les 12 régions soient publiées, car la page n'annonce qu'une année.
- Parc d'une nouvelle année dans une autre unité, ou vide : il est refusé, et sa correction passe dès l'import suivant.
- Parc d'avant 2013, ou quelques valeurs anciennes retirées : la nouvelle année n'est plus retenue.
- Deux imports en même temps : le second s'arrête aussitôt, au lieu de pouvoir abîmer le premier. Cela vaut aussi pour `--accept` et `--restore`.
- Import : une option mal écrite arrête la commande, au lieu de lancer un import.
- Import : `--accept` prend une source refusée pour sa perte, si RTE a vraiment changé. Plus aucun refus de ce genre n'est sans issue.
- API : `sources`, dans `/api/v1/meta`, donne la dernière lecture réussie des mesures et du parc.
- Panne brève du parc annuel : trois essais avant de garder l'ancien.

## 1.0.4
- Source secondaire en panne chez le producteur : les mesures continuent d'avancer, avec le dernier parc annuel reçu. La méthode le dit.
- Taux de charge absent : la page dit que le parc de l'année n'est « pas encore disponible ici », et non plus « non publié », ce qui pouvait être faux.

## 1.0.3
- Liens partagés : image d'aperçu en français et en anglais, avec le vrai disque du 30 mars 2025.
- Moteurs de recherche : plan de site et données structurées, avec les deux sources et leur licence.
- Page introuvable : elle ne se présente plus comme la page de méthode aux moteurs de recherche.
- Pied de page : l'auteur du projet.
- « Sur une année » : le tableau ne bouge plus quand une autre année tarde ou échoue. Le message s'écrit à côté du choix.
- Tableau exact et CSV : une demi-heure sans aucune valeur pour une région est « non publiée », même quand les autres régions en ont. Cela concerne 00:00 le 1er janvier 2013 et le 1er janvier 2026.

## 1.0.2
- Méthode : les 129 demi-heures où la somme des 12 régions est masquée ont quatre raisons, chacune avec son compte.
- « Sur une année » : les journées non examinées sont annoncées au-dessus du tableau, même quand il n'y en a aucune.
- « Sur une année » : le tableau contenu dans la page est annoncé comme un exemple tant que les chiffres à jour ne sont pas arrivés.
- Tableau exact : une région sans aucune ligne ce jour-là est « non publiée », comme dans le CSV.

## 1.0.1
- « Sur une année » : les chiffres sont demandés à l'ouverture, journées non examinées comprises. Sans réponse, l'exemple de la page reste et il est annoncé comme tel.
- Lien partagé : la publication du parc installé ne déclenche plus l'avis « valeurs révisées ». Un lien copié avec la 1.0.0 s'ouvre sans avis, même si la journée a été révisée depuis.
- Carte en relief étroite, sous 320 px : phrase entière sous la carte, repère de l'Île-de-France sur sa région.
- Impression : valeurs de la carte à 8 points au lieu de 6, sans page de plus.
- CSV : une région sans aucune ligne ce jour-là est « non publiée ».

## 1.0.0
- Import d'éCO2mix régional et du parc annuel, journées, constats annuels et API.
- Somme des 12 régions : consommation publiée gardée et signalée, sauf quand une région est absente ou nulle, et aux instants de `sommes_masquees.csv`. Une région sans la filière compte pour 0.
- Interface en français et en anglais : disque de 24 h, carte à plat, filières, pointes et creux, tableau exact, CSV, lien partageable, méthode.
- Carte en relief facultative : le solde de chaque région en hauteur, chargée à la demande. Ses limites sont dans la méthode.
- Solde : « Export le plus fort » et « Import le plus fort » remplacent creux et pointe, qui se lisaient à l'envers.
- Carte en relief : vue du sud-sud-est, l'Île-de-France n'est plus à moitié cachée ; étiquettes de 13 à 15 px selon la largeur de la carte (14 px sur un écran de 360 px, 13 px à 320 et à 768 px) ; à l'impression, la carte à plat la remplace.
- Lien partagé : l'avis de révision porte sur la journée du lien, plus sur tout l'import.
- Valeurs non examinées : marque à côté de la région concernée, note exacte, régions nommées pour la somme, nombre de journées par année.
