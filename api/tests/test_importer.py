"""Import : heures d'été et d'hiver, exports douteux, pannes, répétition et retour en arrière (A12)."""
import json
import sqlite3
import time
import urllib.error
import zlib
from datetime import timedelta
from http.client import HTTPException
from pathlib import Path

import pytest
from conftest import NOW, PARC, PARC_2026, export
from fastapi.testclient import TestClient

from app import importer
from app.day import REGIONS
from app.main import app


def bodies(folder: Path) -> dict[str, dict]:
    base = sqlite3.connect(folder / "current/data.db")
    found = {day: json.loads(zlib.decompress(body)) for day, body in base.execute("SELECT date, body FROM days")}
    base.close()
    return found


def test_twice_without_change(producer, tmp_path):
    first = importer.publish(tmp_path, NOW)
    before, folder = bodies(tmp_path), (tmp_path / "current").resolve()
    second = importer.publish(tmp_path, NOW)
    assert producer.exports() == 1 and second["reused"] and not first["reused"]
    assert (tmp_path / "current").resolve() != folder and bodies(tmp_path) == before
    assert first["rows"] == second["rows"] == 12 * (48 + 46 + 48) and first["phantom_rows"] == 24
    importer.publish(tmp_path, NOW)
    assert len(list(tmp_path.glob("[0-9]*Z"))) == 2 and not list(tmp_path.glob("*.local"))


def test_new_version_is_downloaded(producer, tmp_path):
    importer.publish(tmp_path, NOW)
    producer.version, producer.lines = "v2", export(last="2025-04-01")
    meta = importer.publish(tmp_path, NOW)
    assert producer.exports() == 2 and meta["end"] == "2025-04-01" and len(bodies(tmp_path)) == 4


def test_new_capacity_without_new_measures(producer, tmp_path):
    importer.publish(tmp_path, NOW)
    producer.parc += PARC_2026
    assert importer.publish(tmp_path, NOW)["last_capacity_year"] == 2026 and producer.exports() == 1


def test_source_without_any_plant_is_not_a_loss(producer, tmp_path, capsys):
    """Une filière à 0 partout, déjà à 0 dans le parc en service, n'empêche pas de lire le suivant."""
    producer.parc = PARC.replace(";50", ";0")
    importer.publish(tmp_path, NOW)
    importer.publish(tmp_path, NOW + timedelta(weeks=1))
    assert not capsys.readouterr().err


def test_partial_capacity_year_waits(producer, tmp_path, capsys):
    """La page annonce une seule année de parc pour deux régions : elle doit valoir pour toutes."""
    producer.parc += "\n2026;11;;100;20.5;30;40;50"
    assert importer.publish(tmp_path, NOW)["last_capacity_year"] == 2025
    assert "parc 2026 publié pour 1 régions sur 12" in capsys.readouterr().err
    producer.parc = PARC + PARC_2026
    assert importer.publish(tmp_path, NOW)["last_capacity_year"] == 2026 and not capsys.readouterr().err


@pytest.mark.parametrize("trouble", [[503], ["coupé", 429], ["tronqué", 500]], ids=["503", "coupé puis 429", "tronqué puis 500"])
def test_short_capacity_outage_is_retried(trouble, producer, tmp_path, capsys):
    """La tâche suivante est une semaine plus tard : une panne brève mérite un second essai tout de suite."""
    importer.publish(tmp_path, NOW)
    producer.parc_trouble = trouble
    assert importer.publish(tmp_path, NOW + timedelta(weeks=1))["capacity_checked_at"] == "2027-01-07T12:00:00+00:00"
    assert not capsys.readouterr().err


def test_meta_gives_the_age_of_each_source(producer, tmp_path):
    """La date du parc n'avance pas quand il n'est pas lu. Celle des mesures reste celle de l'ensemble."""
    client = TestClient(app)
    importer.publish(tmp_path, NOW)
    first, second = "2026-12-31T12:00:00Z", "2027-01-07T12:00:00Z"
    assert client.get("/api/v1/meta").json()["sources"] == {"measures": {"checked_at": first}, "capacity": {"checked_at": first}}
    producer.parc_trouble = 404
    importer.publish(tmp_path, NOW + timedelta(weeks=1))
    answer = client.get("/api/v1/meta").json()
    assert answer["sources"] == {"measures": {"checked_at": second}, "capacity": {"checked_at": first}} and answer["checked_at"] == second
    file = tmp_path / "current/meta.json"  # un instantané de la 1.0.3 n'a pas la date du parc : son import l'avait lu
    found = json.loads(file.read_text())
    del found["capacity_checked_at"]
    file.write_text(json.dumps(found))
    assert client.get("/api/v1/meta").json()["sources"]["capacity"] == {"checked_at": second}


def test_damaged_snapshot_is_downloaded_again(producer, tmp_path):
    importer.publish(tmp_path, NOW)
    with open(tmp_path / "current/data.db", "ab") as file:
        file.write(b"x")
    assert not importer.publish(tmp_path, NOW)["reused"] and producer.exports() == 2


def test_clock_changes(producer, tmp_path):
    importer.publish(tmp_path, NOW)
    spring = bodies(tmp_path)["2025-03-30"]
    assert len(spring["mw"]["11"]["consommation"]) == 46 and not spring["gaps"]
    assert spring["mw"]["11"]["consommation"][3:5] == [113, 116]  # 01:30 puis 03:00
    producer.version, producer.lines = "v2", export("2025-10-25", "2025-10-27")
    importer.publish(tmp_path, NOW)
    autumn = bodies(tmp_path)["2025-10-26"]
    assert autumn["gaps"] == [4, 5] and autumn["mw"]["11"]["consommation"][3:7] == [113, None, None, 114]


def test_common_front(producer, tmp_path):
    """A9 : deux régions publiées plus loin que les autres n'allongent pas la période."""
    producer.lines += export("2025-04-01", "2025-04-02", ("44", "75"))[1:]
    meta = importer.publish(tmp_path, NOW)
    assert meta["end"] == "2025-03-31" and meta["rows"] == 12 * 142 + 2 * 96


def test_missing_values(producer, tmp_path):
    lines = [line.split(";") for line in producer.lines]
    wind = importer.COLUMNS.index("eolien")
    lines[1][wind], lines[2][wind], lines[3][wind] = "ND", "-", ""
    producer.lines = [";".join(line) for line in lines]
    importer.publish(tmp_path, NOW)
    found = bodies(tmp_path)["2025-03-29"]["mw"]
    assert [found[code]["eolien"][0] for code in list(REGIONS)[:4]] == [None, None, None, 284]


def spoil(producer, name):
    lines = producer.lines
    match name:
        case "vide":
            producer.lines = lines[:1]
        case "html":
            producer.lines = ["<html>maintenance</html>"]
        case "colonne absente":
            producer.lines = [lines[0].replace("solaire", "soleil"), *lines[1:]]
        case "ligne en double":
            producer.lines = [*lines, lines[-1]]
        case "lignes en moins":
            producer.announced = len(lines) + 5
        case "région absente":
            producer.lines = [line for line in lines if not line.startswith("11;")]
        case "journée absente":
            producer.lines = export("2025-03-29", "2025-03-29") + export("2025-03-31", "2025-03-31")[1:]
        case "recul":
            producer.lines = export("2025-03-28", "2025-03-30")
        case "texte à la place d'un nombre":
            producer.lines = [*lines[:-1], lines[-1].rsplit(";", 1)[0] + ";beaucoup"]
        case "nature inconnue":
            producer.lines = [line.replace("définitives", "provisoires") for line in lines]
        case "hors grille":
            producer.lines = [line.replace(":30:00+", ":31:00+").replace(";00:30;", ";00:31;") for line in lines]
        case "décalage d'une heure":
            producer.lines = [line.replace("+00:00", "+01:00") for line in lines]
        case "consommations vides":
            producer.lines = [lines[0], *(";".join([*line.split(";")[:5], "", *line.split(";")[6:]]) for line in lines[1:])]
        case "coupé":
            producer.cut = 200
        case "coupé sans compression":
            producer.compress, producer.cut = False, 2000


@pytest.mark.parametrize("name", [
    "vide", "html", "colonne absente", "ligne en double", "lignes en moins", "région absente", "journée absente", "recul",
    "texte à la place d'un nombre", "nature inconnue", "hors grille", "décalage d'une heure", "consommations vides", "coupé", "coupé sans compression"])
def test_bad_export_keeps_the_snapshot(name, producer, tmp_path):
    """A12 : l'instantané précédent reste servi."""
    importer.publish(tmp_path, NOW)
    before, folder = bodies(tmp_path), (tmp_path / "current").resolve()
    producer.version = "v2"
    spoil(producer, name)
    with pytest.raises((ValueError, KeyError, EOFError, OSError, HTTPException)):
        importer.publish(tmp_path, NOW)
    assert (tmp_path / "current").resolve() == folder and bodies(tmp_path) == before and not list(tmp_path.glob("*.local"))
    assert TestClient(app).get("/api/v1/days/2025-03-30").status_code == 200


def capacities(folder: Path) -> list[tuple]:
    base = sqlite3.connect(folder / "current/data.db")
    found = base.execute("SELECT year, region, mw FROM capacities ORDER BY year, region").fetchall()
    base.close()
    return found


LINES = PARC.split("\n")
BAD_PARC = {
    "html": "<html>maintenance</html>", "vide": "", "sans ligne": LINES[0], "incomplet": "\n".join(LINES[:120]),
    "colonne absente": PARC.replace("eolien", "vent"), "texte à la place d'un nombre": PARC.replace("20.5", "beaucoup"),
    "ligne en double": f"{PARC}\n{LINES[-1]}", "404": 404, "503": 503, "coupé": "coupé", "tronqué": "tronqué", "dernier chiffre perdu": "dernier chiffre",
    "valeurs vides": PARC.replace("100;20.5;30;40;50", ";;;;"), "valeurs à 0": PARC.replace("100;20.5;30;40;50", "0;0;0;0;0"),
    "une filière vidée": PARC.replace(";30;", ";;"), "en GW": PARC.replace("100;20.5;30;40;50", "0.1;0.0205;0.03;0.04;0.05")}


def break_capacity(producer, bad) -> None:
    if bad in (404, 503, "coupé", "tronqué", "dernier chiffre", "lent"):
        producer.parc_trouble, producer.compress = bad, bad != "dernier chiffre"
    else:
        producer.parc = bad


@pytest.mark.parametrize("bad", BAD_PARC.values(), ids=BAD_PARC)
def test_bad_capacity_does_not_hold_measures_back(bad, producer, tmp_path, capsys):
    """Le parc ne sert qu'au taux de charge : celui en service est repris, avec la date de sa dernière lecture."""
    importer.publish(tmp_path, NOW)
    kept = capacities(tmp_path)
    break_capacity(producer, bad)
    producer.version, producer.lines = "v2", export(last="2025-04-01")
    capsys.readouterr()
    for week in (1, 2, 3):  # deux instantanés gardés : le parc doit passer de l'un à l'autre
        meta = importer.publish(tmp_path, NOW + timedelta(weeks=week))
        assert (meta["end"], meta["last_capacity_year"], meta["capacity_checked_at"]) == ("2025-04-01", 2025, "2026-12-31T12:00:00+00:00")
        assert capacities(tmp_path) == kept
        journal = capsys.readouterr().err.splitlines()
        assert len(journal) == 1 and journal[0].startswith("parc annuel du producteur inutilisable (")
        assert "parc lu le 2026-12-31T12:00:00+00:00 gardé, jusqu'à 2025" in journal[0]
    assert producer.exports() == 2
    client = TestClient(app)
    day = client.get("/api/v1/days/2025-04-01")
    assert day.status_code == 200 and day.json()["capacity_year"] == 2025 and client.get("/health").status_code == 200
    producer.parc, producer.parc_trouble = PARC + PARC_2026, None
    meta = importer.publish(tmp_path, NOW + timedelta(weeks=4))
    assert (meta["last_capacity_year"], meta["capacity_checked_at"]) == (2026, "2027-01-28T12:00:00+00:00") and not capsys.readouterr().err


NUCLEAR = ("24", "28", "44", "75", "76", "84", "93")
GROWTH = {"parc_solaire_mw": 1.24, "parc_eolien_mw": 1.08, "parc_thermique_fossile_mw": 0.97}


def real_parc(first: int = 2008, last: int = 2025, change=lambda year, region, values: values) -> str:
    """Parc de la même forme que le vrai : 2008 à 2025, du nucléaire dans 7 régions, le solaire qui monte vite."""
    lines = [";".join(importer.PARC_COLUMNS)]
    for year in range(first, last + 1):
        for region in REGIONS:
            values = {column: 1000 * GROWTH.get(column, 1) ** (year - 2013) for column in importer.PARC.values()}
            values["parc_nucleaire_mw"] = 9000 if region in NUCLEAR else ""
            lines.append(";".join(map(str, [year, region, *change(year, region, values).values()])))
    return "\n".join(lines)


def scaled(year: int, factor: float, column: str | None = None):
    """Valeurs d'une année multipliées : une autre unité, ou 0 pour les vider."""
    return lambda y, _, values: {name: value and (value * factor or "") if y == year and column in (None, name) else value
                                 for name, value in values.items()}


def without(column: str, *places: tuple[int, str]):
    return lambda year, region, values: values | ({column: ""} if (year, region) in places else {})


@pytest.fixture
def real(producer, tmp_path):
    """Import du vrai parc, 2008 à 2025, déjà en service."""
    producer.parc = real_parc()
    importer.publish(tmp_path, NOW)
    return producer


@pytest.mark.parametrize("change", [scaled(2026, 1000), scaled(2026, 0.001), scaled(2026, 0), scaled(2026, 0, "parc_solaire_mw"),
                                    scaled(2025, 0.001)], ids=["kW", "GW", "vide", "une filière vide", "2025 en GW"])
def test_bad_new_year_waits_for_its_correction(change, real, tmp_path, capsys):
    """Une année nouvelle se compare à la dernière connue. Acceptée en kW, elle faisait refuser sa propre correction."""
    kept, real.parc = capacities(tmp_path), real_parc(last=2026, change=change)
    for week in (1, 2, 3):
        assert importer.publish(tmp_path, NOW + timedelta(weeks=week))["last_capacity_year"] == 2025 and capacities(tmp_path) == kept
        assert "--accept capacity" in capsys.readouterr().err
    real.parc = real_parc(last=2026)
    assert importer.publish(tmp_path, NOW + timedelta(weeks=4))["last_capacity_year"] == 2026 and not capsys.readouterr().err


@pytest.mark.parametrize("parc", [
    real_parc(2009, 2026), real_parc(2013, 2026), real_parc(last=2026, change=without("parc_nucleaire_mw", (2009, "24"), (2011, "76"))),
    real_parc(last=2026, change=without("parc_nucleaire_mw", (2014, "24"), (2016, "76"))),
    real_parc(last=2026, change=without("parc_thermique_fossile_mw", (2015, "93"), (2016, "93"), (2017, "93"))),
    real_parc(last=2026, change=lambda _year, _region, values: values | {"parc_solaire_mw": 1.9 * values["parc_solaire_mw"]}),
    real_parc(last=2026, change=without("parc_thermique_fossile_mw", *((2026, region) for region in NUCLEAR[:4])))], ids=[
    "2008 retirée", "2008 à 2012 retirées", "2 nucléaires d'avant 2013", "2 nucléaires utiles", "thermique d'une région sur 3 ans",
    "solaire révisé de 1,9 fois", "centrales fermées en 2026"])
def test_normal_capacity_release_is_accepted(parc, real, tmp_path, capsys):
    """Le parc d'avant les mesures ne sert à rien, et quelques valeurs retirées ne retiennent pas la nouvelle année."""
    real.parc = parc
    assert importer.publish(tmp_path, NOW + timedelta(weeks=1))["last_capacity_year"] == 2026 and not capsys.readouterr().err


@pytest.mark.parametrize("parc", [
    real_parc(last=2026, change=lambda year, _, values: values | ({"parc_hydraulique_mw": ""} if year == 2019 else {})),
    real_parc(last=2026, change=lambda _, region, values: values | ({"parc_eolien_mw": ""} if region == "53" else {})),
    real_parc(2014, 2026)], ids=["une année d'une filière", "une région d'une filière", "2013 retirée"])
def test_lost_capacity_can_be_accepted_once(parc, real, tmp_path, monkeypatch, capsys):
    """Sortie volontaire : le parc accepté sert ensuite de référence, et le contrôle revient dès l'import suivant."""
    real.parc = parc
    for _ in range(2):
        assert importer.publish(tmp_path, NOW)["last_capacity_year"] == 2025
    run(monkeypatch, "--accept", "capacity")
    capsys.readouterr()
    assert importer.publish(tmp_path, NOW)["last_capacity_year"] == 2026 and not capsys.readouterr().err
    real.parc = real_parc(2014, 2026, scaled(2026, 0.001))
    assert importer.publish(tmp_path, NOW)["last_capacity_year"] == 2026 and "--accept capacity" in capsys.readouterr().err


def run(monkeypatch, *arguments: str) -> None:
    monkeypatch.setattr("sys.argv", ["importer", *arguments])
    importer.main()


@pytest.mark.parametrize("name", ["recul", "journée absente", "région absente", "consommations vides"])
def test_refused_measures_can_be_accepted(name, producer, tmp_path, monkeypatch):
    importer.publish(tmp_path, NOW)
    before, producer.version = (tmp_path / "current").resolve(), "v2"
    spoil(producer, name)
    for arguments in ((), ("--accept", "capacity")):
        with pytest.raises(ValueError, match="--accept measures"):
            run(monkeypatch, *arguments)
    assert (tmp_path / "current").resolve() == before
    run(monkeypatch, "--accept", "measures")
    assert json.loads((tmp_path / "current/meta.json").read_text())["processed_at"] == "v2"
    assert TestClient(app).get("/api/v1/days/2025-03-29").status_code == 200


@pytest.mark.parametrize("name", ["html", "lignes en moins", "ligne en double", "coupé"])
def test_accepting_does_not_lift_the_format_checks(name, producer, tmp_path, monkeypatch):
    importer.publish(tmp_path, NOW)
    before, producer.version = (tmp_path / "current").resolve(), "v2"
    spoil(producer, name)
    with pytest.raises((ValueError, KeyError, EOFError, OSError, HTTPException)):
        run(monkeypatch, "--accept", "measures")
    assert (tmp_path / "current").resolve() == before


IMPOSSIBLE = {text: PARC.replace("20.5", text, 1) for text in ("nan", "inf", "-500", "1e999")}


@pytest.mark.parametrize("bad", IMPOSSIBLE.values(), ids=IMPOSSIBLE)
def test_impossible_power_is_refused(bad, producer, tmp_path, capsys):
    """Une seule valeur, que les comparaisons par filière ne verraient pas toutes."""
    importer.publish(tmp_path, NOW)
    kept = capacities(tmp_path)
    break_capacity(producer, bad)
    importer.publish(tmp_path, NOW)
    assert capacities(tmp_path) == kept and "puissance impossible" in capsys.readouterr().err


@pytest.mark.parametrize("bad", ["<html>maintenance</html>", LINES[0], 503, *IMPOSSIBLE.values()], ids=["html", "sans ligne", "503", *IMPOSSIBLE])
def test_accepting_does_not_take_an_unreadable_capacity(bad, producer, tmp_path, monkeypatch):
    importer.publish(tmp_path, NOW)
    kept = capacities(tmp_path)
    break_capacity(producer, bad)
    run(monkeypatch, "--accept", "capacity")
    assert capacities(tmp_path) == kept


@pytest.mark.parametrize("arguments", [["--accept"], ["--accept", "parc"], ["--accept", "measures", "capacity"], ["--accept=capacity"], ["--acept", "capacity"]])
def test_accept_takes_one_known_source(arguments, producer, tmp_path, monkeypatch):
    with pytest.raises(SystemExit):
        run(monkeypatch, *arguments)
    assert not list(tmp_path.glob("[0-9]*")) and not producer.paths


def test_measures_that_shrink_are_refused(producer, tmp_path):
    """Les premiers jours disparus : la période ne recule pas à la fin, mais le nombre de lignes baisse."""
    importer.publish(tmp_path, NOW)
    producer.version, producer.lines = "v2", export("2025-03-30", "2025-03-31")
    with pytest.raises(ValueError, match="--accept measures"):
        importer.publish(tmp_path, NOW)


def test_capacity_kept_from_an_older_version(producer, tmp_path):
    """Un instantané écrit avant ce champ : son parc avait été lu à la date de sa vérification."""
    importer.publish(tmp_path, NOW)
    file = tmp_path / "current/meta.json"
    meta = json.loads(file.read_text())
    del meta["capacity_checked_at"]
    file.write_text(json.dumps(meta))
    producer.parc_trouble = 503
    assert importer.publish(tmp_path, NOW + timedelta(weeks=1))["capacity_checked_at"] == "2026-12-31T12:00:00+00:00"


def test_slow_capacity_is_dropped_in_time(producer, tmp_path, monkeypatch):
    """Un envoi au compte-gouttes ne prend pas le temps des mesures."""
    importer.publish(tmp_path, NOW)
    monkeypatch.setattr(importer, "CAPACITY_SECONDS", 1)
    producer.parc_trouble, started = "lent", time.monotonic()
    importer.publish(tmp_path, NOW)
    assert time.monotonic() - started < 4


@pytest.mark.parametrize("bad", ["<html>maintenance</html>", 503], ids=["html", "503"])
def test_bad_capacity_without_a_good_one_stops_the_import(bad, producer, tmp_path, monkeypatch, capsys):
    """Premier import, extrait de l'image ou base abîmée : aucun parc à reprendre, donc échec et rien de publié."""
    errors, extract = (ValueError, OSError), tmp_path / "extrait"
    extract.mkdir()
    break_capacity(producer, bad)
    with pytest.raises(errors):
        importer.publish(tmp_path, NOW)
    assert not list(tmp_path.glob("[0-9]*"))
    with monkeypatch.context() as patch:
        patch.setenv("SOURCE_URL", "sample")
        importer.publish(extract, NOW)
    with pytest.raises(errors):
        importer.publish(extract, NOW)
    assert not capsys.readouterr().err  # le parc de l'extrait n'a pas été repris
    producer.parc, producer.parc_trouble = PARC, None
    importer.publish(tmp_path, NOW)
    with open(tmp_path / "current/data.db", "ab") as file:
        file.write(b"x")
    before = (tmp_path / "current").resolve()
    break_capacity(producer, bad)
    with pytest.raises(errors):
        importer.publish(tmp_path, NOW)
    assert (tmp_path / "current").resolve() == before and not list(tmp_path.glob("*.local"))


@pytest.mark.parametrize("name", ["html", "recul", "coupé"])
def test_bad_measures_stop_the_import_even_without_capacity(name, producer, tmp_path):
    importer.publish(tmp_path, NOW)
    before, producer.version, producer.parc_trouble = (tmp_path / "current").resolve(), "v2", 503
    spoil(producer, name)
    with pytest.raises((ValueError, KeyError, EOFError, OSError, HTTPException)):
        importer.publish(tmp_path, NOW)
    assert (tmp_path / "current").resolve() == before


def test_republished_during_download(producer, tmp_path, monkeypatch):
    versions = iter(["v1", "v2"])
    count = len(producer.lines) - 1
    monkeypatch.setattr(importer, "state", lambda _: (next(versions), count))
    with pytest.raises(ValueError, match="republié"):
        importer.publish(tmp_path, NOW)
    assert not (tmp_path / "current").exists()


@pytest.mark.parametrize("failure", [403, 404, 429, 500, 503])
def test_outage(failure, producer, tmp_path):
    importer.publish(tmp_path, NOW)
    before, producer.failure = (tmp_path / "current").resolve(), failure
    with pytest.raises(urllib.error.HTTPError):
        importer.publish(tmp_path, NOW)
    assert (tmp_path / "current").resolve() == before


@pytest.mark.parametrize("limit", ["MAX_RECEIVED", "MAX_TEXT"])
def test_oversized(limit, producer, tmp_path, monkeypatch):
    monkeypatch.setattr(importer, limit, 5000)
    with pytest.raises(ValueError, match="trop gros"):
        importer.publish(tmp_path, NOW)


def test_too_slow(producer, tmp_path, monkeypatch):
    monkeypatch.setattr(importer, "MAX_SECONDS", -1)
    with pytest.raises(ValueError, match="trop long"):
        importer.publish(tmp_path, NOW)


def test_server_mode_writes_only_in_its_folder(producer, tmp_path, monkeypatch):
    """Sur le serveur, run-jobs fournit un dossier vide et bascule lui-même."""
    importer.publish(tmp_path, NOW)
    before, target = (tmp_path / "current").resolve(), tmp_path / "20270101T000000Z.partial"
    target.mkdir()
    monkeypatch.setenv("SNAPSHOT", str(target))
    monkeypatch.setattr("sys.argv", ["importer"])
    importer.main()
    assert (tmp_path / "current").resolve() == before and {f.name for f in target.iterdir()} == {"data.db", "meta.json"}


def test_restore(producer, tmp_path):
    importer.publish(tmp_path, NOW)
    first = (tmp_path / "current").resolve().name
    producer.version = "v2"
    importer.publish(tmp_path, NOW)
    second = (tmp_path / "current").resolve().name
    assert importer.restore(tmp_path) == first
    assert TestClient(app).get("/health").json()["data"]["snapshot"] == first
    (tmp_path / second / "data.db").write_bytes(b"x")
    for name in (second, "20200101T000000Z", "../ailleurs"):
        with pytest.raises(SystemExit):
            importer.restore(tmp_path, name)
    assert (tmp_path / "current").resolve().name == first


def test_reviewed_refuses_another_version(producer, tmp_path):
    importer.publish(tmp_path, NOW)
    assert len(importer.reviewed(tmp_path / "current", "v1")["regions"]["11"]) == 3 * 6
    with pytest.raises(SystemExit):
        importer.reviewed(tmp_path / "current", "v2")
