"""Une journée : grille horaire réelle, mesures suspectes, totaux. Rien n'est estimé.

Les mesures suspectes viennent de suspectes.csv, écrit par l'analyse. L'application applique la liste ;
elle ne sait pas comment une mesure est jugée suspecte. Seule MOVED cite des règles, pour la somme des régions.
"""
import csv
import hashlib
import json
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).parent
PARIS = ZoneInfo("Europe/Paris")
SOURCES = ("nucleaire", "thermique", "hydraulique", "eolien", "solaire", "bioenergies")
FIELDS = ("consommation", *SOURCES, "pompage", "ech_physiques")
# Au-delà, une grandeur n'a ni total, ni pointe, ni creux ce jour-là. Un compte reste donné, sur les mesures retenues.
MAX_EXCLUDED = 2
# Règles qui déplacent une consommation d'une région à l'autre sans changer la somme des 12.
MOVED = {"bloc_incoherent", "saut_de_consommation"}
CONTOURS = json.loads((HERE / "regions.geojson").read_text())
REGIONS = {f["properties"]["code"]: f["properties"]["nom"] for f in CONTOURS["features"]}


def midnight(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, tzinfo=PARIS).astimezone(UTC)


def grid(day: date) -> list[datetime]:
    """Demi-heures réelles du jour civil à Paris : 46, 48 ou 50."""
    start, end = midnight(day), midnight(day + timedelta(days=1))
    return [start + timedelta(minutes=30 * i) for i in range((end - start) // timedelta(minutes=30))]


def label(instant: datetime) -> dict:
    return {"utc": f"{instant:%Y-%m-%dT%H:%M:%SZ}", "local": f"{instant.astimezone(PARIS):%H:%M}"}


def digest(values: dict[str, list[int | None]]) -> str:
    """Empreinte des valeurs publiées pour une région et un jour."""
    text = json.dumps([values[field] for field in FIELDS], separators=(",", ":"))
    return hashlib.sha256(text.encode()).hexdigest()[:6]


class Suspects:
    """Intervalles suspects par région, bornes comprises."""

    def __init__(self, file: Path = HERE / "suspectes.csv"):
        self.regions = defaultdict(list)
        with open(file, newline="", encoding="utf-8") as lines:
            for row in csv.DictReader(lines):
                begin, end = (datetime.fromisoformat(row[key]) for key in ("debut_utc", "fin_utc"))
                if row["champ"] not in FIELDS or row["code_insee_region"] not in REGIONS or begin > end or not row["regle"]:
                    raise ValueError(f"{file.name} : intervalle illisible, {row}")
                self.regions[row["code_insee_region"]].append((begin, end, row["champ"], row["regle"]))

    def on(self, region: str, instants: list[datetime]) -> dict[str, dict[int, list[str]]]:
        """Champ -> position dans la journée -> règles."""
        found = defaultdict(lambda: defaultdict(list))
        for begin, end, field, rule in self.regions.get(region, ()):
            if begin <= instants[-1] and end >= instants[0]:
                for i, instant in enumerate(instants):
                    if begin <= instant <= end:
                        found[field][i].append(rule)
        return found


def summary(mw: dict, suspects: dict, instants: list[datetime], capacity: dict | None) -> dict:
    """Mesures publiées et non suspectes. Le nombre retenu accompagne toujours un total."""
    keys = ("retained", "excluded", "mwh", "min", "max")
    result = {key: {} for key in keys} | {"load_factor_pct": {}}
    for field in FIELDS:
        published = [(value, i) for i, value in enumerate(mw[field]) if value is not None]
        kept = [(value, i) for value, i in published if i not in suspects.get(field, ())]
        excluded = len(published) - len(kept)
        total = low = high = None
        if kept and excluded <= MAX_EXCLUDED:
            total = sum(value for value, _ in kept) / 2
            # À égalité, la première demi-heure.
            low, high = min(kept), min(kept, key=lambda pair: (-pair[0], pair[1]))
        for key, value in zip(keys, (len(kept), excluded, total, extreme(low, instants), extreme(high, instants)),
                              strict=True):
            result[key][field] = value
        if field in SOURCES:
            installed = (capacity or {}).get(field)
            result["load_factor_pct"][field] = (
                round(200 * total / (installed * len(kept)), 2) if installed and total is not None else None)
        if field == "ech_physiques":
            result["exporting"] = sum(value < 0 for value, _ in kept) if kept else None
    return {"usable": result["retained"]["consommation"], **result}


def extreme(pair: tuple[int, int] | None, instants: list[datetime]) -> dict | None:
    return pair and {**label(instants[pair[1]]), "mw": pair[0]}


def sum_of_regions(mw: dict, suspects: dict, instants: list[datetime]) -> dict:
    """Somme des 12 régions, ou null si l'une manque ou est suspecte à cet instant.

    Exception : la consommation reste sommée, et signalée, quand les seules règles en cause désignent une
    consommation attribuée à la mauvaise région, car le total des 12 reste alors juste.
    """
    values, flags = {field: [None] * len(instants) for field in FIELDS}, []
    if len(mw) == len(REGIONS):
        for field in FIELDS:
            for i, instant in enumerate(instants):
                published = [mw[code][field][i] for code in REGIONS]
                wrong = {code: rules for code in REGIONS if (rules := suspects[code].get(field, {}).get(i))}
                moved = field == "consommation" and all(set(rules) <= MOVED for rules in wrong.values())
                if None not in published and (not wrong or moved):
                    values[field][i] = sum(published)
                    if wrong:
                        flags.append({**label(instant), "regions": list(wrong)})
    return {"regions": len(REGIONS), "mw": values, "flags": flags}


def describe(day: date, body: dict, suspects: Suspects, capacities: dict, reviewed: dict[str, bool],
             codes: list[str]) -> dict:
    """Réponse de l'API pour une journée enregistrée par l'import."""
    instants, mw = grid(day), body["mw"]
    marks = {code: suspects.on(code, instants) for code in mw}
    empty = {field: [None] * len(instants) for field in FIELDS}
    regions = []
    for code in codes:
        flags = defaultdict(list)
        for field in FIELDS:
            for i, rules in marks.get(code, {}).get(field, {}).items():
                if mw[code][field][i] is not None:
                    for rule in rules:
                        flags[i, rule].append(field)
        regions.append({
            "code": code, "nature": body["nature"].get(code), "reviewed": reviewed.get(code, False),
            "mw": mw.get(code, empty),
            "flags": [{**label(instants[i]), "fields": fields, "reason": rule} for (i, rule), fields in sorted(flags.items())],
            "summary": summary(mw.get(code, empty), marks.get(code, {}), instants, capacities.get(code))})
    return {
        "date": day.isoformat(), "expected": len(instants), "published": len(instants) - len(body["gaps"]),
        "instants": [label(instant) for instant in instants], "gaps": [label(instants[i]) for i in body["gaps"]],
        # À l'automne, le producteur place le trou avant 02:00, mais les mesures suggèrent une autre place.
        "gap_position_uncertain": bool(body["gaps"]) and len(instants) == 50,
        "capacity_year": day.year if capacities else None, "regions": regions,
        "sum_of_regions": sum_of_regions(mw, marks, instants)}


class Year:
    """Cumul d'une année, jour par jour, avec les mêmes exclusions."""

    def __init__(self):
        self.days, self.expected, self.published = [], 0, 0
        self.exchanges = {code: {"exporting": 0, "retained": 0, "excluded": 0} for code in REGIONS}
        # Par région et période : solaire, consommation, couples retenus.
        self.solar = {(code, period): [0, 0, 0] for code in REGIONS for period in ("year", "midday")}

    def add(self, day: date, body: dict, suspects: Suspects) -> None:
        instants = grid(day)
        midday = [instant.astimezone(PARIS).hour in (13, 14) for instant in instants]
        self.days.append(day)
        self.expected += len(instants)
        self.published += len(instants) - len(body["gaps"])
        for code, values in body["mw"].items():
            marks, row = suspects.on(code, instants), self.exchanges[code]
            wrong, dark = marks.get("ech_physiques", ()), {*marks.get("solaire", ()), *marks.get("consommation", ())}
            for i, value in enumerate(values["ech_physiques"]):
                if value is not None:
                    row["excluded" if i in wrong else "retained"] += 1
                    row["exporting"] += value < 0 and i not in wrong
            for i, (solar, used) in enumerate(zip(values["solaire"], values["consommation"], strict=True)):
                if solar is not None and used is not None and i not in dark:
                    for period in ("year", "midday") if midday[i] else ("year",):
                        total = self.solar[code, period]
                        total[0] += solar
                        total[1] += used
                        total[2] += 1

    def share(self, period: str) -> float | None:
        """Solaire sur consommation, aux mêmes demi-heures. Aucun chiffre si une des 12 régions manque toute l'année."""
        parts = [self.solar[code, period] for code in REGIONS]
        solar, used = sum(part[0] for part in parts), sum(part[1] for part in parts)
        return round(100 * solar / used, 2) if used and all(part[2] for part in parts) else None

    def result(self) -> dict:
        first, last = min(self.days), max(self.days)
        return {
            "year": first.year, "start": first.isoformat(), "end": last.isoformat(),
            "complete": (first.month, first.day, last.month, last.day) == (1, 1, 12, 31),
            "expected": self.expected, "published": self.published,
            "regions": [{"code": code, **row, "exporting_pct": round(100 * row["exporting"] / row["retained"], 1)
                         if row["retained"] else None} for code, row in self.exchanges.items()],
            "solar_share": {"year_pct": self.share("year"), "midday_pct": self.share("midday"),
                            "retained": sum(self.solar[code, "year"][2] for code in REGIONS),
                            "missing_regions": [code for code in REGIONS if not self.solar[code, "year"][2]]}}
