# /// script
# requires-python = ">=3.12"
# dependencies = ["duckdb==2.0.1"]
# ///
"""Exploration reproductible des données de « Une journée électrique ».

    uv run analyse/explorer.py                télécharge si le producteur a republié, puis analyse
    uv run analyse/explorer.py --hors-ligne   analyse les fichiers déjà présents
    uv run analyse/explorer.py --reference    régénère aussi analyse/reference/

Écrit analyse/resultats.json, analyse/suspectes.csv et data/derive/. Aucun résultat n'est saisi à la main.
"""
import argparse, csv, datetime as dt, gzip, hashlib, json, pathlib, urllib.request

import duckdb

RACINE = pathlib.Path(__file__).resolve().parent.parent
BRUT, DERIVE = RACINE / "data/raw", RACINE / "data/derive"
REF = RACINE / "analyse/reference"
MANIFESTE = BRUT / "manifeste.json"
ODS = "https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets"
AGENT = {"User-Agent": "exploration-donnees-ouvertes/1.0"}

# nom local -> (jeu ODRE, format, sélection, taille maximale en octets, fiche data.gouv.fr, ressource)
SOURCES = {
    "eco2mix": ("eco2mix-regional-cons-def", "parquet", "", 400_000_000,
                "donnees-eco2mix-regionales-consolidees-et-definitives", "4c308634-d76e-40b0-a777-ab99a8871564"),
    "parc": ("parc-region-annuel-production-filiere", "csv", "exclude(geo_shape_region)", 5_000_000,
             "parc-regional-annuel-de-production-par-filiere", "8d3d0209-3542-48f8-9d7d-247bfad26279"),
    # Totaux annuels du même producteur : servent uniquement à contrôler la conversion MW -> MWh.
    "controle_conso": ("consommation-annuelle-brute-regionale", "csv", "exclude(geo_shape_region)", 5_000_000, None, None),
    "controle_prod": ("prod-region-annuelle-filiere", "csv", "exclude(geo_shape_region)", 5_000_000, None, None),
}
# filière éCO2mix -> colonne du parc annuel, colonne de la production annuelle
FILIERES = {
    "nucleaire": ("parc_nucleaire_mw", "production_nucleaire"),
    "thermique": ("parc_thermique_fossile_mw", "production_thermique"),
    "hydraulique": ("parc_hydraulique_mw", "production_hydraulique"),
    "eolien": ("parc_eolien_mw", "production_eolienne"),
    "solaire": ("parc_solaire_mw", "production_solaire"),
    "bioenergies": ("parc_bioenergies_mw", "production_bioenergies"),
}
JOURS_REFERENCE = ["2025-03-30", "2025-04-10", "2025-06-15", "2025-10-26", "2026-01-01", "2026-08-23"]
REGIONS_REFERENCE = ["11", "24", "75", "76", "84"]
BLOCS_REFERENCE = [("27", "2019-08-05"), ("24", "2022-05-31"), ("52", "2022-05-31"), ("53", "2022-05-31"), ("28", "2022-07-03"),
                   ("32", "2024-04-10"), ("28", "2024-04-13"), ("44", "2024-04-13"), ("84", "2024-04-13")]

# Mesures suspectes : seuils justifiés dans docs/donnees.md, « Mesures suspectes »
SEUIL_PARC = {"nucleaire": 1.5, "thermique": 1.5, "hydraulique": 1.5, "bioenergies": 1.5, "eolien": 1.2, "solaire": 1.2}
SEUIL_SAUT = 0.25
SEUILS_SOLAIRE = {"pic_mw": 25, "pic_rapport": 3, "nuit_mw": 15}
# Solaire impossible que les seuils ne voient pas, relu mesure par mesure ; preuves dans docs/donnees.md
SOLAIRE_A_LA_MAIN = [(r, f"{j} {h}") for r, j, heures in (
    # impulsions d'environ 100 MW pendant une seule demi-heure, de jour
    ("53", "2019-11-05", "12:30"), ("53", "2021-08-01", "13:00"), ("53", "2021-08-29", "13:00"), ("53", "2021-12-02", "13:30"), ("53", "2021-12-04", "13:00"), ("53", "2021-12-05", "13:00"),
    ("32", "2019-12-04", "13:30"), ("32", "2021-01-10", "14:00"), ("28", "2021-12-01", "15:00"), ("28", "2021-12-28", "14:00"), ("52", "2021-12-19", "13:00"),
    # production d'au moins 15 MW, soleil couché dans toute la région
    ("32", "2018-02-18", "18:30"), ("32", "2018-02-19", "04:00"), ("32", "2018-02-20", "21:00 21:30 22:00"), ("52", "2018-09-01", "04:00 04:30 05:00 05:30 06:00 06:30"),
    ("52", "2018-11-04", "04:00 04:30 05:30 06:00 18:00 18:30 20:00 20:30 21:00 21:30 22:00 22:30")) for h in heures.split()]
PERIODES_SUSPECTES = [  # région, champ, première et dernière demi-heure (heure affichée)
    ("76", "thermique", "2016-01-18 06:00", "2016-01-26 14:30"),
    ("44", "solaire", "2018-01-01 00:00", "2019-12-31 23:30"),
    ("44", "solaire", "2025-06-30 00:00", "2025-06-30 23:30"),
    ("44", "consommation", "2025-06-30 08:00", "2025-06-30 20:00"),  # la consommation publiée contient une partie du solaire en trop
    # épisodes où des régions échangent leur consommation, là où SEUILS_BLOC ne couvre pas tout ; preuves dans docs/donnees.md
    *[(r, f, a, z) for r, a, z in (
        ("11", "2018-12-02 00:30", "2018-12-03 00:00"), ("53", "2018-12-02 06:30", "2018-12-03 00:00"), ("52", "2018-12-02 06:30", "2018-12-02 17:30"),
        ("24", "2018-12-02 10:30", "2018-12-02 19:00"), ("75", "2018-12-02 07:30", "2018-12-02 17:00"),
        ("27", "2019-08-01 23:30", "2019-08-06 08:00"), ("24", "2020-12-11 00:30", "2020-12-14 00:00"),
        ("28", "2022-07-03 00:30", "2022-07-04 00:00"), ("27", "2024-04-13 16:00", "2024-04-13 18:30"),
        ("53", "2024-04-13 16:00", "2024-04-13 17:30"), ("24", "2024-04-15 07:00", "2024-04-15 12:00"),
        ("27", "2024-04-15 10:30", "2024-04-15 12:00"), ("24", "2024-04-15 16:00", "2024-04-16 00:00"),
        ("24", "2025-10-20 11:00", "2025-10-21 12:30"), ("24", "2019-09-06 06:30", "2019-09-07 00:30"),
        ("24", "2020-04-29 04:30", "2020-05-01 23:00")) for f in ("consommation", "ech_physiques")],
    # mêmes épisodes, mais les échanges ne suivent pas la consommation à l'entrée et à la sortie
    *[("24", "consommation", a, z) for a, z in (("2019-09-05 06:30", "2019-09-06 01:00"), ("2023-03-26 05:30", "2023-03-26 14:30"), ("2025-05-18 03:30", "2025-05-19 03:30"))],
    # productions fictives, recopiées dans la consommation
    ("28", "eolien", "2019-05-01 00:30", "2019-05-01 02:00"), ("28", "consommation", "2019-05-01 00:30", "2019-05-01 02:00"),
    ("32", "solaire", "2025-01-03 12:30", "2025-01-03 13:00"), ("32", "consommation", "2025-01-03 12:30", "2025-01-03 13:00"),
    ("11", "consommation", "2021-03-25 15:30", "2021-03-25 15:30"),  # bioénergies : 2 300 MW entre 143 et 145
]
# Bloc incohérent : la part d'une région dans la somme des 12 s'écarte de plus de 20 % de sa part habituelle pendant 3 demi-heures ou plus,
# avec au moins une marche de plus de 15 % compensée au moins à moitié par les autres régions. Un bloc ouvert s'étend tant que l'écart dépasse 12 %.
# La région d'en face est désignée si son écart moyen dépasse 12 % en sens inverse et si elle porte au moins les deux tiers de la plus forte marche.
SEUILS_BLOC = {"ecart": 0.20, "marche": 0.15, "compensation": 0.5, "demi_heures": 3, "jours": 21, "extension": 0.12, "marche_en_face": 0.667}
# Somme des 12 régions : production désignée pesant plus de 0,5 % de la somme, avec la même marche dans la consommation de la région, à 30 % près
RAISONS_DEDUITES = ("consommation_nulle", "consommation_manquante")  # l'application les constate sur les données qu'elle importe
SEUILS_SOMME = {"poids": 0.005, "marche": 0.3, "jours": 7}
SOMMES_MASQUEES_A_LA_MAIN = [("2022-07-03 00:30", "2022-07-04 00:00", "consommation_incomplete")]


# ---------------------------------------------------------------- acquisition
def lire_json(url):
    r = urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=60)
    b = r.read(20_000_000)
    return json.loads(gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b), r.headers


def empreinte(chemin):
    with open(chemin, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def acquerir(nom, manifeste):
    jeu, fmt, selection, maxi, fiche, ressource = SOURCES[nom]
    meta, entetes = lire_json(f"{ODS}/{jeu}")
    m = meta["metas"]["default"]
    ancien = manifeste.get(nom)
    # « modified » n'est pas fiable (voir docs/donnees.md) : seule data_processed suit les republications.
    if ancien and ancien["traite_le"] == m["data_processed"] and (BRUT / ancien["fichier"]).exists() \
            and empreinte(BRUT / ancien["fichier"]) == ancien["sha256"]:
        return ancien | {"etat": "inchangé"}
    url = f"{ODS}/{jeu}/exports/{fmt}" + (f"?select={selection}" if selection else "")
    cible = BRUT / f"{nom}.{fmt}"
    partiel = cible.with_suffix(".part")
    taille = 0
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=300) as r, open(partiel, "wb") as f:
        entetes = r.headers
        while bloc := r.read(1 << 20):
            taille += len(bloc)
            if taille > maxi:
                raise SystemExit(f"{nom} : dépasse la borne de {maxi} octets, abandon")
            f.write(bloc)
    if fmt == "parquet":
        with open(partiel, "rb") as f:
            f.seek(-4, 2)
            assert f.read() == b"PAR1", f"{nom} : fichier Parquet tronqué"
    partiel.replace(cible)
    return {
        "etat": "téléchargé", "fichier": cible.name, "producteur": m["publisher"], "diffuseur": "Open Data Réseaux Énergies",
        "jeu_producteur": jeu, "url": url, "fiche_data_gouv": fiche and f"https://www.data.gouv.fr/datasets/{fiche}",
        "ressource_data_gouv": ressource, "licence": m["license"], "licence_url": m.get("license_url"),
        "extrait_le": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"), "modifie_le": m["modified"],
        "traite_le": m["data_processed"], "lignes_annoncees": m["records_count"], "octets": taille,
        "sha256": empreinte(cible),
        "quota_jeu": entetes.get("X-RateLimit-dataset-Limit"), "quota_global": entetes.get("X-RateLimit-Limit"),
        "quota_remise_a_zero": entetes.get("X-RateLimit-Reset"),
    }


# ---------------------------------------------------------------- requêtes publiées avec leurs résultats
VUE_MESURES = """
create table mesures as
select code_insee_region as region, libelle_region, nature, date, heure, date_heure,
       consommation, thermique, nucleaire, try_cast(eolien as int) as eolien, eolien as eolien_brut,
       solaire, hydraulique, pompage, bioenergies, ech_physiques, eolien_terrestre, eolien_offshore,
       tch_nucleaire, tch_thermique, tch_eolien, tch_solaire, tch_hydraulique, tch_bioenergies,
       stockage_batterie, destockage_batterie,
       heure <> strftime(date_heure at time zone 'Europe/Paris', '%H:%M') as fantome
from read_parquet('{eco}')"""

CONSTAT_1 = """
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
from jour group by annee order by annee"""

CONSTAT_2 = """
select left(date, 4) as annee, count(*) as demi_heures,
       round(100.0 * sum(solaire) / sum(consommation), 2) as part_solaire_annee_pct,
       round(100.0 * sum(solaire) filter (where heure between '13:00' and '14:30')
             / sum(consommation) filter (where heure between '13:00' and '14:30'), 2) as part_solaire_13h_15h_pct,
       count(*) filter (where solaire >= 0.5 * consommation) as demi_heures_region_solaire_sup_50pct
from mesures where not fantome and consommation is not null
  and date <= (select min(fin) from (select max(date) as fin from mesures group by region))  -- front commun aux 12 régions
group by annee order by annee"""

CONSTAT_3 = """
select region, max(libelle_region) as libelle, count(*) as demi_heures,
       count(*) filter (where ech_physiques < 0) as exportatrices,
       round(100.0 * count(*) filter (where ech_physiques < 0) / count(*), 1) as pct_exportatrices
from mesures where not fantome and ech_physiques is not null and left(date, 4) = '2025'
group by region order by pct_exportatrices, region"""


JOURNEE_OCCITANIE = """
with d as (
  select date, ech_physiques < 0 as exporte, lag(ech_physiques < 0) over (partition by date order by date_heure) as avant,
         consommation - (thermique + nucleaire + eolien + solaire + hydraulique + pompage + bioenergies + ech_physiques) as ecart
  from mesures where region = '76' and not fantome and left(date, 4) = '2025'
)
select date, count(ecart) as demi_heures, count(*) filter (where exporte) as exportatrices, count(*) filter (where exporte <> avant) as bascules, max(abs(ecart)) as ecart_bilan_max_mw
from d where date not in (select date from suspectes)  -- aucune région suspecte ce jour-là
group by date having count(*) = 48 and demi_heures = 48 and exportatrices between 12 and 36 and ecart_bilan_max_mw <= 5
order by bascules, abs(exportatrices - 24), date"""


def niveaux(c):
    """Part de chaque région dans la somme des 12, comparée à sa part habituelle : même heure, même type de jour, 21 jours avant et après."""
    k = SEUILS_BLOC
    c.execute(f"""create table niveaux as
        with s as (select date_heure, sum(consommation) as france from mesures where not fantome group by date_heure having count(consommation) = 12),
        x as (select region, date, heure, date_heure, epoch(date_heure)::bigint // 1800 as i, consommation::double as c, ech_physiques::double as e, france::double as france, consommation / france as part, date::date as j,
                case dayofweek(date::date) when 0 then 'dimanche' when 6 then 'samedi' else 'semaine' end as type_jour from mesures join s using (date_heure) where not fantome),
        h as (select * exclude (j, type_jour), median(c) over w as c_hab, median(part) over w as part_hab, median(france) over w as france_hab from x
              window w as (partition by region, heure, type_jour order by j range between interval {k['jours']} days preceding and interval {k['jours']} days following exclude current row)),
        v as (select *, part / part_hab - 1 as ecart, i - lag(i) over r as pas, c - lag(c) over r as dc, e - lag(e) over r as de, c - lag(c) over r - (c_hab - lag(c_hab) over r) as marche from h window r as (partition by region order by i))
        select * exclude (pas), pas = 1 and abs(marche) > {k['marche']} * part_hab * france and abs(sum(marche) over (partition by i)) <= {k['compensation']} * abs(marche) as marche_compensee from v""")
    c.execute(f"""create table ecarts_longs as  -- suites de demi-heures du même côté, au-delà du seuil
        with a as (select *, i - row_number() over (partition by region, ecart > 0 order by i) as g from niveaux where abs(ecart) > {k['ecart']}),
        s as (select region, min(i) as i0, max(i) as i1, count(*) as n, avg(ecart) as ecart_moyen, avg(c - part_hab * france) as ecart_mw from a group by region, ecart > 0, g having count(*) >= {k['demi_heures']})
        select s.*, count(*) filter (where marche_compensee) as marches, arg_max(de / nullif(dc, 0), abs(marche)) filter (where marche_compensee) as echanges_sur_conso
        from s join niveaux v on v.region = s.region and v.i between i0 and i1 + 1 group by all""")
    # un germe s'étend à toute la suite du même côté au-delà de 12 % ; la région d'en face est cherchée pour chaque bloc étendu
    # étapes gardées en tables et jointures par égalité : une jointure par intervalle remplit le disque
    c.execute(f"""create temp table cotes as with a as (select *, i - row_number() over (partition by region, ecart > 0 order by i) as g from niveaux where abs(ecart) > {k['extension']})
        select region, min(i) as j0, max(i) as j1, count(*) as n, avg(ecart) as ecart_moyen, avg(c - part_hab * france) as ecart_mw from a group by region, ecart > 0, g""")
    c.execute("""create temp table etendus as select s.*, sum(l.n)::int as germe from cotes s join ecarts_longs l on l.region = s.region and l.i0 between j0 and j1 where marches > 0 group by all""")
    c.execute("""create temp table marches_bloc as with x as (select region, j0, unnest(generate_series(j0, j1 + 1)) as i from etendus)
        select region, j0, arg_max(i, (abs(marche), -i)) filter (where marche is not null) as im, arg_max(marche, (abs(marche), -i)) filter (where marche is not null) as mm from x join niveaux using (region, i) group by all""")
    c.execute("""create temp table opposees as with x as (select region as bloc, j0, j1, ecart_moyen as eb, unnest(generate_series(j0, j1)) as i from etendus),
          o as (select bloc, x.j0, x.j1, eb, v.region, avg(ecart) as em, avg(c - part_hab * france) as mw from x join niveaux v using (i) where v.region <> bloc group by all)
        select * from o qualify row_number() over (partition by bloc, j0 order by mw * sign(eb)) = 1""")
    c.execute(f"""create table blocs as
        with f as (select s.*, o.bloc from opposees o join marches_bloc m on m.region = o.bloc and m.j0 = o.j0 join niveaux v on v.region = o.region and v.i = m.im
                join cotes s on s.region = o.region and s.j0 <= o.j1 and s.j1 >= o.j0 and s.ecart_moyen * eb < 0
              where s.n >= {k['demi_heures']} and em * eb < 0 and abs(em) > {k['extension']} and v.marche * mm < 0 and abs(v.marche) >= {k['marche_en_face']} * abs(mm)),
        u as (select *, null as en_face_de from etendus
              union all select region, j0, j1, n, ecart_moyen, ecart_mw, 0, string_agg(bloc, ',' order by bloc) from f where (region, j0) not in (select (region, j0) from etendus) group by all),
        x as (select region, j0, unnest(generate_series(j0, j1 + 1)) as i from u),
        r as (select region, j0, arg_max(de / nullif(dc, 0), (abs(marche), -i)) filter (where marche is not null) as echanges_sur_conso from x join niveaux using (region, i) group by all)
        select u.*, echanges_sur_conso from u join r using (region, j0)""")


def marquer_suspectes(c):
    """Une ligne par mesure (région, instant, champ) et par règle. La mesure publiée n'est jamais corrigée."""
    base = "select region, date, heure, date_heure, consommation, ech_physiques, " + ", ".join(FILIERES) + " from mesures where not fantome"
    regles = ["""select region, date, heure, date_heure, champ, 'consommation_nulle' as regle, valeur, null::double as repere
                 from (select *, unnest(['consommation', 'ech_physiques']) as champ, unnest([consommation, ech_physiques]) as valeur from b where consommation <= 0)"""]
    # parc de la même année, sinon dernier parc publié (2026)
    regles += [f"""select b.region, date, heure, date_heure, '{f}', 'superieure_au_parc', b.{f}, coalesce(p.{f}, d.{f})
                   from b left join parc p on p.region = b.region and p.annee = left(date, 4)::int join parc d on d.region = b.region and d.annee = (select max(annee) from parc)
                   where coalesce(p.{f}, d.{f}) > 0 and b.{f} > {k} * coalesce(p.{f}, d.{f})""" for f, k in SEUIL_PARC.items()]
    regles += [f"""select region, date, heure, date_heure, '{f}', 'periode_incoherente', {f}, null
                   from b where region = '{r}' and date || ' ' || heure between '{a}' and '{z}' and {f} is not null""" for r, f, a, z in PERIODES_SUSPECTES]
    # une région entière ne triple pas son solaire pendant une seule demi-heure, et n'en produit pas en pleine nuit
    regles += [f"""select region, date, heure, date_heure, 'solaire', 'solaire_impossible', solaire, repere from (select *, greatest(lag(solaire) over w, lead(solaire) over w)::double as repere from b window w as (partition by region order by date_heure))
                   where (solaire - repere >= {SEUILS_SOLAIRE['pic_mw']} and solaire >= {SEUILS_SOLAIRE['pic_rapport']} * repere) or (solaire >= {SEUILS_SOLAIRE['nuit_mw']} and (heure >= '23:00' or heure < '04:00'))
                   or (region, date || ' ' || heure) in ({', '.join(map(str, SOLAIRE_A_LA_MAIN))})"""]
    saut = f"""from (select *, median(consommation) over w as mc, median(ech_physiques) over w as me from b
               window w as (partition by region order by date_heure rows between 3 preceding and 3 following)) where consommation > 0 and abs(consommation / mc - 1) > {SEUIL_SAUT}"""
    regles += [f"select region, date, heure, date_heure, 'consommation', 'saut_de_consommation', consommation, mc {saut}",
               # les échanges ne sont suspects que s'ils portent le même écart, à 25 % près
               f"select region, date, heure, date_heure, 'ech_physiques', 'saut_de_consommation', ech_physiques, me {saut} and abs((consommation - mc) - (ech_physiques - me)) <= 0.25 * abs(consommation - mc)"]
    niveaux(c)
    # les échanges ne sont désignés que si leur marche vaut celle de la consommation, à 25 % près : la production, elle, n'a pas bougé
    regles += [f"""select v.region, date, heure, date_heure, '{f}', 'bloc_incoherent', {x}, {h} from niveaux v join blocs l on l.region = v.region and v.i between j0 and j1 {cond}"""
               for f, x, h, cond in (("consommation", "c::int", "part_hab * france", ""), ("ech_physiques", "e::int", "e - (c - part_hab * france)", "and (abs(l.echanges_sur_conso - 1) <= 0.25 or exists (from ecarts_longs g where g.region = v.region and v.i between g.i0 and g.i1 and g.marches > 0 and abs(g.echanges_sur_conso - 1) <= 0.25))"))]
    c.execute("create table suspectes (region varchar, date varchar, heure varchar, date_heure timestamptz, champ varchar, regle varchar, valeur int, repere double)")
    for regle in regles:  # une règle à la fois : réunies, elles dépassent 500 Mo de stockage temporaire
        c.execute(f"insert into suspectes with b as ({base}) {regle}")
    # demi-heures consécutives regroupées : un import peut appliquer directement ces intervalles
    c.execute(f"""copy (with g as (select *, epoch(date_heure)::bigint // 1800 - row_number() over (partition by region, champ, regle order by date_heure) as grp from suspectes)
        select region as code_insee_region, champ, regle, strftime(min(date_heure) at time zone 'UTC', '%Y-%m-%dT%H:%M:%SZ') as debut_utc, strftime(max(date_heure) at time zone 'UTC', '%Y-%m-%dT%H:%M:%SZ') as fin_utc,
          min(date || ' ' || heure) as debut_affiche, max(date || ' ' || heure) as fin_affichee, count(*) as demi_heures, min(valeur)::int as valeur_min_mw, max(valeur)::int as valeur_max_mw,
          round(min(repere), 1) as repere_min_mw, round(max(repere), 1) as repere_max_mw
        from g group by region, champ, regle, grp order by debut_utc, code_insee_region, champ, regle) to '{RACINE / 'analyse/suspectes.csv'}' (header, delimiter ',')""")


def masquer_sommes(c):
    """Instants où la somme des 12 consommations ne doit pas être affichée, avec une raison par instant. analyse/sommes_masquees.csv ne garde que les raisons issues d'un examen."""
    k = SEUILS_SOMME
    c.execute("create table productions_fictives (region varchar, champ varchar, i0 bigint, i1 bigint, exces_mw double, exces_conso_mw double, poids double, marche_conso_sur_filiere double)")
    # un intervalle désigné : son excès sur l'habitude (même heure, 7 jours avant et après) se retrouve dans la consommation de la région
    for filiere in FILIERES:  # une filière à la fois, pour borner le stockage temporaire
        c.execute(f"""insert into productions_fictives with d as (select distinct region, champ, date_heure from suspectes where champ = '{filiere}'),
        f as (select region, date_heure, epoch(date_heure)::bigint // 1800 as i, date, heure, '{filiere}' as champ, {filiere}::double as v from mesures where not fantome),
        x as (select f.*, d.region is not null as designee from f left join d using (region, champ, date_heure) where (region, champ) in (select (region, champ) from d)),
        h as (select *, v - median(v) filter (where not designee) over w as exces, v - lag(v) over o as dv from x
              window w as (partition by region, champ, heure order by date::date range between interval {k['jours']} days preceding and interval {k['jours']} days following), o as (partition by region, champ order by i)),
        y as (select h.*, n.c - part_hab * france as exces_conso, marche, exces > {k['poids']} * france as lourde, france from h join niveaux n using (region, i)),
        g as (select *, i - row_number() over (partition by region, champ order by i) as g from y where designee),
        e as (select region, champ, min(i) as i0, max(i) as i1, avg(exces) as exces_mw, avg(exces_conso) as exces_conso_mw, max(exces / france) as poids from g where lourde group by region, champ, g)
        select e.*, arg_max(marche / nullif(dv, 0), (abs(dv), -i)) filter (where dv is not null and marche is not null) as marche_conso_sur_filiere from e join y using (region, champ) where i between i0 and i1 + 1 group by all""")
    main = ", ".join(f"('{a}', '{z}', '{raison}')" for a, z, raison in SOMMES_MASQUEES_A_LA_MAIN)
    c.execute(f"""create table somme_12 as with g as (select to_timestamp(unnest(generate_series(min(epoch(date_heure))::bigint, max(epoch(date_heure))::bigint, 1800))) as date_heure from mesures where not fantome),
          s as (select date_heure, count(consommation) as renseignees, count(*) filter (where consommation <= 0) as nulles, count(*) as publiees, sum(consommation)::int as publiee from mesures where not fantome group by date_heure),
          r as (select date_heure, string_agg(distinct regle, '+' order by regle) as regles from suspectes where champ = 'consommation' group by date_heure),
          j as (select g.date_heure, strftime(g.date_heure at time zone 'Europe/Paris', '%Y-%m-%d %H:%M') as instant, coalesce(publiees, 0) as publiees, coalesce(renseignees, 0) as renseignees, coalesce(nulles, 0) as nulles, publiee, regles,
                  abs(publiee / ((lag(publiee) over w + lead(publiee) over w) / 2) - 1) as ecart_voisines from g left join s using (date_heure) left join r using (date_heure) window w as (order by g.date_heure))
        select j.*, case when nulles > 0 then 'consommation_nulle' when renseignees < 12 then 'consommation_manquante'
            when exists (from productions_fictives f where epoch(j.date_heure)::bigint // 1800 between i0 and i1 and abs(marche_conso_sur_filiere - 1) <= {k['marche']} and exces_conso_mw >= 0.5 * exces_mw) then 'production_fictive'
            else (select any_value(raison) from (values {main}) m(a, z, raison) where instant between a and z) end as raison from j""")
    c.execute(f"""copy (select strftime(date_heure at time zone 'UTC', '%Y-%m-%dT%H:%M:%SZ') as instant, raison from somme_12 where raison is not null and raison not in {RAISONS_DEDUITES} order by date_heure)
        to '{RACINE / 'analyse/sommes_masquees.csv'}' (header, delimiter ',')""")


def analyser(c, sources):
    def lignes(sql):
        r = c.execute(sql)
        cols = [d[0] for d in r.description]
        return [dict(zip(cols, x)) for x in r.fetchall()]

    def un(sql):
        return lignes(sql)[0]

    R = {}
    R["schema"] = lignes(f"select column_name as colonne, column_type as type from (describe select * from read_parquet('{BRUT / 'eco2mix.parquet'}'))")
    cles = ", ".join(f"coalesce({x}::varchar,'')" for x in
                     ("region", "date", "heure", "nature", "consommation", "thermique", "nucleaire", "eolien_brut", "solaire",
                      "hydraulique", "pompage", "bioenergies", "ech_physiques"))
    R["empreinte_contenu"] = un(f"select bit_xor(md5_number(concat_ws('|', {cles})))::varchar as v from mesures")["v"]
    R["grain"] = "une ligne par région, date locale et heure locale affichée ; clé (code_insee_region, date, heure)"
    R["cles"] = un("""select count(*) as lignes, count(distinct (region,date,heure)) as cle_date_heure_affichee,
        count(distinct (region,date_heure)) as cle_date_heure_utc, count(*) filter (where fantome) as lignes_fantomes from mesures""")
    R["periodes_par_nature"] = lignes("""select nature, min(date) as debut, max(date) as fin, count(distinct date) as jours,
        count(*) as lignes from mesures group by nature order by debut""")
    R["derniere_date_par_region"] = lignes("""select region, any_value(libelle_region) as libelle, max(date) as fin, count(*) as lignes
        from mesures group by region order by region""")
    R["vides_par_annee"] = lignes("select left(date,4) as annee, nature, count(*) as lignes, " + ", ".join(
        f"count(*)-count({x}) as {x}" for x in ("consommation", "nucleaire", "thermique", "eolien", "solaire", "hydraulique", "pompage",
                                              "bioenergies", "ech_physiques", "stockage_batterie", "eolien_terrestre", "eolien_offshore",
                                              "tch_nucleaire")) + " from mesures group by all order by annee")
    R["lignes_sans_consommation"] = lignes("""select date, heure, count(*) as regions, string_agg(distinct eolien_brut, ',') as eolien_brut
        from mesures where consommation is null group by all order by date""")
    R["eolien_non_numerique"] = lignes("""select left(date,4) as annee, eolien_brut as valeur, count(*) as lignes from mesures
        where eolien is null group by all order by all""")

    # Journées : ce qui est publié face à la grille horaire réelle
    R["lignes_publiees_par_jour"] = lignes("""select n as lignes_par_jour, count(*) as jours_region from
        (select count(*) as n from mesures group by region, date) group by n""")
    c.execute("""create table jours as
      with j as (select region, date, count(*) as publiees, count(*) filter (where not fantome) as reelles,
                 count(*) filter (where not fantome and consommation is not null) as utilisables from mesures group by all)
      select *, (epoch((date::date + 1)::timestamp at time zone 'Europe/Paris')
                 - epoch(date::date::timestamp at time zone 'Europe/Paris'))::int // 1800 as attendues from j""")
    R["journees"] = lignes("""select attendues, publiees, reelles, utilisables, count(*) as jours_region, count(distinct date) as dates,
        min(date) as premiere, max(date) as derniere from jours group by all order by attendues, utilisables""")
    R["demi_heures_manquantes"] = un("""select sum(attendues) as attendues, sum(reelles) as reelles, sum(attendues-reelles) as manquantes,
        sum(reelles-utilisables) as reelles_sans_valeur from jours""")
    R["printemps_remplissage"] = lignes("""with w as (select region, date,
          max(consommation) filter (where heure='01:30') as h0130, max(consommation) filter (where heure='02:00') as h0200,
          max(consommation) filter (where heure='02:30') as h0230, max(consommation) filter (where heure='03:00') as h0300
          from mesures where date in (select date from mesures where fantome) group by all)
        select date, count(*) as regions, count(*) filter (where h0200=h0300) as h0200_copie_h0300,
          count(*) filter (where h0230=h0130) as h0230_copie_h0130 from w group by date order by date""")

    # MW -> MWh : 0,5 h par ligne, contrôlé contre les totaux annuels du producteur
    R["energie_consommation"] = lignes(f"""with s as (select left(date,4)::int as annee, region, sum(consommation)*0.5/1000 as brut,
          sum(consommation) filter (where not fantome)*0.5/1000 as sans_fantomes from mesures group by all),
        r as (select annee::int as annee, code_insee_region as region, consommation_brute_electricite_rte::double as gwh
          from read_csv('{BRUT / 'controle_conso.csv'}', delim=';', header=true, all_varchar=true))
        select annee, count(gwh) as regions, round(sum(brut),1) as gwh_48_lignes, round(sum(sans_fantomes),1) as gwh_sans_fantomes,
          round(sum(gwh),1) as gwh_publies, round(100*(sum(brut)/sum(gwh)-1),3) as ecart_48_lignes_pct,
          round(100*(sum(sans_fantomes)/sum(gwh)-1),3) as ecart_sans_fantomes_pct,
          round(100*max(abs(brut/gwh-1)),2) as ecart_max_une_region_pct
        from s join r using (annee, region) group by annee order by annee""")
    R["energie_production"] = {f: lignes(f"""with s as (select left(date,4)::int as annee, region, sum({f})*0.5/1000 as gwh from mesures group by all),
        r as (select annee::int as annee, code_insee_region as region, {pub}::double as ref
          from read_csv('{BRUT / 'controle_prod.csv'}', delim=';', header=true, all_varchar=true))
        select annee, round(sum(gwh),1) as gwh_calcules, round(sum(ref),1) as gwh_publies, round(100*(sum(gwh)/sum(ref)-1),2) as ecart_pct
        from s join r using (annee, region) where ref is not null group by annee order by annee""")
        for f, (_, pub) in FILIERES.items()}
    R["bilan"] = lignes("""with b as (select left(date,4) as annee, consommation-(thermique+coalesce(nucleaire,0)+eolien+solaire+hydraulique
          +coalesce(pompage,0)+bioenergies+ech_physiques) as r from mesures where consommation is not null)
        select annee, count(*) as lignes, count(*) filter (where abs(r)<=3) as ecart_au_plus_3_mw, min(r) as ecart_min_mw,
          max(r) as ecart_max_mw, round(avg(abs(r)),2) as ecart_moyen_absolu_mw from b group by annee order by annee""")
    R["consommation_nulle_ou_aberrante"] = lignes("""select region, date, heure, nature, consommation, ech_physiques from mesures
        where consommation <= 0 order by date""")

    # Parc
    c.execute(f"""create table parc as select left(annee,4)::int as annee, code_insee_region as region, region as libelle,
        {', '.join(f'{p}::double as {f}' for f, (p, _) in FILIERES.items())}
        from read_csv('{BRUT / 'parc.csv'}', delim=';', header=true, all_varchar=true)""")
    R["parc"] = un("select count(*) as lignes, min(annee) as debut, max(annee) as fin, count(distinct region) as regions, "
                   "count(distinct (annee,region)) as cles, count(*)-count(nucleaire) as nucleaire_vide, count(*)-count(eolien) as eolien_vide, "
                   "count(*)-count(bioenergies) as bioenergies_vide from parc")
    marquer_suspectes(c)
    R["mesures_suspectes"] = {
        "seuils": {"parc": SEUIL_PARC, "saut": SEUIL_SAUT, "solaire": SEUILS_SOLAIRE, "solaire_a_la_main": SOLAIRE_A_LA_MAIN, "periodes": PERIODES_SUSPECTES},
        "par_regle": lignes("select regle, champ, count(*) as mesures, count(distinct (region, date)) as jours_region, min(date) as premiere, max(date) as derniere from suspectes group by all order by regle, champ"),
        "ensemble": un("select count(distinct (region, date_heure, champ)) as mesures, count(distinct (region, date)) as jours_region, count(distinct (region, date)) filter (where champ in ('consommation', 'ech_physiques')) as jours_region_conso_ou_echanges from suspectes"),
        "regle_1_5_seule": un(" union all ".join(f"select 1 as x from mesures m join parc p on p.region=m.region and p.annee=left(m.date,4)::int where not fantome and m.{f}>1.5*p.{f} and p.{f}>0" for f in FILIERES).join(("select count(*) as mesures from (", ")"))),
        "sauts_par_annee_et_seuil": lignes("""select left(date,4) as annee, """ + ", ".join(f"count(*) filter (where abs(consommation/mc-1)>{k}) as au_dela_de_{int(k*100)}_pct" for k in (0.1, 0.2, 0.25, 0.3)) + """
            from (select date, consommation, median(consommation) over (partition by region order by date_heure rows between 3 preceding and 3 following) as mc from mesures where not fantome) group by annee order by annee"""),
        "extremes_du_jour_touches": un("""with j as (select region, date, max(consommation) as mx, min(consommation) as mn from mesures where not fantome group by all)
            select count(*) as sauts, count(*) filter (where valeur in (mx, mn)) as pointe_ou_creux_du_jour from suspectes join j using (region, date) where champ='consommation' and regle='saut_de_consommation'"""),
        "constats_2025_sans_elles": un("""with m as (select m.*, exists(from suspectes s where s.region=m.region and s.date_heure=m.date_heure and champ='solaire') as xs, exists(from suspectes s where s.region=m.region and s.date_heure=m.date_heure and champ='consommation') as xc,
              exists(from suspectes s where s.region=m.region and s.date_heure=m.date_heure and champ='ech_physiques') as xe from mesures m where not fantome and left(date,4)='2025')
            select round(100.0*sum(solaire) filter (where not xs and not xc)/sum(consommation) filter (where not xs and not xc),2) as part_solaire_annee_pct,
              round(100.0*sum(solaire) filter (where not xs and not xc and heure between '13:00' and '14:30')/sum(consommation) filter (where not xs and not xc and heure between '13:00' and '14:30'),2) as part_solaire_13h_15h_pct,
              count(*) filter (where ech_physiques<0) as exportatrices, count(*) filter (where ech_physiques<0 and not xe) as exportatrices_sans_elles from m"""),
    }
    H = "strftime(to_timestamp({} * 1800) at time zone 'Europe/Paris', '%Y-%m-%d %H:%M')"
    LONGS = f"select l.region, {H.format('i0')} as debut, {H.format('i1')} as fin, n as demi_heures, round(100 * ecart_moyen, 1) as ecart_moyen_pct, round(ecart_mw)::int as ecart_moyen_mw"
    DESIGNEE = "exists (from suspectes s where s.region = v.region and s.date_heure = v.date_heure and s.champ = 'consommation')"
    R["blocs_incoherents"] = {
        "seuils": SEUILS_BLOC,
        "blocs": lignes(f"select region, {H.format('j0')} as debut, {H.format('j1')} as fin, n as demi_heures, germe as dont_au_dela_de_20_pct, en_face_de, round(100 * ecart_moyen, 1) as ecart_moyen_pct, round(ecart_mw)::int as ecart_moyen_mw, round(echanges_sur_conso, 2) as marche_echanges_sur_marche_conso from blocs order by j0, region"),
        "blocs_par_annee": lignes(f"select left({H.format('j0')}, 4) as annee, count(*) filter (where en_face_de is null) as blocs, count(en_face_de) as en_face, sum(n)::int as demi_heures from blocs group by 1 order by 1"),
        "longs_ecarts_non_designes": lignes(LONGS + f" from ecarts_longs l where n >= 8 and not exists (from niveaux v where v.region = l.region and v.i between i0 and i1 and {DESIGNEE}) order by i0, l.region"),
        "somme_france_31_mai_2022": lignes("select heure, sum(consommation)::int as mw from mesures where not fantome and date='2022-05-31' and heure between '18:00' and '21:00' group by heure order by heure"),
    }
    # consommations à moins de 0,6 fois ou plus de 1,6 fois la médiane de la même heure sur 15 jours, tous jours confondus
    c.execute("""create table atypiques as select * from (select region, date, heure, date_heure, consommation, median(consommation) over (partition by region, heure order by date::date range between interval 7 days preceding and interval 7 days following) as m
        from mesures where not fantome and consommation is not null) where consommation < 0.6 * m or consommation > 1.6 * m""")
    R["consommations_atypiques"] = {
        "ensemble": lignes("""with a as (select v.*, (select string_agg(distinct regle, '+' order by regle) from suspectes s where s.region = v.region and s.date_heure = v.date_heure and s.champ = 'consommation') as regles from atypiques v)
            select coalesce(regles, 'aucune') as regles, count(*) as mesures, count(*) filter (where dayname(a.date::date) = 'Sunday') as dont_dimanche, round(100 * min(n.ecart), 1) as ecart_min_pct, round(100 * max(n.ecart), 1) as ecart_max_pct, count(*) filter (where abs(n.ecart) <= 0.2) as proches_de_la_part_habituelle
            from a left join niveaux n using (region, date_heure) group by 1 order by 2 desc, 1"""),
        "non_designees": lignes(f"""select v.region, v.date, dayname(v.date::date) as jour, min(v.heure) as debut, max(v.heure) as fin, count(*) as mesures, round(100 * avg(n.ecart), 1) as ecart_part_pct, round(100 * (avg(n.france) / avg(n.france_hab) - 1), 1) as ecart_france_pct
            from atypiques v left join niveaux n using (region, date_heure) where not {DESIGNEE} group by v.region, v.date order by v.date, v.region"""),
    }
    masquer_sommes(c)
    FRONT = "(select max(date_heure) from mesures where region = '11')"
    R["sommes_masquees"] = {
        "seuils": SEUILS_SOMME, "a_la_main": SOMMES_MASQUEES_A_LA_MAIN,
        "par_raison": lignes(f"""select raison, case when raison <> 'consommation_manquante' then null when publiees = 0 then 'aucune ligne publiée' when publiees < 12 then 'régions absentes' else '12 consommations vides' end as detail,
            date_heure <= {FRONT} as avant_le_front_commun, count(*) as instants, min(instant) as premier, max(instant) as dernier from somme_12 where raison is not null group by all order by raison, premier"""),
        "productions": lignes(f"""select region, champ, {H.format('i0')} as debut, {H.format('i1')} as fin, round(exces_mw)::int as exces_moyen_mw, round(exces_conso_mw)::int as exces_moyen_conso_mw, round(100 * poids, 2) as poids_max_pct,
            round(marche_conso_sur_filiere, 2) as marche_conso_sur_filiere, abs(marche_conso_sur_filiere - 1) <= {SEUILS_SOMME['marche']} and exces_conso_mw >= 0.5 * exces_mw as masquee from productions_fictives order by i0"""),
        "solaire_grand_est_2018_2019": lignes("""with a as (select 2018 as annee, 1 - 676 / 964.0 as k union all select 2019, 1 - 713 / 998.0) select annee, round(max(solaire * k))::int as exces_max_mw, round(100 * max(solaire * k / france), 2) as exces_max_pct_somme
            from mesures m join a on annee = left(date, 4)::int join (select date_heure, any_value(france) as france from niveaux group by all) using (date_heure) where region = '44' and not fantome group by annee order by annee"""),
        "ensemble": un(f"select count(*) as instants, count(*) filter (where raison is null) as affiches, count(raison) as masques, count(*) filter (where raison is null and regles is not null) as affiches_avec_mesure_designee from somme_12 where date_heure <= {FRONT}"),
        "affichees_avec_mesure_designee": lignes("select regles, count(*) as instants, round(100 * median(ecart_voisines), 2) as ecart_median_pct, round(100 * max(ecart_voisines), 2) as ecart_max_pct from somme_12 where raison is null and regles is not null group by all order by regles"),
        "sans_mesure_designee": un("select round(100 * median(ecart_voisines), 2) as ecart_median_pct from somme_12 where raison is null and regles is null"),
        "controles": lignes("""select instant, regles, raison, case when raison is null then publiee end as mw from somme_12 where instant in ('2019-05-01 01:00', '2021-03-25 15:30', '2021-04-17 11:00', '2022-05-31 19:00', '2022-05-31 19:30', '2022-07-03 12:00',
            '2025-01-03 13:00', '2025-06-30 13:00', '2026-01-01 00:00', '2026-08-23 17:30', '2026-08-23 18:00', '2026-08-23 18:30', '2026-09-01 00:00') order by date_heure"""),
    }
    R["journees_proposees"] = lignes("""select date, count(*) as lignes, count(distinct region) as regions, (select count(*) from suspectes s where s.date = m.date) as mesures_suspectes, round(100 * max(abs(ecart)), 1) as plus_grand_ecart_de_part_pct
        from mesures m left join (select region, date_heure, ecart from niveaux) n using (region, date_heure) where not fantome and date in ('2025-03-30', '2025-04-10', '2025-06-15', '2025-10-26') group by date order by date""")
    R["occitanie_une_bascule_2025"] = lignes("""select date, count(*) filter (where exporte) as exportatrices from (select date, ech_physiques < 0 as exporte, lag(ech_physiques < 0) over (partition by date order by date_heure) as avant from mesures where region = '76' and not fantome and left(date, 4) = '2025')
        group by date having count(*) filter (where exporte <> avant) = 1 order by date""")
    R["journee_occitanie"] = {"requete": JOURNEE_OCCITANIE.strip(), "candidates": len(L := lignes(JOURNEE_OCCITANIE)), "premieres": L[:5]}
    R["export_par_annee_pct"] = lignes("select region, " + ", ".join(f"round(100.0*count(*) filter (where ech_physiques<0 and left(date,4)='{a}')/nullif(count(ech_physiques) filter (where left(date,4)='{a}'),0),1) as a{a}" for a in range(2013, 2027)) + " from mesures where not fantome group by region order by region")
    R["export_exceptions"] = lignes("""select region, date, heure, consommation, ech_physiques from mesures where not fantome and ((region in ('11','27') and ech_physiques<0) or (region='24' and ech_physiques>=0)) order by date""")
    R["eolien_absent_seul"] = lignes("select region, date, count(*) as demi_heures, min(heure) as debut, max(heure) as fin from mesures where eolien is null and consommation is not null group by all order by date")
    R["solaire_grand_est"] = lignes("""select left(date,4)::int as annee, round(sum(m.solaire)*0.5/1000,1) as gwh, any_value(p.solaire) as parc_mw, round(100*sum(m.solaire)/(any_value(p.solaire)*count(m.solaire)),1) as taux_de_charge_pct,
        count(*) filter (where m.solaire>p.solaire) as demi_heures_au_dessus_du_parc from mesures m join parc p on p.region=m.region and p.annee=left(date,4)::int where not fantome and m.region='44' group by all order by all""")
    R["part_solaire_corrigee_grand_est"] = lignes(f"""with r as (select annee::int as annee, production_solaire::double as gwh from read_csv('{BRUT / 'controle_prod.csv'}', delim=';', header=true, all_varchar=true) where code_insee_region='44'),
          t as (select left(date,4)::int as annee, sum(consommation)*0.5/1000 as conso, sum(solaire)*0.5/1000 as sol, sum(solaire) filter (where region='44')*0.5/1000 as ge from mesures where not fantome group by 1)
        select annee, round(100*sol/conso,2) as telle_que_publiee_pct, round(100*(sol-ge+gwh)/conso,2) as avec_total_annuel_publie_pct from t join r using (annee) where annee in (2018,2019) order by annee""")
    R["automne_ecart_au_dimanche_precedent_mw"] = lignes("""with n as (select date, heure, sum(consommation) as c from mesures where heure between '01:00' and '04:00' group by all having count(consommation)=12)
        select n.date, """ + ", ".join(f"max(n.c-o.c) filter (where n.heure='{h}')::int as h{h.replace(':', '')}" for h in ("01:00", "01:30", "02:00", "02:30", "03:00", "03:30", "04:00")) + """
        from n join n o on o.date=strftime(n.date::date-7,'%Y-%m-%d') and o.heure=n.heure where n.date in (select date from jours where attendues=50) group by n.date order by n.date""")
    R["jointure_parc"] = lignes("""with e as (select distinct left(date,4)::int as annee, region from mesures)
        select case when e.region is null then 'parc sans mesures' when p.region is null then 'mesures sans parc' else 'apparié' end as cas,
          count(*) as couples_region_annee, min(annee) as debut, max(annee) as fin, string_agg(distinct region, ',' order by region) as regions
        from e full join parc p using (annee, region) group by cas order by cas""")
    R["production_superieure_au_parc"] = {f: un(f"""select count(*) as demi_heures, count(*) filter (where m.{f} > p.{f}) as au_dessus,
          round(max(m.{f}/nullif(p.{f},0)),3) as ratio_max, count(*) filter (where m.{f} > 0 and p.{f} is null) as production_sans_parc
        from mesures m join parc p on p.region=m.region and p.annee=left(m.date,4)::int where not fantome and m.{f} is not null""") for f in FILIERES}
    R["production_sup_1_5_fois_le_parc"] = lignes(" union all ".join(f"""select '{f}' as filiere, m.region, m.date, count(*) as demi_heures,
          max(m.{f}) as max_mw, any_value(p.{f}) as parc_mw from mesures m join parc p on p.region=m.region and p.annee=left(m.date,4)::int
        where not fantome and m.{f} > 1.5*p.{f} and p.{f} > 0 group by all""" for f in FILIERES) + " order by filiere, date, region")
    # Le producteur publie un TCH sans dire quel parc il divise : on le déduit (production / TCH).
    R["parc_implicite_des_tch"] = {f: lignes(f"""with i as (select region, left(date,4)::int as annee, median({f}*100.0/tch_{f}) as mw from mesures
          where tch_{f} > 2 and {f} > 100 group by all)
        select i.annee, count(*) as regions, count(*) filter (where abs(i.mw/p.{f}-1)<0.01) as egal_parc_meme_annee,
          count(*) filter (where abs(i.mw/q.{f}-1)<0.01) as egal_parc_annee_precedente, round(median(i.mw/p.{f}),3) as ratio_meme_annee,
          round(median(i.mw/q.{f}),3) as ratio_annee_precedente
        from i left join parc p on p.region=i.region and p.annee=i.annee left join parc q on q.region=i.region and q.annee=i.annee-1
        group by i.annee order by i.annee""") for f in FILIERES}

    R["distributions_mw"] = {f: un(f"""select min({f}) as min, round(quantile_cont({f},0.01),1) as p01, median({f}) as mediane,
        round(quantile_cont({f},0.99),1) as p99, max({f}) as max, count(*) filter (where {f}<0) as negatives, count({f}) as valeurs
        from mesures where not fantome""") for f in ("consommation", *FILIERES, "pompage", "ech_physiques")}
    R["eolien_ventilation"] = lignes("""select left(date,4) as annee, sum(eolien) as total, sum(eolien_terrestre) as terrestre,
        sum(eolien_offshore) as en_mer, count(*) filter (where abs(eolien_terrestre+eolien_offshore-eolien)>1) as lignes_incoherentes, count(*) as lignes
        from mesures where date>='2020' group by annee order by annee""")
    R["solaire_de_nuit"] = un("""select count(*) filter (where solaire>0) as positives, count(*) as lignes, max(solaire) as max_mw
        from mesures where heure<'04:00' and not fantome""")

    R["constats"] = [
        {"titre": "Le creux de la demande restant à couvrir est passé de la nuit au milieu de journée",
         "denominateur": "jours de l'année ; somme des 12 régions continentales", "requete": CONSTAT_1.strip(), "resultat": lignes(CONSTAT_1)},
        {"titre": "Part du solaire dans la consommation, sur l'année et entre 13 h et 15 h",
         "denominateur": "demi-heures x régions renseignées", "requete": CONSTAT_2.strip(), "resultat": lignes(CONSTAT_2)},
        {"titre": "En 2025, deux régions n'ont jamais exporté et deux ont toujours exporté",
         "denominateur": "demi-heures réelles de 2025, par région", "requete": CONSTAT_3.strip(), "resultat": lignes(CONSTAT_3)},
    ]
    return R


def deriver(c):
    """Fichier analytique proposé : sans lignes fantômes, typé, trié, énergie laissée en MW."""
    DERIVE.mkdir(parents=True, exist_ok=True)
    cible = DERIVE / "mesures.parquet"
    c.execute(f"""copy (select region, date::date as date, heure, date_heure, nature='Données définitives' as definitif,
        {', '.join(f'{x}::smallint as {x}' for x in ('consommation', *FILIERES, 'pompage', 'ech_physiques'))}
        from mesures where not fantome order by region, date_heure) to '{cible}' (format parquet, compression zstd)""")
    return {"fichier": str(cible.relative_to(RACINE)), "octets": cible.stat().st_size,
            "lignes": c.execute(f"select count(*) from read_parquet('{cible}')").fetchone()[0]}


def ecrire_reference(c):
    REF.mkdir(parents=True, exist_ok=True)
    jours, regions = (", ".join(f"'{x}'" for x in v) for v in (JOURS_REFERENCE, REGIONS_REFERENCE))
    c.execute(f"""copy (select code_insee_region, libelle_region, nature, date, heure, strftime(date_heure at time zone 'UTC','%Y-%m-%dT%H:%M:%SZ') as date_heure,
        consommation, thermique, nucleaire, eolien, solaire, hydraulique, pompage, bioenergies, ech_physiques
        from read_parquet('{BRUT / 'eco2mix.parquet'}') where date in ({jours}) and code_insee_region in ({regions})
        order by code_insee_region, date, heure) to '{REF / 'eco2mix.csv'}' (header, delimiter ',')""")
    with open(BRUT / "parc.csv", encoding="utf-8-sig", newline="") as f:
        L = [x for x in csv.DictReader(f, delimiter=";") if x["code_insee_region"] in REGIONS_REFERENCE and x["annee"][:4] in ("2024", "2025")]
    L.sort(key=lambda x: (x["code_insee_region"], x["annee"]))
    with open(REF / "parc.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, list(L[0])); w.writeheader(); w.writerows(L)
    champs = ("consommation", *FILIERES, "pompage", "ech_physiques")
    r = c.execute(f"""select m.region, m.date, any_value(j.publiees), any_value(j.attendues), any_value(j.reelles), any_value(j.utilisables),
        {', '.join(f'sum(m.{x})*0.5' for x in champs)}, arg_min(m.heure, (m.consommation, m.heure)) filter (where m.consommation is not null), min(m.heure) filter (where m.consommation = j2.maxi),
        count(*) filter (where m.ech_physiques<0),
        max(abs(m.consommation-(m.thermique+coalesce(m.nucleaire,0)+m.eolien+m.solaire+m.hydraulique+coalesce(m.pompage,0)+m.bioenergies+m.ech_physiques))),
        round(100*sum(m.solaire)*0.5/(any_value(p.solaire)*0.5*count(m.solaire)),2)
        from mesures m join jours j using (region, date)
        join (select region, date, max(consommation) as maxi from mesures where not fantome group by all) j2 using (region, date) left join parc p on p.region=m.region and p.annee=left(m.date,4)::int
        where not m.fantome and m.date in ({jours}) and m.region in ({regions}) group by m.region, m.date order by all""").fetchall()
    suspects = {}
    for s in c.execute("select region, date, heure, champ, string_agg(regle, '+' order by regle), any_value(valeur) from suspectes group by region, date, heure, champ order by all").fetchall():
        suspects.setdefault((s[0], s[1]), []).append({"heure": s[2], "champ": s[3], "regle": s[4], "valeur_mw": s[5]})

    def sans_suspectes(region, date):
        x = c.execute("""with m as (select heure, date_heure, consommation as c, ech_physiques as e from mesures where not fantome and region=$1 and date=$2),
              s as (select heure, champ from suspectes where region=$1 and date=$2),
              v as (select heure, case when heure not in (select heure from s where champ='consommation') then c end as c, case when heure not in (select heure from s where champ='ech_physiques') then e end as e from m)
            select count(c), sum(c)*0.5, sum(e)*0.5, arg_min(heure, (c, heure)) filter (where c is not null), min(c), arg_min(heure, (-c, heure)) filter (where c is not null), max(c), count(e), count(*) filter (where e<0) from v""", [region, date]).fetchone()
        return dict(zip(("consommations_retenues", "consommation_mwh", "echanges_mwh", "heure_conso_min", "conso_min_mw", "heure_conso_max", "conso_max_mw", "echanges_retenus", "demi_heures_exportatrices"), x))

    attendus = [{"region": x[0], "date": x[1], "lignes_publiees": x[2], "demi_heures_attendues": x[3], "demi_heures_reelles": x[4],
                 "demi_heures_utilisables": x[5], "energie_mwh": dict(zip(champs, x[6:6 + len(champs)])),
                 "heure_conso_min": x[-5], "heure_conso_max": x[-4], "demi_heures_exportatrices": x[-3],
                 "ecart_bilan_max_mw": x[-2], "taux_charge_solaire_pct": x[-1],
                 **({"affichable": False, "mesures_suspectes": suspects[x[0], x[1]], "a_afficher": sans_suspectes(x[0], x[1])} if (x[0], x[1]) in suspects else {"affichable": True})} for x in r]
    (REF / "attendus.json").write_text(json.dumps({
        "regles": {
            "ligne_fantome": "ligne dont l'heure affichée diffère de date_heure convertie en Europe/Paris ; exclue de tous les calculs",
            "demi_heures_attendues": "durée réelle du jour civil Europe/Paris divisée par 30 min : 46, 48 ou 50",
            "demi_heures_utilisables": "lignes non fantômes dont la consommation est renseignée",
            "energie_mwh": "somme des MW x 0,5 h sur les lignes non fantômes ; null si aucune valeur ; aucune demi-heure manquante n'est estimée",
            "ecart_bilan_max_mw": "max |consommation - (filières + pompage + ech_physiques)| ; filière vide comptée 0 ; pompage déjà négatif",
            "demi_heures_exportatrices": "lignes où ech_physiques < 0",
            "taux_charge_solaire_pct": "100 x MWh solaires / (parc solaire MW au 31/12 de la même année x 0,5 h x lignes renseignées) ; null sans parc",
            "affichable": "false : le jour contient une mesure suspecte. Les valeurs calculées sur les données brutes servent seulement à tester la lecture ; afficher celles de a_afficher",
            "mesures_suspectes": "valeurs publiées par le producteur, jugées impossibles ou incohérentes ; règles dans docs/donnees.md, liste complète dans analyse/suspectes.csv",
            "a_afficher": "mêmes calculs sans les champs suspects, champ par champ ; rien n'est estimé à la place",
            "heures": "heure affichée ; en cas d'égalité entre plusieurs demi-heures, la première est retenue",
        },
        "attendus": attendus}, ensure_ascii=False, indent=1, default=float) + "\n", encoding="utf-8")


def ecrire_reference_blocs(c):
    """Journées touchées par un bloc incohérent : lignes publiées, et valeurs à montrer une fois les mesures désignées exclues."""
    cas = ", ".join(f"('{r}', '{d}')" for r, d in BLOCS_REFERENCE)
    c.execute(f"""copy (select region as code_insee_region, date, heure, strftime(date_heure at time zone 'UTC','%Y-%m-%dT%H:%M:%SZ') as date_heure, consommation, ech_physiques from mesures
        where not fantome and (region, date) in ({cas}) order by date, region, heure) to '{REF / 'blocs.csv'}' (header, delimiter ',')""")
    L = c.execute(f"""with s as (select distinct region, date_heure, champ from suspectes), m as (select region, date, heure, consommation as brut,
            case when (region, date_heure, 'consommation') not in (select (region, date_heure, champ) from s) then consommation end as c, case when (region, date_heure, 'ech_physiques') not in (select (region, date_heure, champ) from s) then ech_physiques end as e
            from mesures where not fantome and (region, date) in ({cas}))
        select region, date, count(brut), count(c), count(e), max(brut), min(brut), max(c), arg_min(heure, (-c, heure)) filter (where c is not null), min(c), arg_min(heure, (c, heure)) filter (where c is not null), sum(c) * 0.5,
          list(heure order by heure) filter (where c is null), count(*) filter (where e < 0) from m group by all order by date, region""").fetchall()
    noms = ("region", "date", "demi_heures", "consommations_retenues", "echanges_retenus", "conso_max_publiee_mw", "conso_min_publiee_mw", "conso_max_mw", "heure_conso_max", "conso_min_mw", "heure_conso_min", "consommation_mwh", "consommations_exclues", "demi_heures_exportatrices")
    A = [dict(zip(noms, x)) for x in L]
    for x in A:
        x["total_consommation_affichable"] = x["demi_heures"] - x["consommations_retenues"] <= 2
        if not x["total_consommation_affichable"]:
            x["consommation_mwh"] = None
    (REF / "blocs.json").write_text(json.dumps({"regles": {"exclusion": "mesures désignées dans analyse/suspectes.csv, champ par champ ; la liste ne peut pas être recalculée depuis blocs.csv, il faut 21 jours de chaque côté et les 12 régions",
        "total_consommation_affichable": "false si plus de deux demi-heures de consommation sont exclues ; consommation_mwh vaut alors null", "conso_max_publiee_mw": "valeur du producteur, exclusions comprises"}, "attendus": A}, ensure_ascii=False, indent=1, default=float) + "\n", encoding="utf-8")


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--hors-ligne", action="store_true")
    a.add_argument("--reference", action="store_true")
    o = a.parse_args()
    BRUT.mkdir(parents=True, exist_ok=True)
    manifeste = json.loads(MANIFESTE.read_text()) if MANIFESTE.exists() else {}
    for nom in SOURCES:
        if not o.hors_ligne:
            manifeste[nom] = acquerir(nom, manifeste)
            MANIFESTE.write_text(json.dumps(manifeste, ensure_ascii=False, indent=1))
        if empreinte(BRUT / manifeste[nom]["fichier"]) != manifeste[nom]["sha256"]:
            raise SystemExit(f"{nom} : empreinte différente du manifeste")
        print(nom, manifeste[nom]["etat"], manifeste[nom]["octets"], manifeste[nom]["sha256"][:12], flush=True)
    c = duckdb.connect()
    tmp = RACINE / "data/tmp"
    tmp.mkdir(parents=True, exist_ok=True)
    c.execute(f"set memory_limit='1500MB'; set threads=4; set TimeZone='UTC'; set temp_directory='{tmp}'; set max_temp_directory_size='500MB'")
    c.execute(VUE_MESURES.format(eco=BRUT / "eco2mix.parquet"))
    R = {"sources": {n: {k: v for k, v in manifeste[n].items() if k != "etat"} for n in SOURCES}, **analyser(c, manifeste), "derive": deriver(c)}
    if o.reference:
        ecrire_reference(c)
        ecrire_reference_blocs(c)
    (RACINE / "analyse/resultats.json").write_text(json.dumps(R, ensure_ascii=False, indent=1, default=float) + "\n", encoding="utf-8")
    print("analyse/resultats.json écrit")


if __name__ == "__main__":
    main()
