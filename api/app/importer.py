"""Import d'éCO2mix régional et du parc annuel dans un instantané neuf.

  python -m app.importer                    import
  python -m app.importer --accept SOURCE    import qui prend « measures » ou « capacity » même si elle a beaucoup perdu
  python -m app.importer --restore [nom]    remet en service l'autre instantané gardé, après contrôle
  python -m app.importer --reviewed VERSION écrit sur la sortie reviewed.json, la portée de suspectes.csv.
                                            VERSION : celle des données examinées, « traite_le » dans l'analyse

Une erreur laisse en service l'instantané précédent. Si le producteur n'a rien republié, les mesures de
l'instantané en service sont reprises sans nouveau téléchargement. Seule exception : un parc annuel en
panne, qui ne sert qu'au taux de charge, est remplacé par celui en service ; les mesures avancent.
"""
import csv
import fcntl
import gzip
import hashlib
import io
import json
import math
import os
import resource
import shutil
import sqlite3
import sys
import time
import urllib.parse
import urllib.request
import zlib
from array import array
from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from functools import lru_cache
from http.client import HTTPException
from operator import itemgetter
from pathlib import Path
from urllib.error import HTTPError

from .day import FIELDS, HERE, PARIS, REGIONS, SOURCES, digest, grid, midnight

SOURCE = "https://odre.opendatasoft.com/api/explore/v2.1/catalog/datasets"
MEASURES, CAPACITY = "eco2mix-regional-cons-def", "parc-region-annuel-production-filiere"
COLUMNS = ["code_insee_region", "nature", "date", "heure", "date_heure", *FIELDS]
PARC = {field: f"parc_{name}_mw" for field, name in zip(
    SOURCES, ("nucleaire", "thermique_fossile", "hydraulique", "eolien", "solaire", "bioenergies"), strict=True)}
PARC_COLUMNS = ["annee", "code_insee_region", *PARC.values()]
NATURES = {"Données définitives": "definitive", "Données consolidées": "consolidated"}
FORMAT = 2  # à augmenter si le contenu de data.db change : l'import suivant retélécharge tout
# Environ trois fois la taille observée le 31 décembre 2026 : 65 Mo reçus, 293 Mo décompressés.
MAX_RECEIVED, MAX_TEXT, MAX_SMALL = 200_000_000, 900_000_000, 5_000_000
MAX_SECONDS = 1500  # un export complet a pris 5 minutes ; run-jobs arrête tout après 30
CAPACITY_SECONDS = 120  # le parc fait quelques Ko : il ne doit pas prendre le temps des mesures, même avec ses nouveaux essais
RETRY_AFTER = (5, 15)
# Sans rien en service à comparer. Ensuite, c'est la perte face à l'instantané en service qui compte.
MIN_ROWS, MIN_CAPACITIES = 2_800_000, 100
MAX_ROW_LOSS_PERCENT = 1
# Parc, filière par filière. Le parc d'avant les mesures ne sert à rien ici : il peut disparaître.
FIRST_YEAR = 2013
# Quelques valeurs corrigées passent ; une année ou une région entière fait au moins 1 valeur sur 13, soit 7,7 %.
MAX_CAPACITY_LOSS_PERCENT = 5
# Total des régions d'une année, face à la même année en service ou, pour une année nouvelle, à la dernière connue. De 2013 à 2025,
# d'une année à l'autre, il va de 0,87 (thermique, 2016 à 2017) à 1,26 fois (solaire).
CAPACITY_RATIO = (0.5, 2)
SOURCES_TO_ACCEPT = ("measures", "capacity")
MISSING = -(2**31)


class Refused(ValueError):
    """Source bien formée, mais qui a trop perdu : --accept la prend quand même, le temps d'un import."""

    def __init__(self, source: str, text: str):
        super().__init__(f"{text}. Si RTE a vraiment changé : --accept {source}")


# ------------------------------------------------------------------ téléchargement
class Bounded(io.RawIOBase):
    """Flux dont la taille et la durée sont bornées."""

    def __init__(self, stream, size: int, deadline: float):
        self.stream, self.left, self.deadline = stream, size, deadline

    def readable(self) -> bool:
        return True

    def readinto(self, buffer) -> int:
        chunk = self.stream.read1(min(len(buffer), 65536))  # read attendrait un bloc plein, sans regarder l'heure
        if not chunk and getattr(self.stream, "length", None):  # octets annoncés et jamais reçus
            raise OSError("téléchargement incomplet")
        self.left -= len(chunk)
        if self.left < 0 or time.monotonic() > self.deadline:
            raise ValueError("téléchargement trop gros ou trop long")
        buffer[:len(chunk)] = chunk
        return len(chunk)


@contextmanager
def download(path: str, received: int = MAX_SMALL, text: int = MAX_SMALL, seconds: int | None = None, **query: str) -> Iterator[io.TextIOWrapper]:
    """Texte lu au fil de l'eau, sans fichier intermédiaire. Un flux coupé lève une erreur."""
    url = f"{os.environ.get('SOURCE_URL') or SOURCE}/{path}" + (f"?{urllib.parse.urlencode(query)}" if query else "")
    request = urllib.request.Request(url, headers={"User-Agent": "open-data-import/1.0", "Accept-Encoding": "gzip"})
    seconds = MAX_SECONDS if seconds is None else seconds
    deadline = time.monotonic() + seconds
    with urllib.request.urlopen(request, timeout=max(1, min(300, seconds))) as response:
        if response.url.split("/")[:3] != url.split("/")[:3]:
            raise ValueError("redirection vers un autre site")
        stream = io.BufferedReader(Bounded(response, received, deadline), 65536)
        if stream.peek(1)[:1] == b"\x1f":  # gzip ; aucun texte ne commence ainsi
            stream = io.BufferedReader(Bounded(gzip.GzipFile(fileobj=stream), text, deadline), 65536)
        yield io.TextIOWrapper(stream, encoding="utf-8-sig", newline="")


def state(dataset: str) -> tuple[str, int]:
    """Version et nombre de lignes annoncés. « modified » n'est pas fiable : voir docs/donnees.md."""
    with download(dataset) as answer:
        found = json.load(answer)["metas"]["default"]
    return found["data_processed"], found["records_count"]


def table(lines: io.TextIOBase, columns: list[str]) -> Iterator[tuple[str, ...]]:
    """Lignes du CSV, réduites aux colonnes demandées et dans cet ordre."""
    header = lines.readline()
    rows = csv.reader(lines, delimiter=";" if ";" in header else ",", strict=True)
    names = next(csv.reader([header], delimiter=";" if ";" in header else ","), [])
    if missing := set(columns) - set(names):
        raise ValueError(f"colonnes absentes : {', '.join(sorted(missing))}")
    return map(itemgetter(*map(names.index, columns)), rows)


# ------------------------------------------------------------------ lecture
@lru_cache(50_000)
def place(day: str, hour: str, instant: str) -> int | None:
    """Position dans la journée réelle, ou None pour une heure qui n'existe pas au printemps."""
    utc = datetime.fromisoformat(instant)
    if utc.tzinfo is None:
        raise ValueError("date_heure sans fuseau")
    if f"{utc.astimezone(PARIS):%Y-%m-%d %H:%M}" != f"{day} {hour}":
        shown = datetime.fromisoformat(f"{day} {hour}").replace(tzinfo=PARIS)
        if shown.astimezone(UTC).astimezone(PARIS).replace(tzinfo=None) == shown.replace(tzinfo=None):
            raise ValueError(f"heure affichée et instant contradictoires : {day} {hour}, {instant}")
        return None
    position, rest = divmod(utc - midnight(date.fromisoformat(day)), timedelta(minutes=30))
    if rest:
        raise ValueError(f"instant hors de la grille : {instant}")
    return position


def number(text: str) -> int:
    """Une absence reste une absence. Le producteur écrit aussi « ND » et « - » pour l'éolien."""
    return MISSING if text in ("", "ND", "-") else int(text)


class Measures:
    """Toutes les mesures, en entiers de 32 bits : environ 110 Mo pour 14 ans."""

    def __init__(self):
        self.values, self.natures = {}, {}
        self.read = self.kept = self.phantoms = self.ignored = 0

    def load(self, rows: Iterator[tuple[str, ...]]) -> None:
        width = len(FIELDS) + 1  # une case de plus : la ligne a-t-elle été publiée ?
        for region, label, day, hour, instant, *published in rows:
            self.read += 1
            if region not in REGIONS:
                self.ignored += 1
                continue
            position = place(day, hour, instant)
            if position is None:
                self.phantoms += 1
                continue
            cells = self.values.get((day, region))
            if cells is None:
                cells = self.values[day, region] = array("i", [MISSING]) * (50 * width)
            base = position * width
            if cells[base] != MISSING:
                raise ValueError(f"demi-heure en double : {region} {instant}")
            cells[base:base + width] = array("i", [1, *map(number, published)])
            # Une journée est provisoire dès qu'une de ses lignes l'est.
            nature = NATURES[label]
            if self.natures.get((day, region)) != "consolidated":
                self.natures[day, region] = nature
            self.kept += 1

    def front(self) -> str:
        """Dernier jour publié par toutes les régions."""
        last = {}
        for day, region in self.values:
            last[region] = max(day, last.get(region, day))
        return min(last.values())

    def body(self, day: str) -> dict:
        size, width = len(grid(date.fromisoformat(day))), len(FIELDS) + 1
        regions = [region for region in REGIONS if (day, region) in self.values]
        cells = {region: self.values[day, region] for region in regions}
        return {
            "nature": {region: self.natures[day, region] for region in regions},
            "gaps": [i for i in range(size) if all(cells[region][i * width] == MISSING for region in regions)],
            "mw": {region: {field: [None if (v := cells[region][i * width + f]) == MISSING else v for i in range(size)]
                            for f, field in enumerate(FIELDS, 1)} for region in regions}}


def check(measures: Measures, announced: int, previous: dict, accepted: bool) -> None:
    """Un export tronqué, vidé ou en recul ne remplace pas l'instantané en service. --accept ne lève pas la troncature."""
    if measures.read != announced:
        raise ValueError(f"{measures.read} lignes lues, {announced} annoncées")
    days = sorted({day for day, _ in measures.values})
    front = measures.front()
    count = (date.fromisoformat(front) - date.fromisoformat(days[0])).days + 1
    absent = sum((day, region) not in measures.values for day in days if day <= front for region in REGIONS)
    least = (100 - MAX_ROW_LOSS_PERCENT) * previous["rows"] / 100 if previous else MIN_ROWS
    problems = {
        f"{measures.kept} lignes utiles, au moins {least:.0f} attendues": measures.kept < least,
        f"{absent} journées de région absentes": absent > 0 or count != sum(day <= front for day in days),
        f"période en recul, au {front}": front < previous.get("end", ""),
    }
    width = len(FIELDS) + 1
    empty = sum(cells[i] != MISSING == cells[i + 1] for cells in measures.values.values() for i in range(0, 50 * width, width))
    problems["trop de consommations vides"] = empty > measures.kept / 100
    found = [text for text, wrong in problems.items() if wrong]
    if found and not accepted:
        raise Refused("measures", " ; ".join(found))


# ------------------------------------------------------------------ instantané
def power(text: str) -> float:
    """Puissance en MW. float() lit aussi « nan » et « inf », qu'un JSON ne sait pas écrire."""
    found = float(text)
    if not 0 <= found < math.inf:
        raise ValueError(f"puissance impossible : {text}")
    return found


def capacities(lines: io.TextIOBase) -> list[tuple]:
    """Parc au 31 décembre. Un parc vide reste vide : la filière n'aura pas de taux de charge."""
    return [(int(year[:4]), region, json.dumps({field: power(mw) for field, mw in zip(PARC, values, strict=True) if mw}))
            for year, region, *values in table(lines, PARC_COLUMNS) if region in REGIONS]


def download_capacities() -> list[tuple]:
    """Trois essais si la panne semble passagère : la tâche suivante n'est qu'une semaine plus tard."""
    deadline = time.monotonic() + CAPACITY_SECONDS
    for wait in (*RETRY_AFTER, None):
        try:
            with download(f"{CAPACITY}/exports/csv", seconds=deadline - time.monotonic(), select=",".join(PARC_COLUMNS)) as lines:
                return capacities(lines)
        except (OSError, EOFError, HTTPException, zlib.error) as error:
            refused = isinstance(error, HTTPError) and error.code < 500 and error.code != 429
            if refused or wait is None or time.monotonic() + wait > deadline:
                raise
            time.sleep(wait)


def compare_capacities(installed: list[tuple], kept: list[tuple]) -> None:
    """Un parc bien formé peut être vidé ou changer d'unité. Seules comptent les années qui ont des mesures."""
    new, old = ({(year, region): json.loads(text) for year, region, text in rows if year >= FIRST_YEAR} for rows in (installed, kept))
    years = sorted({year for year, _ in old})
    if gone := [year for year in years if any(key[0] == year and key not in new for key in old)]:
        raise Refused("capacity", f"années absentes ou incomplètes : {', '.join(map(str, gone))}")
    for field in PARC:
        filled = [key for key, mw in old.items() if mw.get(field, 0) > 0]
        lost = [key for key in filled if not new[key].get(field, 0) > 0]
        if 100 * len(lost) > MAX_CAPACITY_LOSS_PERCENT * len(filled):
            raise Refused("capacity", f"{field} : {len(lost)} puissances vidées sur les {len(filled)} en service")
        for year in sorted({year for year, _ in new}):
            # Une année nouvelle se compare à la dernière connue, du même fichier : toute la série peut avoir été révisée.
            rows, reference = (old, year) if year in years else (new, years[-1])
            before, after = (sum(mw.get(field, 0) for key, mw in parc.items() if key[0] == wanted) for parc, wanted in ((rows, reference), (new, year)))
            if before and not CAPACITY_RATIO[0] <= after / before <= CAPACITY_RATIO[1]:
                raise Refused("capacity", f"{field} : {year} vaut {after / before:.3g} fois {reference}{' en service' if rows is old else ''}, "
                              "unité changée ou valeurs vides")


def read_capacities(previous: Path, known: dict, now: datetime, accepted: bool) -> tuple[list[tuple], str]:
    """Parc du producteur ou, s'il est en panne, celui en service, et la date de sa dernière lecture réussie.
    Il est redemandé en entier à chaque import : rien d'une mauvaise réponse n'est gardé."""
    kept = []
    if known and not known["sample"]:
        base = sqlite3.connect(f"file:{previous / 'data.db'}?mode=ro", uri=True)
        kept = base.execute("SELECT year, region, mw FROM capacities ORDER BY year, region").fetchall()
        base.close()
    try:
        installed = download_capacities()
        regions = Counter(year for year, *_ in installed)
        installed = [row for row in installed if regions[row[0]] >= len(REGIONS)]
        least = 1 if kept else MIN_CAPACITIES
        if len(installed) < least or len({row[:2] for row in installed}) != len(installed):
            raise ValueError(f"parc annuel incomplet ou en double : {len(installed)} lignes, au moins {least} attendues")
        if kept and not accepted:
            compare_capacities(installed, kept)
        for year in (year for year, count in regions.items() if count < len(REGIONS)):
            print(f"parc {year} publié pour {regions[year]} régions sur {len(REGIONS)} : il attend les autres", file=sys.stderr)
        return installed, now.astimezone(UTC).isoformat(timespec="seconds")
    except Exception as error:
        if not kept:
            raise
        # Un instantané plus ancien n'a pas ce champ. Son import avait lu le parc : sa date en tient lieu.
        read_at = known.get("capacity_checked_at", known["checked_at"])
        print(f"parc annuel du producteur inutilisable ({type(error).__name__} : {' '.join(str(error).split())[:250]}) : parc lu le "
              f"{read_at} gardé, jusqu'à {kept[-1][0]}, nouvel essai au prochain passage", file=sys.stderr)
        return kept, read_at


def store(file: Path, measures: Measures) -> dict:
    """Une ligne par jour, prête à servir. Les mesures sont celles du producteur, suspectes comprises."""
    front = measures.front()
    days = sorted({day for day, _ in measures.values if day <= front})
    base = sqlite3.connect(file)
    productive = {region: set() for region in REGIONS}
    base.execute("PRAGMA journal_mode = OFF")
    base.execute("CREATE TABLE days (date TEXT PRIMARY KEY, body BLOB NOT NULL) WITHOUT ROWID")
    base.execute("CREATE TABLE digests (date TEXT, region TEXT, digest TEXT NOT NULL, PRIMARY KEY (date, region)) WITHOUT ROWID")
    with base:
        for day in days:
            body = measures.body(day)
            base.execute("INSERT INTO days VALUES (?, ?)", (day, zlib.compress(json.dumps(body, separators=(",", ":")).encode())))
            base.executemany("INSERT INTO digests VALUES (?, ?, ?)",
                             [(day, region, digest(values)) for region, values in body["mw"].items()])
            for region, values in body["mw"].items():
                productive[region].update(field for field, series in values.items() if any(series))
    base.close()
    return {"rows": measures.kept, "phantom_rows": measures.phantoms, "ignored_rows": measures.ignored,
            "days": len(days), "start": days[0], "end": days[-1],
            # Filières où une région n'a jamais publié que vide ou 0 : pas de centrale nucléaire, pas de pompage.
            "always_empty": {region: [field for field in (*SOURCES, "pompage") if field not in found]
                             for region, found in productive.items()}}


def reusable(previous: Path) -> dict:
    """Description de l'instantané en service, si son fichier est entier et au format courant."""
    try:
        meta = json.loads((previous / "meta.json").read_text())
        intact = meta["format"] == FORMAT and fingerprint(previous / "data.db") == meta["sha256"]
    except (FileNotFoundError, KeyError, ValueError):
        return {}
    return meta if intact else {}


def fingerprint(file: Path) -> str:
    with open(file, "rb") as content:
        return hashlib.file_digest(content, "sha256").hexdigest()


def content(base: sqlite3.Connection) -> str:
    """Empreinte des données servies : la même après un import qui n'a rien changé. Les liens copiés la portent."""
    total = hashlib.sha256()
    for day, body in base.execute("SELECT date, body FROM days ORDER BY date"):
        total.update(day.encode() + zlib.decompress(body))
    for row in base.execute("SELECT year, region, mw FROM capacities ORDER BY year, region"):
        total.update(json.dumps(row).encode())
    return total.hexdigest()[:16]


def write(folder: Path, previous: Path, now: datetime, accepted: str | None = None) -> dict:
    sample, file, known = os.environ.get("SOURCE_URL") == "sample", folder / "data.db", reusable(previous)
    if sample:
        measures, version = Measures(), "sample"
        with open(HERE / "sample/eco2mix.csv", newline="") as lines, open(HERE / "sample/parc.csv", newline="") as parc:
            measures.load(table(lines, COLUMNS))
            found, installed = store(file, measures), capacities(parc)
        capacity_checked_at = now.astimezone(UTC).isoformat(timespec="seconds")
    else:
        version, announced = state(MEASURES)
        installed, capacity_checked_at = read_capacities(previous, known, now, accepted == "capacity")
        if known and known["processed_at"] == version:
            shutil.copyfile(previous / "data.db", file)
            found = {key: known[key] for key in ("rows", "phantom_rows", "ignored_rows", "days", "start", "end", "always_empty")}
        else:
            measures = Measures()
            with download(f"{MEASURES}/exports/csv", MAX_RECEIVED, MAX_TEXT, select=",".join(COLUMNS)) as lines:
                measures.load(table(lines, COLUMNS))
            check(measures, announced, {} if known.get("sample") else known, accepted == "measures")
            if state(MEASURES)[0] != version:
                raise ValueError("le producteur a republié pendant le téléchargement")
            found = store(file, measures)
    base = sqlite3.connect(file)
    with base:
        base.execute("DROP TABLE IF EXISTS capacities")
        base.execute("CREATE TABLE capacities (year INTEGER, region TEXT, mw TEXT, PRIMARY KEY (year, region)) WITHOUT ROWID")
        base.executemany("INSERT INTO capacities VALUES (?, ?, ?)", installed)
    identity = content(base)
    base.close()
    reused = not sample and known.get("processed_at") == version
    meta = {"format": FORMAT, "checked_at": now.astimezone(UTC).isoformat(timespec="seconds"), "processed_at": version,
            "downloaded_at": known["downloaded_at"] if reused else now.astimezone(UTC).isoformat(timespec="seconds"),
            "sample": sample, "reused": reused, "last_capacity_year": max(row[0] for row in installed),
            "capacity_checked_at": capacity_checked_at,
            **found, "content": identity, "sha256": fingerprint(file)}
    (folder / "meta.json").write_text(json.dumps(meta))
    return meta


# ------------------------------------------------------------------ publication
@contextmanager
def exclusive(data: Path) -> Iterator[None]:
    """Un seul import ou retour en arrière à la fois ; le suivant s'arrête aussitôt. Le fichier est dans le volume, donc commun à tous
    les conteneurs ; le verrou appartient au programme, et disparaît avec lui même s'il est tué."""
    with open(data / ".lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Un autre import ou retour en arrière est déjà en cours : rien n'a changé. À relancer quand il sera fini.") from None
        yield


def publish(data: Path, now: datetime, accepted: str | None = None) -> dict:
    """Commande lancée à la main : même bascule que run-jobs. Il prépare et publie ses dossiers .partial hors du verrou :
    ceux d'ici ont un autre nom, pour qu'aucun n'efface ceux de l'autre."""
    with exclusive(data):
        name = f"{datetime.now(UTC):%Y%m%dT%H%M%S%f}Z"
        for left in data.glob("*.local"):
            shutil.rmtree(left)
        partial = data / f"{name}.local"
        partial.mkdir()
        try:
            meta = write(partial, (data / "current").resolve(), now, accepted)
        except BaseException:
            shutil.rmtree(partial)
            raise
        os.sync()
        partial.rename(data / name)
        activate(data, name)
        for old in sorted(data.glob("[0-9]*Z"))[:-2]:
            shutil.rmtree(old)
    return meta


def activate(data: Path, name: str) -> None:
    """Remplace le lien current d'un seul coup."""
    following = data / ".next.local"  # run-jobs a le sien, .next
    following.unlink(missing_ok=True)
    following.symlink_to(name)
    following.replace(data / "current")


def restore(data: Path, name: str | None = None) -> str:
    """Remet en service un instantané gardé, si sa base correspond à son empreinte."""
    with exclusive(data):
        others = [folder.name for folder in sorted(data.glob("[0-9]*Z")) if folder != (data / "current").resolve()]
        name = name or (others[-1] if others else "")
        if name not in others:
            raise SystemExit(f"Aucun autre instantané de ce nom. Disponibles : {', '.join(others) or 'aucun'}")
        if not reusable(data / name):
            raise SystemExit(f"{name} : base altérée ou d'un autre format, rien n'a changé")
        activate(data, name)
    return name


def reviewed(folder: Path, version: str) -> dict:
    """Empreintes des journées examinées. Refuse un instantané d'une autre version que celle de l'analyse."""
    base, regions = sqlite3.connect(f"file:{folder / 'data.db'}?mode=ro", uri=True), {}
    for region, value in base.execute("SELECT region, digest FROM digests ORDER BY region, date"):
        regions[region] = regions.get(region, "") + value
    base.close()
    meta = json.loads((folder / "meta.json").read_text())
    if meta["processed_at"] != version:
        raise SystemExit(f"L'instantané en service est la version {meta['processed_at']}, pas {version}")
    return {"suspects_sha256": fingerprint(HERE / "suspectes.csv"),
            "masked_sums_sha256": fingerprint(HERE / "sommes_masquees.csv"), "processed_at": meta["processed_at"],
            "start": meta["start"], "end": meta["end"], "regions": regions}


def main() -> None:
    started, now = time.monotonic(), datetime.now(UTC)
    data = Path(os.environ.get("DATA_DIR", "/data"))
    if sys.argv[1:2] == ["--restore"]:
        print(f"{restore(data, *sys.argv[2:3])} : en service")
        return
    if sys.argv[1:2] == ["--reviewed"] and len(sys.argv) == 3:
        print(json.dumps(reviewed(data / "current", sys.argv[2]), indent=1))
        return
    accepted = None
    if sys.argv[1:2] == ["--accept"]:
        if len(sys.argv) != 3 or sys.argv[2] not in SOURCES_TO_ACCEPT:
            raise SystemExit(f"Une seule source à la fois : --accept {' ou --accept '.join(SOURCES_TO_ACCEPT)}")
        accepted = sys.argv[2]
    elif sys.argv[1:]:
        raise SystemExit(f"Commande inconnue : {' '.join(sys.argv[1:])}. Sans option, l'import ; sinon --accept SOURCE, --restore [nom] ou --reviewed FICHIER.")
    target = os.environ.get("SNAPSHOT")
    if target:  # run-jobs fournit le dossier et bascule lui-même
        with exclusive(data):
            meta = write(Path(target), (data / "current").resolve(), now, accepted)
    else:
        meta = publish(data, now, accepted)
    print(json.dumps({key: meta[key] for key in ("rows", "phantom_rows", "ignored_rows", "days", "start", "end",
                                                 "processed_at", "reused", "capacity_checked_at")}
                     | {"seconds": round(time.monotonic() - started, 1),
                        "peak_mb": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024}))


if __name__ == "__main__":
    main()
