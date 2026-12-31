# /// script
# requires-python = ">=3.12"
# dependencies = ["shapely==2.1.2", "numpy==2.3.5"]
# ///
"""Contours simplifiés des 12 régions, pour la petite carte.

    uv run analyse/contours.py               télécharge les contours s'ils manquent, puis écrit analyse/regions.geojson
    uv run analyse/contours.py --hors-ligne  refait le fichier à partir de data/raw/contours.json

Source : champ geo_shape_region du parc régional annuel (RTE, ODRÉ, Licence Ouverte v2.0). Les frontières communes
sont simplifiées une seule fois pour les deux régions : ni trou, ni recouvrement. Le script échoue si ce n'est pas le cas.
"""
import gzip, hashlib, json, math, pathlib, sys, urllib.request

import shapely
from shapely import affinity
from shapely.geometry import mapping, shape

RACINE = pathlib.Path(__file__).resolve().parent.parent
BRUT, SORTIE = RACINE / "data/raw/contours.json", RACINE / "analyse/regions.geojson"
URL = ("https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets/parc-region-annuel-production-filiere/exports/json"
       "?select=code_insee_region,region,geo_shape_region&where=annee%3Ddate%272025%27&order_by=code_insee_region")
TOLERANCE = 0.03  # en degrés de latitude, environ 3 km : racine de l'aire des détails supprimés
CORSE = "94"      # absente d'éCO2mix régional

if "--hors-ligne" not in sys.argv and not BRUT.exists():
    with urllib.request.urlopen(urllib.request.Request(URL, headers={"User-Agent": "exploration-donnees-ouvertes/1.0"}), timeout=60) as r:
        BRUT.write_bytes(r.read(5_000_000))
octets = BRUT.read_bytes()
L = sorted((x for x in json.loads(octets) if x["code_insee_region"] != CORSE), key=lambda x: x["code_insee_region"])
G = [shape(x["geo_shape_region"].get("geometry", x["geo_shape_region"])) for x in L]
if len(G) != 12 or not shapely.coverage_is_valid(G):
    raise SystemExit("contours source incomplets ou frontières non jointives")

# longitudes resserrées le temps du calcul, sinon le tracé est plus simplifié du nord au sud que d'est en ouest
k = math.cos(math.radians(46.5))
etirer = lambda g, f: affinity.scale(g, xfact=f, yfact=1, origin=(0, 0))
S = [shapely.transform(etirer(g, 1 / k), lambda a: a.round(3)) for g in shapely.coverage_simplify([etirer(g, k) for g in G], TOLERANCE)]

union = shapely.union_all(S)
bilan = {
    "source": URL, "sha256_source": hashlib.sha256(octets).hexdigest(), "licence": "Licence Ouverte v2.0 (Etalab)", "tolerance_degres": TOLERANCE,
    "points_source": int(sum(shapely.get_num_coordinates(G))), "points": int(sum(shapely.get_num_coordinates(S))),
    "recouvrement_degres2": round(sum(g.area for g in S) - union.area, 9), "trous_dans_l_ensemble": sum(len(p.interiors) for p in union.geoms),
    "ecart_de_surface_max_pct": max(round(100 * abs(s.area / g.area - 1), 2) for s, g in zip(S, G)),
}
if not (all(s.is_valid for s in S) and shapely.coverage_is_valid(S) and bilan["recouvrement_degres2"] == 0 and bilan["trous_dans_l_ensemble"] == 1):  # 1 : enclave espagnole de Llívia
    raise SystemExit(f"simplification invalide : {bilan}")
arrondi = lambda c: [arrondi(x) for x in c] if isinstance(c[0], (list, tuple)) else [round(c[0], 3), round(c[1], 3)]
sortie = {"type": "FeatureCollection", "attribution": "RTE, Open Data Réseaux Énergies, Licence Ouverte v2.0",
          "features": [{"type": "Feature", "id": x["code_insee_region"], "properties": {"code": x["code_insee_region"], "nom": x["region"], "centre": arrondi(list(s.representative_point().coords[0]))},
                        "geometry": {"type": mapping(s)["type"], "coordinates": arrondi(mapping(s)["coordinates"])}} for x, s in zip(L, S)]}
b = json.dumps(sortie, ensure_ascii=False, separators=(",", ":")).encode()
SORTIE.write_bytes(b)
print(json.dumps(bilan | {"octets": len(b), "octets_gzip": len(gzip.compress(b, mtime=0)), "sha256": hashlib.sha256(b).hexdigest()}, ensure_ascii=False, indent=1))
