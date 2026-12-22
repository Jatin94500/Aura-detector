"""AURA-TRACE FastAPI server: REST control plane, WebSocket telemetry hub, SPA host."""

from __future__ import annotations

import asyncio
import csv
import io
import json
import mimetypes
import os

mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("font/woff", ".woff")
import tempfile
import threading
import uuid
import zipfile
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Set

from fastapi import FastAPI, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .config import (
    CUSTOM_DATASET_CSV,
    DEFAULT_BAUD,
    DEFAULT_DEVICE_LABEL,
    FIRMWARE_DIR,
    FRONTEND_DIST_DIR,
    MAX_MODEL_UPLOAD_BYTES,
    MAX_RING_FRAMES,
    ONNX_MODEL_PATH,
    REPORTS_DIR,
)
from .fusion import FusionEngine
from .ml import WIN_LEN
from .models import (
    BookmarkRequest,
    ChainBlock,
    ConnectSerialRequest,
    EventPayload,
    InjectRequest,
    ModalityContribution,
    NewSessionRequest,
    SealReportRequest,
    SerialCommandRequest,
    SessionMeta,
    SingleVerifyRequest,
    SourceMode,
    StartRecordRequest,
    StartSimulatorRequest,
    TamperVerifyRequest,
    TelemetryFrame,
    UpdateThresholdsRequest,
)
from .pqc_signer import PqcSigner, utc_now_iso
from .serial_reader import SerialReader, list_serial_ports
from .simulator import HardwareSimulator
from .storage import AuraStorage, _safe_session_filename


def _make_session_id() -> str:
    return f"SES-{uuid.uuid4().hex[:6].upper()}"


class AuraRuntime:
    def __init__(self) -> None:
        self.storage = AuraStorage()
        self.signer = PqcSigner()
        self.fusion = FusionEngine()
        self.lock = threading.Lock()
        self.chain_lock = threading.Lock()

        self.loop: Optional[asyncio.AbstractEventLoop] = None
        self.ws_clients: Set[WebSocket] = set()

        self.source: SourceMode = "idle"
        self.device_label: str = DEFAULT_DEVICE_LABEL
        self.active_session: SessionMeta = self._ensure_initial_session()
        self.recent_frames: Deque[TelemetryFrame] = deque(maxlen=MAX_RING_FRAMES)
        self.raw_console: Deque[str] = deque(maxlen=120)
        self.last_error: Optional[str] = None
        self.calibration_result: Optional[Dict[str, float]] = None

        # Dataset Record Mode (saves 30-step overlapping windows @ 50% stride = 15)
        self.recording: bool = False
        self.record_device: str = "Phone_A"
        self.record_label_idx: int = 0
        self.record_buffer: List[TelemetryFrame] = []
        self.record_windows_saved: int = 0
        self._next_window_id: int = self._count_existing_windows()

        self.serial_reader = SerialReader(
            on_frame=self._ingest_frame,
            on_raw=self._push_raw,
            on_error=self._handle_error,
        )
        self.simulator = HardwareSimulator(on_frame=self._ingest_frame)

    def _ensure_initial_session(self) -> SessionMeta:
        existing = self.storage.list_sessions()
        if existing:
            latest = existing[0]
            self.device_label = latest.device_label
            return latest
        return self.storage.create_session(
            session_id=_make_session_id(),
            device_label=DEFAULT_DEVICE_LABEL,
            source="idle",
            key_fingerprint=self.signer.key_fingerprint,
            algorithm=self.signer.algorithm,
            notes="Initial standby session",
        )

    def new_session(
        self,
        device_label: str,
        notes: str = "",
        source: Optional[SourceMode] = None,
        case_id: Optional[str] = None,
        device_type: Optional[str] = None,
        probe_distance: Optional[str] = None,
    ) -> SessionMeta:
        with self.lock:
            self.storage.end_session(self.active_session.session_id)
            self.device_label = device_label.strip() or DEFAULT_DEVICE_LABEL
            next_source = source or self.source
            self.active_session = self.storage.create_session(
                session_id=_make_session_id(),
                device_label=self.device_label,
                source=next_source,
                key_fingerprint=self.signer.key_fingerprint,
                algorithm=self.signer.algorithm,
                notes=notes,
                case_id=case_id,
                device_type=device_type,
                probe_distance=probe_distance,
            )
            self.recent_frames.clear()
            self.fusion.reset()
            return self.active_session

    def add_bookmark(self, session: SessionMeta, note: str) -> ChainBlock:
        with self.lock:
            is_active = session.session_id == self.active_session.session_id
            latest_frame = self.recent_frames[-1] if (is_active and self.recent_frames) else None
        if latest_frame is None:
            hist = self.storage.get_frames(session.session_id, limit=1)
            latest_frame = hist[-1] if hist else None

        payload = EventPayload(
            event_id=f"BM-{uuid.uuid4().hex[:8].upper()}",
            session_id=session.session_id,
            device_label=session.device_label,
            ts_utc=utc_now_iso(),
            label="Investigator Bookmark",
            confidence=1.0,
            source=session.source,
            duration_s=0.0,
            em_pp_mv=round(latest_frame.em_pp_mv, 2) if latest_frame else 0.0,
            em_delta_mv=round(latest_frame.em_delta_mv, 2) if latest_frame else 0.0,
            em_z=round(latest_frame.em_z, 2) if latest_frame else 0.0,
            rf_hits=int(latest_frame.rf_hits) if latest_frame else 0,
            rf_peak_ch=int(latest_frame.rf_peak_ch) if latest_frame else -1,
            temp_c=round(latest_frame.temp_c, 2) if (latest_frame and latest_frame.temp_c is not None) else None,
            thermal_slope_c_s=round(latest_frame.thermal_slope_c_s, 4) if latest_frame else 0.0,
            contributions=ModalityContribution(em=0.0, rf=0.0, thermal=0.0),
            classifier="manual_investigator",
            inference_ms=None,
            notes=note,
        )
        with self.chain_lock:
            tip_seq, tip_hash = self.storage.get_chain_tip(session.session_id)
            signed_block = self.signer.sign_event(seq=tip_seq + 1, prev_hash=tip_hash, payload=payload)
            self.storage.append_block(session.session_id, signed_block)
        self._broadcast({"type": "event", "block": signed_block.model_dump()})
        return signed_block

    def _push_raw(self, line: str) -> None:
        with self.lock:
            self.raw_console.append(line)
        self._broadcast({"type": "raw", "line": line, "ts_utc": utc_now_iso()})

    def _handle_error(self, message: str) -> None:
        with self.lock:
            self.last_error = message
            if self.source == "serial" and not self.serial_reader.connected:
                self.source = "idle"
        self._broadcast({"type": "error", "message": message, "ts_utc": utc_now_iso()})
        self._broadcast_state()

    def _ingest_frame(self, frame: TelemetryFrame) -> None:
        if frame.raw_line:
            with self.lock:
                self.raw_console.append(frame.raw_line)

        with self.lock:
            session_id = self.active_session.session_id
            device_label = self.device_label

        enriched, event = self.fusion.process_frame(frame, session_id=session_id, device_label=device_label)
        self.storage.append_frame(session_id, enriched)
        self._maybe_record_window(enriched)

        signed_block: Optional[ChainBlock] = None
        if event is not None:
            with self.chain_lock:
                tip_seq, tip_hash = self.storage.get_chain_tip(session_id)
                signed_block = self.signer.sign_event(seq=tip_seq + 1, prev_hash=tip_hash, payload=event)
                self.storage.append_block(session_id, signed_block)

        with self.lock:
            self.recent_frames.append(enriched)
            self.last_error = None

        self._broadcast({"type": "frame", "frame": enriched.model_dump()})
        if signed_block is not None:
            self._broadcast({"type": "event", "block": signed_block.model_dump()})

    def _count_existing_windows(self) -> int:
        if not CUSTOM_DATASET_CSV.exists():
            return 0
        try:
            with CUSTOM_DATASET_CSV.open("r", encoding="utf-8", newline="") as fh:
                reader = csv.DictReader(fh)
                ids = {int(r["window_id"]) for r in reader if r.get("window_id")}
            return (max(ids) + 1) if ids else 0
        except Exception:
            return 0

    def _maybe_record_window(self, frame: TelemetryFrame) -> None:
        with self.lock:
            if not self.recording:
                return
            self.record_buffer.append(frame)
            if len(self.record_buffer) < WIN_LEN:
                return
            win = self.record_buffer[:WIN_LEN]
            # 50% overlap (15-step stride) matching training recommendation
            self.record_buffer = self.record_buffer[WIN_LEN // 2 :]
            wid = self._next_window_id
            self._next_window_id += 1
            dev = self.record_device
            lbl = self.record_label_idx
            self.record_windows_saved += 1

        write_header = not CUSTOM_DATASET_CSV.exists()
        CUSTOM_DATASET_CSV.parent.mkdir(parents=True, exist_ok=True)
        with CUSTOM_DATASET_CSV.open("a", encoding="utf-8", newline="") as fh:
            writer = csv.writer(fh)
            if write_header:
                writer.writerow(["window_id", "device", "step", "em_pp", "rf_hits", "temp_c", "label"])
            for step, wf in enumerate(win):
                writer.writerow([
                    wid,
                    dev,
                    step,
                    f"{wf.em_pp_mv:.2f}",
                    int(wf.rf_hits),
                    f"{(wf.temp_c if wf.temp_c is not None else 29.5):.2f}",
                    lbl,
                ])

    def state_snapshot(self) -> Dict[str, Any]:
        with self.lock:
            sess = self.storage.get_session(self.active_session.session_id) or self.active_session
            last_frame = self.recent_frames[-1].model_dump() if self.recent_frames else None
            return {
                "source": self.source,
                "device_label": self.device_label,
                "serial_connected": self.serial_reader.connected,
                "serial_port": self.serial_reader.port,
                "serial_baud": self.serial_reader.baud,
                "simulator_running": self.simulator.running,
                "simulator_scenario": self.simulator.scenario,
                "calibrating": self.fusion.is_calibrating,
                "calibration_result": self.calibration_result,
                "fusion_mode": self.fusion.mode,
                "onnx_model_available": self.fusion.onnx_available,
                "rf_model_available": self.fusion.rf_available,
                "recording": self.recording,
                "record_device": self.record_device,
                "record_label_idx": self.record_label_idx,
                "record_windows_saved": self.record_windows_saved,
                "thresholds": dict(self.fusion.thresholds),
                "last_error": self.last_error,
                "active_session": sess.model_dump(),
                "last_frame": last_frame,
                "pqc": self.signer.status().model_dump(),
            }

    def _broadcast_state(self) -> None:
        self._broadcast({"type": "state", "state": self.state_snapshot()})

    def _broadcast(self, payload: Dict[str, Any]) -> None:
        loop = self.loop
        if loop is None or not self.ws_clients:
            return
        text = json.dumps(payload, separators=(",", ":"))
        try:
            loop.call_soon_threadsafe(self._dispatch_text, text)
        except RuntimeError:
            pass

    def _dispatch_text(self, text: str) -> None:
        dead: List[WebSocket] = []
        for ws in list(self.ws_clients):
            try:
                asyncio.create_task(ws.send_text(text))
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.ws_clients.discard(ws)

    def stop_all_sources(self) -> None:
        self.simulator.stop()
        self.serial_reader.disconnect()
        with self.lock:
            self.source = "idle"
        self._broadcast_state()


runtime = AuraRuntime()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    runtime.loop = asyncio.get_running_loop()
    yield
    runtime.stop_all_sources()


app = FastAPI(title="AURA-TRACE Forensic Backend", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def api_health() -> Dict[str, Any]:
    return {"ok": True, "service": "aura-trace", "ts_utc": utc_now_iso()}


@app.get("/api/state")
def api_state() -> Dict[str, Any]:
    return runtime.state_snapshot()


@app.get("/api/ports")
def api_ports():
    return {"ports": [p.model_dump() for p in list_serial_ports()]}


@app.get("/api/raw")
def api_raw():
    with runtime.lock:
        lines = list(runtime.raw_console)
    return {"lines": lines}


@app.post("/api/source/serial/connect")
def api_serial_connect(req: ConnectSerialRequest):
    runtime.simulator.stop()
    try:
        runtime.serial_reader.connect(port=req.port, baud=req.baud or DEFAULT_BAUD)
    except Exception as exc:
        runtime.last_error = str(exc)
        raise HTTPException(status_code=400, detail=f"Could not open {req.port}: {exc}")

    label = req.device_label or runtime.device_label
    sess = runtime.new_session(device_label=label, notes=f"USB Serial {req.port} @ {req.baud}", source="serial")
    with runtime.lock:
        runtime.source = "serial"
        runtime.last_error = None
    runtime.storage.update_session_source(sess.session_id, "serial")
    runtime._broadcast_state()
    return runtime.state_snapshot()


@app.post("/api/source/serial/disconnect")
def api_serial_disconnect():
    runtime.serial_reader.disconnect()
    with runtime.lock:
        if runtime.source == "serial":
            runtime.source = "idle"
    runtime._broadcast_state()
    return runtime.state_snapshot()


@app.post("/api/source/serial/command")
def api_serial_command(req: SerialCommandRequest):
    ok = runtime.serial_reader.send_command(req.command)
    if not ok:
        raise HTTPException(status_code=400, detail="No active ESP32 serial connection.")
    runtime._push_raw(f"> {req.command.strip()}")
    return {"sent": True, "command": req.command.strip()}


@app.post("/api/source/simulator/start")
def api_sim_start(req: StartSimulatorRequest):
    runtime.serial_reader.disconnect()
    label = req.device_label or runtime.device_label
    # Create a clean session if switching from idle/serial or empty session
    existing_frames = len(runtime.recent_frames)
    if runtime.source != "simulator" or existing_frames > 0:
        runtime.new_session(
            device_label=label,
            notes=f"DEMO_SIMULATOR scenario={req.scenario} (not live hardware)",
            source="simulator",
        )
    with runtime.lock:
        runtime.source = "simulator"
        runtime.last_error = None
    runtime.storage.update_session_source(runtime.active_session.session_id, "simulator")
    runtime.simulator.start(scenario=req.scenario, interval_ms=100 if req.interval_ms == 250 else req.interval_ms)
    runtime._broadcast_state()
    return runtime.state_snapshot()


@app.post("/api/source/simulator/inject")
def api_sim_inject(req: InjectRequest):
    if not runtime.simulator.running:
        raise HTTPException(status_code=400, detail="Simulator is not running.")
    try:
        runtime.simulator.inject_event(label=req.label, duration_s=req.duration_s)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return {"injected": True, "label": req.label, "duration_s": req.duration_s}


@app.post("/api/source/stop")
def api_source_stop():
    runtime.stop_all_sources()
    return runtime.state_snapshot()


@app.post("/api/calibrate/start")
def api_calibrate_start():
    runtime.fusion.start_calibration()
    runtime._broadcast_state()
    return {"calibrating": True}


@app.post("/api/calibrate/finish")
def api_calibrate_finish():
    result = runtime.fusion.finish_calibration()
    with runtime.lock:
        runtime.calibration_result = result
    runtime._broadcast_state()
    return {"calibrating": False, "result": result}


@app.post("/api/settings/thresholds")
def api_update_thresholds(req: UpdateThresholdsRequest):
    updated = runtime.fusion.set_thresholds(req.thresholds, mode=req.fusion_mode)
    runtime._broadcast_state()
    return {
        "thresholds": updated,
        "fusion_mode": runtime.fusion.mode,
        "onnx_model_available": runtime.fusion.onnx_available,
        "rf_model_available": runtime.fusion.rf_available,
    }


@app.get("/api/model/metrics")
def api_model_metrics():
    return {
        "available": runtime.fusion.onnx_available,
        "active_mode": runtime.fusion.mode,
        "metrics": runtime.fusion.onnx_metrics,
    }


@app.post("/api/model/reload")
def api_model_reload():
    res = runtime.fusion.reload_models()
    runtime._broadcast_state()
    return {"reloaded": res, "active_mode": runtime.fusion.mode, "metrics": runtime.fusion.onnx_metrics}


@app.post("/api/model/upload")
async def api_model_upload(file: UploadFile = File(...)):
    filename = Path(file.filename or "").name
    if not filename or not filename.lower().endswith(".onnx"):
        raise HTTPException(status_code=400, detail="Only .onnx model files are accepted.")

    chunks: List[bytes] = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_MODEL_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="ONNX model exceeds 50 MB upload limit.")
        chunks.append(chunk)
    await file.close()

    if total == 0:
        raise HTTPException(status_code=400, detail="Uploaded ONNX file is empty.")

    payload = b"".join(chunks)
    ONNX_MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Optional[Path] = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=str(ONNX_MODEL_PATH.parent),
            prefix=".upload_",
            suffix=".onnx.tmp",
            delete=False,
        ) as tmp:
            tmp.write(payload)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp_path = Path(tmp.name)
        os.replace(str(tmp_path), str(ONNX_MODEL_PATH))
        tmp_path = None
    finally:
        if tmp_path is not None and tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass

    reloaded = runtime.fusion.reload_models()
    runtime._broadcast_state()
    return {
        "uploaded": True,
        "filename": filename,
        "size_bytes": total,
        "reloaded": reloaded,
        "active_mode": runtime.fusion.mode,
        "onnx_model_available": runtime.fusion.onnx_available,
        "rf_model_available": runtime.fusion.rf_available,
        "metrics": runtime.fusion.onnx_metrics,
    }


@app.post("/api/dataset/record/start")
def api_record_start(req: StartRecordRequest):
    with runtime.lock:
        runtime.recording = True
        runtime.record_device = req.device_name.strip() or "Phone_A"
        runtime.record_label_idx = req.label_idx
        runtime.record_buffer.clear()
    runtime._broadcast_state()
    return runtime.state_snapshot()


@app.post("/api/dataset/record/stop")
def api_record_stop():
    with runtime.lock:
        runtime.recording = False
        runtime.record_buffer.clear()
    runtime._broadcast_state()
    return runtime.state_snapshot()


@app.get("/api/dataset/export")
def api_dataset_export():
    if not CUSTOM_DATASET_CSV.exists():
        raise HTTPException(status_code=404, detail="No custom labeled dataset recorded yet.")
    return FileResponse(
        str(CUSTOM_DATASET_CSV),
        media_type="text/csv",
        filename="custom_esp32_dataset.csv",
    )


@app.get("/api/sessions")
def api_sessions():
    return {"sessions": [s.model_dump() for s in runtime.storage.list_sessions()]}


@app.post("/api/sessions/new")
def api_new_session(req: NewSessionRequest):
    sess = runtime.new_session(
        device_label=req.device_label,
        notes=req.notes,
        case_id=req.case_id,
        device_type=req.device_type,
        probe_distance=req.probe_distance,
    )
    runtime._broadcast_state()
    return {"session": sess.model_dump()}


@app.delete("/api/sessions/simulator")
def api_delete_simulator_sessions():
    active_was_sim = runtime.active_session.source == "simulator"
    if runtime.simulator.running:
        runtime.simulator.stop()
    deleted_count = runtime.storage.delete_simulator_sessions()
    if active_was_sim or runtime.storage.get_session(runtime.active_session.session_id) is None:
        with runtime.lock:
            runtime.source = "idle"
            runtime.recent_frames.clear()
            runtime.fusion.reset()
            runtime.active_session = runtime.storage.create_session(
                session_id=_make_session_id(),
                device_label=runtime.device_label,
                source="idle",
                key_fingerprint=runtime.signer.key_fingerprint,
                algorithm=runtime.signer.algorithm,
                notes="Fresh standby session after deleting simulator sessions",
            )
    runtime._broadcast_state()
    return {
        "deleted_count": deleted_count,
        "active_session": runtime.active_session.model_dump(),
    }


@app.post("/api/sessions/{session_id}/bookmark")
def api_session_bookmark(session_id: str, req: BookmarkRequest):
    sess = runtime.storage.get_session(session_id)
    if sess is None:
        raise HTTPException(status_code=404, detail="Session not found")
    note = req.note.strip()
    if not note:
        raise HTTPException(status_code=400, detail="Bookmark note must not be empty.")
    block = runtime.add_bookmark(sess, note)
    return {"block": block.model_dump()}


@app.get("/api/sessions/{session_id}/frames")
def api_session_frames(session_id: str, limit: int = Query(default=300, ge=1, le=2000)):
    frames = runtime.storage.get_frames(session_id, limit=limit)
    return {"session_id": session_id, "frames": [f.model_dump() for f in frames]}


@app.get("/api/sessions/{session_id}/events")
def api_session_events(session_id: str):
    blocks = runtime.storage.get_blocks(session_id)
    return {"session_id": session_id, "blocks": [b.model_dump() for b in blocks]}


@app.get("/api/sessions/{session_id}/verify")
def api_verify_session(session_id: str):
    blocks = runtime.storage.get_blocks(session_id)
    report = runtime.signer.verify_chain(session_id=session_id, blocks=blocks)
    return report.model_dump()


@app.post("/api/pqc/verify-bundle")
def api_verify_bundle(req: TamperVerifyRequest):
    report = runtime.signer.verify_chain(
        session_id="bundle-audit",
        blocks=req.blocks,
        public_key_b64=req.public_key_b64,
    )
    return report.model_dump()


@app.post("/api/pqc/verify-single")
def api_verify_single(req: SingleVerifyRequest):
    return runtime.signer.verify_single_block(
        block=req.block,
        prev_hash_expected=req.expected_prev_hash,
        public_key_b64=req.public_key_b64,
    )


@app.get("/api/pqc/public-key")
def api_pqc_public_key():
    fp = runtime.signer.key_fingerprint
    return PlainTextResponse(
        content=runtime.signer.public_key_b64 + "\n",
        media_type="text/plain",
        headers={
            "Content-Disposition": f'attachment; filename="aura-trace-{fp}.pub"',
            "X-PQC-Key-Fingerprint": fp,
            "X-PQC-Algorithm": runtime.signer.algorithm,
        },
    )


@app.get("/api/pqc/status")
def api_pqc_status():
    return runtime.signer.status().model_dump()


@app.post("/api/pqc/rotate")
def api_pqc_rotate():
    status = runtime.signer.rotate_keys()
    runtime.new_session(
        device_label=runtime.device_label,
        notes="New session opened after ML-DSA-65 key rotation",
    )
    runtime._broadcast_state()
    return status.model_dump()


@app.get("/api/sessions/{session_id}/export/json")
def api_export_json(session_id: str):
    sess = runtime.storage.get_session(session_id)
    if sess is None:
        raise HTTPException(status_code=404, detail="Session not found")
    blocks = runtime.storage.get_blocks(session_id)
    report = runtime.signer.verify_chain(session_id=session_id, blocks=blocks)
    bundle = {
        "schema": "aura-trace-evidence-bundle/v1",
        "exported_at_utc": utc_now_iso(),
        "session": sess.model_dump(),
        "pqc": {
            **runtime.signer.status().model_dump(),
            "public_key_b64": runtime.signer.public_key_b64,
        },
        "verification": report.model_dump(),
        "blocks": [b.model_dump() for b in blocks],
    }
    body = json.dumps(bundle, indent=2)
    return StreamingResponse(
        io.BytesIO(body.encode("utf-8")),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="aura-trace-{session_id}.json"'},
    )


def _validate_seal_algorithm(requested: str) -> str:
    alg = (requested or "ML-DSA-65").strip()
    upper = alg.upper()
    if "SLH" in upper or "SPHINCS" in upper:
        if not runtime.signer.slh_dsa_available:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"{runtime.signer.slh_dsa_status} is not available in this environment. "
                    "Use ML-DSA-65 to seal reports with a real NIST FIPS 204 signature."
                ),
            )
        return alg
    if upper != "ML-DSA-65":
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported seal algorithm '{alg}'. Supported: ML-DSA-65.",
        )
    return "ML-DSA-65"


def _build_frames_csv_bytes(session_id: str) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "seq", "ts_utc", "source", "em_pp_mv", "em_rms_mv", "em_dc_mv",
        "em_baseline_mv", "em_delta_mv", "em_z", "rf_hits", "rf_active_ch",
        "rf_peak_ch", "rf_z", "temp_c", "amb_c", "thermal_slope_c_s",
        "active_state", "ground_truth",
    ])
    for f in runtime.storage.get_frames(session_id, limit=20000):
        writer.writerow([
            f.seq, f.ts_utc, f.source, f.em_pp_mv, f.em_rms_mv, f.em_dc_mv,
            f.em_baseline_mv, f.em_delta_mv, f.em_z, f.rf_hits, f.rf_active_ch,
            f.rf_peak_ch, f.rf_z, f.temp_c if f.temp_c is not None else "",
            f.amb_c if f.amb_c is not None else "", f.thermal_slope_c_s,
            f.active_state, f.ground_truth or "",
        ])
    return buf.getvalue().encode("utf-8")


def _build_chain_jsonl_bytes(session_id: str) -> bytes:
    jsonl_path = runtime.storage.chain_jsonl_path(session_id)
    if jsonl_path.exists():
        return jsonl_path.read_bytes()
    blocks = runtime.storage.get_blocks(session_id)
    lines = [
        json.dumps(b.model_dump(), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        for b in blocks
    ]
    return ("\n".join(lines) + ("\n" if lines else "")).encode("utf-8")


def _build_report_object(sess: SessionMeta, req: SealReportRequest) -> Dict[str, Any]:
    blocks = runtime.storage.get_blocks(sess.session_id)
    frames = runtime.storage.get_frames(sess.session_id, limit=20000)
    verification = runtime.signer.verify_chain(session_id=sess.session_id, blocks=blocks)
    pinned_set = set(req.pinned_seqs)
    pinned_blocks = [b.model_dump() for b in blocks if b.seq in pinned_set]

    em_vals = [f.em_pp_mv for f in frames]
    rf_vals = [f.rf_hits for f in frames]
    temp_vals = [f.temp_c for f in frames if f.temp_c is not None]
    frame_summary: Dict[str, Any] = {
        "frame_count": len(frames),
        "em_pp_mv_max": round(max(em_vals), 2) if em_vals else None,
        "em_pp_mv_mean": round(sum(em_vals) / len(em_vals), 2) if em_vals else None,
        "rf_hits_max": max(rf_vals) if rf_vals else None,
        "temp_c_min": round(min(temp_vals), 2) if temp_vals else None,
        "temp_c_max": round(max(temp_vals), 2) if temp_vals else None,
    }
    return {
        "schema": "aura-trace-sealed-report/v1",
        "generated_at_utc": utc_now_iso(),
        "session": sess.model_dump(),
        "case_details": req.case_details,
        "included_sections": req.included_sections,
        "pinned_seqs": req.pinned_seqs,
        "pinned_blocks": pinned_blocks,
        "frame_summary": frame_summary,
        "pqc": {
            **runtime.signer.status().model_dump(),
            "public_key_b64": runtime.signer.public_key_b64,
        },
        "verification": verification.model_dump(),
        "blocks": [b.model_dump() for b in blocks],
    }


@app.get("/api/sessions/{session_id}/export/jsonl")
def api_export_jsonl(session_id: str):
    sess = runtime.storage.get_session(session_id)
    if sess is None:
        raise HTTPException(status_code=404, detail="Session not found")
    safe_id = _safe_session_filename(session_id)
    jsonl_path = runtime.storage.chain_jsonl_path(session_id)
    if jsonl_path.exists():
        return FileResponse(
            str(jsonl_path),
            media_type="application/x-ndjson",
            filename=f"{safe_id}.jsonl",
        )
    data = _build_chain_jsonl_bytes(session_id)
    return StreamingResponse(
        io.BytesIO(data),
        media_type="application/x-ndjson",
        headers={"Content-Disposition": f'attachment; filename="{safe_id}.jsonl"'},
    )


@app.post("/api/sessions/{session_id}/seal")
def api_seal_report(session_id: str, req: SealReportRequest):
    sess = runtime.storage.get_session(session_id)
    if sess is None:
        raise HTTPException(status_code=404, detail="Session not found")
    _validate_seal_algorithm(req.seal_algorithm)

    report_obj = _build_report_object(sess, req)
    report_bytes = json.dumps(report_obj, indent=2, sort_keys=True).encode("utf-8")
    sig_record = runtime.signer.sign_bytes(report_bytes)

    safe_id = _safe_session_filename(session_id)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    seal_path = REPORTS_DIR / f"{safe_id}_seal.json"
    seal_record: Dict[str, Any] = {
        "schema": "aura-trace-report-seal/v1",
        "session_id": session_id,
        "seal_file": seal_path.name,
        "digest_sha256": sig_record["digest_sha256"],
        "signature_b64": sig_record["signature_b64"],
        "algorithm": sig_record["algorithm"],
        "key_fingerprint": sig_record["key_fingerprint"],
        "signed_at_utc": sig_record["signed_at_utc"],
        "public_key_b64": runtime.signer.public_key_b64,
        "slh_dsa_available": runtime.signer.slh_dsa_available,
        "case_details": req.case_details,
        "pinned_seqs": req.pinned_seqs,
        "included_sections": req.included_sections,
        "report_size_bytes": len(report_bytes),
        "frame_summary": report_obj["frame_summary"],
        "pinned_blocks": report_obj["pinned_blocks"],
        "verification": report_obj["verification"],
    }
    seal_path.write_text(json.dumps(seal_record, indent=2), encoding="utf-8")
    return seal_record


@app.get("/api/sessions/{session_id}/export/zip")
def api_export_zip_get(session_id: str):
    return api_export_zip(session_id, None)


@app.post("/api/sessions/{session_id}/export/zip")
def api_export_zip(session_id: str, req: Optional[SealReportRequest] = None):
    sess = runtime.storage.get_session(session_id)
    if sess is None:
        raise HTTPException(status_code=404, detail="Session not found")
    seal_req = req or SealReportRequest()
    _validate_seal_algorithm(seal_req.seal_algorithm)

    report_obj = _build_report_object(sess, seal_req)
    report_bytes = json.dumps(report_obj, indent=2, sort_keys=True).encode("utf-8")
    sig_record = runtime.signer.sign_bytes(report_bytes)
    sig_bytes = json.dumps(
        {
            "signed_artifact": "report.json",
            "algorithm": sig_record["algorithm"],
            "digest_sha256": sig_record["digest_sha256"],
            "signature_b64": sig_record["signature_b64"],
            "key_fingerprint": sig_record["key_fingerprint"],
            "signed_at_utc": sig_record["signed_at_utc"],
        },
        indent=2,
    ).encode("utf-8")
    jsonl_bytes = _build_chain_jsonl_bytes(session_id)
    frames_csv_bytes = _build_frames_csv_bytes(session_id)
    pub_bytes = (runtime.signer.public_key_b64 + "\n").encode("ascii")

    safe_id = _safe_session_filename(session_id)
    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("report.json", report_bytes)
        zf.writestr(f"{safe_id}.jsonl", jsonl_bytes)
        zf.writestr("frames.csv", frames_csv_bytes)
        zf.writestr("report.sig", sig_bytes)
        zf.writestr("investigator.pub", pub_bytes)
    zip_buf.seek(0)
    return StreamingResponse(
        zip_buf,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="aura-trace-{safe_id}.zip"'},
    )


@app.get("/api/sessions/{session_id}/export/csv")
def api_export_csv(session_id: str, kind: str = Query(default="frames")):
    sess = runtime.storage.get_session(session_id)
    if sess is None:
        raise HTTPException(status_code=404, detail="Session not found")

    if kind == "events":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "seq", "event_id", "ts_utc", "label", "confidence", "source",
            "duration_s", "em_pp_mv", "em_delta_mv", "em_z", "rf_hits",
            "rf_peak_ch", "temp_c", "thermal_slope_c_s", "classifier",
            "entry_hash", "prev_hash", "algorithm", "key_fingerprint",
        ])
        for b in runtime.storage.get_blocks(session_id):
            p = b.payload
            writer.writerow([
                b.seq, p.event_id, p.ts_utc, p.label, p.confidence, p.source,
                p.duration_s, p.em_pp_mv, p.em_delta_mv, p.em_z, p.rf_hits,
                p.rf_peak_ch, p.temp_c if p.temp_c is not None else "",
                p.thermal_slope_c_s, p.classifier, b.entry_hash, b.prev_hash,
                b.algorithm, b.key_fingerprint,
            ])
        csv_bytes = buf.getvalue().encode("utf-8")
        filename = f"aura-trace-{session_id}-events.csv"
    else:
        csv_bytes = _build_frames_csv_bytes(session_id)
        filename = f"aura-trace-{session_id}-frames.csv"

    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/firmware/{target}")
def api_firmware_download(target: str):
    mapping = {
        "main": FIRMWARE_DIR / "aura_trace_esp32" / "aura_trace_esp32.ino",
        "test": FIRMWARE_DIR / "hardware_test" / "hardware_test.ino",
        "wiring": FIRMWARE_DIR / "WIRING.md",
    }
    path = mapping.get(target)
    if path is None or not path.exists():
        raise HTTPException(status_code=404, detail="Firmware file not found")
    return PlainTextResponse(
        content=path.read_text(encoding="utf-8"),
        headers={"Content-Disposition": f'attachment; filename="{path.name}"'},
    )


@app.websocket("/ws/live")
@app.websocket("/ws/telemetry")
async def ws_live(websocket: WebSocket):
    await websocket.accept()
    runtime.ws_clients.add(websocket)
    try:
        # Send immediate state + recent ring buffer snapshot so UI paints instantaneously
        with runtime.lock:
            frames = [f.model_dump() for f in runtime.recent_frames]
            sess_id = runtime.active_session.session_id
        blocks = [b.model_dump() for b in runtime.storage.get_blocks(sess_id)]
        await websocket.send_text(
            json.dumps(
                {
                    "type": "bootstrap",
                    "state": runtime.state_snapshot(),
                    "frames": frames,
                    "blocks": blocks,
                },
                separators=(",", ":"),
            )
        )
        while True:
            # Keepalive / optional ping handler
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_text('{"type":"pong"}')
    except WebSocketDisconnect:
        pass
    finally:
        runtime.ws_clients.discard(websocket)


# Serve built React SPA when present (production mode)
if FRONTEND_DIST_DIR.exists():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/aura_trace_forensics_dashboard.html", include_in_schema=False)
    def serve_user_dashboard():
        """Serve the bundled forensics dashboard (portable across any machine)."""
        candidates = [
            FRONTEND_DIST_DIR / "aura_trace_forensics_dashboard.html",
            FRONTEND_DIST_DIR.parent / "public" / "aura_trace_forensics_dashboard.html",
        ]
        for path in candidates:
            if path.is_file():
                return FileResponse(str(path), media_type="text/html")
        raise HTTPException(status_code=404, detail="Dashboard HTML file is unavailable")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path.startswith("ws/"):
            raise HTTPException(status_code=404, detail="Not found")
        candidate = (FRONTEND_DIST_DIR / full_path).resolve()
        if full_path and candidate.is_file() and str(candidate).startswith(str(FRONTEND_DIST_DIR.resolve())):
            return FileResponse(str(candidate))
        return FileResponse(str(FRONTEND_DIST_DIR / "index.html"))
