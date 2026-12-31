"""Import : heures d'été et d'hiver, exports douteux, pannes, répétition et retour en arrière (A12)."""
import json
import sqlite3
import urllib.error
import zlib
from http.client import HTTPException
from pathlib import Path

import pytest
from conftest import NOW, export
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
    assert len(list(tmp_path.glob("[0-9]*Z"))) == 2 and not list(tmp_path.glob("*.partial"))


def test_new_version_is_downloaded(producer, tmp_path):
    importer.publish(tmp_path, NOW)
    producer.version, producer.lines = "v2", export(last="2025-04-01")
    meta = importer.publish(tmp_path, NOW)
    assert producer.exports() == 2 and meta["end"] == "2025-04-01" and len(bodies(tmp_path)) == 4


def test_new_capacity_without_new_measures(producer, tmp_path):
    importer.publish(tmp_path, NOW)
    producer.parc += "\n2026;11;;100;20.5;30;40;50"
    assert importer.publish(tmp_path, NOW)["last_capacity_year"] == 2026 and producer.exports() == 1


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
        case "parc vide":
            producer.parc = producer.parc.split("\n")[0]


@pytest.mark.parametrize("name", [
    "vide", "html", "colonne absente", "ligne en double", "lignes en moins", "région absente", "journée absente", "recul",
    "texte à la place d'un nombre", "nature inconnue", "hors grille", "décalage d'une heure", "consommations vides", "coupé", "coupé sans compression",
    "parc vide"])
def test_bad_export_keeps_the_snapshot(name, producer, tmp_path):
    """A12 : l'instantané précédent reste servi."""
    importer.publish(tmp_path, NOW)
    before, folder = bodies(tmp_path), (tmp_path / "current").resolve()
    producer.version = "v2"
    spoil(producer, name)
    with pytest.raises((ValueError, KeyError, EOFError, OSError, HTTPException)):
        importer.publish(tmp_path, NOW)
    assert (tmp_path / "current").resolve() == folder and bodies(tmp_path) == before and not list(tmp_path.glob("*.partial"))
    assert TestClient(app).get("/api/v1/days/2025-03-30").status_code == 200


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
