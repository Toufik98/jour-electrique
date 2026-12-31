"""A1 à A7 et règles d'affichage : une journée, sur l'extrait de référence et son complément."""
import csv
import hashlib
import json
from datetime import date
from pathlib import Path

import pytest

from app import day as calculation
from app.day import FIELDS, REGIONS, Suspects, describe
from app.features import REVIEWED

HERE = Path(__file__).parent
CASES = json.loads((HERE / "reference/attendus.json").read_text())["attendus"]
BLOCKS = json.loads((HERE / "reference/blocs.json").read_text())["attendus"]


def region(answer: dict, code: str) -> dict:
    return next(r for r in answer["regions"] if r["code"] == code)


def local(extreme: dict | None) -> str | None:
    return extreme and extreme["local"]


@pytest.mark.parametrize("case", CASES, ids=lambda case: f"{case['region']} {case['date']}")
def test_reference(case, one_day):
    """Les 30 cas de l'exploration. Avec une mesure suspecte, seules les valeurs de a_afficher valent."""
    answer = one_day(case["date"], case["region"])
    found = answer["regions"][0]["summary"]
    assert (answer["expected"], answer["published"]) == (case["demi_heures_attendues"], case["demi_heures_reelles"])
    if case["affichable"]:
        assert not answer["regions"][0]["flags"]
        assert found["mwh"] == case["energie_mwh"]
        assert found["usable"] == case["demi_heures_utilisables"]
        assert (local(found["min"]["consommation"]), local(found["max"]["consommation"]), found["exporting"]) == (
            case["heure_conso_min"], case["heure_conso_max"], case["demi_heures_exportatrices"])
        assert found["load_factor_pct"]["solaire"] == case["taux_charge_solaire_pct"]
    else:
        shown = case["a_afficher"]
        low, high = found["min"]["consommation"], found["max"]["consommation"]
        assert (found["usable"], found["mwh"]["consommation"], found["mwh"]["ech_physiques"]) == (
            shown["consommations_retenues"], shown["consommation_mwh"], shown["echanges_mwh"])
        assert (low["local"], low["mw"], high["local"], high["mw"]) == (
            shown["heure_conso_min"], shown["conso_min_mw"], shown["heure_conso_max"], shown["conso_max_mw"])
        assert (found["retained"]["ech_physiques"], found["exporting"]) == (
            shown["echanges_retenus"], shown["demi_heures_exportatrices"])
        flagged = {(flag["local"], field, flag["reason"]) for flag in answer["regions"][0]["flags"] for field in flag["fields"]}
        assert flagged >= {(s["heure"], s["champ"], s["regle"]) for s in case["mesures_suspectes"]}


@pytest.mark.parametrize("case", BLOCKS, ids=lambda case: f"{case['region']} {case['date']}")
def test_incoherent_blocks(case):
    """Erreurs de plusieurs heures : jamais de total au-delà de deux exclusions, toujours le nombre retenu."""
    wanted = date.fromisoformat(case["date"])
    instants = calculation.grid(wanted)
    mw = {field: [None] * len(instants) for field in FIELDS}
    with open(HERE / "reference/blocs.csv", newline="") as lines:
        for row in csv.DictReader(lines):
            if (row["code_insee_region"], row["date"]) == (case["region"], case["date"]):
                i = [calculation.label(instant)["utc"] for instant in instants].index(row["date_heure"])
                mw["consommation"][i], mw["ech_physiques"][i] = int(row["consommation"]), int(row["ech_physiques"])
    answer = describe(wanted, {"nature": {}, "gaps": [], "mw": {case["region"]: mw}}, Suspects(), {}, {}, [case["region"]])
    found, flags = answer["regions"][0]["summary"], answer["regions"][0]["flags"]
    assert sorted({flag["local"] for flag in flags if "consommation" in flag["fields"]}) == case["consommations_exclues"]
    assert (found["usable"], found["retained"]["ech_physiques"]) == (case["consommations_retenues"], case["echanges_retenus"])
    # L'exploration écrit 0 quand aucune mesure n'est retenue ; l'API écrit null.
    assert found["exporting"] == (case["demi_heures_exportatrices"] if case["echanges_retenus"] else None)
    assert found["mwh"]["consommation"] == case["consommation_mwh"]
    if not case["total_consommation_affichable"]:
        assert found["mwh"]["consommation"] is found["min"]["consommation"] is found["max"]["consommation"] is None


def test_initial_state(one_day):
    """A1, A2 : 46 demi-heures, sans les lignes fantômes de 02:00 et 02:30."""
    answer = one_day("2025-03-30", "75", "11")
    assert [r["code"] for r in answer["regions"]] == ["75", "11"]
    hours = [instant["local"] for instant in answer["instants"]]
    assert len(hours) == 46 and not {"02:00", "02:30"} & set(hours) and not answer["gaps"]
    home, other = answer["regions"]
    assert (home["summary"]["exporting"], other["summary"]["exporting"]) == (36, 0)
    at = {field: values[hours.index("15:00")] for field, values in home["mw"].items()}
    assert (at["consommation"], at["nucleaire"], at["solaire"], at["ech_physiques"]) == (4365, 3209, 2446, -2117)
    imports = [hour for hour, value in zip(hours, home["mw"]["ech_physiques"], strict=True) if value >= 0]
    assert (imports[0], imports[-1], len(imports)) == ("04:30", "09:00", 10)
    assert answer["instants"][0] == {"utc": "2025-03-29T23:00:00Z", "local": "00:00"}


def test_autumn_gap(one_day):
    """A3 : 50 demi-heures réelles, deux jamais publiées, aucune valeur inventée."""
    answer = one_day("2025-10-26", "11")
    assert (answer["expected"], answer["published"], len(answer["instants"])) == (50, 48, 50)
    assert answer["gap_position_uncertain"] and [gap["local"] for gap in answer["gaps"]] == ["02:00", "02:30"]
    holes = [i for i, instant in enumerate(answer["instants"]) if instant in answer["gaps"]]
    assert all(values[i] is None for values in answer["regions"][0]["mw"].values() for i in holes)


def test_absence_is_not_zero(one_day):
    """A5."""
    answer = one_day("2026-01-01", "11")
    found = answer["regions"][0]
    assert found["mw"]["consommation"][0] is None and not answer["gaps"] and found["nature"] == "consolidated"
    assert answer["capacity_year"] is None and set(found["summary"]["load_factor_pct"].values()) == {None}


def test_suspect_half_hour(one_day):
    """A6 : la valeur publiée reste visible, signalée, et ne compte nulle part."""
    answer = one_day("2026-08-23", "11")
    found = answer["regions"][0]
    at = [instant["local"] for instant in answer["instants"]].index("18:00")
    assert (found["mw"]["consommation"][at], found["mw"]["ech_physiques"][at]) == (0, -6722)
    assert {"local": "18:00", "utc": "2026-08-23T16:00:00Z", "fields": ["consommation", "ech_physiques"],
            "reason": "consommation_nulle"} in found["flags"]
    assert found["summary"]["exporting"] == 0 and found["summary"]["retained"]["ech_physiques"] == 47


@pytest.mark.parametrize(("day", "code", "field"), [
    ("2016-01-20", "76", "thermique"), ("2018-07-01", "44", "solaire"), ("2025-06-30", "44", "solaire")])
def test_suspect_source(day, code, field, one_day):
    """A7 : au-delà de deux exclusions, « non disponible », jamais 0."""
    found = region(one_day(day), code)["summary"]
    assert found["excluded"][field] == 48 and found["retained"][field] == 0
    assert found["mwh"][field] is found["min"][field] is found["max"][field] is found["load_factor_pct"][field] is None
    assert found["mwh"]["eolien"] is not None


def test_two_excluded_then_three(tmp_path, one_day):
    """Deux exclusions : total partiel. Trois : plus de total, mais le nombre retenu et le compte restent."""
    raw = one_day("2025-03-30", "75")["regions"][0]["mw"]
    body = {"nature": {"75": "definitive"}, "gaps": [], "mw": {"75": raw}}
    header = "code_insee_region,champ,regle,debut_utc,fin_utc\n"

    def summary(end: str) -> dict:
        file = tmp_path / "s.csv"
        file.write_text(f"{header}75,ech_physiques,une_regle_future,2025-03-29T23:00:00Z,{end}\n")
        return describe(date(2025, 3, 30), body, Suspects(file), {}, {}, ["75"])["regions"][0]["summary"]

    two, three = summary("2025-03-29T23:30:00Z"), summary("2025-03-30T00:00:00Z")
    assert two["excluded"]["ech_physiques"] == 2 and two["mwh"]["ech_physiques"] is not None and two["exporting"] == 34
    assert three["excluded"]["ech_physiques"] == 3 and three["mwh"]["ech_physiques"] is None
    assert (three["retained"]["ech_physiques"], three["exporting"]) == (43, 33)


def test_sum_needs_twelve_healthy_regions(one_day):
    answer = one_day("2026-08-23", "11")
    total, hours = answer["sum_of_regions"], [instant["local"] for instant in answer["instants"]]
    everywhere = one_day("2026-08-23")["regions"]
    assert total["regions"] == len(everywhere) == 12
    assert total["mw"]["consommation"][hours.index("18:00")] is None
    assert total["mw"]["consommation"][0] == sum(r["mw"]["consommation"][0] for r in everywhere)
    assert total["mw"]["ech_physiques"][hours.index("18:00")] is None and not total["flags"]
    assert set(one_day("2025-06-30")["sum_of_regions"]["mw"]["solaire"]) == {None}
    assert set(one_day("2025-03-30")["sum_of_regions"]["mw"]["consommation"]) == {None}  # 5 régions dans l'extrait


@pytest.mark.parametrize(("rules", "kept"), [
    (["bloc_incoherent"], True), (["saut_de_consommation", "bloc_incoherent"], True), (["consommation_nulle"], False),
    (["bloc_incoherent", "consommation_nulle"], False), (["regle_future"], False)])
def test_moved_consumption_keeps_the_sum(rules, kept, tmp_path, one_day):
    """Un bloc attribué à la mauvaise région laisse la somme juste ; toute autre erreur l'annule."""
    mw = {r["code"]: r["mw"] for r in one_day("2016-01-20")["regions"]}
    file, at = tmp_path / "s.csv", "2016-01-19T23:00:00Z"
    file.write_text("\n".join(["code_insee_region,champ,regle,debut_utc,fin_utc", *(
        f"24,{field},{rule},{at},{at}" for rule in rules for field in ("consommation", "ech_physiques"))]))
    total = describe(date(2016, 1, 20), {"nature": {}, "gaps": [], "mw": mw}, Suspects(file), {}, {}, [])["sum_of_regions"]
    expected = sum(values["consommation"][0] for values in mw.values())
    assert total["mw"]["consommation"][0] == (expected if kept else None)
    assert total["flags"] == ([{"utc": at, "local": "00:00", "regions": ["24"]}] if kept else [])
    assert total["mw"]["ech_physiques"][0] is None and None not in total["mw"]["ech_physiques"][1:]


@pytest.mark.parametrize("row", [
    "94,solaire,r,2025-01-01T00:00:00Z,2025-01-01T00:00:00Z", "11,charbon,r,2025-01-01T00:00:00Z,2025-01-01T00:00:00Z",
    "11,solaire,r,2025-01-02T00:00:00Z,2025-01-01T00:00:00Z", "11,solaire,,2025-01-01T00:00:00Z,2025-01-01T00:00:00Z",
    "11,solaire,r,hier,2025-01-01T00:00:00Z"])
def test_unreadable_suspects_stop_the_application(row, tmp_path):
    file = tmp_path / "s.csv"
    file.write_text(f"code_insee_region,champ,regle,debut_utc,fin_utc\n{row}\n")
    with pytest.raises(ValueError):
        Suspects(file)


def test_reviewed_matches_suspects(one_day):
    """reviewed.json est refait avec suspectes.csv, et reconnaît les journées de l'extrait."""
    file = Path(calculation.__file__).with_name("suspectes.csv")
    assert REVIEWED["suspects_sha256"] == hashlib.sha256(file.read_bytes()).hexdigest()
    assert set(REVIEWED["regions"]) == set(REGIONS)
    for day in ("2025-03-30", "2025-10-26", "2026-08-23"):
        assert region(one_day(day), "11")["reviewed"] is True


def test_values_not_reviewed(client, monkeypatch, one_day):
    """Une valeur révisée ou nouvelle reste servie, avec ses totaux, mais la journée est signalée."""
    from app import features
    changed = REVIEWED["regions"]["11"]
    position = 6 * (date(2025, 3, 30) - date.fromisoformat(REVIEWED["start"])).days
    changed = changed[:position] + "zzzzzz" + changed[position + 6:]
    monkeypatch.setattr(features, "examined", lambda: {"11": (date.fromisoformat(REVIEWED["start"]), changed)})
    features.unreviewed.cache_clear()
    found = one_day("2025-03-30", "11")["regions"][0]
    assert found["reviewed"] is False and found["summary"]["mwh"]["consommation"] == 163355.5
    assert one_day("2025-06-15", "11")["regions"][0]["reviewed"] is True
    review = client.get("/api/v1/meta").json()["review"]
    assert review["unreviewed_region_days"] > 1 and review["end"] == REVIEWED["end"]
    features.unreviewed.cache_clear()
