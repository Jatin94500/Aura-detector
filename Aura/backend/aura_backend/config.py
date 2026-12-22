"""Runtime configuration for AURA-TRACE backend."""

from pathlib import Path
from typing import Dict

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = PROJECT_ROOT / "data"
KEYS_DIR = DATA_DIR / "keys"
CHAINS_DIR = DATA_DIR / "chains"
REPORTS_DIR = DATA_DIR / "reports"
MODELS_DIR = DATA_DIR / "models"
DATASETS_DIR = DATA_DIR / "datasets"
FIRMWARE_DIR = PROJECT_ROOT / "firmware"
FRONTEND_DIST_DIR = PROJECT_ROOT / "frontend" / "dist"
DB_PATH = DATA_DIR / "aura_trace.sqlite3"
KEY_ARCHIVE_PATH = KEYS_DIR / "public_key_archive.json"
RF_MODEL_PATH = MODELS_DIR / "aura_rf.joblib"
ONNX_MODEL_PATH = MODELS_DIR / "aura_fusion_net.onnx"
ONNX_METRICS_PATH = MODELS_DIR / "aura_fusion_metrics.json"
CUSTOM_DATASET_CSV = DATASETS_DIR / "custom_esp32_dataset.csv"
MAX_MODEL_UPLOAD_BYTES = 50 * 1024 * 1024

for directory in (DATA_DIR, KEYS_DIR, CHAINS_DIR, REPORTS_DIR, MODELS_DIR, DATASETS_DIR):
    directory.mkdir(parents=True, exist_ok=True)

DEFAULT_BAUD = 115200
DEFAULT_DEVICE_LABEL = "Target Android (ID: D-3108)"
MAX_RING_FRAMES = 600  # ~2 minutes at 5 Hz

# Default rule-fusion thresholds (adjustable live from Analysis / Settings)
DEFAULT_THRESHOLDS: Dict[str, float] = {
    "em_wake_z": 4.2,          # Sharp near-field EM jump (screen/backlight driver)
    "em_wake_min_mv": 35.0,    # Minimum absolute delta above baseline (mV p-p)
    "em_high_z": 2.4,          # Sustained elevated EM activity
    "em_high_min_mv": 20.0,
    "rf_burst_hits": 14.0,     # nRF24L01 RPD hits per sweep above baseline
    "rf_burst_z": 3.0,
    "thermal_slope_c_s": 0.045,  # >= +0.45 C over 10 s window signals sustained load
    "event_cooldown_s": 3.0,   # Suppress duplicate identical events within window
    "rf_min_confidence": 0.52, # Minimum confidence to log inferred event
}
