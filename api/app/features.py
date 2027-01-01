"""API de lecture. Chaque requête lit /data/current ; les listes de l'analyse et reviewed.json viennent de l'image."""
import csv
import hashlib
import io
import json
import os
import re
import sqlite3
import zlib
from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from functools import cache, lru_cache
from pathlib import Path
from threading import Lock
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi import Path as PathParameter
from pydantic import BaseModel, ConfigDict, Field

from . import day as calculation
from .day import CONTOURS, FIELDS, HERE, REGIONS, SOURCES

STALE_AFTER = timedelta(days=14)
# Les données changent au plus une fois par semaine ; l'ETag évite ensuite de les renvoyer.
CACHE = "public, max-age=300"
SUSPECTS = calculation.Suspects()
MASKED = calculation.masked_sums()
REVIEWED = json.loads((HERE / "reviewed.json").read_text())
FEATURED = [("2025-03-30", "75", "11"), ("2025-06-15", "75", "11"), ("2025-10-26", "11", "75"), ("2025-04-10", "76", "11")]
UNITS = "MW"
router = APIRouter()
yearly = Lock()


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


Name = Literal[FIELDS]
Source = Literal[SOURCES]
Snapshot = Annotated[str, Field(description="Empreinte des données servies : change si elles changent, pas à chaque import")]
Values = Annotated[dict[Name, list[int | None]], Field(description="MW, une valeur par instant ; null = absence, jamais zéro")]


class Instant(Model):
    utc: datetime
    local: Annotated[str, Field(description="Heure de Paris. L'heure de 02:00 peut figurer deux fois à l'automne")]


class Extreme(Instant):
    mw: int


class Flag(Instant):
    fields: list[Name]
    reason: Annotated[str, Field(description="Règle citée par suspectes.csv ; la liste des règles peut s'allonger")]


class Summary(Model):
    """Sans les mesures suspectes. Au-delà de deux exclues, une grandeur n'a ni total, ni pointe, ni creux."""
    usable: Annotated[int, Field(description="Consommations retenues")]
    retained: dict[Name, int]
    excluded: dict[Name, int]
    mwh: dict[Name, float | None]
    min: dict[Name, Extreme | None]
    max: dict[Name, Extreme | None]
    exporting: Annotated[int | None, Field(description="Demi-heures exportatrices, parmi retained.ech_physiques ; null si aucune n'est retenue")]
    load_factor_pct: Annotated[dict[Source, float | None], Field(description="Avec le parc au 31 décembre ; null s'il n'est pas publié")]


class Region(Model):
    code: str
    nature: Literal["definitive", "consolidated"] | None
    reviewed: Annotated[bool, Field(description="Faux : valeurs publiées ou révisées après le dernier examen. "
                                    "Vrai pour une région sans aucune ligne ce jour-là. Les exclusions citées dans flags s'appliquent encore, aucune autre n'a été cherchée")]
    mw: Values
    flags: list[Flag]
    summary: Summary


class SumFlag(Instant):
    regions: Annotated[list[str], Field(description="Régions dont la consommation est suspecte à cet instant")]


class MaskedSum(Instant):
    reason: Annotated[str, Field(description="consommation_manquante ou consommation_nulle, constatées sur les données, "
                                 "ou raison citée par sommes_masquees.csv")]


class Sum(Model):
    """Somme des 12 régions, sans la Corse ; jamais de somme partielle.

    Consommation : somme des valeurs publiées, même suspectes, sauf aux instants cités dans masked.
    Filières et échanges : null si une région manque ou est suspecte à cet instant. Une région qui n'a jamais
    publié que vide ou 0 pour une filière y compte pour 0 : voir always_empty dans /meta."""
    regions: int
    reviewed: Annotated[bool, Field(description="Faux si une des 12 régions porte des valeurs non examinées ce jour-là")]
    unreviewed: Annotated[list[str], Field(description="Régions, parmi les 12, dont les valeurs n'ont pas été examinées ce jour-là")]
    mw: Values
    masked: Annotated[list[MaskedSum], Field(description="Instants sans somme des consommations")]
    flags: Annotated[list[SumFlag], Field(description="Instants où des régions sont suspectes, que la somme soit donnée ou non")]


class Day(Model):
    fingerprint: Annotated[str, Field(
        description="Empreinte de cette journée, sur les 12 régions : valeurs, nature, trous, exclusions, masques et examen. "
                    "Ni un import, ni une autre journée, ni le parc ne la change")]
    date: date
    expected: Annotated[int, Field(description="Demi-heures réelles du jour : 46, 48 ou 50")]
    published: int
    instants: list[Instant]
    gaps: Annotated[list[Instant], Field(description="Demi-heures réelles sans aucune ligne publiée")]
    gap_position_uncertain: bool
    capacity_year: Annotated[int | None, Field(description="Année du parc utilisé, null s'il n'est pas publié ou pas encore lu")]
    regions: list[Region]
    sum_of_regions: Sum


class YearRegion(Model):
    code: str
    exporting: int
    retained: int
    excluded: int
    exporting_pct: float | None
    unreviewed_days: Annotated[int, Field(description="Journées dont les valeurs n'ont pas été examinées")]


class SolarShare(Model):
    """Solaire sur consommation, aux couples région et demi-heure où les deux sont renseignés et non suspects.

    null si une région n'en a aucun dans l'année : le rapport ne porterait plus sur les 12 régions."""
    year_pct: float | None
    midday_pct: Annotated[float | None, Field(description="Entre 13 h et 15 h, heure de Paris")]
    retained: Annotated[int, Field(description="Couples région et demi-heure")]
    missing_regions: list[str]


class Year(Model):
    snapshot: Snapshot
    year: int
    start: date
    end: date
    complete: bool
    expected: int
    published: int
    unreviewed_region_days: Annotated[int, Field(description="Total des unreviewed_days des 12 régions")]
    regions: list[YearRegion]
    solar_share: SolarShare


class MetaRegion(Model):
    code: str
    name: str
    always_empty: Annotated[list[Name], Field(
        description="Filières où la région n'a jamais publié que vide ou 0 ; elle y compte pour 0 dans la somme des 12 régions")]


class MetaField(Model):
    key: Name
    unit: str
    kind: Literal["demand", "source", "storage", "exchange"]


class Featured(Model):
    date: date
    region: str
    compare: str


class Review(Model):
    """Portée du dernier examen des mesures suspectes, face aux données servies."""
    end: Annotated[date, Field(description="Dernier jour examiné")]
    unreviewed_region_days: int
    first_unreviewed: date | None
    last_unreviewed: date | None


class SourceAge(Model):
    checked_at: Annotated[datetime, Field(description="Dernière lecture réussie de cette source")]


class Sources(Model):
    """Le parc peut être plus ancien que les mesures : en panne chez le producteur, le dernier reçu est gardé."""
    measures: SourceAge
    capacity: SourceAge


class Meta(Model):
    snapshot: Snapshot
    start: date
    end: Annotated[date, Field(description="Dernier jour publié par les 12 régions")]
    checked_at: Annotated[datetime, Field(description="Dernière vérification réussie des mesures auprès du producteur")]
    sources: Sources
    processed_at: Annotated[str, Field(description="Version des données chez le producteur")]
    stale: bool
    sample: Annotated[bool, Field(description="Vrai si l'application sert l'extrait de test")]
    last_capacity_year: int
    max_excluded: int
    regions: list[MetaRegion]
    fields: list[MetaField]
    featured: list[Featured]
    review: Review
    attribution: str


class OutOfRange(Model):
    message: str
    nearest: str
    start: str
    end: str


class NotFound(Model):
    detail: OutOfRange


# ------------------------------------------------------------------ accès aux données
def now() -> datetime:
    return datetime.now(UTC)


def current() -> Path:
    return (Path(os.environ.get("DATA_DIR", "/data")) / "current").resolve()


def read_meta() -> tuple[Path, dict] | None:
    folder = current()
    try:
        return folder, json.loads((folder / "meta.json").read_text())
    except FileNotFoundError:
        return None


def loaded() -> tuple[Path, dict]:
    found = read_meta()
    if not found:
        raise HTTPException(503, "Aucune donnée importée", {"Cache-Control": "no-store"})
    return found


def identity(folder: Path, meta: dict) -> str:
    """Un instantané importé avant l'empreinte du contenu garde le nom de son dossier."""
    return meta.get("content", folder.name)


def is_stale(meta: dict) -> bool:
    return now() - datetime.fromisoformat(meta["checked_at"]) > STALE_AFTER


def snapshot() -> dict | None:
    """Pour /health : le dossier en service, qui change à chaque import. extracted_at est la dernière vérification réussie."""
    found = read_meta()
    if not found:
        return None
    folder, meta = found
    return {"snapshot": folder.name, "extracted_at": meta["checked_at"], "stale": is_stale(meta)}


@contextmanager
def database(folder: Path) -> Iterator[sqlite3.Connection]:
    base = sqlite3.connect(f"file:{folder / 'data.db'}?mode=ro&immutable=1", uri=True)
    try:
        yield base
    finally:
        base.close()


@cache
def examined() -> dict[str, tuple[date, str]]:
    return {region: (date.fromisoformat(REVIEWED["start"]), text) for region, text in REVIEWED["regions"].items()}


def is_reviewed(region: str, day: str, digest: str) -> bool:
    """Les valeurs sont celles que l'analyse a examinées pour écrire suspectes.csv."""
    start, text = examined().get(region, (date.max, ""))
    position = 6 * (date.fromisoformat(day) - start).days
    return position >= 0 and text[position:position + 6] == digest


@lru_cache(4)
def unreviewed(folder: Path) -> list[tuple[str, str]]:
    """Jours et régions dont les valeurs n'ont pas été examinées, par date."""
    with database(folder) as base:
        return [(day, region) for day, region, digest in base.execute("SELECT date, region, digest FROM digests ORDER BY date")
                if not is_reviewed(region, day, digest)]


@lru_cache(32)
def year_summary(folder: Path, year: int) -> dict | None:
    total = calculation.Year()
    with database(folder) as base:
        for day, body in base.execute("SELECT date, body FROM days WHERE date BETWEEN ? AND ? ORDER BY date",
                                      (f"{year:04}-01-01", f"{year:04}-12-31")):
            total.add(date.fromisoformat(day), json.loads(zlib.decompress(body)), SUSPECTS)
    return total.result() if total.days else None


def read_day(folder: Path, meta: dict, day: date, codes: list[str]) -> dict:
    with database(folder) as base:
        found = base.execute("SELECT body FROM days WHERE date = ?", (day.isoformat(),)).fetchone()
        if not found:
            nearest, = base.execute("SELECT date FROM days ORDER BY abs(julianday(date) - julianday(?)), date LIMIT 1",
                                    (day.isoformat(),)).fetchone()
            raise out_of_range("Pas de données à cette date", nearest)
        digests = dict(base.execute("SELECT region, digest FROM digests WHERE date = ?", (day.isoformat(),)))
        installed = dict(base.execute("SELECT region, mw FROM capacities WHERE year = ?", (day.year,)))
    return calculation.describe(
        day, json.loads(zlib.decompress(found[0])), SUSPECTS, MASKED,
        {region: json.loads(mw) for region, mw in installed.items()},
        {region: is_reviewed(region, day.isoformat(), digest) for region, digest in digests.items()},
        meta["always_empty"], codes)


def asked_day(day: date, codes: list[str]) -> dict:
    return read_day(*loaded(), day, codes)


def out_of_range(message: str, nearest: str) -> HTTPException:
    _, meta = loaded()
    return HTTPException(404, {"message": message, "nearest": nearest, "start": meta["start"], "end": meta["end"]})


def respond(request: Request, content: bytes, media_type: str, **headers: str) -> Response:
    """Réponse avec un ETag tiré du contenu."""
    etag = f'"{hashlib.sha256(content).hexdigest()[:32]}"'
    headers |= {"ETag": etag, "Cache-Control": CACHE}
    asked = [tag.strip().removeprefix("W/") for tag in request.headers.get("if-none-match", "").split(",")]
    if etag in asked or "*" in asked:
        return Response(status_code=304, headers=headers)
    return Response(content, media_type=media_type, headers=headers)


def as_json(value: dict) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


# ------------------------------------------------------------------ entrées
def parse_day(text: str) -> date:
    try:
        return date.fromisoformat(text)
    except ValueError:
        raise HTTPException(422, "Date invalide") from None


def parse_regions(text: str | None) -> list[str]:
    codes = list(REGIONS) if text is None else list(dict.fromkeys(text.split(",")))
    if any(code not in REGIONS for code in codes):
        raise HTTPException(422, f"Région inconnue. Codes admis : {', '.join(REGIONS)}")
    return codes


DayText = Annotated[str, PathParameter(alias="date", pattern="^[0-9]{4}-[0-9]{2}-[0-9]{2}$", examples=["2025-03-30"])]
RegionsText = Annotated[str | None, Query(max_length=100, examples=["75,11"], description="Codes INSEE séparés par des virgules ; toutes si omis")]
NO_DATA = {503: {"description": "Aucune donnée importée"}}
LIMITS = NO_DATA | {404: {"model": NotFound, "description": "Hors période ; nearest donne la valeur valide la plus proche"}}


@router.get("/meta", response_model=Meta, responses=NO_DATA)
def meta(response: Response) -> dict:
    folder, data = loaded()
    response.headers["Cache-Control"] = "no-cache"
    late = unreviewed(folder)
    kinds = {"consommation": "demand", "pompage": "storage", "ech_physiques": "exchange"}
    return {
        "snapshot": identity(folder, data), "stale": is_stale(data), "max_excluded": calculation.MAX_EXCLUDED,
        **{key: data[key] for key in ("start", "end", "checked_at", "processed_at", "sample", "last_capacity_year")},
        # Un instantané de la 1.0.3 n'a pas la date du parc : son import l'avait lu.
        "sources": {"measures": {"checked_at": data["checked_at"]},
                    "capacity": {"checked_at": data.get("capacity_checked_at", data["checked_at"])}},
        "regions": [{"code": code, "name": name, "always_empty": data["always_empty"][code]} for code, name in REGIONS.items()],
        "fields": [{"key": field, "unit": UNITS, "kind": kinds.get(field, "source")} for field in FIELDS],
        "featured": [{"date": day, "region": region, "compare": other} for day, region, other in FEATURED],
        "review": {"end": REVIEWED["end"], "unreviewed_region_days": len(late),
                   "first_unreviewed": late[0][0] if late else None, "last_unreviewed": late[-1][0] if late else None},
        "attribution": "RTE, Open Data Réseaux Énergies, Licence Ouverte v2.0",
    }


@router.get("/regions", response_class=Response,
            responses={200: {"content": {"application/geo+json": {}}, "description": "Contours simplifiés des 12 régions"}})
def regions(request: Request) -> Response:
    return respond(request, as_json(CONTOURS), "application/geo+json")


@router.get("/days/{date}", response_model=Day, responses=LIMITS)
def one_day(request: Request, day: DayText, regions: RegionsText = None) -> Response:
    codes, wanted = parse_regions(regions), parse_day(day)
    return respond(request, as_json(asked_day(wanted, codes)), "application/json")


@router.get("/days/{date}/export.csv", response_class=Response,
            responses=LIMITS | {200: {"content": {"text/csv": {}}, "description": "Une ligne par région et demi-heure, trous compris"}})
def one_day_csv(request: Request, day: DayText, regions: RegionsText = None) -> Response:
    codes, wanted = parse_regions(regions), parse_day(day)
    found, buffer = asked_day(wanted, codes), io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow(["code_insee_region", "region", "instant_utc", "heure_paris", "etat", "nature",
                     *(f"{field}_mw" for field in FIELDS), "mesures_suspectes", "regles", "journee_examinee"])
    for region in found["regions"]:
        for i, instant in enumerate(found["instants"]):
            flags = [flag for flag in region["flags"] if flag["utc"] == instant["utc"]]
            writer.writerow([
                region["code"], REGIONS[region["code"]], instant["utc"], instant["local"],
                "non publiée" if all(values[i] is None for values in region["mw"].values()) else "publiée", region["nature"],
                *(region["mw"][field][i] for field in FIELDS),
                "|".join(dict.fromkeys(field for flag in flags for field in flag["fields"])),
                "|".join(flag["reason"] for flag in flags), "" if region["nature"] is None else "oui" if region["reviewed"] else "non"])
    name = re.sub(r"[^0-9-]", "", day)
    return respond(request, buffer.getvalue().encode("utf-8-sig"), "text/csv; charset=utf-8",
                   **{"Content-Disposition": f'attachment; filename="jour-electrique-{name}.csv"'})


@router.get("/years/{year}", response_model=Year, responses=LIMITS)
def one_year(request: Request, year: Annotated[int, PathParameter(ge=1900, le=2100)]) -> Response:
    folder, data = loaded()
    with yearly:  # un seul calcul à la fois ; le résultat est gardé
        found = year_summary(folder, year)
    if not found:
        first, last = int(data["start"][:4]), int(data["end"][:4])
        raise out_of_range("Pas de données pour cette année", str(min(max(year, first), last)))
    late = Counter(region for day, region in unreviewed(folder) if day.startswith(f"{year}-"))
    return respond(request, as_json({"snapshot": identity(folder, data), "unreviewed_region_days": late.total()} | found | {
        "regions": [{**row, "unreviewed_days": late[row["code"]]} for row in found["regions"]]}), "application/json")
