"""Typed Pydantic models for telemetry, fusion, events, and PQC chain."""

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field

SourceMode = Literal["idle", "serial", "simulator"]
EventLabel = Literal[
    "Idle / Standby",
    "Screen Wake",
    "Network Burst",
    "High Processing",
    "Investigator Bookmark",
]
FusionMode = Literal["onnx_fusion", "hybrid_rules", "random_forest"]


class SensorHealth(BaseModel):
    ads1115: bool = False
    mlx90614: bool = False
    nrf24l01: bool = False
    oled_ssd1306: bool = False


class TelemetryFrame(BaseModel):
    seq: int
    ts_utc: str
    ts_ms: int
    source: SourceMode
    em_pp_mv: float
    em_rms_mv: float = 0.0
    em_dc_mv: float = 1650.0
    rf_hits: int = 0
    rf_active_ch: int = 0
    rf_peak_ch: int = -1
    rf_bins: List[int] = Field(default_factory=lambda: [0] * 25)
    rf_spectrum_125: List[int] = Field(default_factory=lambda: [0] * 125)
    temp_c: Optional[float] = None
    amb_c: Optional[float] = None
    # Derived features computed by fusion engine
    em_baseline_mv: float = 0.0
    em_z: float = 0.0
    em_delta_mv: float = 0.0
    rf_baseline_hits: float = 0.0
    rf_z: float = 0.0
    thermal_slope_c_s: float = 0.0
    thermal_delta_c: float = 0.0
    active_state: EventLabel = "Idle / Standby"
    attention: Optional[Dict[str, float]] = None
    class_probs: Optional[Dict[str, float]] = None
    inference_ms: Optional[float] = None
    ground_truth: Optional[str] = None  # Only present in simulator mode for honest debugging
    sensors: SensorHealth = Field(default_factory=SensorHealth)
    raw_line: Optional[str] = None


class ModalityContribution(BaseModel):
    em: float
    rf: float
    thermal: float


class EventPayload(BaseModel):
    event_id: str
    session_id: str
    device_label: str
    ts_utc: str
    label: EventLabel
    confidence: float
    source: SourceMode
    duration_s: float
    em_pp_mv: float
    em_delta_mv: float
    em_z: float
    rf_hits: int
    rf_peak_ch: int
    temp_c: Optional[float] = None
    thermal_slope_c_s: float
    contributions: ModalityContribution
    classifier: str
    inference_ms: Optional[float] = None
    notes: str


class ChainBlock(BaseModel):
    seq: int
    prev_hash: str
    entry_hash: str
    payload: EventPayload
    algorithm: str
    signature_b64: str
    key_fingerprint: str
    signed_at_utc: str


class BlockVerificationResult(BaseModel):
    seq: int
    event_id: str
    valid: bool
    reason: Optional[str] = None


class ChainVerificationReport(BaseModel):
    session_id: str
    algorithm: str
    pqc_backend: str
    key_fingerprint: str
    total_blocks: int
    verified_blocks: int
    intact: bool
    first_invalid_seq: Optional[int] = None
    first_invalid_reason: Optional[str] = None
    checked_at_utc: str
    results: List[BlockVerificationResult]


class SessionMeta(BaseModel):
    session_id: str
    device_label: str
    source: SourceMode
    started_at_utc: str
    ended_at_utc: Optional[str] = None
    frame_count: int = 0
    event_count: int = 0
    key_fingerprint: str
    algorithm: str
    notes: str = ""
    case_id: Optional[str] = None
    device_type: Optional[str] = None
    probe_distance: Optional[str] = None


class PqcStatus(BaseModel):
    algorithm: str
    nist_standard: str
    backend_name: str
    production_grade: bool
    security_note: str
    key_fingerprint: str
    public_key_bytes: int
    public_key_preview: str
    created_at_utc: str
    slh_dsa_available: bool = False
    slh_dsa_status: str = "SLH-DSA (requires liboqs/pyspx)"


class SerialPortInfo(BaseModel):
    device: str
    description: str
    hwid: str


class ConnectSerialRequest(BaseModel):
    port: str
    baud: int = 115200
    device_label: Optional[str] = None


class StartSimulatorRequest(BaseModel):
    device_label: Optional[str] = None
    scenario: Literal["mixed_forensic", "idle_baseline", "burst_stress"] = "mixed_forensic"
    interval_ms: int = Field(default=250, ge=100, le=1000)


class SerialCommandRequest(BaseModel):
    command: str


class UpdateThresholdsRequest(BaseModel):
    thresholds: Dict[str, float]
    fusion_mode: Optional[FusionMode] = None


class NewSessionRequest(BaseModel):
    device_label: str = "Target Android (ID: D-3108)"
    notes: str = ""
    case_id: Optional[str] = None
    device_type: Optional[str] = None
    probe_distance: Optional[str] = None


class TamperVerifyRequest(BaseModel):
    blocks: List[ChainBlock]
    public_key_b64: Optional[str] = None


class StartRecordRequest(BaseModel):
    device_name: str = "Phone_A"
    label_idx: int = Field(ge=0, le=3)


class BookmarkRequest(BaseModel):
    note: str


class InjectRequest(BaseModel):
    label: str
    duration_s: float = Field(default=4.0, ge=0.5, le=30.0)


class SealReportRequest(BaseModel):
    case_details: Dict[str, Any] = Field(default_factory=dict)
    pinned_seqs: List[int] = Field(default_factory=list)
    included_sections: List[str] = Field(default_factory=list)
    seal_algorithm: str = "ML-DSA-65"


class SingleVerifyRequest(BaseModel):
    block: ChainBlock
    expected_prev_hash: str
    public_key_b64: Optional[str] = None
