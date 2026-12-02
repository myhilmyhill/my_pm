#!/usr/bin/env python3
"""
Petit MIRRY Collection — Self-hosted Web & Persistent Ranking Server
Uses Python standard library only (ThreadingHTTPServer + SQLite WAL).

Usage:
  python server.py                          # listens on 0.0.0.0:8765, DB at data/rankings.db
  python server.py --host 127.0.0.1 --port 8080 --db ./data/rankings.db
  python server.py --admin-token SECRET     # require X-Admin-Token header for /api/rankings/reset
"""

from __future__ import annotations

import argparse
import datetime
import json
import mimetypes
import os
import pathlib
import re
import sqlite3
import threading
import urllib.parse
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT_DIR = pathlib.Path(__file__).resolve().parent
WEB_DIR = ROOT_DIR / "public"
DEFAULT_DB = ROOT_DIR / "data" / "rankings.db"

BOARD_MAX_LEN = {
    "pm2": 40,
    "pm3_mod1": 50,
    "pm3_mod2": 50,
    "pmt4_total": 100,
}
for _i in range(10):
    BOARD_MAX_LEN[f"pmt4_stg_{_i}"] = 10

VALID_TOTAL_BOARDS = {"pm2", "pm3_mod1", "pm3_mod2", "pmt4_total"}
MAX_BODY_BYTES = 65536


def utc_now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sanitize_name(raw: object) -> str:
    s = str(raw if raw is not None else "")
    s = re.sub(r"[\x00-\x1f\x7f/]", "", s).strip()
    if len(s) > 16:
        s = s[:16]
    return s or "PLAYER"


def clamp_int(raw: object, lo: int, hi: int, default: int = 0) -> int:
    try:
        v = int(raw)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, v))


def parse_legacy_dat(path: pathlib.Path, expected: int) -> list[dict] | None:
    if not path.is_file():
        return None
    try:
        lines = path.read_text(encoding="cp932", errors="replace").splitlines()
    except OSError:
        return None
    rows = []
    for line in lines[:expected]:
        parts = line.split("/")
        if len(parts) < 3:
            continue
        rows.append({
            "name": sanitize_name(parts[0]),
            "score": clamp_int(parts[1], 0, 99_999_999, 0),
            "stage": clamp_int(parts[2], 0, 99, 0),
            "ver": clamp_int(parts[3] if len(parts) > 3 else 1, 1, 99, 1),
        })
    return rows if len(rows) == expected else None


def default_board_rows(board: str) -> list[dict]:
    if board == "pmt4_total":
        legacy = parse_legacy_dat(ROOT_DIR / "pmt4" / "rank1.dat", 100)
        if legacy:
            return legacy
        rows = [{"name": "La Tache", "score": 20000, "stage": 6, "ver": 1}]
        for i in range(1, 100):
            rows.append({"name": "NO ENTRY", "score": 20000 - i * 100, "stage": 6, "ver": 1})
        return rows

    if board.startswith("pmt4_stg_"):
        stg_idx = int(board.split("_")[-1])
        legacy = parse_legacy_dat(ROOT_DIR / "pmt4" / "rank2.dat", 100)
        if legacy:
            return legacy[stg_idx * 10 : (stg_idx + 1) * 10]
        return [
            {"name": "La Tache", "score": 3000 - i * 100, "stage": stg_idx, "ver": 1}
            for i in range(10)
        ]

    if board in ("pm3_mod1", "pm3_mod2"):
        rows = [
            {"name": "LA TACHE", "score": 30000, "stage": 8, "ver": 1},
            {"name": "MAGIN", "score": 25000, "stage": 8, "ver": 1},
        ]
        for i in range(2, 50):
            rows.append({"name": "NO ENTRY", "score": max(1000, 20000 - i * 400), "stage": 1, "ver": 1})
        return rows

    if board == "pm2":
        return [
            {"name": "Unknown", "score": 1000 + (39 - i) * 100, "stage": 2, "ver": 1}
            for i in range(40)
        ]

    raise ValueError(f"Unknown board: {board}")


class RankingDB:
    def __init__(self, db_path: pathlib.Path):
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        return conn

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS rankings (
                    board TEXT NOT NULL,
                    rank_pos INTEGER NOT NULL,
                    name TEXT NOT NULL,
                    score INTEGER NOT NULL,
                    stage INTEGER NOT NULL,
                    ver INTEGER NOT NULL DEFAULT 1,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (board, rank_pos)
                )
                """
            )
            now = utc_now()
            for board in BOARD_MAX_LEN:
                cnt = conn.execute(
                    "SELECT COUNT(*) FROM rankings WHERE board = ?", (board,)
                ).fetchone()[0]
                if cnt == 0:
                    self._write_board_rows(conn, board, default_board_rows(board), now)

    def _read_board_rows(self, conn: sqlite3.Connection, board: str) -> list[dict]:
        cur = conn.execute(
            "SELECT name, score, stage, ver, updated_at FROM rankings WHERE board = ? ORDER BY rank_pos ASC",
            (board,),
        )
        return [dict(r) for r in cur.fetchall()]

    def _write_board_rows(
        self, conn: sqlite3.Connection, board: str, rows: list[dict], now: str
    ) -> None:
        conn.execute("DELETE FROM rankings WHERE board = ?", (board,))
        conn.executemany(
            """
            INSERT INTO rankings (board, rank_pos, name, score, stage, ver, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    board,
                    idx,
                    r["name"],
                    int(r["score"]),
                    int(r["stage"]),
                    int(r.get("ver", 1)),
                    r.get("updated_at", now),
                )
                for idx, r in enumerate(rows)
            ],
        )

    def get_board(self, board: str) -> list[dict]:
        if board not in BOARD_MAX_LEN:
            raise KeyError(board)
        with self._lock, self._connect() as conn:
            return self._read_board_rows(conn, board)

    def get_all(self) -> dict:
        with self._lock, self._connect() as conn:
            return {
                "pm2": self._read_board_rows(conn, "pm2"),
                "pm3_mod1": self._read_board_rows(conn, "pm3_mod1"),
                "pm3_mod2": self._read_board_rows(conn, "pm3_mod2"),
                "pmt4_total": self._read_board_rows(conn, "pmt4_total"),
                "pmt4_stg": [
                    self._read_board_rows(conn, f"pmt4_stg_{i}") for i in range(10)
                ],
            }

    def _apply_insert(
        self, rows: list[dict], max_len: int, name: str, score: int, stage: int, now: str
    ) -> tuple[int, list[dict], bool]:
        """Exact pt40.cgi / pt41.cgi ranking insertion rules.
        Returns (rank_code, updated_rows, changed) where rank_code is:
          0..max_len-1 : ranked position (0-based)
          -1           : same name already has >= score
          200          : outside ranking table
        """
        same_idx = -1
        same_score = 0
        for i in range(len(rows) - 1, -1, -1):
            if rows[i]["name"] == name:
                same_idx = i
                same_score = int(rows[i]["score"])

        new_rank = 200
        for i in range(len(rows) - 1, -1, -1):
            if score >= int(rows[i]["score"]):
                new_rank = i

        if new_rank == 200:
            return 200, rows, False

        entry = {"name": name, "score": score, "stage": stage, "ver": 1, "updated_at": now}
        if same_idx != -1:
            if same_score >= score:
                return -1, rows, False
            rows.pop(same_idx)
            rows.insert(new_rank, entry)
        else:
            rows.insert(new_rank, entry)
            if len(rows) > max_len:
                del rows[max_len:]

        return new_rank, rows, True

    def submit_total(self, board: str, raw_name: object, raw_score: object, raw_stage: object) -> tuple[int, list[dict]]:
        if board not in VALID_TOTAL_BOARDS:
            raise KeyError(board)
        name = sanitize_name(raw_name)
        score = clamp_int(raw_score, 0, 99_999_999, 0)
        stage = clamp_int(raw_stage, 0, 99, 0)
        max_len = BOARD_MAX_LEN[board]
        now = utc_now()

        with self._lock, self._connect() as conn:
            rows = self._read_board_rows(conn, board)
            rank, new_rows, changed = self._apply_insert(rows, max_len, name, score, stage, now)
            if changed:
                self._write_board_rows(conn, board, new_rows, now)
            return rank, new_rows

    def submit_pmt4_stages(self, raw_name: object, raw_scores: list[object]) -> list[list[dict]]:
        name = sanitize_name(raw_name)
        now = utc_now()
        result: list[list[dict]] = []
        with self._lock, self._connect() as conn:
            for s in range(10):
                board = f"pmt4_stg_{s}"
                sc = clamp_int(raw_scores[s] if s < len(raw_scores) else 0, 0, 99_999_999, 0)
                rows = self._read_board_rows(conn, board)
                _, new_rows, changed = self._apply_insert(rows, 10, name, sc, s, now)
                if changed:
                    self._write_board_rows(conn, board, new_rows, now)
                result.append(new_rows)
        return result

    def reset_all(self) -> dict:
        now = utc_now()
        with self._lock, self._connect() as conn:
            for board in BOARD_MAX_LEN:
                self._write_board_rows(conn, board, default_board_rows(board), now)
        return self.get_all()


class PetitMirryHandler(SimpleHTTPRequestHandler):
    db: RankingDB
    admin_token: str | None = None
    allow_reset: bool = True

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_DIR), **kwargs)

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid Content-Length"})
            return None
        if length < 0 or length > MAX_BODY_BYTES:
            self._send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"ok": False, "error": "Payload too large"})
            return None
        raw = self.rfile.read(length) if length else b"{}"
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid JSON"})
            return None
        if not isinstance(data, dict):
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Expected JSON object"})
            return None
        return data

    def do_GET(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path

        if path == "/api/health":
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "mode": "server",
                    "resetAllowed": self.allow_reset and not self.admin_token,
                },
            )
            return

        if path == "/api/rankings":
            self._send_json(HTTPStatus.OK, {"ok": True, "rankings": self.db.get_all()})
            return

        if path.startswith("/api/rankings/"):
            board = path[len("/api/rankings/"):].strip("/")
            if board == "pmt4_stg":
                data = [self.db.get_board(f"pmt4_stg_{i}") for i in range(10)]
                self._send_json(HTTPStatus.OK, {"ok": True, "board": board, "stages": data})
                return
            if board in BOARD_MAX_LEN:
                self._send_json(HTTPStatus.OK, {"ok": True, "board": board, "entries": self.db.get_board(board)})
                return
            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": f"Unknown board: {board}"})
            return

        # Serve static files from web/
        super().do_GET()

    def do_POST(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path

        if path == "/api/rankings/submit":
            body = self._read_json_body()
            if body is None:
                return
            board = str(body.get("board", ""))
            if board not in VALID_TOTAL_BOARDS:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": f"Invalid board: {board}"})
                return
            rank, entries = self.db.submit_total(
                board,
                body.get("name"),
                body.get("score"),
                body.get("stage"),
            )
            self._send_json(HTTPStatus.OK, {"ok": True, "board": board, "rank": rank, "entries": entries})
            return

        if path == "/api/rankings/submit-stages":
            body = self._read_json_body()
            if body is None:
                return
            scores = body.get("scores")
            if not isinstance(scores, list):
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "scores must be a list"})
                return
            stages = self.db.submit_pmt4_stages(body.get("name"), scores)
            self._send_json(HTTPStatus.OK, {"ok": True, "board": "pmt4_stg", "stages": stages})
            return

        if path == "/api/rankings/reset":
            if not self.allow_reset:
                self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Ranking reset is disabled on this server"})
                return
            if self.admin_token:
                provided = self.headers.get("X-Admin-Token", "")
                if provided != self.admin_token:
                    self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid admin token"})
                    return
            rankings = self.db.reset_all()
            self._send_json(HTTPStatus.OK, {"ok": True, "rankings": rankings})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found"})

    def end_headers(self) -> None:
        # Ensure ES modules and assets are never served stale during updates
        if self.path.endswith((".js", ".html", ".css")):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def main() -> None:
    mimetypes.add_type("application/javascript", ".js")
    mimetypes.add_type("application/java-archive", ".jar")
    mimetypes.add_type("audio/wav", ".wav")

    parser = argparse.ArgumentParser(description="Petit MIRRY Collection Web & Ranking Server")
    parser.add_argument("--host", default=os.environ.get("HOST", "0.0.0.0"), help="Bind host (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8765")), help="Bind port (default: 8765)")
    parser.add_argument("--db", default=os.environ.get("DB_PATH", str(DEFAULT_DB)), help="SQLite DB file path")
    parser.add_argument("--admin-token", default=os.environ.get("ADMIN_TOKEN", ""), help="Optional token required for reset API")
    parser.add_argument("--disable-reset", action="store_true", help="Disable /api/rankings/reset endpoint completely")
    args = parser.parse_args()

    db = RankingDB(pathlib.Path(args.db))

    class ConfiguredHandler(PetitMirryHandler):
        pass

    ConfiguredHandler.db = db
    ConfiguredHandler.admin_token = args.admin_token or None
    ConfiguredHandler.allow_reset = not args.disable_reset

    server = ThreadingHTTPServer((args.host, args.port), ConfiguredHandler)
    print(f"Petit MIRRY Server running at http://{args.host}:{args.port}/")
    print(f"  Static root : {WEB_DIR}")
    print(f"  Ranking DB  : {db.db_path}")
    print(f"  Reset API   : {'disabled' if args.disable_reset else ('admin-token protected' if args.admin_token else 'enabled')}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
