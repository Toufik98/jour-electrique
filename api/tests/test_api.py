"""Contrat de l'API : schémas, limites, caches, A8, A9 et A13."""
import csv
import io
import json
import os
import re
from collections import Counter
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest
from conftest import NOW, export
from fastapi.testclient import TestClient

from app import features, importer
from app.day import FIELDS, REGIONS, Suspects, label
from app.main import app

API = "/api/v1"


def test_without_data(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    client = TestClient(app)
    for path in ("/meta", "/days/2025-03-30", "/days/2025-03-30/export.csv", "/years/2025"):
        answer = client.get(API + path)
        assert answer.status_code == 503 and answer.headers["cache-control"] == "no-store"
    assert client.get("/health").json()["data"] is None and client.get(f"{API}/regions").status_code == 200


def test_answers_match_the_schema(client):
    features.Meta.model_validate(client.get(f"{API}/meta").json())
    for day in ("2016-01-20", "2025-03-30", "2025-10-26", "2026-01-01", "2026-08-23"):
        features.Day.model_validate(client.get(f"{API}/days/{day}").json())
    for year in (2016, 2018, 2025, 2026):
        features.Year.model_validate(client.get(f"{API}/years/{year}").json())


def test_openapi(client):
    schema = client.get("/api/openapi.json").json()
    assert schema["servers"] == [{"url": "/projects/jour-electrique/"}]
    assert set(schema["paths"]) == {"/health", *(API + path for path in (
        "/meta", "/regions", "/days/{date}", "/days/{date}/export.csv", "/years/{year}"))}


def test_meta(client):
    meta = client.get(f"{API}/meta").json()
    assert [region["code"] for region in meta["regions"]] == list(REGIONS) and len(REGIONS) == 12
    assert (meta["featured"][0], len(meta["featured"])) == ({"date": "2025-03-30", "region": "75", "compare": "11"}, 4)
    assert meta["end"] == "2026-08-23" and meta["sample"] is True


def test_stale_after_fourteen_days(client, monkeypatch):
    """Des données qui s'arrêtent en août ne sont pas en retard ; une vérification manquée l'est."""
    for age, stale in ((timedelta(days=14), False), (timedelta(days=14, seconds=1), True)):
        monkeypatch.setattr(features, "now", lambda age=age: NOW + age)
        assert client.get(f"{API}/meta").json()["stale"] is stale
        assert client.get("/health").json()["data"]["stale"] is stale
    assert client.get(f"{API}/days/2025-03-30").status_code == 200


@pytest.mark.parametrize(("path", "nearest"), [
    ("/days/2026-09-15", "2026-08-23"), ("/days/2012-12-31", "2016-01-20"), ("/days/9999-12-30", "2026-08-23"),
    ("/days/2026-09-15/export.csv", "2026-08-23"), ("/years/2027", "2026"), ("/years/2012", "2016")])
def test_out_of_range(client, path, nearest):
    """A9 : la période s'arrête au dernier jour commun aux 12 régions."""
    answer = client.get(API + path)
    assert answer.status_code == 404
    assert features.NotFound.model_validate(answer.json()).detail.nearest == nearest


@pytest.mark.parametrize("path", [
    "/days/2025-02-30", "/days/2025-3-30", "/days/hier", "/days/0", "/days/20250330", "/days/0000-01-01", "/days/٢٠٢٥-03-30",
    "/days/2025-03-30?regions=94", "/days/2025-03-30?regions=", "/days/2025-03-30?regions=75,", "/days/2025-03-30?regions=75;11",
    "/days/2025-03-30?regions=" + "75," * 50, "/days/2025-03-30/export.csv?regions=99", "/years/abc", "/years/1", "/years/20255"])
def test_invalid_entries(client, path):
    assert client.get(API + path).status_code == 422


def test_last_possible_day(client):
    """Le lendemain du 31 décembre 9999 n'existe pas : hors période, pas une erreur du serveur."""
    assert client.get(f"{API}/days/9999-12-31").status_code == 404


def test_repeated_region(client):
    assert [r["code"] for r in client.get(f"{API}/days/2025-03-30?regions=11,75,11").json()["regions"]] == ["11", "75"]
    assert len(client.get(f"{API}/days/2025-03-30").json()["regions"]) == 12


def test_cache(client):
    for path in ("/days/2025-03-30", "/regions", "/years/2025", "/days/2025-03-30/export.csv"):
        first = client.get(API + path)
        assert first.headers["cache-control"] == "public, max-age=300"
        for asked in (first.headers["etag"], f'"autre", W/{first.headers["etag"]}'):
            again = client.get(API + path, headers={"If-None-Match": asked})
            assert again.status_code == 304 and not again.content
        assert client.get(API + path, headers={"If-None-Match": '"autre"'}).status_code == 200
    assert client.get(f"{API}/meta").headers["cache-control"] == "no-cache"


@pytest.mark.parametrize("day", ["2025-10-26", "2026-08-23"])
def test_csv_holds_the_same_values(client, day):
    answer = client.get(f"{API}/days/{day}/export.csv?regions=11,75")
    assert answer.headers["content-type"] == "text/csv; charset=utf-8"
    assert f'filename="jour-electrique-{day}.csv"' in answer.headers["content-disposition"]
    rows = list(csv.DictReader(io.StringIO(answer.content.decode("utf-8-sig"))))
    found = client.get(f"{API}/days/{day}?regions=11,75").json()
    assert len(rows) == 2 * found["expected"]
    for region in found["regions"]:
        mine = [row for row in rows if row["code_insee_region"] == region["code"]]
        for field in FIELDS:
            assert [int(row[f"{field}_mw"]) if row[f"{field}_mw"] else None for row in mine] == region["mw"][field]
        assert sum(row["etat"] == "non publiée" for row in mine) == len(found["gaps"])
        assert {row["instant_utc"] for row in mine if row["mesures_suspectes"]} == {flag["utc"] for flag in region["flags"]}


def test_csv_says_when_a_single_region_has_no_value(client, monkeypatch):
    whole = features.asked_day

    def holed(day, codes):
        found = whole(day, codes)
        for values in found["regions"][0]["mw"].values():
            values[24] = None
        found["regions"][0]["mw"]["solaire"][25] = None  # une seule case vide : la ligne reste publiée
        return found
    monkeypatch.setattr(features, "asked_day", holed)
    answer = client.get(f"{API}/days/2025-06-15/export.csv?regions=11,75").content.decode("utf-8-sig")
    missing = [(row["code_insee_region"], row["heure_paris"]) for row in csv.DictReader(io.StringIO(answer)) if row["etat"] == "non publiée"]
    assert missing == [("11", "12:00")]


def test_year_without_a_region_has_no_solar_share(client):
    """Solaire du Grand Est en 2018 : le rapport ne porterait plus sur 12 régions."""
    share = client.get(f"{API}/years/2018").json()["solar_share"]
    assert share["year_pct"] is share["midday_pct"] is None and "44" in share["missing_regions"]
    year = client.get(f"{API}/years/2026").json()
    assert year["complete"] is False and year["end"] == "2026-08-23" and year["solar_share"]["year_pct"] is not None


def revise(producer, day: str, code: str, **values: int) -> None:
    """Le producteur republie une demi-heure, à 12:00, avec d'autres valeurs."""
    row = next(i for i, line in enumerate(producer.lines) if line.startswith(f"{code};") and f";{day};12:00;" in line)
    cells = producer.lines[row].split(";")
    for field, value in values.items():
        cells[importer.COLUMNS.index(field)] = str(value)
    producer.lines[row], producer.version = ";".join(cells), f"{day} {code} {values}"


@pytest.fixture
def examine(producer, tmp_path, monkeypatch):
    """Importe les valeurs du producteur et les déclare examinées."""
    def run(first: str, last: str) -> TestClient:
        producer.lines = export(first, last)
        importer.publish(tmp_path, NOW)
        found = importer.reviewed(tmp_path / "current", producer.version)
        monkeypatch.setattr(features, "REVIEWED", found)
        monkeypatch.setattr(features, "examined", lambda: {
            code: (date.fromisoformat(found["start"]), text) for code, text in found["regions"].items()})
        return TestClient(app)
    return run


def test_september_published_by_all_regions_gives_the_sum(producer, tmp_path):
    """G1 : aucune liste écrite d'avance ne masque une journée que les 12 régions ont publiée."""
    producer.lines = export("2026-08-31", "2026-09-02")
    importer.publish(tmp_path, NOW)
    answer = TestClient(app).get(f"{API}/days/2026-09-01").json()
    total = answer["sum_of_regions"]
    assert total["masked"] == [] and total["mw"]["consommation"] == [
        sum(region["mw"]["consommation"][i] for region in answer["regions"]) for i in range(48)]


def test_revised_day_keeps_its_exclusions(producer, examine, tmp_path):
    """G2 : une révision d'un MW rend la journée non examinée ; les exclusions de la liste s'appliquent encore."""
    client = examine("2022-05-30", "2022-06-01")
    path = f"{API}/days/2022-05-31?regions=24,11"
    before = client.get(path).json()
    assert before["sum_of_regions"]["unreviewed"] == [] and before["regions"][0]["flags"]
    revise(producer, "2022-05-31", "24", consommation=1000)
    importer.publish(tmp_path, NOW)
    after = client.get(path).json()
    assert [region["reviewed"] for region in after["regions"]] == [False, True]
    assert after["sum_of_regions"]["unreviewed"] == ["24"] and after["sum_of_regions"]["reviewed"] is False
    assert after["regions"][0]["flags"] == before["regions"][0]["flags"]
    assert after["regions"][0]["summary"]["excluded"] == before["regions"][0]["summary"]["excluded"]


def test_unreviewed_days_by_region(producer, examine, tmp_path):
    """G3 : /years dit quelle région porte les journées non examinées, et l'absence d'exclusion se lit dans flags."""
    client = examine("2025-06-14", "2025-06-16")
    revise(producer, "2025-06-15", "93", consommation=0, ech_physiques=-9000)
    importer.publish(tmp_path, NOW)
    year = client.get(f"{API}/years/2025").json()
    assert {row["code"]: row["unreviewed_days"] for row in year["regions"]} == {code: int(code == "93") for code in REGIONS}
    assert year["unreviewed_region_days"] == 1
    day = client.get(f"{API}/days/2025-06-15?regions=93").json()
    assert day["regions"][0]["reviewed"] is False and day["regions"][0]["flags"] == []
    assert [(entry["local"], entry["reason"]) for entry in day["sum_of_regions"]["masked"]] == [("12:00", "consommation_nulle")]


def test_snapshot_changes_only_with_the_data(producer, tmp_path):
    """M3 : un import identique garde l'empreinte globale, téléchargé ou non ; une révision la change."""
    def names() -> set[str]:
        client = TestClient(app)
        return {client.get(API + path).json()["snapshot"] for path in ("/meta", "/years/2025")}

    seen = []
    for version in ("v1", "v1", "v2"):  # premier import, reprise sans téléchargement, republication identique
        producer.version = version
        importer.publish(tmp_path, NOW)
        seen.append(names())
    assert producer.exports() == 2 and seen[0] == seen[1] == seen[2] and len(seen[0]) == 1
    assert re.fullmatch("[0-9a-f]{16}", *seen[0])
    etag = TestClient(app).get(f"{API}/days/2025-03-30").headers["etag"]
    importer.publish(tmp_path, NOW)
    assert TestClient(app).get(f"{API}/days/2025-03-30", headers={"If-None-Match": etag}).status_code == 304
    revise(producer, "2025-03-30", "11", solaire=7)
    importer.publish(tmp_path, NOW)
    assert not names() & seen[0]
    revised = names()
    producer.parc = producer.parc.replace("2025;11;;100;", "2025;11;;101;")
    importer.publish(tmp_path, NOW)
    assert not names() & (seen[0] | revised)


def test_fingerprint_of_a_day(producer, tmp_path):
    """L'empreinte que porte un lien ne suit que sa journée : ni les autres jours, ni l'import."""
    path = f"{API}/days/2025-03-30"

    def read() -> tuple[str, str]:
        answer = TestClient(app).get(path)
        assert "snapshot" not in answer.json()
        return answer.json()["fingerprint"], answer.headers["etag"]

    def everywhere() -> str:
        return TestClient(app).get(f"{API}/meta").json()["snapshot"]

    importer.publish(tmp_path, NOW)
    first, whole = read(), everywhere()
    assert re.fullmatch("[0-9a-f]{20}", first[0])
    assert {TestClient(app).get(path + query).json()["fingerprint"] for query in ("?regions=75", "?regions=11,24")} == {first[0]}
    importer.publish(tmp_path, NOW)  # reprise sans téléchargement
    assert read() == first
    producer.version = "republication identique"
    importer.publish(tmp_path, NOW)
    assert read() == first and everywhere() == whole
    producer.version, producer.lines = "nouveau mois", export(last="2025-04-30")
    producer.parc += "\n2026;11;;100;20.5;30;40;50"
    importer.publish(tmp_path, NOW)
    assert read() == first and everywhere() != whole
    revise(producer, "2025-03-31", "11", solaire=7)
    importer.publish(tmp_path, NOW)
    assert read() == first
    revise(producer, "2025-03-30", "53", pompage=7)
    importer.publish(tmp_path, NOW)
    assert read()[0] != first[0]
    assert TestClient(app).get(f"{path}?regions=75,11").json()["fingerprint"] == read()[0]  # région non demandée


def test_fingerprint_follows_exclusions_and_review(examine, tmp_path, monkeypatch):
    """À valeurs égales, une exclusion, un masque ou un examen changent ce que la page affiche."""
    client, seen = examine("2025-03-29", "2025-03-31"), []

    def note(day: str = "2025-03-30") -> None:
        seen.append(client.get(f"{API}/days/{day}?regions=75").json()["fingerprint"])

    note()
    suspects, instant = tmp_path / "s.csv", "2025-03-30T10:00:00Z"
    suspects.write_text(f"code_insee_region,champ,regle,debut_utc,fin_utc\n24,solaire,r,{instant},{instant}\n")
    with monkeypatch.context() as patch:
        patch.setattr(features, "SUSPECTS", Suspects(suspects))
        note()
    with monkeypatch.context() as patch:
        patch.setattr(features, "MASKED", {datetime.fromisoformat(instant): "r"})
        note()
    with monkeypatch.context() as patch:
        patch.setattr(features, "examined", dict)
        note()
    assert len(set(seen)) == 4
    note("2025-03-29")
    assert len(set(seen)) == 5


def test_new_capacity_keeps_the_fingerprint(producer, tmp_path):
    """D2 : le parc 2026 publié ajoute un taux de charge à la journée ; ses valeurs n'ont pas été révisées."""
    producer.lines = export("2026-01-01", "2026-01-03")
    importer.publish(tmp_path, NOW)
    client, path = TestClient(app), f"{API}/days/2026-01-02?regions=11"
    before, whole = client.get(path).json(), client.get(f"{API}/meta").json()["snapshot"]
    producer.parc += "\n2026;11;;100;20.5;30;40;50"
    importer.publish(tmp_path, NOW)
    after = client.get(path).json()
    assert (before["capacity_year"], after["capacity_year"]) == (None, 2026)
    assert after["regions"][0]["summary"]["load_factor_pct"]["eolien"] is not None
    assert after["fingerprint"] == before["fingerprint"] and client.get(f"{API}/meta").json()["snapshot"] != whole


def test_snapshot_of_an_older_import(producer, tmp_path):
    """Un instantané importé avant l'empreinte du contenu reste servi, sous le nom de son dossier."""
    importer.publish(tmp_path, NOW)
    file = tmp_path / "current/meta.json"
    file.write_text(json.dumps({key: value for key, value in json.loads(file.read_text()).items() if key != "content"}))
    assert TestClient(app).get(f"{API}/meta").json()["snapshot"] == (tmp_path / "current").resolve().name
    importer.publish(tmp_path, NOW)
    assert producer.exports() == 1 and re.fullmatch("[0-9a-f]{16}", TestClient(app).get(f"{API}/meta").json()["snapshot"])


def test_vocabulary():
    """A13, pour les textes que l'API publie."""
    text = " ".join([str(app.openapi()), *(file.read_text() for file in Path(importer.HERE).glob("*.py"))]).lower()
    assert not re.search(r"solaire (ne )?couvre|flux vers|provient de|proviennent de", text)


@pytest.mark.skipif("FULL_DATA" not in os.environ, reason="demande un import complet : FULL_DATA=<dossier de données>")
def test_full_data(monkeypatch):
    """A8, A9, A12 sur le jeu complet."""
    monkeypatch.setenv("DATA_DIR", os.environ["FULL_DATA"])
    client = TestClient(app)
    folder, meta = features.read_meta()
    assert (meta["rows"], meta["phantom_rows"], meta["end"]) == (2_880_336, 336, "2026-08-31")
    year = client.get(f"{API}/years/2025").json()
    exporting = {row["code"]: (row["exporting"], row["retained"] + row["excluded"]) for row in year["regions"]}
    assert exporting["28"] == (17518, 17518) and exporting["76"][0] == 3979 and exporting["11"][0] == 0
    assert year["regions"][1]["exporting"] == year["regions"][1]["retained"]  # Centre-Val de Loire
    assert (year["solar_share"]["year_pct"], year["solar_share"]["midday_pct"]) == (7.32, 21.02)
    assert client.get(f"{API}/days/2026-09-15").json()["detail"]["nearest"] == "2026-08-31"
    assert features.unreviewed(folder) == []
    # Sommes masquées : les instants de la liste, plus les absences et le zéro constatés dans les données.
    hidden, day = {}, date.fromisoformat(meta["start"])
    while day <= date.fromisoformat(meta["end"]):
        total = features.read_day(folder, meta, day, [])["sum_of_regions"]
        hidden |= {entry["utc"]: entry["reason"] for entry in total["masked"]}
        assert sum(value is None for value in total["mw"]["consommation"]) == len(total["masked"])
        day += timedelta(days=1)
    assert Counter(hidden.values()) == {
        "production_fictive": 52, "consommation_incomplete": 48, "consommation_manquante": 28, "consommation_nulle": 1}
    assert {label(instant)["utc"]: reason for instant, reason in features.MASKED.items()}.items() <= hidden.items()
