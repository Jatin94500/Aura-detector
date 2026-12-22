# AURA-TRACE

Multi-modal forensic side-channel intelligence workbench for locked or encrypted devices — pairing a sub-₹3,000 ESP32 sensor box (zero-diode `LM358L` EM loop + `ADS1115` + `MLX90614` + `nRF24L01`) with a local FastAPI backend, `AuraFusionNet` ONNX inference, and NIST FIPS 204 **`ML-DSA-65`** post-quantum tamper-evident logging.

> **New to connecting real sensors?** Read [HARDWARE_INTEGRATION.md](HARDWARE_INTEGRATION.md) for step-by-step wiring, flashing, serial formats, calibration, and retraining on real hardware captures.

---

## Repository Structure

```text
Aura/
├── firmware/
│   ├── aura_trace_esp32/aura_trace_esp32.ino   # Production ESP32 firmware (NDJSON/CSV @ 115200 baud)
│   ├── hardware_test/hardware_test.ino         # Bring-up diagnostic (I2C, 1650 mV bias, nRF24L01 SPI)
│   └── WIRING.md                               # Exact pinout, BOM, resistor/capacitor guide
├── backend/
│   ├── aura_backend/                           # FastAPI app, WebSocket hub, fusion, SQLite, ML-DSA-65
│   │   └── ml/                                 # AuraFusionNet PyTorch model, trainer, ONNX runner
│   ├── tests/test_backend.py                   # 10 unit & thread-safety tests
│   └── requirements.txt
├── frontend/
│   ├── src/                                    # React 19 + TypeScript + Tailwind v4 + Astryx UI
│   ├── public/                                 # Standalone landing page, white dashboard, logo, icons
│   └── package.json
├── notebooks/
│   └── AURA_TRACE_Raspberry_Pi_Optimized_Training.ipynb  # Edge/Raspberry Pi training notebook
├── data/
│   ├── models/                                 # Pre-trained aura_fusion_net.onnx & metrics JSON
│   └── datasets/                               # Reference physics dataset CSV
├── HARDWARE_INTEGRATION.md                     # How to wire & stream real hardware into the dashboard
├── start.ps1                                   # One-command Windows launcher
└── README.md
```

*(Note: local runtime SQLite DBs, JSONL event logs, and private `ML-DSA-65` signing keys under `data/keys/` are intentionally `.gitignore`d and generated fresh on first run.)*

---

## Prerequisites

- **Python 3.9+** (`pip`)
- **Node.js 22.13+** (`npm`) — required by `@astryxdesign/cli` / Vite
- *(Optional)* Arduino IDE for flashing the ESP32

---

## Quick Start (Any Machine)

### 1. Clone the repository
```bash
git clone https://github.com/HarshPrajapati7/Aura.git
cd Aura
```

### 2. Install backend dependencies
**Windows (PowerShell):**
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

**macOS / Linux:**
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 3. Build the frontend
```bash
cd ../frontend
npm install
npm run build
cd ..
```

### 4. Start the server
**Windows (PowerShell):**
```powershell
.\start.ps1
```
**macOS / Linux (or manual Windows launch):**
```bash
cd backend
uvicorn aura_backend.app:app --host 127.0.0.1 --port 8000
```

Open **http://127.0.0.1:8000** in your browser, then click **`Launch Console`**.

---

## Running Without Hardware vs. With Real Hardware

- **Without Hardware (out of the box):** Open **`Acquisition`** → select **`Local Stream`** → click **`Start Stream`** (or click **`Start Stream`** in the top bar). Live 3-channel telemetry, `AuraFusionNet` ONNX inference, `ML-DSA-65` hash-chain signing, tamper tests, and report exports all run locally.
- **With Real ESP32 Hardware:** Follow **[HARDWARE_INTEGRATION.md](HARDWARE_INTEGRATION.md)** — flash the firmware, select your serial port (`115200` baud) under **`Acquisition → ESP32 Serial`**, click **`Connect`**, and run the 10-second baseline calibration.

---

## Running Verification Tests

```bash
# Backend unit tests (10/10: serial parsing, fusion, ML-DSA-65 signing, thread safety, key archive)
cd backend
python -m unittest discover -s tests -v

# Frontend typecheck, build & Astryx doctor
cd ../frontend
npx tsc --noEmit
npm run build
npx @astryxdesign/cli doctor --built dist
```

---

## Notebooks & Model Retraining

- **[backend/aura_backend/ml/AuraTrace_FusionNet.ipynb](backend/aura_backend/ml/AuraTrace_FusionNet.ipynb)** — Standard multi-branch `1D-CNN + BiLSTM + Attention` training & ONNX export notebook.
- **[notebooks/AURA_TRACE_Raspberry_Pi_Optimized_Training.ipynb](notebooks/AURA_TRACE_Raspberry_Pi_Optimized_Training.ipynb)** — Lightweight Raspberry Pi / edge-optimized training notebook.

After retraining, hot-swap the new `aura_fusion_net.onnx` in **`Settings → Upload New ONNX Model`** without restarting the backend.

---

## Security & Cryptography Notes

- **NIST FIPS 204 `ML-DSA-65`:** Every logged forensic event is SHA-256 hash-chained and signed with `ML-DSA-65`. Keys are generated automatically on first launch in `data/keys/` (never committed to Git).
- The backend automatically prefers native `liboqs-python` when installed and falls back to pure-Python `dilithium-py` on systems without C toolchains (noted transparently in the UI and exported reports).
- Everything runs **100% locally / air-gapped** on `127.0.0.1:8000` — all icons, fonts, and models are bundled inside the repository.
