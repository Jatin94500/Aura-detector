"""SQLite session, telemetry, and ML-DSA-65 chain storage."""

from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path
from typing import List, Optional

from .config import CHAINS_DIR, DB_PATH
from .models import ChainBlock, EventPayload, SessionMeta, TelemetryFrame
from .pqc_signer import GENESIS_PREV_HASH, utc_now_iso


def _safe_session_filename(session_id: str) -> str:
    cleaned = "".join(ch for ch in session_id if ch.isalnum() or ch in ("-", "_"))
    return cleaned or "unknown"


class AuraStorage:
    def __init__(self, db_path: Optional[Path] = None, chains_dir: Optional[Path] = None) -> None:
        self._path = db_path or DB_PATH
        self._path.parent.mkdir(parents=True, exist_ok=True)
        if chains_dir is not None:
            self._chains_dir = chains_dir
        elif db_path is not None:
            self._chains_dir = self._path.parent / "chains"
        else:
            self._chains_dir = CHAINS_DIR
        self._chains_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(self._path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def chain_jsonl_path(self, session_id: str) -> Path:
        return self._chains_dir / f"{_safe_session_filename(session_id)}.jsonl"

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def _init_schema(self) -> None:
        with self._lock:
            self._conn.executescript(
                """
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS sessions (
                    session_id TEXT PRIMARY KEY,
                    device_label TEXT NOT NULL,
                    source TEXT NOT NULL,
                    started_at_utc TEXT NOT NULL,
                    ended_at_utc TEXT,
                    key_fingerprint TEXT NOT NULL,
                    algorithm TEXT NOT NULL,
                    notes TEXT DEFAULT '',
                    case_id TEXT,
                    device_type TEXT,
                    probe_distance TEXT
                );
                CREATE TABLE IF NOT EXISTS frames (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL,
                    seq INTEGER NOT NULL,
                    ts_utc TEXT NOT NULL,
                    ts_ms INTEGER NOT NULL,
                    source TEXT NOT NULL,
                    em_pp_mv REAL NOT NULL,
                    em_rms_mv REAL NOT NULL,
                    em_dc_mv REAL NOT NULL,
                    rf_hits INTEGER NOT NULL,
                    rf_active_ch INTEGER NOT NULL,
                    rf_peak_ch INTEGER NOT NULL,
                    rf_bins_json TEXT NOT NULL,
                    rf_spectrum_125_json TEXT,
                    temp_c REAL,
                    amb_c REAL,
                    em_baseline_mv REAL NOT NULL,
                    em_delta_mv REAL NOT NULL,
                    em_z REAL NOT NULL,
                    rf_baseline_hits REAL NOT NULL,
                    rf_z REAL NOT NULL,
                    thermal_slope_c_s REAL NOT NULL,
                    thermal_delta_c REAL NOT NULL,
                    active_state TEXT NOT NULL,
                    ground_truth TEXT,
                    FOREIGN KEY(session_id) REFERENCES sessions(session_id)
                );
                CREATE INDEX IF NOT EXISTS idx_frames_session ON frames(session_id, id);
                CREATE TABLE IF NOT EXISTS chain_blocks (
                    session_id TEXT NOT NULL,
                    seq INTEGER NOT NULL,
                    prev_hash TEXT NOT NULL,
                    entry_hash TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    algorithm TEXT NOT NULL,
                    signature_b64 TEXT NOT NULL,
                    key_fingerprint TEXT NOT NULL,
                    signed_at_utc TEXT NOT NULL,
                    PRIMARY KEY (session_id, seq),
                    FOREIGN KEY(session_id) REFERENCES sessions(session_id)
                );
                """
            )
            # Safe migration for pre-existing SQLite databases lacking optional metadata columns
            existing_cols = {
                str(row["name"])
                for row in self._conn.execute("PRAGMA table_info(sessions)").fetchall()
            }
            for col_name in ("case_id", "device_type", "probe_distance"):
                if col_name not in existing_cols:
                    self._conn.execute(f"ALTER TABLE sessions ADD COLUMN {col_name} TEXT")
            existing_frame_cols = {
                str(row["name"])
                for row in self._conn.execute("PRAGMA table_info(frames)").fetchall()
            }
            if "rf_spectrum_125_json" not in existing_frame_cols:
                self._conn.execute("ALTER TABLE frames ADD COLUMN rf_spectrum_125_json TEXT")
            self._conn.commit()

    def create_session(
        self,
        session_id: str,
        device_label: str,
        source: str,
        key_fingerprint: str,
        algorithm: str,
        notes: str = "",
        case_id: Optional[str] = None,
        device_type: Optional[str] = None,
        probe_distance: Optional[str] = None,
    ) -> SessionMeta:
        started = utc_now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO sessions (
                    session_id, device_label, source, started_at_utc, key_fingerprint,
                    algorithm, notes, case_id, device_type, probe_distance
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    session_id,
                    device_label,
                    source,
                    started,
                    key_fingerprint,
                    algorithm,
                    notes,
                    case_id,
                    device_type,
                    probe_distance,
                ),
            )
            self._conn.commit()
        return SessionMeta(
            session_id=session_id,
            device_label=device_label,
            source=source,  # type: ignore
            started_at_utc=started,
            frame_count=0,
            event_count=0,
            key_fingerprint=key_fingerprint,
            algorithm=algorithm,
            notes=notes,
            case_id=case_id,
            device_type=device_type,
            probe_distance=probe_distance,
        )

    def update_session_source(self, session_id: str, source: str) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE sessions SET source = ? WHERE session_id = ?",
                (source, session_id),
            )
            self._conn.commit()

    def end_session(self, session_id: str) -> None:
        with self._lock:
            self._conn.execute(
                "UPDATE sessions SET ended_at_utc = ? WHERE session_id = ? AND ended_at_utc IS NULL",
                (utc_now_iso(), session_id),
            )
            self._conn.commit()

    def list_sessions(self) -> List[SessionMeta]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT s.*,
                    (SELECT COUNT(*) FROM frames f WHERE f.session_id = s.session_id) AS frame_count,
                    (SELECT COUNT(*) FROM chain_blocks b WHERE b.session_id = s.session_id) AS event_count
                FROM sessions s
                ORDER BY s.started_at_utc DESC
                """
            ).fetchall()
        return [
            SessionMeta(
                session_id=r["session_id"],
                device_label=r["device_label"],
                source=r["source"],
                started_at_utc=r["started_at_utc"],
                ended_at_utc=r["ended_at_utc"],
                frame_count=int(r["frame_count"]),
                event_count=int(r["event_count"]),
                key_fingerprint=r["key_fingerprint"],
                algorithm=r["algorithm"],
                notes=r["notes"] or "",
                case_id=r["case_id"],
                device_type=r["device_type"],
                probe_distance=r["probe_distance"],
            )
            for r in rows
        ]

    def get_session(self, session_id: str) -> Optional[SessionMeta]:
        for s in self.list_sessions():
            if s.session_id == session_id:
                return s
        return None

    def append_frame(self, session_id: str, f: TelemetryFrame) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO frames (
                    session_id, seq, ts_utc, ts_ms, source,
                    em_pp_mv, em_rms_mv, em_dc_mv,
                    rf_hits, rf_active_ch, rf_peak_ch, rf_bins_json, rf_spectrum_125_json,
                    temp_c, amb_c,
                    em_baseline_mv, em_delta_mv, em_z,
                    rf_baseline_hits, rf_z,
                    thermal_slope_c_s, thermal_delta_c,
                    active_state, ground_truth
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    session_id, f.seq, f.ts_utc, f.ts_ms, f.source,
                    f.em_pp_mv, f.em_rms_mv, f.em_dc_mv,
                    f.rf_hits, f.rf_active_ch, f.rf_peak_ch, json.dumps(f.rf_bins), json.dumps(f.rf_spectrum_125),
                    f.temp_c, f.amb_c,
                    f.em_baseline_mv, f.em_delta_mv, f.em_z,
                    f.rf_baseline_hits, f.rf_z,
                    f.thermal_slope_c_s, f.thermal_delta_c,
                    f.active_state, f.ground_truth,
                ),
            )
            self._conn.commit()

    def get_frames(self, session_id: str, limit: int = 300) -> List[TelemetryFrame]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM (
                    SELECT * FROM frames WHERE session_id = ? ORDER BY id DESC LIMIT ?
                ) ORDER BY id ASC
                """,
                (session_id, limit),
            ).fetchall()
        out: List[TelemetryFrame] = []
        for r in rows:
            out.append(
                TelemetryFrame(
                    seq=int(r["seq"]),
                    ts_utc=r["ts_utc"],
                    ts_ms=int(r["ts_ms"]),
                    source=r["source"],
                    em_pp_mv=float(r["em_pp_mv"]),
                    em_rms_mv=float(r["em_rms_mv"]),
                    em_dc_mv=float(r["em_dc_mv"]),
                    rf_hits=int(r["rf_hits"]),
                    rf_active_ch=int(r["rf_active_ch"]),
                    rf_peak_ch=int(r["rf_peak_ch"]),
                    rf_bins=json.loads(r["rf_bins_json"]),
                    rf_spectrum_125=(
                        json.loads(r["rf_spectrum_125_json"])
                        if r["rf_spectrum_125_json"]
                        else [0] * 125
                    ),
                    temp_c=float(r["temp_c"]) if r["temp_c"] is not None else None,
                    amb_c=float(r["amb_c"]) if r["amb_c"] is not None else None,
                    em_baseline_mv=float(r["em_baseline_mv"]),
                    em_delta_mv=float(r["em_delta_mv"]),
                    em_z=float(r["em_z"]),
                    rf_baseline_hits=float(r["rf_baseline_hits"]),
                    rf_z=float(r["rf_z"]),
                    thermal_slope_c_s=float(r["thermal_slope_c_s"]),
                    thermal_delta_c=float(r["thermal_delta_c"]),
                    active_state=r["active_state"],
                    ground_truth=r["ground_truth"],
                )
            )
        return out

    def get_chain_tip(self, session_id: str) -> tuple:
        with self._lock:
            row = self._conn.execute(
                "SELECT seq, entry_hash FROM chain_blocks WHERE session_id = ? ORDER BY seq DESC LIMIT 1",
                (session_id,),
            ).fetchone()
        if row is None:
            return 0, GENESIS_PREV_HASH
        return int(row["seq"]), str(row["entry_hash"])

    def append_block(self, session_id: str, block: ChainBlock) -> None:
        jsonl_path = self.chain_jsonl_path(session_id)
        line = json.dumps(block.model_dump(), sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n"
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO chain_blocks (
                    session_id, seq, prev_hash, entry_hash, payload_json,
                    algorithm, signature_b64, key_fingerprint, signed_at_utc
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    session_id,
                    block.seq,
                    block.prev_hash,
                    block.entry_hash,
                    json.dumps(block.payload.model_dump(), sort_keys=True, separators=(",", ":")),
                    block.algorithm,
                    block.signature_b64,
                    block.key_fingerprint,
                    block.signed_at_utc,
                ),
            )
            self._conn.commit()
            jsonl_path.parent.mkdir(parents=True, exist_ok=True)
            with jsonl_path.open("a", encoding="utf-8") as fh:
                fh.write(line)
                fh.flush()

    def delete_simulator_sessions(self) -> int:
        with self._lock:
            rows = self._conn.execute(
                "SELECT session_id FROM sessions WHERE source = 'simulator'"
            ).fetchall()
            sim_ids = [str(r["session_id"]) for r in rows]
            if not sim_ids:
                return 0
            self._conn.execute(
                "DELETE FROM frames WHERE session_id IN (SELECT session_id FROM sessions WHERE source = 'simulator')"
            )
            self._conn.execute(
                "DELETE FROM chain_blocks WHERE session_id IN (SELECT session_id FROM sessions WHERE source = 'simulator')"
            )
            self._conn.execute("DELETE FROM sessions WHERE source = 'simulator'")
            self._conn.commit()
            for sid in sim_ids:
                jsonl_path = self.chain_jsonl_path(sid)
                if jsonl_path.exists():
                    try:
                        jsonl_path.unlink()
                    except OSError:
                        pass
            return len(sim_ids)

    def get_blocks(self, session_id: str) -> List[ChainBlock]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM chain_blocks WHERE session_id = ? ORDER BY seq ASC",
                (session_id,),
            ).fetchall()
        return [
            ChainBlock(
                seq=int(r["seq"]),
                prev_hash=r["prev_hash"],
                entry_hash=r["entry_hash"],
                payload=EventPayload(**json.loads(r["payload_json"])),
                algorithm=r["algorithm"],
                signature_b64=r["signature_b64"],
                key_fingerprint=r["key_fingerprint"],
                signed_at_utc=r["signed_at_utc"],
            )
            for r in rows
        ]
