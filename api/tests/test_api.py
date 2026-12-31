"""Contrat de l'API : schémas, limites, caches, A8, A9 et A13."""
import csv
import io
import os
import re
from datetime import date, timedelta
from pathlib import Path

import pytest
from conftest import NOW
from fastapi.testclient import TestClient

from app import features, importer
from app.day import FIELDS, REGIONS, label, midnight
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


def test_year_without_a_region_has_no_solar_share(client):
    """Solaire du Grand Est en 2018 : le rapport ne porterait plus sur 12 régions."""
    share = client.get(f"{API}/years/2018").json()["solar_share"]
    assert share["year_pct"] is share["midday_pct"] is None and "44" in share["missing_regions"]
    year = client.get(f"{API}/years/2026").json()
    assert year["complete"] is False and year["end"] == "2026-08-23" and year["solar_share"]["year_pct"] is not None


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
    # Une somme de consommation manque aux instants de sommes_masquees.csv, et seulement là.
    hidden, day = set(), date.fromisoformat(meta["start"])
    while day <= date.fromisoformat(meta["end"]):
        total = features.read_day(folder, meta["always_empty"], day, [])["sum_of_regions"]
        hidden |= {(entry["utc"], entry["reason"]) for entry in total["masked"]}
        assert sum(value is None for value in total["mw"]["consommation"]) == len(total["masked"])
        day += timedelta(days=1)
    assert hidden == {(label(instant)["utc"], reason) for instant, reason in features.MASKED.items() if instant < midnight(day)}
