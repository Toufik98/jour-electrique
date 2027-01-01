"""Extrait de référence et complément importés une fois, et faux producteur pour les imports."""
import gzip
import json
import shutil
import threading
import time
from contextlib import suppress
from datetime import UTC, date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import features, importer
from app.day import FIELDS, REGIONS, grid, label
from app.main import app

HERE = Path(__file__).parent
NOW = datetime(2026, 12, 31, 12, tzinfo=UTC)


@pytest.fixture(scope="session")
def imported(tmp_path_factory):
    """Extrait de référence, plus des journées complètes ou suspectes qu'il ne contient pas."""
    root = tmp_path_factory.mktemp("extrait")
    data, source = root / "data", root / "source"
    data.mkdir()
    shutil.copytree(importer.HERE / "sample", source / "sample")
    with open(source / "sample/eco2mix.csv", "a") as sample:
        sample.write((HERE / "complement/eco2mix.csv").read_text().split("\n", 1)[1])
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(importer, "HERE", source)
        patch.setenv("SOURCE_URL", "sample")
        importer.publish(data, NOW)
    return data


@pytest.fixture
def client(imported, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(imported))
    monkeypatch.setattr(features, "now", lambda: NOW)
    return TestClient(app)


@pytest.fixture
def one_day(client):
    def get(day: str, *codes: str) -> dict:
        answer = client.get(f"/api/v1/days/{day}", params={"regions": ",".join(codes)} if codes else {})
        assert answer.status_code == 200, answer.text
        return answer.json()
    return get


def export(first: str = "2025-03-29", last: str = "2025-03-31", regions=tuple(REGIONS)) -> list[str]:
    """Export du producteur en miniature : 48 lignes par jour, heures fantômes et trou d'automne compris."""
    lines, day = [";".join(importer.COLUMNS)], date.fromisoformat(first)
    while day <= date.fromisoformat(last):
        real = {label(instant)["local"]: instant for instant in grid(day)}  # à l'automne, le second passage
        for half in range(48):
            hour = f"{half // 2:02}:{half % 2 * 30:02}"
            instant = real.get(hour) or real[f"03:{hour[3:]}"]
            for region in regions:
                values = [int(region) * 10 + half + i for i in range(len(FIELDS))]
                lines.append(f"{region};Données définitives;{day};{hour};{instant:%Y-%m-%dT%H:%M:%S}+00:00;" + ";".join(map(str, values)))
        day += timedelta(days=1)
    return lines


PARC = "\n".join([";".join(importer.PARC_COLUMNS)] + [
    f"{year};{region};;100;20.5;30;40;50" for year in range(2013, 2026) for region in REGIONS])
PARC_2026 = "".join(f"\n2026;{region};;100;20.5;30;40;50" for region in REGIONS)


class Producer:
    def __init__(self):
        self.lines, self.parc, self.version, self.announced = export(), PARC, "v1", None
        self.failure, self.cut, self.compress, self.paths, producer = None, 0, True, [], self
        # Un code d'erreur, « coupé » sans réponse, « tronqué », « dernier chiffre » perdu ou « lent » au compte-gouttes.
        # Une liste vaut pour autant d'appels, puis tout va bien.
        self.parc_trouble = None

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                producer.paths.append(self.path.split("?")[0])
                trouble = producer.parc_trouble if importer.CAPACITY in self.path else None
                if isinstance(trouble, list):
                    trouble = trouble.pop(0) if trouble else None
                if trouble == "coupé":
                    return
                if trouble == "lent":
                    return self.trickle()
                if isinstance(trouble, int):
                    return self.send_error(trouble)
                self.send_response(producer.failure or 200)
                body = producer.body(self.path)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if trouble == "tronqué":
                    self.wfile.write(body[:-20])
                elif trouble == "dernier chiffre":
                    self.wfile.write(body[:-1])
                elif not producer.failure:
                    self.wfile.write(body[:len(body) - producer.cut] if "eco2mix" in self.path and "exports" in self.path else body)

            def trickle(self):
                self.send_response(200)
                self.end_headers()
                with suppress(OSError):
                    for _ in range(100):
                        self.wfile.write(b"x")
                        time.sleep(0.05)

            def log_message(self, *_):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True).start()

    def body(self, path: str) -> bytes:
        if "/exports/" not in path:
            count = len(self.lines) - 1 if self.announced is None else self.announced
            return json.dumps({"metas": {"default": {"data_processed": self.version, "records_count": count}}}).encode()
        text = "\ufeff" + (self.parc if importer.CAPACITY in path else "\r\n".join(self.lines) + "\r\n")
        return gzip.compress(text.encode()) if self.compress else text.encode()

    def exports(self) -> int:
        return sum(path == f"/{importer.MEASURES}/exports/csv" for path in self.paths)


@pytest.fixture
def producer(monkeypatch, tmp_path):
    producer = Producer()
    monkeypatch.setenv("SOURCE_URL", f"http://127.0.0.1:{producer.server.server_port}")
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setattr(importer, "MIN_ROWS", 1000)
    monkeypatch.setattr(importer, "RETRY_AFTER", (0, 0), raising=False)
    yield producer
    producer.server.shutdown()
    producer.server.server_close()
