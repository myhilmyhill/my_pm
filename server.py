#!/usr/bin/env python3
"""
Petit MIRRY Collection — Self-hosted Web & Hardened Persistent Ranking Server
Uses Python standard library only (ThreadingHTTPServer + SQLite WAL).
100% API-compatible with Cloudflare Worker (worker/index.js).

Usage:
  python server.py                          # listens on 0.0.0.0:8765, DB at data/rankings.db
  python server.py --host 127.0.0.1 --port 8080 --db ./data/rankings.db
  python server.py --admin-token SECRET     # require X-Admin-Token header for /api/rankings/reset
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import hmac
import json
import mimetypes
import os
import pathlib
import random
import re
import secrets
import sqlite3
import threading
import time
import urllib.parse
from http import HTTPStatus
from http.cookies import SimpleCookie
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
VALID_GAMES = {"pm2", "pm3", "pmt4"}
BOARD_TO_GAME = {
    "pm2": "pm2",
    "pm3_mod1": "pm3",
    "pm3_mod2": "pm3",
    "pmt4_total": "pmt4",
}

GAME_LIMITS = {
    "pm2": {
        "maxScore": 200_000,
        "maxStage": 8,
        "minPlayMs": 4_000,
        "minInputs": 3,
        "minFrames": 20,
        "baseBonus": 6_000,
        "maxScorePerSec": 1_800,
        "burstAllowance": 12_000,
        "heartbeatThreshold": 4_000,
        "finalDeltaAllowance": 15_000,
    },
    "pm3": {
        "maxScore": 500_000,
        "maxStage": 16,
        "minPlayMs": 4_000,
        "minInputs": 3,
        "minFrames": 20,
        "baseBonus": 8_000,
        "maxScorePerSec": 2_500,
        "burstAllowance": 20_000,
        "heartbeatThreshold": 5_000,
        "finalDeltaAllowance": 25_000,
    },
    "pmt4": {
        "maxScore": 500_000,
        "maxStage": 10,
        "maxStageScore": 50_000,
        "minPlayMs": 4_000,
        "minInputs": 3,
        "minFrames": 20,
        "baseBonus": 8_000,
        "maxScorePerSec": 2_500,
        "burstAllowance": 20_000,
        "heartbeatThreshold": 5_000,
        "finalDeltaAllowance": 25_000,
    },
}

SESSION_TTL_MS = 2 * 60 * 60 * 1000
POW_HEX_PREFIX = "000"
POW_BITS = 12
COOKIE_NAME = "pm_sid"
RUNTIME_HEADER = "PetitMirryRuntime"
MAX_BODY_BYTES = 65536

RATE_LIMITS = {
    "start": {"windowMs": 10 * 60 * 1000, "max": 40},
    "heartbeat": {"windowMs": 10 * 60 * 1000, "max": 240},
    "submit": {"windowMs": 10 * 60 * 1000, "max": 20},
}

HEX_32_RE = re.compile(r"^[0-9a-f]{32}$")
HEX_64_RE = re.compile(r"^[0-9a-f]{64}$")
STRICT_INT_RE = re.compile(r"^-?\d+$")


def utc_now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def now_ms() -> int:
    return int(time.time() * 1000)


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def hmac_sha256_hex(key_hex: str, message: str) -> str:
    return hmac.new(key_hex.encode("utf-8"), message.encode("utf-8"), hashlib.sha256).hexdigest()


def sanitize_name(raw: object) -> str:
    s = str(raw if raw is not None else "")
    s = re.sub(r"[\x00-\x1f\x7f/]", "", s).strip()
    if len(s) > 16:
        s = s[:16]
    return s or "PLAYER"


def parse_strict_int(raw: object) -> int | None:
    if isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return raw
    if isinstance(raw, str) and STRICT_INT_RE.match(raw.strip()):
        return int(raw.strip())
    return None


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
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS play_sessions (
                    session_id TEXT PRIMARY KEY,
                    game_id TEXT NOT NULL,
                    session_key TEXT NOT NULL,
                    cookie_hash TEXT NOT NULL,
                    client_hash TEXT NOT NULL,
                    started_at INTEGER NOT NULL,
                    last_beat_at INTEGER NOT NULL,
                    seq INTEGER NOT NULL DEFAULT 0,
                    beat_count INTEGER NOT NULL DEFAULT 0,
                    max_score INTEGER NOT NULL DEFAULT 0,
                    max_stage INTEGER NOT NULL DEFAULT 0,
                    total_inputs INTEGER NOT NULL DEFAULT 0,
                    total_frames INTEGER NOT NULL DEFAULT 0,
                    chain_hash TEXT NOT NULL,
                    total_submitted INTEGER NOT NULL DEFAULT 0,
                    stages_submitted INTEGER NOT NULL DEFAULT 0,
                    expires_at INTEGER NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS rate_limits (
                    bucket_key TEXT PRIMARY KEY,
                    window_start INTEGER NOT NULL,
                    count INTEGER NOT NULL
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

    def check_rate_limit(self, action: str, ip_hash: str, current_ms: int) -> bool:
        cfg = RATE_LIMITS.get(action)
        if not cfg:
            return True
        key = f"{action}:{ip_hash}"
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT window_start, count FROM rate_limits WHERE bucket_key = ?", (key,)
            ).fetchone()
            if not row or current_ms - int(row["window_start"]) >= cfg["windowMs"]:
                conn.execute(
                    "INSERT OR REPLACE INTO rate_limits (bucket_key, window_start, count) VALUES (?, ?, 1)",
                    (key, current_ms),
                )
                return True
            next_count = int(row["count"]) + 1
            if next_count > cfg["max"]:
                return False
            conn.execute(
                "UPDATE rate_limits SET count = ? WHERE bucket_key = ?", (next_count, key)
            )
            return True

    def maybe_cleanup(self, current_ms: int) -> None:
        if random.random() > 0.05:
            return
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM play_sessions WHERE expires_at < ?", (current_ms,))
            conn.execute("DELETE FROM rate_limits WHERE window_start < ?", (current_ms - 30 * 60 * 1000,))

    def create_session(self, game_id: str, client_hash: str, current_ms: int) -> dict:
        session_id = secrets.token_hex(16)
        session_key = secrets.token_hex(32)
        cookie_secret = secrets.token_hex(32)
        cookie_hash = sha256_hex(f"ck|{cookie_secret}")
        chain_hash = sha256_hex(f"init|{session_id}|{game_id}")
        expires_at = current_ms + SESSION_TTL_MS

        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO play_sessions (
                    session_id, game_id, session_key, cookie_hash, client_hash,
                    started_at, last_beat_at, seq, beat_count, max_score, max_stage,
                    total_inputs, total_frames, chain_hash, total_submitted, stages_submitted, expires_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, ?, 0, 0, ?)
                """,
                (session_id, game_id, session_key, cookie_hash, client_hash, current_ms, current_ms, chain_hash, expires_at),
            )
        return {
            "sessionId": session_id,
            "sessionKey": session_key,
            "cookieSecret": cookie_secret,
            "chainHash": chain_hash,
            "powBits": POW_BITS,
            "expiresAt": expires_at,
        }

    def _validate_session_row(
        self, conn: sqlite3.Connection, session_id: object, cookie_secret: str, client_hash: str, current_ms: int
    ) -> tuple[dict | None, str | None, int]:
        if not isinstance(session_id, str) or not HEX_32_RE.match(session_id):
            return None, "Invalid session ID", HTTPStatus.FORBIDDEN
        if not HEX_64_RE.match(cookie_secret):
            return None, "Missing play session cookie", HTTPStatus.FORBIDDEN
        row = conn.execute(
            "SELECT * FROM play_sessions WHERE session_id = ?", (session_id,)
        ).fetchone()
        if not row:
            return None, "Unknown play session", HTTPStatus.FORBIDDEN
        s = dict(row)
        if int(s["expires_at"]) < current_ms:
            return None, "Play session expired", HTTPStatus.FORBIDDEN
        cookie_hash = sha256_hex(f"ck|{cookie_secret}")
        if not hmac.compare_digest(cookie_hash, str(s["cookie_hash"])):
            return None, "Session cookie mismatch", HTTPStatus.FORBIDDEN
        if not hmac.compare_digest(client_hash, str(s["client_hash"])):
            return None, "Session client mismatch", HTTPStatus.FORBIDDEN
        return s, None, HTTPStatus.OK

    def record_heartbeat(
        self, body: dict, cookie_secret: str, client_hash: str, current_ms: int
    ) -> tuple[int, dict]:
        with self._lock, self._connect() as conn:
            s, err, status = self._validate_session_row(
                conn, body.get("sessionId"), cookie_secret, client_hash, current_ms
            )
            if err or s is None:
                return status, {"ok": False, "error": err}

            game_id = str(s["game_id"])
            limits = GAME_LIMITS[game_id]
            if int(s["total_submitted"]) != 0 and not (game_id == "pmt4" and int(s["stages_submitted"]) == 0):
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Session already consumed"}

            seq = parse_strict_int(body.get("seq"))
            score = parse_strict_int(body.get("score"))
            stage = parse_strict_int(body.get("stage"))
            inputs = parse_strict_int(body.get("inputs"))
            frames = parse_strict_int(body.get("frames"))
            sig = body.get("sig") if isinstance(body.get("sig"), str) else ""

            if None in (seq, score, stage, inputs, frames):
                return HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid numeric fields"}
            assert seq is not None and score is not None and stage is not None and inputs is not None and frames is not None

            if seq != int(s["seq"]) + 1:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid sequence number"}
            if score < 0 or score > limits["maxScore"] or stage < 0 or stage > limits["maxStage"]:
                return HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Score or stage out of bounds"}
            if inputs < int(s["total_inputs"]) or frames < int(s["total_frames"]):
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Non-monotonic telemetry"}
            if score > 0 and (inputs < 1 or frames < 5):
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Score recorded without gameplay activity"}

            prev_chain = str(s["chain_hash"])
            canonical = f"hb|{s['session_id']}|{prev_chain}|{seq}|{score}|{stage}|{inputs}|{frames}"
            expected_sig = hmac_sha256_hex(str(s["session_key"]), canonical)
            if not hmac.compare_digest(sig, expected_sig):
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid heartbeat signature"}

            elapsed_sec = max(0.5, (current_ms - int(s["started_at"])) / 1000.0)
            beat_delta_sec = max(0.5, (current_ms - int(s["last_beat_at"])) / 1000.0)
            max_allowed_by_time = limits["baseBonus"] + elapsed_sec * limits["maxScorePerSec"]
            delta_score = max(0, score - int(s["max_score"]))
            max_allowed_delta = limits["burstAllowance"] + beat_delta_sec * limits["maxScorePerSec"]
            if score > max_allowed_by_time or delta_score > max_allowed_delta:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Score progression rate exceeded limits"}

            new_chain = sha256_hex(f"ch|{prev_chain}|{sig}")
            new_max_score = max(int(s["max_score"]), score)
            new_max_stage = max(int(s["max_stage"]), stage)

            cur = conn.execute(
                """
                UPDATE play_sessions
                   SET seq = ?, beat_count = beat_count + 1, max_score = ?, max_stage = ?,
                       total_inputs = ?, total_frames = ?, chain_hash = ?, last_beat_at = ?
                 WHERE session_id = ? AND seq = ?
                """,
                (seq, new_max_score, new_max_stage, inputs, frames, new_chain, current_ms, s["session_id"], int(s["seq"])),
            )
            if cur.rowcount != 1:
                return HTTPStatus.CONFLICT, {"ok": False, "error": "Concurrent session update rejected"}

            return HTTPStatus.OK, {"ok": True, "seq": seq, "chainHash": new_chain}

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

    def submit_total_verified(
        self, body: dict, cookie_secret: str, client_hash: str, current_ms: int
    ) -> tuple[int, dict]:
        board = str(body.get("board", ""))
        if board not in VALID_TOTAL_BOARDS:
            return HTTPStatus.BAD_REQUEST, {"ok": False, "error": f"Invalid board: {board}"}
        expected_game = BOARD_TO_GAME[board]
        limits = GAME_LIMITS[expected_game]

        with self._lock, self._connect() as conn:
            s, err, status = self._validate_session_row(
                conn, body.get("sessionId"), cookie_secret, client_hash, current_ms
            )
            if err or s is None:
                return status, {"ok": False, "error": err}

            if str(s["game_id"]) != expected_game:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Session game mismatch"}
            if int(s["total_submitted"]) != 0:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Session already submitted"}

            name = sanitize_name(body.get("name"))
            score = parse_strict_int(body.get("score"))
            stage = parse_strict_int(body.get("stage"))
            seq = parse_strict_int(body.get("seq"))
            inputs = parse_strict_int(body.get("inputs"))
            frames = parse_strict_int(body.get("frames"))
            pow_nonce = body.get("powNonce") if isinstance(body.get("powNonce"), str) else ""
            sig = body.get("sig") if isinstance(body.get("sig"), str) else ""

            if None in (score, stage, seq, inputs, frames):
                return HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid numeric submission fields"}
            assert score is not None and stage is not None and seq is not None and inputs is not None and frames is not None

            if score < 1 or score > limits["maxScore"] or stage < 0 or stage > limits["maxStage"]:
                return HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Submitted score or stage out of valid bounds"}
            if seq != int(s["seq"]) + 1:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid submission sequence"}
            if inputs < int(s["total_inputs"]) or frames < int(s["total_frames"]):
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Non-monotonic gameplay counters"}

            prev_chain = str(s["chain_hash"])
            pow_hash = sha256_hex(f"pow|{s['session_id']}|{prev_chain}|{pow_nonce}")
            if not pow_hash.startswith(POW_HEX_PREFIX):
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid proof-of-work"}

            canonical = (
                f"sub|{s['session_id']}|{prev_chain}|{seq}|{board}|{name}|{score}|{stage}|{inputs}|{frames}|{pow_nonce}"
            )
            expected_sig = hmac_sha256_hex(str(s["session_key"]), canonical)
            if not hmac.compare_digest(sig, expected_sig):
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid submission signature"}

            elapsed_ms = current_ms - int(s["started_at"])
            if elapsed_ms < limits["minPlayMs"]:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Play duration too short"}
            if inputs < limits["minInputs"] or frames < limits["minFrames"]:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Insufficient gameplay activity"}
            max_score_by_time = limits["baseBonus"] + (elapsed_ms / 1000.0) * limits["maxScorePerSec"]
            if score > max_score_by_time:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Score exceeds plausible rate for elapsed play time"}
            if score > limits["heartbeatThreshold"] and int(s["beat_count"]) < 1:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Missing gameplay progression heartbeats"}
            if score - int(s["max_score"]) > limits["finalDeltaAllowance"]:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Score jump inconsistent with recorded gameplay"}

            new_chain = sha256_hex(f"ch|{prev_chain}|{sig}")
            cur = conn.execute(
                """
                UPDATE play_sessions
                   SET total_submitted = 1, seq = ?, chain_hash = ?,
                       max_score = ?, max_stage = ?, total_inputs = ?, total_frames = ?, last_beat_at = ?
                 WHERE session_id = ? AND total_submitted = 0 AND seq = ?
                """,
                (
                    seq,
                    new_chain,
                    max(int(s["max_score"]), score),
                    max(int(s["max_stage"]), stage),
                    inputs,
                    frames,
                    current_ms,
                    s["session_id"],
                    int(s["seq"]),
                ),
            )
            if cur.rowcount != 1:
                return HTTPStatus.CONFLICT, {"ok": False, "error": "Submission replay rejected"}

            now = utc_now()
            rows = self._read_board_rows(conn, board)
            rank, new_rows, changed = self._apply_insert(rows, BOARD_MAX_LEN[board], name, score, stage, now)
            if changed:
                self._write_board_rows(conn, board, new_rows, now)
            return HTTPStatus.OK, {
                "ok": True,
                "board": board,
                "rank": rank,
                "entries": new_rows,
                "seq": seq,
                "chainHash": new_chain,
            }

    def submit_pmt4_stages_verified(
        self, body: dict, cookie_secret: str, client_hash: str, current_ms: int
    ) -> tuple[int, dict]:
        raw_scores = body.get("scores")
        if not isinstance(raw_scores, list) or len(raw_scores) != 10:
            return HTTPStatus.BAD_REQUEST, {"ok": False, "error": "scores must be a 10-element array"}

        limits = GAME_LIMITS["pmt4"]
        with self._lock, self._connect() as conn:
            s, err, status = self._validate_session_row(
                conn, body.get("sessionId"), cookie_secret, client_hash, current_ms
            )
            if err or s is None:
                return status, {"ok": False, "error": err}

            if str(s["game_id"]) != "pmt4":
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Session game mismatch"}
            if int(s["stages_submitted"]) != 0:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Stage scores already submitted for this session"}

            name = sanitize_name(body.get("name"))
            seq = parse_strict_int(body.get("seq"))
            inputs = parse_strict_int(body.get("inputs"))
            frames = parse_strict_int(body.get("frames"))
            pow_nonce = body.get("powNonce") if isinstance(body.get("powNonce"), str) else ""
            sig = body.get("sig") if isinstance(body.get("sig"), str) else ""

            if None in (seq, inputs, frames):
                return HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid numeric fields"}
            assert seq is not None and inputs is not None and frames is not None

            if seq != int(s["seq"]) + 1:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid submission sequence"}
            if inputs < int(s["total_inputs"]) or frames < int(s["total_frames"]):
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Non-monotonic gameplay counters"}

            parsed_scores: list[int] = []
            for idx in range(10):
                sc = parse_strict_int(raw_scores[idx])
                if sc is None or sc < 0 or sc > limits["maxStageScore"]:
                    return HTTPStatus.BAD_REQUEST, {"ok": False, "error": f"Stage {idx} score out of valid bounds"}
                parsed_scores.append(sc)

            prev_chain = str(s["chain_hash"])
            pow_hash = sha256_hex(f"pow|{s['session_id']}|{prev_chain}|{pow_nonce}")
            if not pow_hash.startswith(POW_HEX_PREFIX):
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid proof-of-work"}

            scores_csv = ",".join(str(v) for v in parsed_scores)
            canonical = f"stg|{s['session_id']}|{prev_chain}|{seq}|{name}|{scores_csv}|{inputs}|{frames}|{pow_nonce}"
            expected_sig = hmac_sha256_hex(str(s["session_key"]), canonical)
            if not hmac.compare_digest(sig, expected_sig):
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid stage submission signature"}

            elapsed_ms = current_ms - int(s["started_at"])
            if elapsed_ms < limits["minPlayMs"]:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Play duration too short"}
            if inputs < limits["minInputs"] or frames < limits["minFrames"]:
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Insufficient gameplay activity"}

            new_chain = sha256_hex(f"ch|{prev_chain}|{sig}")
            cur = conn.execute(
                """
                UPDATE play_sessions
                   SET stages_submitted = 1, seq = ?, chain_hash = ?,
                       total_inputs = ?, total_frames = ?, last_beat_at = ?
                 WHERE session_id = ? AND stages_submitted = 0 AND seq = ?
                """,
                (seq, new_chain, inputs, frames, current_ms, s["session_id"], int(s["seq"])),
            )
            if cur.rowcount != 1:
                return HTTPStatus.CONFLICT, {"ok": False, "error": "Stage submission replay rejected"}

            now = utc_now()
            result: list[list[dict]] = []
            for idx in range(10):
                board = f"pmt4_stg_{idx}"
                rows = self._read_board_rows(conn, board)
                _, new_rows, changed = self._apply_insert(rows, 10, name, parsed_scores[idx], idx, now)
                if changed:
                    self._write_board_rows(conn, board, new_rows, now)
                result.append(new_rows)
            return HTTPStatus.OK, {
                "ok": True,
                "board": "pmt4_stg",
                "stages": result,
                "seq": seq,
                "chainHash": new_chain,
            }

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

    def _get_scheme(self) -> str:
        proto = (self.headers.get("X-Forwarded-Proto") or "").split(",")[0].strip().lower()
        return "https" if proto == "https" else "http"

    def _get_expected_origin(self) -> str:
        host = (self.headers.get("Host") or "").strip()
        return f"{self._get_scheme()}://{host}" if host else ""

    def _get_client_hashes(self) -> tuple[str, str]:
        ip = (
            self.headers.get("CF-Connecting-IP")
            or (self.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
            or (self.client_address[0] if self.client_address else "unknown")
        )
        ua = self.headers.get("User-Agent") or ""
        return sha256_hex(f"ip|{ip}"), sha256_hex(f"cli|{ip}|{ua}")

    def _get_session_cookie(self) -> str:
        raw = self.headers.get("Cookie") or ""
        if not raw:
            return ""
        c = SimpleCookie()
        try:
            c.load(raw)
        except Exception:
            return ""
        m = c.get(COOKIE_NAME)
        return m.value if m else ""

    def _verify_browser_origin(self) -> str | None:
        ct = (self.headers.get("Content-Type") or "").lower()
        if not ct.startswith("application/json"):
            return "Content-Type must be application/json"
        if self.headers.get("X-Requested-With") != RUNTIME_HEADER:
            return "Missing or invalid runtime header"
        origin = (self.headers.get("Origin") or "").strip()
        expected = self._get_expected_origin()
        if not origin or not expected or origin != expected:
            return "Cross-origin or missing Origin header"
        sec_site = self.headers.get("Sec-Fetch-Site")
        if sec_site and sec_site != "same-origin":
            return "Invalid Sec-Fetch-Site"
        sec_mode = self.headers.get("Sec-Fetch-Mode")
        if sec_mode and sec_mode not in ("cors", "same-origin"):
            return "Invalid Sec-Fetch-Mode"
        return None

    def _send_json(self, status: int, payload: dict, extra_headers: dict[str, str] | None = None) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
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
                    "platform": "python-sqlite",
                    "resetAllowed": self.allow_reset and not self.admin_token,
                    "sessionRequired": True,
                    "turnstileSiteKey": "",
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

        super().do_GET()

    def do_POST(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        current_ms = now_ms()
        self.db.maybe_cleanup(current_ms)

        if path == "/api/session/start":
            origin_err = self._verify_browser_origin()
            if origin_err:
                self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": origin_err})
                return
            ip_hash, client_hash = self._get_client_hashes()
            if not self.db.check_rate_limit("start", ip_hash, current_ms):
                self._send_json(HTTPStatus.TOO_MANY_REQUESTS, {"ok": False, "error": "Too many session requests"})
                return
            body = self._read_json_body()
            if body is None:
                return
            game_id = str(body.get("gameId", ""))
            if game_id not in VALID_GAMES:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Invalid gameId"})
                return
            sess = self.db.create_session(game_id, client_hash, current_ms)
            cookie_parts = [
                f"{COOKIE_NAME}={sess['cookieSecret']}",
                "HttpOnly",
                "SameSite=Strict",
                "Path=/api",
                f"Max-Age={SESSION_TTL_MS // 1000}",
            ]
            if self._get_scheme() == "https":
                cookie_parts.append("Secure")
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "sessionId": sess["sessionId"],
                    "sessionKey": sess["sessionKey"],
                    "chainHash": sess["chainHash"],
                    "powBits": sess["powBits"],
                    "expiresAt": sess["expiresAt"],
                },
                extra_headers={"Set-Cookie": "; ".join(cookie_parts)},
            )
            return

        if path == "/api/session/heartbeat":
            origin_err = self._verify_browser_origin()
            if origin_err:
                self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": origin_err})
                return
            ip_hash, client_hash = self._get_client_hashes()
            if not self.db.check_rate_limit("heartbeat", ip_hash, current_ms):
                self._send_json(HTTPStatus.TOO_MANY_REQUESTS, {"ok": False, "error": "Too many heartbeat requests"})
                return
            body = self._read_json_body()
            if body is None:
                return
            status, payload = self.db.record_heartbeat(body, self._get_session_cookie(), client_hash, current_ms)
            self._send_json(status, payload)
            return

        if path == "/api/rankings/submit":
            origin_err = self._verify_browser_origin()
            if origin_err:
                self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": origin_err})
                return
            ip_hash, client_hash = self._get_client_hashes()
            if not self.db.check_rate_limit("submit", ip_hash, current_ms):
                self._send_json(HTTPStatus.TOO_MANY_REQUESTS, {"ok": False, "error": "Too many ranking submissions"})
                return
            body = self._read_json_body()
            if body is None:
                return
            status, payload = self.db.submit_total_verified(body, self._get_session_cookie(), client_hash, current_ms)
            self._send_json(status, payload)
            return

        if path == "/api/rankings/submit-stages":
            origin_err = self._verify_browser_origin()
            if origin_err:
                self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": origin_err})
                return
            ip_hash, client_hash = self._get_client_hashes()
            if not self.db.check_rate_limit("submit", ip_hash, current_ms):
                self._send_json(HTTPStatus.TOO_MANY_REQUESTS, {"ok": False, "error": "Too many ranking submissions"})
                return
            body = self._read_json_body()
            if body is None:
                return
            status, payload = self.db.submit_pmt4_stages_verified(body, self._get_session_cookie(), client_hash, current_ms)
            self._send_json(status, payload)
            return

        if path == "/api/rankings/reset":
            if not self.allow_reset:
                self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Ranking reset is disabled on this server"})
                return
            if self.admin_token:
                provided = self.headers.get("X-Admin-Token", "")
                if not hmac.compare_digest(provided, self.admin_token):
                    self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Invalid admin token"})
                    return
            else:
                origin_err = self._verify_browser_origin()
                if origin_err:
                    self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": origin_err})
                    return
            rankings = self.db.reset_all()
            self._send_json(HTTPStatus.OK, {"ok": True, "rankings": rankings})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Not found"})

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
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
    print(f"  Anti-Spoof  : enabled (HttpOnly session + HMAC chain + PoW + telemetry + rate limit)")
    print(f"  Reset API   : {'disabled' if args.disable_reset else ('admin-token protected' if args.admin_token else 'enabled')}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
